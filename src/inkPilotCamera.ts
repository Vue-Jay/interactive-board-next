/** Local-only pilot viewport. Never changes the confirmed store or outbox.
 * Translation is in SVG viewport units; ink points remain in world units.
 */
export type InkPilotView=Readonly<{x:number;y:number;zoom:number}>;
export const HOME_VIEW:InkPilotView=Object.freeze({x:0,y:0,zoom:1});
export function checkedPilotView(view:InkPilotView):InkPilotView{
  if(![view.x,view.y,view.zoom].every(Number.isFinite)||view.zoom<.1||view.zoom>8)
    throw Error("invalid_pilot_camera");
  return Object.freeze({x:view.x,y:view.y,zoom:view.zoom});
}
export function zoomPilotView(view:InkPilotView,anchor:Readonly<{x:number;y:number}>,factor:number):InkPilotView{
  checkedPilotView(view);
  if(![anchor.x,anchor.y,factor].every(Number.isFinite)||factor<=0)throw Error("invalid_pilot_zoom");
  const zoom=Math.max(.1,Math.min(8,view.zoom*factor));
  if(zoom===view.zoom)return view;
  const ratio=zoom/view.zoom;
  return checkedPilotView({x:anchor.x+(view.x-anchor.x)*ratio,y:anchor.y+(view.y-anchor.y)*ratio,zoom});
}
export function panPilotView(view:InkPilotView,dx:number,dy:number):InkPilotView{
  return checkedPilotView({x:view.x+dx,y:view.y+dy,zoom:view.zoom});
}
type CameraPoint=Readonly<{x:number;y:number}>;
/** Preserve the world point at the old centroid, move it to the new one.
 * Rebase when the number of contacts changes; never reuse an old distance.
 */
export function touchPilotView(view:InkPilotView,before:readonly CameraPoint[],after:readonly CameraPoint[]):InkPilotView{
  if(before.length!==after.length||before.length<1||before.length>2||
    ![...before,...after].every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)))
    throw Error("invalid_pilot_touch");
  const center=(p:readonly CameraPoint[])=>p.length===1?p[0]:{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2};
  const distance=(p:readonly CameraPoint[])=>Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);
  const a=center(before),b=center(after);
  // A near-coincident pair pans until a usable distance exists.
  const factor=before.length===2&&distance(before)>=2&&distance(after)>=2?distance(after)/distance(before):1;
  return panPilotView(zoomPilotView(view,a,factor),b.x-a.x,b.y-a.y);
}
export function mountInkPilotCamera(svg:SVGSVGElement,world:SVGGElement,initial:InkPilotView,options:{
  canNavigate:()=>boolean;touchNavigate?:()=>boolean;apply?:(view:InkPilotView)=>void;onError?:(error:unknown)=>void;
}){
  if(!svg.contains(world))throw Error("pilot_camera_world_mismatch");
  const saved=checkedPilotView(initial);
  let view=saved,disposed=false;
  let pan:{id:number;start:{x:number;y:number};view:InkPilotView}|null=null;
  const touches=new Map<number,CameraPoint>();
  const oldTab=svg.getAttribute("tabindex"),oldLabel=svg.getAttribute("aria-description"),oldTouch=svg.style.touchAction;
  const navigating=()=>!!pan||touches.size>0;
  function consume(e:PointerEvent){e.preventDefault();e.stopImmediatePropagation()}
  function release(id:number){try{if(svg.hasPointerCapture(id))svg.releasePointerCapture(id)}catch{/* pointer gone */}}
  const apply=options.apply??(v=>world.setAttribute("transform","translate("+v.x+" "+v.y+") scale("+v.zoom+")"));
  function update(next:InkPilotView){
    apply(next);view=next;
  }
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function local(x:number,y:number){
    const matrix=svg.getScreenCTM();
    if(!matrix)throw Error("pilot_camera_matrix");
    const p=new DOMPoint(x,y).matrixTransform(matrix.inverse());
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y))throw Error("pilot_camera_point");
    return {x:p.x,y:p.y};
  }
  function wheel(e:WheelEvent){
    if(disposed)return;
    e.preventDefault();
    if(navigating()||!options.canNavigate())return;
    try{
      const amount=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?Math.max(1,svg.clientHeight):1);
      const factor=Math.exp(Math.max(-2,Math.min(2,-amount*.002)));
      update(zoomPilotView(view,local(e.clientX,e.clientY),factor));
    }catch(error){report(error)}
  }
  function down(e:PointerEvent){
    if(disposed)return;
    if(e.pointerType==="touch"&&(touches.size>0||options.touchNavigate?.())){
      consume(e);
      if(pan||!options.canNavigate()||touches.has(e.pointerId)||touches.size>=2)return;
      try{
        const point=local(e.clientX,e.clientY);
        svg.setPointerCapture(e.pointerId);
        touches.set(e.pointerId,point);
        svg.focus({preventScroll:true});
      }catch(error){report(error)}
      return;
    }
    if(navigating()){consume(e);return}
    if(e.button!==1)return;
    e.preventDefault();e.stopImmediatePropagation();
    if(!options.canNavigate())return;
    try{
      const start=local(e.clientX,e.clientY);
      svg.setPointerCapture(e.pointerId);
      pan={id:e.pointerId,start,view};
      svg.focus({preventScroll:true});
    }catch(error){report(error)}
  }
  function move(e:PointerEvent){
    if(touches.has(e.pointerId)){
      consume(e);
      try{
        const before=[...touches.values()];
        touches.set(e.pointerId,local(e.clientX,e.clientY));
        if(options.canNavigate())update(touchPilotView(view,before,[...touches.values()]));
      }catch(error){report(error);clearTouches()}
      return;
    }
    if(!pan||pan.id!==e.pointerId)return;
    e.preventDefault();e.stopImmediatePropagation();
    try{
      const point=local(e.clientX,e.clientY);
      update(panPilotView(pan.view,point.x-pan.start.x,point.y-pan.start.y));
    }catch(error){report(error);end()}
  }
  function clearTouches(){
    const ids=[...touches.keys()];touches.clear();
    for(const id of ids)release(id);
  }
  function end(e?:PointerEvent){
    if(e&&touches.delete(e.pointerId)){consume(e);release(e.pointerId);return}
    if(!pan||(e&&pan.id!==e.pointerId))return;
    const id=pan.id;pan=null;
    try{if(svg.hasPointerCapture(id))svg.releasePointerCapture(id)}catch{/* pointer gone */}
  }
  function up(e:PointerEvent){
    if(touches.has(e.pointerId)){
      consume(e);
      try{move(e)}finally{end(e)}
      return;
    }
    if(pan?.id!==e.pointerId)return;
    try{move(e)}finally{end(e)}
  }
  function key(e:KeyboardEvent){
    if(disposed||e.target!==svg||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||navigating()||!options.canNavigate())return;
    if(!["0","Home","+","=","-","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();
    try{
      if(e.key==="0"||e.key==="Home"){update(saved);return}
      if(e.key==="+"||e.key==="="||e.key==="-"){
        const rect=svg.getBoundingClientRect();
        update(zoomPilotView(view,local(rect.left+rect.width/2,rect.top+rect.height/2),e.key==="-"?1/1.2:1.2));return;
      }
      const dx=e.key==="ArrowLeft"?40:e.key==="ArrowRight"?-40:0;
      const dy=e.key==="ArrowUp"?40:e.key==="ArrowDown"?-40:0;
      update(panPilotView(view,dx,dy));
    }catch(error){report(error)}
  }
  function aux(e:MouseEvent){if(e.button===1)e.preventDefault()}
  update(saved);
  if(options.touchNavigate)svg.style.touchAction="none";
  if(oldTab===null)svg.setAttribute("tabindex","0");
  svg.setAttribute("aria-description","Колесо или +/−: масштаб; средняя кнопка или стрелки: перемещение; Home или 0: исходный вид; в режиме руки: один палец перемещает, два масштабируют.");
  svg.addEventListener("wheel",wheel,{passive:false});
  svg.addEventListener("pointerdown",down,true);
  svg.addEventListener("pointermove",move,true);
  svg.addEventListener("pointerup",up,true);
  svg.addEventListener("pointercancel",end,true);
  svg.addEventListener("lostpointercapture",end,true);
  svg.addEventListener("keydown",key);
  svg.addEventListener("auxclick",aux);
  return {getView:()=>view,panning:navigating,dispose(){
    if(disposed)return;
    disposed=true;clearTouches();end();
    svg.removeEventListener("wheel",wheel);
    svg.removeEventListener("pointerdown",down,true);
    svg.removeEventListener("pointermove",move,true);
    svg.removeEventListener("pointerup",up,true);
    svg.removeEventListener("pointercancel",end,true);
    svg.removeEventListener("lostpointercapture",end,true);
    svg.removeEventListener("keydown",key);svg.removeEventListener("auxclick",aux);
    svg.style.touchAction=oldTouch;
    if(oldTab===null)svg.removeAttribute("tabindex");else svg.setAttribute("tabindex",oldTab);
    if(oldLabel===null)svg.removeAttribute("aria-description");else svg.setAttribute("aria-description",oldLabel);
  }};
}
