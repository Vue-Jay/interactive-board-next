/** Bound the actual backing-store memory of a visible ink tile.
 * An axis-only 4096px cap still permits a 4096x4096 canvas (64 MiB RGBA)
 * PER ink layer. A pixel-area limit protects tablets and large screens.
 * World-space drawing remains unchanged; only raster resolution adapts.
 */
export const MAX_INK_CANVAS_PIXELS = 4 * 1024 * 1024;
export const MAX_INK_CANVAS_AXIS = 4096;
// Nominal RGBA backing-store budget for the complete mounted board, not
// a guarantee about browser/GPU copies, transient allocations or JS heap.
export const MAX_BOARD_INK_PIXELS = 16 * 1024 * 1024;
type InkLayerExtent={width:number;height:number};
type ViewportSize={width:number;height:number};
const rasterRatio=(dpr:number)=>Math.min(1.25,Math.max(1,Number.isFinite(dpr)?dpr:1));

/** Allocate proportionally to quantized layer demand. A few ordinary runs
 * retain their original per-layer cap. Small runs do not consume the same
 * quota as full-screen canvases. Caps are independent of pan position and
 * slightly quantized so growing ink does not resize every sibling each frame.
 * Every positive cap is honored by the actual Canvas allocator, including
 * previously retained tiles whose bounds have subsequently shrunk. */
export function allocateInkLayerBudgets(layers:readonly InkLayerExtent[],viewport:ViewportSize,zoom:number,dpr:number):number[]{
  if(layers.length*MAX_INK_CANVAS_PIXELS<=MAX_BOARD_INK_PIXELS)
    return layers.map(()=>MAX_INK_CANVAS_PIXELS);
  const ratio=rasterRatio(dpr);
  const quantize=(value:number)=>Math.max(1,Math.ceil(value/256)*256);
  const demand=layers.map(bounds=>{
    // ViewerInkLayer adds 320px viewport overscan and 104px bound padding
    // on either side. Quantized dimensions are only allocation weights;
    // the final pixel cap is enforced even if a cached tile is larger.
    const w=quantize(Math.min(viewport.width+640,bounds.width*zoom+208));
    const h=quantize(Math.min(viewport.height+640,bounds.height*zoom+208));
    return Math.max(1,Math.min(MAX_INK_CANVAS_PIXELS,
      Math.min(MAX_INK_CANVAS_AXIS,Math.ceil(w*ratio))*Math.min(MAX_INK_CANVAS_AXIS,Math.ceil(h*ratio))));
  });
  const sum=demand.reduce((a,b)=>a+b,0);
  if(sum<=MAX_BOARD_INK_PIXELS)return demand;
  // At most 10000 items/runs are accepted by the document validator.
  // Reserve one pixel per run and distribute the remaining integer quota.
  const remaining=MAX_BOARD_INK_PIXELS-demand.length,weight=sum-demand.length;
  return demand.map(value=>1+Math.floor((value-1)*remaining/weight));
}

export function inkCanvasBudget(cssWidth: number, cssHeight: number,
  zoom: number, devicePixelRatio: number,maxPixels=MAX_INK_CANVAS_PIXELS): {
  width: number; height: number; scaleX: number; scaleY: number;
} {
  if (!(cssWidth > 0 && cssHeight > 0 && zoom > 0) ||
      !Number.isFinite(cssWidth * cssHeight * zoom)) {
    return { width: 1, height: 1, scaleX: 1, scaleY: 1 };
  }
  const ratio = rasterRatio(devicePixelRatio);
  const limit=Math.max(1,Math.min(MAX_INK_CANVAS_PIXELS,Math.floor(maxPixels)));
  const requestedWidth = Math.max(1, Math.ceil(cssWidth * zoom * ratio));
  const requestedHeight = Math.max(1, Math.ceil(cssHeight * zoom * ratio));
  const factor = Math.min(1,
    MAX_INK_CANVAS_AXIS / Math.max(requestedWidth, requestedHeight),
    Math.sqrt(limit / (requestedWidth * requestedHeight)));
  // Floor each axis so rounding cannot overshoot the allocated pixel budget.
  // Extremely thin tiles still need one pixel on each axis. Clamping
  // both dimensions to at least one must not violate a tiny area quota.
  const width = Math.max(1, Math.min(limit,MAX_INK_CANVAS_AXIS,Math.floor(requestedWidth * factor)));
  const height = Math.max(1, Math.min(Math.floor(limit/width),MAX_INK_CANVAS_AXIS,Math.floor(requestedHeight * factor)));
  // Use the actual integer backing dimensions for the context transform.
  // The axes differ by at most a fractional device pixel, not a world unit.
  return {width,height,scaleX:width/cssWidth,scaleY:height/cssHeight};
}

/** Setting canvas.width/height even to their current values resets the 2D
 * context and may reallocate the GPU backing store. Reuse it when possible;
 * the caller must clear it before painting another tile at the same size.
 * Returns true only when the existing backing store was preserved.
 */
export function reuseInkCanvasBacking(canvas:Pick<HTMLCanvasElement,"width"|"height">,
  width:number,height:number):boolean{
  if(canvas.width===width&&canvas.height===height)return true;
  // Shrink an axis before growing the other: a 1x4096 -> 4096x1
  // transition must never allocate an intermediate 4096x4096 backing.
  if(canvas.height>height)canvas.height=height;
  if(canvas.width!==width)canvas.width=width;
  if(canvas.height!==height)canvas.height=height;
  return false;
}
