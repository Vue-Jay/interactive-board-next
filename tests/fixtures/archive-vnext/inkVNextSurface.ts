/**
 * Pointer/keyboard adapter for an isolated ink-only SVG surface.
 * One logical session owns the world group. No React document writes.
 * Cancellation finalizes sampled intent; never replay an invented endpoint.
 */
import {mountInkRenderer} from "./inkVNextRenderer";
import type {createInkSession} from "../../../src/inkVNextSession";
import type {InkPoint} from "../../../src/inkVNextStore";
import type {StreamingEraserMode} from "../../../src/inkVNextStreamErase";
type Session=ReturnType<typeof createInkSession>;
export type InkSurfaceTool=
  |{kind:"draw";style:{kind:"pen"|"marker";color:string;weight:number}}
  |{kind:"move";ids:readonly string[]}
  |{kind:"objectMove";ids:readonly string[]}
  |{kind:"cut";radius:number;mode?:StreamingEraserMode};
type SurfaceRenderer={setCamera:(x:number,y:number,zoom:number)=>void;metrics:()=>{frames:number;updates:number;strokes:number};dispose:()=>void};
type Options={tool:(event:PointerEvent)=>InkSurfaceTool|null;onError?:(error:unknown)=>void;
  mountRenderer?:(world:SVGGElement,session:Session)=>SurfaceRenderer};
type Active={id:number;kind:InkSurfaceTool["kind"];start:InkPoint;last:InkPoint};
function same(a:InkPoint,b:InkPoint){return a[0]===b[0]&&a[1]===b[1]}
export function mountInkSurface(surface:SVGSVGElement,world:SVGGElement,session:Session,options:Options){
  if(!surface.contains(world))throw new Error("ink_surface_world_mismatch");
  const renderer=options.mountRenderer?options.mountRenderer(world,session):mountInkRenderer(world,session);
  const oldTouch=surface.style.touchAction,oldTab=surface.getAttribute("tabindex");
  surface.style.touchAction="none";
  if(oldTab===null)surface.setAttribute("tabindex","0");
  let active:Active|null=null,disposed=false;
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function inverse(){
    const m=world.getScreenCTM();
    if(!m)throw new Error("ink_surface_matrix_unavailable");
    return m.inverse();
  }
  function worldPoint(e:PointerEvent,m:DOMMatrix):InkPoint{
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(m);
    if(![p.x,p.y].every(v=>Number.isFinite(v)&&Math.abs(v)<=10_000_000))
      throw new Error("ink_surface_invalid_point");
    return [p.x,p.y];
  }
  function release(id:number){
    try{if(surface.hasPointerCapture(id))surface.releasePointerCapture(id)}catch{/* pointer already gone */}
  }
  function end(){
    const g=active;if(!g)return;
    active=null;
    try{
      if(g.kind==="draw")void session.finishDraw().catch(report);
      else if(g.kind==="move")session.finishMove();
      else if(g.kind==="objectMove")session.finishObjectMove();
      else session.finishErase();
    }catch(error){report(error)}
    finally{release(g.id)}
  }
  function down(e:PointerEvent){
    if(disposed||active||!e.isPrimary||e.button!==0)return;
    try{
      const tool=options.tool(e);
      if(!tool)return;
      const p=worldPoint(e,inverse());
      // Acquire capture first. A failed capture cannot start an orphan stroke.
      surface.setPointerCapture(e.pointerId);
      try{
        if(tool.kind==="draw")session.startDraw(tool.style,p);
        else if(tool.kind==="move")session.beginMove(tool.ids);
        else if(tool.kind==="objectMove")session.beginObjectMove(tool.ids);
        else session.beginErase(p,tool.radius,tool.mode);
      }catch(error){release(e.pointerId);throw error}
      active={id:e.pointerId,kind:tool.kind,start:p,last:p};
      surface.focus({preventScroll:true});
      e.preventDefault();
    }catch(error){report(error)}
  }
  function samples(e:PointerEvent){
    const g=active;
    if(!g||g.id!==e.pointerId)return;
    const m=inverse();
    const events=e.getCoalescedEvents?.()??[];
    // Some browsers omit the dispatched event from the coalesced list.
    // Append it once if its coordinates differ from the last sample.
    const all=[...events,e];
    const points:InkPoint[]=[];
    for(const sample of all){
      const p=worldPoint(sample,m);
      if(!same(p,g.last)){points.push(p);g.last=p}
    }
    if(!points.length)return;
    if(g.kind==="draw"){
      for(let i=0;i<points.length;i+=200)session.appendDraw(points.slice(i,i+200));
    }else if(g.kind==="move"||g.kind==="objectMove"){
      const p=points[points.length-1],dx=p[0]-g.start[0],dy=p[1]-g.start[1];
      if(g.kind==="move")session.updateMove(dx,dy);else session.updateObjectMove(dx,dy);
    }else for(const p of points)session.updateErase(p);
  }
  function move(e:PointerEvent){
    if(active?.id!==e.pointerId)return;
    e.preventDefault();
    try{samples(e)}catch(error){report(error);end()}
  }
  function up(e:PointerEvent){
    if(active?.id!==e.pointerId)return;
    e.preventDefault();
    try{samples(e)}catch(error){report(error)}
    finally{end()}
  }
  function cancel(e:PointerEvent){if(active?.id===e.pointerId)end()}
  function key(e:KeyboardEvent){
    if(disposed||active||e.repeat||e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey))return;
    if(e.target!==surface)return;
    const k=e.key.toLowerCase();
    const redo=k==="y"||(k==="z"&&e.shiftKey);
    if(k!=="z"&&k!=="y")return;
    e.preventDefault();
    if(redo?session.canRedo():session.canUndo())
      void (redo?session.redo():session.undo()).catch(report);
  }
  surface.addEventListener("pointerdown",down);
  surface.addEventListener("pointermove",move);
  surface.addEventListener("pointerup",up);
  surface.addEventListener("pointercancel",cancel);
  surface.addEventListener("lostpointercapture",cancel);
  surface.addEventListener("keydown",key);
  return {
    setCamera(x:number,y:number,zoom:number){
      if(active)throw new Error("ink_surface_camera_during_gesture");
      renderer.setCamera(x,y,zoom);
    },
    pointerActive:()=>!!active,
    metrics:renderer.metrics,
    dispose(){
      if(disposed)return;
      disposed=true;end();
      surface.removeEventListener("pointerdown",down);
      surface.removeEventListener("pointermove",move);
      surface.removeEventListener("pointerup",up);
      surface.removeEventListener("pointercancel",cancel);
      surface.removeEventListener("lostpointercapture",cancel);
      surface.removeEventListener("keydown",key);
      surface.style.touchAction=oldTouch;
      if(oldTab===null)surface.removeAttribute("tabindex");else surface.setAttribute("tabindex",oldTab);
      renderer.dispose();
    },
  };
}
