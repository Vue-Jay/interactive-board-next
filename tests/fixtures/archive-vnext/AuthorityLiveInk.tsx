import {memo,useLayoutEffect,useRef,useSyncExternalStore} from "react";
import type {ConfirmedStroke,InkChunk,InkPoint} from "./inkVNextStore";
import {createInkPlayback} from "./boardLiveInkFrame";
import type {RemoteCursorStore} from "../../../src/boardRemoteCursors";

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
    const playback=createInkPlayback(append);
    // Keep the fractional endpoint separate from the durable polyline.
    const tip=document.createElementNS("http://www.w3.org/2000/svg","polyline");
    function hideTip(){if(tip.parentNode)tip.remove()}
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
      peer=undefined;playback.reset();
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
      if(stroke.tail===tail&&!playback.busy())return;
      hideTip();
      const now=performance.now();
      if(stroke.tail!==tail){
        const pending:InkChunk[]=[];
        let chunk:InkChunk|null=stroke.tail;
        while(chunk&&chunk!==tail){pending.push(chunk);chunk=chunk.previous}
        if(chunk!==tail)clear();
        if(!tail){
          group.setAttribute("stroke",stroke.color);
          group.setAttribute("stroke-width",String(stroke.weight));
          group.setAttribute("opacity",stroke.kind==="marker"?"0.32":"1");
          peer=stroke.author&&stroke.author!==author?stroke.author:undefined;
        }
        const points:InkPoint[]=[];
        for(let i=pending.length-1;i>=0;i--)for(const p of pending[i].points)points.push(p);
        playback.feed(points,now,!!peer&&!!tail&&!stroke.finished);
        tail=stroke.tail;
      }
      const next=playback.sample(now,stroke.finished);
      if(next&&last){
        tip.points.clear();addPoint(tip,last);addPoint(tip,next);
        group.appendChild(tip);
      }
      const visible=next??last;
      if(visible&&peer)cursors.followInk(peer,id,visible[0],visible[1]);
      if(playback.busy())raf=requestAnimationFrame(paint);
    }
    const stop=source.subscribeChanges((keys,snapshot)=>{
      if(snapshot){if(raf)cancelAnimationFrame(raf);clear();paint()}
      else if(keys.has(id)){
        if(source.get(id)?.finished){
          if(raf)cancelAnimationFrame(raf);
          paint();
        }else if(!raf){
          // A peer update has already been batched by the wire. Advance
          // its tip now, without an extra frame in front of interpolation.
          // Keep the frame gate for local pointer bursts and queued tips.
          if(peer)paint();
          else raf=requestAnimationFrame(paint);
        }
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
