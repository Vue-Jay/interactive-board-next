import {useLayoutEffect,useRef,useState,type RefObject,type PointerEvent,type KeyboardEvent} from "react";
export type AiPanelMetrics={width:number;height:number;visualLeft:number;visualTop:number;visualWidth:number;visualHeight:number;workspaceTop:number;workspaceBottom:number;coarse:boolean};
export type AiPanelLayout={mode:"side"|"bottom";left:number;top:number;width:number;height:number;reserveRight:number;reserveBottom:number;size:number;minSize:number;maxSize:number};
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v));
const finite=(v:number,fallback:number)=>Number.isFinite(v)?v:fallback;
export function boardAiPanelLayout(input:AiPanelMetrics,collapsed:boolean,preferredWidth=350,preferredHeight=280):AiPanelLayout{
 const w=Math.max(1,finite(input.width,1)),h=Math.max(1,finite(input.height,1));
 const l=clamp(finite(input.visualLeft,0),0,w-1),t=clamp(finite(input.visualTop,0),0,h-1),r=clamp(l+Math.max(1,finite(input.visualWidth,w)),l+1,w),b=clamp(t+Math.max(1,finite(input.visualHeight,h)),t+1,h);
 const availableWidth=r-l,mobile=input.coarse||availableWidth<960,side=(!mobile&&availableWidth>=960)||(availableWidth>=640&&(b-t)/availableWidth<.82);
 const wsTop=clamp(finite(input.workspaceTop,48),0,h),wsBottom=clamp(finite(input.workspaceBottom,h),wsTop,h);
 // The bottom drawer and mobile controls share a vertical corridor. A side
 // dock reserves a separate horizontal canvas, so reclaim its safe height
 // for scrolling the full preview without hiding the confirmation controls.
 const keyboard=h-b>70,navGap=mobile&&!keyboard&&!side?64:4;
 const topLimit=Math.min(Math.max(t,wsTop),b-1),bottom=Math.max(topLimit+1,Math.min(wsBottom,b)-Math.min(navGap,Math.max(0,b-topLimit-80)));
 const availableHeight=Math.max(1,bottom-topLimit);
 if(side){
  const maxSize=Math.max(1,Math.floor(Math.min(520,availableWidth*.47,availableWidth-300))),minSize=Math.min(mobile?252:280,maxSize);
  const size=clamp(finite(preferredWidth,350),minSize,maxSize),width=collapsed?Math.min(50,availableWidth):size;
  const left=r-width,top=topLimit,height=collapsed?Math.min(50,availableHeight):availableHeight;
  return {mode:"side",left,top,width,height,reserveRight:Math.max(0,w-left),reserveBottom:0,size,minSize,maxSize};
 }
 const maxSize=Math.max(1,Math.floor(Math.min(420,availableHeight<220&&keyboard?availableHeight:Math.min(availableHeight*.65,availableHeight-72)))),minSize=Math.min(170,maxSize);
 const size=clamp(finite(preferredHeight,280),minSize,maxSize),height=collapsed?Math.min(50,availableHeight):size;
 const width=collapsed?Math.min(180,availableWidth):availableWidth,left=r-width,top=bottom-height;
 return {mode:"bottom",left,top,width,height,reserveRight:0,reserveBottom:collapsed?0:Math.max(0,wsBottom-top),size,minSize,maxSize};
}
const WIDTH_KEY="lektrus.ai-dock-width.v1",HEIGHT_KEY="lektrus.ai-dock-height.v1";
function preference(key:string,fallback:number){try{const raw=localStorage.getItem(key);return raw===null?fallback:finite(Number(raw),fallback);}catch{return fallback;}}
function save(key:string,value:number){try{localStorage.setItem(key,String(Math.round(value)));}catch{/* local preference only */}}
function metrics(workspace:HTMLElement|null):AiPanelMetrics{
 const v=window.visualViewport,r=workspace?.getBoundingClientRect();return {width:window.innerWidth,height:window.innerHeight,visualLeft:v?.offsetLeft??0,visualTop:v?.offsetTop??0,visualWidth:v?.width??window.innerWidth,visualHeight:v?.height??window.innerHeight,workspaceTop:r?.top??48,workspaceBottom:r?.bottom??window.innerHeight,coarse:window.matchMedia("(pointer: coarse)").matches};
}
export function useBoardAiPanelLayout(open:boolean,collapsed:boolean,workspace:RefObject<HTMLElement|null>){
 const [width,setWidth]=useState(()=>preference(WIDTH_KEY,350)),[height,setHeight]=useState(()=>preference(HEIGHT_KEY,280));
 const [layout,setLayout]=useState(()=>boardAiPanelLayout(metrics(null),collapsed,width,height));
 const drag=useRef<{pointer:number;axis:"side"|"bottom";origin:number;size:number}|null>(null),resizeFrame=useRef(0);
 useLayoutEffect(()=>{if(!open)return;const timer=setTimeout(()=>{save(WIDTH_KEY,width);save(HEIGHT_KEY,height);},180);return()=>clearTimeout(timer);},[open,width,height]);
 useLayoutEffect(()=>{
  if(!open)return;
  let frame=0;const media=window.matchMedia("(pointer: coarse)");
  const update=()=>{const next=boardAiPanelLayout(metrics(workspace.current),collapsed,width,height);setLayout(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);};
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(update);};
  const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(schedule):null;if(workspace.current)observer?.observe(workspace.current);
  window.addEventListener("resize",schedule);window.visualViewport?.addEventListener("resize",schedule);window.visualViewport?.addEventListener("scroll",schedule);media.addEventListener?.("change",schedule);update();
  return()=>{cancelAnimationFrame(frame);observer?.disconnect();window.removeEventListener("resize",schedule);window.visualViewport?.removeEventListener("resize",schedule);window.visualViewport?.removeEventListener("scroll",schedule);media.removeEventListener?.("change",schedule);};
 },[open,collapsed,width,height,workspace]);
 useLayoutEffect(()=>{drag.current=null;cancelAnimationFrame(resizeFrame.current);return()=>cancelAnimationFrame(resizeFrame.current);},[open,collapsed,layout.mode]);
 const setSize=(size:number,axis=layout.mode)=>{const bounded=Math.round(clamp(size,layout.minSize,layout.maxSize));if(axis==="side")setWidth(bounded);else setHeight(bounded);};
 const onPointerDown=(e:PointerEvent<HTMLDivElement>)=>{if(collapsed||e.button!==0)return;e.preventDefault();e.stopPropagation();e.currentTarget.focus({preventScroll:true});drag.current={pointer:e.pointerId,axis:layout.mode,origin:layout.mode==="side"?e.clientX:e.clientY,size:layout.size};try{e.currentTarget.setPointerCapture(e.pointerId);}catch{/* stale pointer */}};
 const onPointerMove=(e:PointerEvent<HTMLDivElement>)=>{const d=drag.current;if(!d||d.pointer!==e.pointerId||d.axis!==layout.mode)return;e.preventDefault();e.stopPropagation();const next=d.size+d.origin-(d.axis==="side"?e.clientX:e.clientY);cancelAnimationFrame(resizeFrame.current);resizeFrame.current=requestAnimationFrame(()=>setSize(next,d.axis));};
 const onPointerEnd=(e:PointerEvent<HTMLDivElement>)=>{if(drag.current?.pointer===e.pointerId)drag.current=null;};
 const onKeyDown=(e:KeyboardEvent<HTMLDivElement>)=>{const plus=layout.mode==="side"?"ArrowLeft":"ArrowUp",minus=layout.mode==="side"?"ArrowRight":"ArrowDown";if(![plus,minus,"Home","End"].includes(e.key))return;e.preventDefault();e.stopPropagation();setSize(e.key==="Home"?layout.minSize:e.key==="End"?layout.maxSize:layout.size+(e.key===plus?24:-24));};
 return {layout,resize:{onPointerDown,onPointerMove,onPointerUp:onPointerEnd,onPointerCancel:onPointerEnd,onLostPointerCapture:onPointerEnd,onKeyDown}};
}
