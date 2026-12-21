import {useEffect,useRef,useState} from "react";
import {createInkPlayback} from "./boardLiveInkFrame";
import {startBoardPair,type Motion} from "./boardPair";
import type {BoardPresenceUser} from "./boardPresence";
import type {RemoteCursorStore} from "./boardRemoteCursors";
import {selfhostRequest} from "./selfhostApi";

type Camera={x:number;y:number;zoom:number};
type Sample=Motion & {at:number};

// A short pointer trail in participant colour, never a speculative board item.
// Bounded canvas even for a presentation on a 4K monitor.
export function paintTrail(canvas:HTMLCanvasElement,view:Camera,samples:Sample[],color:string,now:number){
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  ctx.clearRect(0,0,256,256);
  const end=samples.at(-1);
  if(!end||!end.mode)return;
  canvas.style.transform=`translate(${view.x+end.x*view.zoom-128}px,${view.y+end.y*view.zoom-128}px)`;
  ctx.strokeStyle=color;ctx.lineCap="round";
  ctx.lineWidth=end.mode===2?7:2;
  for(let i=1;i<samples.length;i++){
    const a=samples[i-1],b=samples[i];
    if(a.stroke!==end.stroke||b.stroke!==end.stroke||a.mode!==end.mode||b.mode!==end.mode)continue;
    ctx.globalAlpha=Math.max(0,1-(now-a.at)/140)*.65;
    ctx.beginPath();
    ctx.moveTo(128+(a.x-end.x)*view.zoom,128+(a.y-end.y)*view.zoom);
    ctx.lineTo(128+(b.x-end.x)*view.zoom,128+(b.y-end.y)*view.zoom);
    ctx.stroke();
  }
}

export function useBoardMotion(board:string,me:string,enabled:boolean,users:BoardPresenceUser[],
  store:RemoteCursorStore,view:Camera,colors:ReadonlyMap<string,string>){
  const [allowed,setAllowed]=useState(false);
  const [online,setOnline]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const camera=useRef(view);
  camera.current=view;
  const pair=useRef<ReturnType<typeof startBoardPair>|undefined>(undefined);
  const stroke=useRef(0);
  const peer=users.length===2&&users.some(u=>u.userId===me)?users.find(u=>u.userId!==me):undefined;
  const id=peer?.userId,name=peer?.name,role=peer?.role,color=id?colors.get(id):undefined;
  useEffect(()=>{
    if(!enabled||!allowed||!id||!role||role==="viewer"||typeof RTCPeerConnection==="undefined"||
      !globalThis.crypto?.randomUUID)return;
    const path="/api/v1/boards/"+encodeURIComponent(board)+"/pair";
    let raf=0;
    const samples:Sample[]=[];
    let current:Motion|undefined;
    const playback=createInkPlayback(([x,y])=>{
      if(!current)return;
      samples.push({...current,x,y,at:performance.now()});
      if(samples.length>128)samples.shift();
    });
    const paint=(now:number)=>{
      raf=0;
      const moving=playback.busy();
      const tip=playback.sample(now);
      while(samples.length&&now-samples[0].at>140)samples.shift();
      const end=samples.at(-1);
      const visible=tip&&current?{...current,x:tip[0],y:tip[1],at:now}:end;
      if(visible&&moving)
        store.pushDirect({userId:id,name:name??"",role,x:visible.x,y:visible.y,updatedAt:Date.now()});
      if(canvas.current)paintTrail(canvas.current,camera.current,
        visible&&tip?[...samples,visible]:samples,color??"#3056c8",now);
      if(samples.length||playback.busy())raf=requestAnimationFrame(paint);
    };
    const link=startBoardPair(me,id,body=>selfhostRequest(path,{method:"POST",body:JSON.stringify(body)},3500),
      point=>{
        if(current?.stroke!==point.stroke||current.mode!==point.mode){
          playback.reset();samples.length=0;
        }
        current={x:point.x,y:point.y,stroke:point.stroke,mode:point.mode};
        const now=performance.now();
        playback.feed(point.points,now,true);
        if(raf)cancelAnimationFrame(raf);
        paint(now);
      },setOnline);
    pair.current=link;
    return ()=>{
      pair.current=undefined;link.stop();cancelAnimationFrame(raf);
      canvas.current?.getContext("2d")?.clearRect(0,0,256,256);
    };
  },[enabled,allowed,id,role,name,color,board,me,store]);
  return {canvas,allowed,setAllowed,online,begin:()=>{stroke.current++},
    send:(p:{x:number;y:number},mode=0)=>pair.current?.send({x:p.x,y:p.y,stroke:stroke.current,mode})??false};
}
