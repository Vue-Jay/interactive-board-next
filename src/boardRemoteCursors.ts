import type { RemoteCursor } from "./boardBroadcast";
import type { RemoteInkScheduler } from "./boardLiveInk";

const CURSOR_TTL=12_000;
const FRAME_FALLBACK=50;
const browserScheduler:RemoteInkScheduler={
  now:()=>Date.now(),requestFrame:callback=>requestAnimationFrame(callback),
  cancelFrame:id=>cancelAnimationFrame(id),
  setTimer:(callback,delay)=>window.setTimeout(callback,delay),clearTimer:id=>window.clearTimeout(id),
};

/** Cursor movement is ephemeral, independent of the document and its React
 * render. Keep only the last position per participant in a frame and expire
 * by local receipt time, independent of clock skew between participants. */
export function createRemoteCursorStore(scheduler:RemoteInkScheduler=browserScheduler){
  type VisibleCursor=RemoteCursor & {drawing?:boolean};
  let snapshot:ReadonlyMap<string,VisibleCursor>=new Map();
  // A slow presence response must not drag the pointer back along a live
  // stroke. Tips alone never create presence or extend a presence lease.
  const tips=new Map<string,{id:string;x:number;y:number;at:number}>();
  const direct=new Map<string,number>();
  const pending=new Map<string,VisibleCursor>();
  const deadlines=new Map<string,number>();
  const subscribers=new Set<()=>void>();
  let frame:number|undefined,fallback:number|undefined,expiry:number|undefined;
  const publish=()=>{for(const subscriber of subscribers)subscriber()};
  const cancelFrame=()=>{
    if(frame!==undefined)scheduler.cancelFrame(frame);
    if(fallback!==undefined)scheduler.clearTimer(fallback);
    frame=fallback=undefined;
  };
  const flush=()=>{
    cancelFrame();
    if(!pending.size)return;
    const next=new Map(snapshot);
    for(const [id,cursor] of pending){
      const tip=tips.get(id);
      next.set(id,scheduler.now()-(direct.get(id)??-Infinity)>=120&&tip&&scheduler.now()-tip.at<600?
        {...cursor,x:tip.x,y:tip.y,drawing:true}:cursor);
    }
    pending.clear();snapshot=next;publish();
  };
  const remove=(ids:Iterable<string>)=>{
    let next:Map<string,VisibleCursor>|undefined;
    for(const id of ids){
      pending.delete(id);direct.delete(id);deadlines.delete(id);tips.delete(id);
      if(snapshot.has(id)){next??=new Map(snapshot);next.delete(id)}
    }
    if(!pending.size)cancelFrame();
    if(!deadlines.size&&expiry!==undefined){scheduler.clearTimer(expiry);expiry=undefined}
    if(next){snapshot=next;publish()}
  };
  const scheduleExpiry=()=>{
    if(expiry!==undefined||!deadlines.size)return;
    let earliest=Infinity;
    for(const value of deadlines.values())earliest=Math.min(earliest,value);
    expiry=scheduler.setTimer(()=>{
      expiry=undefined;
      const now=scheduler.now();
      remove([...deadlines].filter(([,deadline])=>deadline<=now).map(([id])=>id));
      scheduleExpiry();
    },Math.max(0,earliest-scheduler.now()));
  };
  return {
    getSnapshot:()=>snapshot,
    getCount:()=>snapshot.size,
    subscribe:(subscriber:()=>void)=>{
      subscribers.add(subscriber);return()=>{subscribers.delete(subscriber)};
    },
    followInk:(user:string,id:string,x:number,y:number)=>{
      tips.set(user,{id,x,y,at:scheduler.now()});
      if(scheduler.now()-(direct.get(user)??-Infinity)<120)return;
      const cursor=pending.get(user)??snapshot.get(user);
      if(!cursor)return;
      pending.set(user,cursor);flush();
    },
    endInk:(user:string,id:string)=>{
      if(tips.get(user)?.id!==id)return;
      tips.delete(user);
      const old=snapshot.get(user);
      if(old?.drawing&&!pending.has(user)){
        pending.set(user,{...old,drawing:false});flush();
      }
    },
    pushDirect:(cursor:RemoteCursor)=>{
      const now=scheduler.now();
      deadlines.set(cursor.userId,now+CURSOR_TTL);scheduleExpiry();
      direct.set(cursor.userId,now);
      pending.set(cursor.userId,{...cursor,drawing:true});flush();
    },
    push:(cursor:RemoteCursor,committed=false)=>{
      if(scheduler.now()-(direct.get(cursor.userId)??-Infinity)<120)return;
      const old=pending.get(cursor.userId)??snapshot.get(cursor.userId);
      if(old&&old.updatedAt>cursor.updatedAt)return;
      deadlines.set(cursor.userId,scheduler.now()+CURSOR_TTL);scheduleExpiry();
      if(old&&!old.drawing&&old.x===cursor.x&&old.y===cursor.y&&old.name===cursor.name&&old.role===cursor.role)return;
      pending.set(cursor.userId,cursor);
      // The ink and its cursor belong to the same committed visual frame.
      // Hover presence still uses the usual animation-frame coalescing.
      if(committed){flush();return;}
      if(frame===undefined){
        frame=scheduler.requestFrame(flush);fallback=scheduler.setTimer(flush,FRAME_FALLBACK);
      }
    },
    retainOnline:(online:ReadonlySet<string>)=>remove([...deadlines.keys()].filter(id=>!online.has(id))),
    reset:()=>{
      cancelFrame();if(expiry!==undefined)scheduler.clearTimer(expiry);expiry=undefined;
      direct.clear();pending.clear();deadlines.clear();tips.clear();
      if(snapshot.size){snapshot=new Map();publish()}
    },
  };
}
export type RemoteCursorStore=ReturnType<typeof createRemoteCursorStore>;
