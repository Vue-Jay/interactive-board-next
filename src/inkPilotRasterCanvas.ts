/** Large raster-only boards: original compressed blobs are retained but no
 * original URL is assigned to DOM images. Explicit canvas backing stores
 * share a 16M pixel budget; one exclusive transient source bitmap <=16M
 * is decoded at a time. This bounds owned pixels, not browser/GPU overhead.
 */
import {withPilotRasterBitmap} from "./inkPilotRasterPolicy";
const BUDGET=16_000_000,AXIS=8192,OVERSCAN=256;
type Size={width:number;height:number};
type Source=Size&{blob:Blob};
type Entry={node:Element;source:Source};
export function allocatePilotRasterCanvases(demand:readonly Size[]):Size[]{
  const total=demand.reduce((sum,d)=>sum+d.width*d.height,0);
  if(demand.length>BUDGET)throw Error("pilot_raster_canvas_capacity");
  return demand.map(d=>{
    const pixels=d.width*d.height;
    const quota=total<=BUDGET?pixels:1+Math.floor((pixels-1)*(BUDGET-demand.length)/(total-demand.length));
    const scale=Math.min(1,AXIS/Math.max(d.width,d.height),Math.sqrt(quota/pixels));
    const width=Math.max(1,Math.min(quota,Math.floor(d.width*scale)));
    return {width,height:Math.max(1,Math.min(Math.floor(quota/width),Math.floor(d.height*scale)))};
  });
}
export function mountPilotRasterCanvas(root:SVGGElement,items:readonly Entry[],onError:(error:unknown)=>void){
  const svg=root.ownerSVGElement,win=root.ownerDocument.defaultView;
  if(!svg||!win)throw Error("pilot_raster_canvas_viewport");
  const controller=new AbortController();
  const slots=items.map(({node,source})=>{
    const host=node.parentElement,box=node.closest("[data-board-pilot-object]");
    const crop=JSON.parse(node.getAttribute("data-pilot-raster-crop")??"null") as number[];
    if(!host||!box||!Array.isArray(crop)||crop.length!==4||!crop.every(Number.isFinite)||
      crop[0]<0||crop[1]<0||crop[2]<=0||crop[3]<=0||crop[0]+crop[2]>1.000000001||crop[1]+crop[3]>1.000000001)
      throw Error("pilot_raster_canvas_source");
    const canvas=root.ownerDocument.createElement("canvas");
    canvas.width=0;canvas.height=0;
    canvas.style.cssText="display:block;width:100%;height:100%;pointer-events:none;";
    canvas.setAttribute("role","img");canvas.setAttribute("aria-label",node.getAttribute("alt")??"Изображение");
    canvas.setAttribute("data-pilot-raster-canvas",node.getAttribute("data-pilot-raster-id")!);
    return {node,source,host,box,crop,canvas,oldDisplay:(node as HTMLElement).style.display,desired:null as Size|null,painted:false};
  });
  let disposed=false,busy=false,frame:number|undefined;
  const clear=(slot:typeof slots[number])=>{slot.canvas.width=0;slot.canvas.height=0;slot.painted=false};
  function dispose(){
    if(disposed)return;disposed=true;controller.abort();
    mutation.disconnect();resize?.disconnect();win!.removeEventListener("resize",schedule);
    if(frame!==undefined)win!.cancelAnimationFrame(frame);
    for(const slot of slots){clear(slot);slot.canvas.remove();(slot.node as HTMLElement).style.display=slot.oldDisplay}
  }
  async function pump(){
    if(busy||disposed)return;busy=true;
    try{
      while(!disposed){
        const slot=slots.find(s=>s.desired&&!s.painted);if(!slot)break;
        const size=slot.desired!;
        await withPilotRasterBitmap(slot.source.blob,slot.source.width,slot.source.height,controller.signal,bitmap=>{
          if(disposed||slot.desired!==size)return;
          // All obsolete backing stores were released before this allocation.
          slot.canvas.width=size.width;slot.canvas.height=size.height;
          const ctx=slot.canvas.getContext("2d");if(!ctx)throw Error("pilot_raster_canvas_context");
          const [x,y,w,h]=slot.crop;
          ctx.drawImage(bitmap,x*bitmap.width,y*bitmap.height,w*bitmap.width,h*bitmap.height,0,0,size.width,size.height);
          slot.painted=true;
        },true);
      }
    }catch(error){if(!disposed){dispose();onError(error)}}finally{busy=false}
  }
  function refresh(){
    if(disposed)return;
    const view=svg!.getBoundingClientRect(),ratio=Math.min(2,Math.max(1,win!.devicePixelRatio||1));
    const visible=slots.flatMap(slot=>{
      const b=slot.box.getBoundingClientRect();
      if(!(view.width>0&&view.height>0&&b.width>0&&b.height>0&&b.right>view.left-OVERSCAN&&b.left<view.right+OVERSCAN&&b.bottom>view.top-OVERSCAN&&b.top<view.bottom+OVERSCAN))return [];
      // Use unrotated CSS box scale from the SVG camera, not rotated AABB
      // aspect ratio. The cropped source dimensions remain the upper bound.
      const m=root.getScreenCTM();if(!m)throw Error("pilot_raster_canvas_matrix");
      const scale=Math.hypot(m.a,m.b)*ratio;
      const quantize=(n:number)=>Math.max(1,Math.ceil(n/128)*128);
      const width=Math.max(1,Math.min(Math.ceil(slot.source.width*slot.crop[2]),quantize((slot.box as HTMLElement).offsetWidth*scale||b.width*ratio)));
      const height=Math.max(1,Math.min(Math.ceil(slot.source.height*slot.crop[3]),quantize((slot.box as HTMLElement).offsetHeight*scale||b.height*ratio)));
      return [{slot,width,height}];
    });
    const sizes=allocatePilotRasterCanvases(visible),wanted=new Map(visible.map((row,i)=>[row.slot,sizes[i]]));
    for(const slot of slots){
      const size=wanted.get(slot)??null;
      if(slot.desired?.width===size?.width&&slot.desired?.height===size?.height)continue;
      clear(slot);slot.desired=size;
    }
    void pump();
  }
  function schedule(){
    if(disposed||frame!==undefined)return;
    frame=win!.requestAnimationFrame(()=>{frame=undefined;try{refresh()}catch(error){dispose();onError(error)}});
  }
  const mutation=new win.MutationObserver(schedule);
  const resize=typeof win.ResizeObserver==="function"?new win.ResizeObserver(schedule):undefined;
  try{
    for(const slot of slots){slot.node.removeAttribute("src");(slot.node as HTMLElement).style.display="none";slot.host.appendChild(slot.canvas)}
    refresh();mutation.observe(root,{attributes:true,attributeFilter:["transform"]});resize?.observe(svg);win.addEventListener("resize",schedule);
    return dispose;
  }catch(error){dispose();throw error}
}
