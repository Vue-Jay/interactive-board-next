import {memo,useLayoutEffect,useRef,useSyncExternalStore} from "react";
import type {ConfirmedStroke,InkChunk,InkPoint} from "./inkVNextStore";
import type {RemoteCursorStore} from "./boardRemoteCursors";

export type LiveInkSource={
  get:(id:string)=>ConfirmedStroke|undefined;
  subscribeChanges:(fn:(ids:ReadonlySet<string>,snapshot:boolean)=>void)=>()=>void;
};

// The order fence has already admitted this ID. While the pen is down,
// append only new immutable chunks in its existing slot. The final canvas
// replaces this SVG in one React commit, including for translucent markers.
export const AuthorityLiveInk=memo(function AuthorityLiveInk({id,source,cursors,author}:{
  id:string;source:LiveInkSource;cursors:RemoteCursorStore;author:string;
}){
  const node=useRef<SVGSVGElement>(null);
  useLayoutEffect(()=>{
    const svg=node.current!;
    const group=svg.querySelector("g")!;
    let tail:InkChunk|null=null,line:SVGPolylineElement|undefined,last:InkPoint|undefined;
    let raf=0,peer:string|undefined;
    let deferred:InkPoint[]=[];
    function append(p:InkPoint){
      if(!line||line.points.numberOfItems>=128){
        line=document.createElementNS("http://www.w3.org/2000/svg","polyline");
        group.appendChild(line);
        if(last)addPoint(line,last);
      }
      addPoint(line,p);
      if(!last)addPoint(line,p); // a round-capped point before the first move
      last=p;
    }
    function addPoint(target:SVGPolylineElement,p:InkPoint){
      const point=svg.createSVGPoint();
      point.x=p[0];point.y=p[1];target.points.appendItem(point);
    }
    function clear(){
      if(peer)cursors.endInk(peer,id);
      peer=undefined;deferred=[];
      tail=null;last=undefined;line=undefined;group.replaceChildren();
    }
    function paint(){
      raf=0;
      const stroke=source.get(id);
      // On finish the parent swaps this layer for the exact final raster.
      // Keep the last frame visible until that commit.
      if(!stroke)return;
      // A finish can share a page with the last append. Deliver the final
      // tip even when React unmounts this slot before its scheduled frame.
      if(stroke.finished&&(stroke.rotation||stroke.translation[0]||stroke.translation[1]))return;
      if(stroke.tail===tail&&!deferred.length)return;
      const pending:InkChunk[]=[];
      let chunk:InkChunk|null=stroke.tail;
      while(chunk&&chunk!==tail){pending.push(chunk);chunk=chunk.previous}
      if(chunk!==tail)clear();
      group.setAttribute("stroke",stroke.color);
      group.setAttribute("stroke-width",String(stroke.weight));
      group.setAttribute("opacity",stroke.kind==="marker"?"0.32":"1");
      peer=stroke.author&&stroke.author!==author?stroke.author:undefined;
      let count=0;
      for(const chunk of pending)count+=chunk.points.length;
      // A packet often spans two or more display frames. Show its first
      // samples immediately and drain the rest on the next frame, even
      // when the network stops. Never extrapolate, resample or delay local ink.
      for(const p of deferred)append(p);
      let immediate=!stroke.finished&&peer&&tail&&count>1?Math.ceil(count/2):count;
      deferred=[];
      for(let i=pending.length-1;i>=0;i--)for(const p of pending[i].points){
        if(immediate>0){append(p);immediate--}else deferred.push(p);
      }
      tail=stroke.tail;
      if(last&&peer)cursors.followInk(peer,id,last[0],last[1]);
      if(deferred.length)raf=requestAnimationFrame(paint);
    }
    const stop=source.subscribeChanges((keys,snapshot)=>{
      if(snapshot){if(raf)cancelAnimationFrame(raf);clear();paint()}
      else if(keys.has(id)){
        if(source.get(id)?.finished){
          if(raf)cancelAnimationFrame(raf);
          paint();
        }else if(!raf)raf=requestAnimationFrame(paint);
      }
    });
    paint();
    return ()=>{stop();if(raf)cancelAnimationFrame(raf);clear()};
  },[id,source,cursors,author]);
  return <svg ref={node} data-live-stroke={id} width="1" height="1" aria-hidden="true"
    style={{position:"absolute",left:0,top:0,overflow:"visible",pointerEvents:"none"}}>
    <g fill="none" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
});

export const AuthorityInkTail=memo(function AuthorityInkTail({tail,source,cursors,author}:{
  tail:NonNullable<ReturnType<typeof import("./boardLiveInkFrame").liveTailFor>>;
  source:LiveInkSource;cursors:RemoteCursorStore;author:string;
}){
  const ids=useSyncExternalStore(tail.subscribe,tail.getSnapshot);
  return <>{ids.map(id=><AuthorityLiveInk key={id} id={id} source={source} cursors={cursors} author={author}/>)}</>;
});
