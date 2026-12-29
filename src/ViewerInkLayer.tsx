import { memo, useLayoutEffect, useRef, useState } from "react";
import type { Item, View } from "./boardModel";
import {inkCanvasBudget,reuseInkCanvasBacking,MAX_INK_CANVAS_PIXELS} from "./inkCanvasBudget";
import {inkRasterBounds,indexInkStrokes,updateInkSpatialIndex,queryInkStrokes,type InkSpatialIndex} from "./inkSpatialIndex";
import {inkRunDirtyBounds} from "./inkDirtyBounds";

type ViewportSize = { width: number; height: number };
type InkBounds = { x: number; y: number; width: number; height: number };
type RasterCache = {
  left: number; top: number; right: number; bottom: number;
  zoom: number; width: number; height: number; strokes: Item[];
  pixelWidth:number;pixelHeight:number;index:InkSpatialIndex;maxPixels:number;dpr:number;
};

// One shared scratch tile, never bigger than the current bounded backing
// store. Only this stroke is composited with destination-out. Applying it
// directly to the group would also erase other participants' ink below it.
let scratch:HTMLCanvasElement|undefined;
function maskedTile(item:Item, left:number, top:number, sx:number, sy:number, canvas:HTMLCanvasElement){
  const bounds=inkRasterBounds(item);
  const x=Math.max(0,Math.floor((bounds.left-left)*sx)-1);
  const y=Math.max(0,Math.floor((bounds.top-top)*sy)-1);
  const w=Math.min(canvas.width,Math.ceil((bounds.right-left)*sx)+1)-x;
  const h=Math.min(canvas.height,Math.ceil((bounds.bottom-top)*sy)+1)-y;
  if(w<=0||h<=0)return;
  scratch??=document.createElement("canvas");
  reuseInkCanvasBacking(scratch,w,h);
  const ctx=scratch.getContext("2d");
  if(!ctx||ctx.isContextLost?.())return;
  ctx.resetTransform();
  ctx.clearRect(0,0,w,h);
  ctx.setTransform(sx,0,0,sy,-left*sx-x,-top*sy-y);
  return {ctx,x,y,canvas:scratch};
}

/**
 * Read-only ink is rasterized in contiguous z-order batches instead of one
 * SVG + React object per stroke. A small screen-space overscan is painted once
 * and then moved by the parent's CSS transform. Ordinary pans do not repaint.
 * No board data or ink geometry is changed.
 */
const ViewerInkLayer = memo(function ViewerInkLayer({
  strokes, bounds, view, viewport,maxPixels=MAX_INK_CANVAS_PIXELS,pixelRatio=window.devicePixelRatio||1,onPaintWork,
}: {
  strokes: Item[]; bounds: InkBounds; view: View; viewport: ViewportSize;maxPixels?:number;pixelRatio?:number;onPaintWork?:(elapsed:number)=>void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cacheRef = useRef<RasterCache | null>(null);
  const dpr=pixelRatio;
  const [contextEpoch,setContextEpoch]=useState(0);
  useLayoutEffect(()=>{
    const canvas=canvasRef.current;
    if(!canvas)return;
    const lost=()=>{cacheRef.current=null;};
    // Do not prevent the browser's normal restoration. A restored 2D
    // context has no previous pixels even if props and dimensions match.
    const restored=()=>{cacheRef.current=null;setContextEpoch(value=>value+1);};
    canvas.addEventListener("contextlost",lost);
    canvas.addEventListener("contextrestored",restored);
    return ()=>{
      canvas.removeEventListener("contextlost",lost);
      canvas.removeEventListener("contextrestored",restored);
      canvas.width=0;canvas.height=0;
      cacheRef.current=null;
    };
  },[]);
  // Reuse the last actually committed raster index inside the paint effect.
  // An abandoned React render must not advance the spatial cache.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const paintStarted=onPaintWork?performance.now():0;
    try{
    if (viewport.width <= 0 || viewport.height <= 0 || view.zoom <= 0) {
      if (canvas.width || canvas.height) { canvas.width = 0; canvas.height = 0; }
      cacheRef.current = null;
      return;
    }
    const zoom = view.zoom;
    const worldLeft = -view.x / zoom, worldTop = -view.y / zoom;
    const worldRight = worldLeft + viewport.width / zoom;
    const worldBottom = worldTop + viewport.height / zoom;
    const cached = cacheRef.current;
    const padding = 40 / zoom;
    const tileBuffer = 320 / zoom;
    const minBuffer = 70 / zoom;
    const boundLeft = bounds.x - padding;
    const boundTop = bounds.y - padding;
    const boundRight = bounds.x + bounds.width + padding;
    const boundBottom = bounds.y + bounds.height + padding;
    // A cached tile can be reused if it contains the visible portion of
    // this batch, even when the viewport itself extends beyond its bounds.
    // Test the actual buffered intersection before the cache-containment
    // shortcut: an inverted (empty) required rectangle otherwise appears
    // to be contained by every old tile, keeping offscreen backing alive.
    if (Math.min(worldRight + tileBuffer, boundRight + 64 / zoom) <=
        Math.max(worldLeft - tileBuffer, boundLeft - 64 / zoom) ||
        Math.min(worldBottom + tileBuffer, boundBottom + 64 / zoom) <=
        Math.max(worldTop - tileBuffer, boundTop - 64 / zoom)) {
      if (canvas.width || canvas.height) { canvas.width = 0; canvas.height = 0; }
      cacheRef.current = null;
      return;
    }
    const requiredLeft = Math.max(worldLeft - minBuffer, boundLeft);
    const requiredTop = Math.max(worldTop - minBuffer, boundTop);
    const requiredRight = Math.min(worldRight + minBuffer, boundRight);
    const requiredBottom = Math.min(worldBottom + minBuffer, boundBottom);
    if (cached && cached.strokes === strokes && cached.zoom === zoom &&
        cached.maxPixels===maxPixels&&cached.dpr===dpr&&
        cached.width === viewport.width && cached.height === viewport.height &&
        cached.left <= requiredLeft && cached.top <= requiredTop &&
        cached.right >= requiredRight && cached.bottom >= requiredBottom) return;

    // Rasterize only the intersection of the nearby viewport and this group's
    // actual world bounds, rather than allocating a full viewport canvas for
    // every layer separated by a photo or PDF.
    const keepTile=!!cached&&cached.zoom===zoom&&cached.width===viewport.width&&cached.height===viewport.height&&
      cached.left<=requiredLeft&&cached.top<=requiredTop&&cached.right>=requiredRight&&cached.bottom>=requiredBottom;
    const left = keepTile?cached!.left:Math.max(worldLeft - tileBuffer, boundLeft-64/zoom);
    const top = keepTile?cached!.top:Math.max(worldTop - tileBuffer, boundTop-64/zoom);
    const right = keepTile?cached!.right:Math.min(worldRight + tileBuffer, boundRight+64/zoom);
    const bottom = keepTile?cached!.bottom:Math.min(worldBottom + tileBuffer, boundBottom+64/zoom);
    if (right <= left || bottom <= top) {
      // Release GPU/backing memory for layers far outside the viewport.
      // Returning with the old canvas size held stale backing stores alive.
      if (canvas.width || canvas.height) { canvas.width = 0; canvas.height = 0; }
      cacheRef.current = null;
      return;
    }
    const cssWidth = right - left;
    const cssHeight = bottom - top;
    const pixels = inkCanvasBudget(cssWidth,cssHeight,zoom,dpr,maxPixels);
    const reusedBacking=reuseInkCanvasBacking(canvas,pixels.width,pixels.height);
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx||ctx.isContextLost?.()){cacheRef.current=null;return;}
    let dirtyLeft=left,dirtyTop=top,dirtyRight=right,dirtyBottom=bottom;
    if(keepTile&&reusedBacking&&cached!.pixelWidth===pixels.width&&cached!.pixelHeight===pixels.height){
      // A cut or append changes only a small region. Repaint all intersecting
      // strokes in z-order, including translucent marker overlaps, but never
      // clear and rebuild the full screen on every eraser sample.
      const dirty=inkRunDirtyBounds(cached!.strokes,strokes,zoom);
      if(dirty===null){
        dirtyRight=dirtyLeft;dirtyBottom=dirtyTop;
      }else if(dirty!=="full"){
        dirtyLeft=Math.max(left,left+Math.floor((dirty.left-left)*pixels.scaleX)/pixels.scaleX);
        dirtyTop=Math.max(top,top+Math.floor((dirty.top-top)*pixels.scaleY)/pixels.scaleY);
        dirtyRight=Math.min(right,left+Math.ceil((dirty.right-left)*pixels.scaleX)/pixels.scaleX);
        dirtyBottom=Math.min(bottom,top+Math.ceil((dirty.bottom-top)*pixels.scaleY)/pixels.scaleY);
      }
    }
    const spatialIndex=cached?updateInkSpatialIndex(cached.index,cached.strokes,strokes):indexInkStrokes(strokes);
    cacheRef.current={left,top,right,bottom,zoom,width:viewport.width,height:viewport.height,
      strokes,pixelWidth:pixels.width,pixelHeight:pixels.height,index:spatialIndex,maxPixels,dpr};
    if(dirtyRight<=dirtyLeft||dirtyBottom<=dirtyTop)return;
    ctx.setTransform(pixels.scaleX,0,0,pixels.scaleY,-left*pixels.scaleX,-top*pixels.scaleY);
    ctx.save();
    ctx.beginPath();
    ctx.rect(dirtyLeft,dirtyTop,dirtyRight-dirtyLeft,dirtyBottom-dirtyTop);
    ctx.clip();
    ctx.clearRect(dirtyLeft,dirtyTop,dirtyRight-dirtyLeft,dirtyBottom-dirtyTop);
    for (const item of queryInkStrokes(spatialIndex,dirtyLeft,dirtyTop,dirtyRight,dirtyBottom)) {
      if (item.hidden || !item.points?.length) continue;
      // The spatial query already checks the rotated world extent. Repeating
      // the old unrotated rectangle check here clipped visible rotated ink.
      const masks=item.inkMasks;
      const tile=masks?.length?maskedTile(item,left,top,pixels.scaleX,pixels.scaleY,canvas):undefined;
      const paint=tile?.ctx??ctx;
      const weight = item.weight ?? 3;
      paint.save();
      if (item.rotation) {
        const cx = item.x + item.width / 2, cy = item.y + item.height / 2;
        paint.translate(cx, cy);
        paint.rotate(item.rotation * Math.PI / 180);
        paint.translate(-cx, -cy);
      }
      if(masks?.length&&!tile){
        // A lost scratch context must never expose an erased region.
        // Intersect one complement at a time so overlaps remain holes.
        const pad=weight+1;
        for(const [x,y,u,v,r] of masks){
          const angle=Math.atan2(v-y,u-x);
          paint.beginPath();
          paint.rect(item.x-pad,item.y-pad,item.width+2*pad,item.height+2*pad);
          paint.closePath();
          paint.moveTo(item.x+u+r*Math.sin(angle),item.y+v-r*Math.cos(angle));
          paint.arc(item.x+u,item.y+v,r,angle-Math.PI/2,angle+Math.PI/2);
          paint.arc(item.x+x,item.y+y,r,angle+Math.PI/2,angle+3*Math.PI/2);
          paint.closePath();
          paint.clip("evenodd");
        }
      }
      paint.globalAlpha = item.kind === "marker" ? 0.32 : 1;
      paint.strokeStyle = item.color ?? "#000000";
      paint.fillStyle = item.color ?? "#000000";
      paint.lineWidth = weight; paint.lineCap = "round"; paint.lineJoin = "round";
      const points = item.points;
      paint.beginPath();
      if (points.length === 1) {
        paint.arc(item.x + points[0].x, item.y + points[0].y, weight / 2, 0, Math.PI * 2);
        paint.fill();
      } else {
        paint.moveTo(item.x + points[0].x, item.y + points[0].y);
        for (let index = 1; index < points.length; index++) {
          paint.lineTo(item.x + points[index].x, item.y + points[index].y);
        }
        paint.stroke();
      }
      if(tile&&masks){
        paint.globalCompositeOperation="destination-out";
        paint.globalAlpha=1;
        for(const [x,y,u,v,r] of masks){
          paint.beginPath();
          if(x===u&&y===v){
            paint.arc(item.x+x,item.y+y,r,0,2*Math.PI);
            paint.fill();
          }else{
            paint.lineWidth=r*2;
            paint.moveTo(item.x+x,item.y+y);
            paint.lineTo(item.x+u,item.y+v);
            paint.stroke();
          }
        }
        ctx.save();
        ctx.resetTransform();
        ctx.drawImage(tile.canvas,tile.x,tile.y);
        ctx.restore();
      }
      paint.restore();
    }
    ctx.restore();
    }finally{if(onPaintWork)onPaintWork(performance.now()-paintStarted);}
  }, [strokes, bounds, view.x, view.y, view.zoom, viewport.width, viewport.height,maxPixels,dpr,contextEpoch,onPaintWork]);

  return <canvas ref={canvasRef} width={0} height={0} className="viewer-ink-canvas" aria-hidden="true"
    style={{ position: "absolute", pointerEvents: "none", maxWidth: "none", maxHeight: "none" }} />;
},(a,b)=>a.view.x===b.view.x&&a.view.y===b.view.y&&a.view.zoom===b.view.zoom&&
 a.viewport.width===b.viewport.width&&a.viewport.height===b.viewport.height&&a.maxPixels===b.maxPixels&&a.pixelRatio===b.pixelRatio&&a.onPaintWork===b.onPaintWork&&
 a.bounds.x===b.bounds.x&&a.bounds.y===b.bounds.y&&a.bounds.width===b.bounds.width&&a.bounds.height===b.bounds.height&&
 a.strokes.length===b.strokes.length&&a.strokes.every((item,i)=>item===b.strokes[i]));
export default ViewerInkLayer;
