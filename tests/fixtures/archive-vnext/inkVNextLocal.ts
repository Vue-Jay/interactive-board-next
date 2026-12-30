/**
 * Experimental same-identity local drawing projection. Only brand-new
 * freehand strokes are optimistic; confirmed foreign edits always win.
 * Local drawing is explicitly pending, not a second preview overlay.
 * This module does not mount on the legacy BoardApp.
 */
import {sameMasks,type InkMask} from "../../../src/inkAreaMask";
import type {ConfirmedInkStore,ConfirmedStroke,InkChunk,InkPoint} from "./inkVNextStore";
import type {QueuedInkBatch} from "./inkVNextOutbox";
const LIMIT_POINTS=500_000, LIMIT_LOCAL_STROKES=2048, PACKET=200;
const DRAW_IDLE_MS=8, DRAW_CADENCE_MS=25, DRAW_PRESSURE_MS=64, DRAW_PRESSURE_FLIGHTS=2;
// With a cold connection or slow commits, avoid filling the entire FIFO
// with small appends before the first begin has even been acknowledged.
// The deadline is a fallback. Retirement normally wakes the sender earlier.
const DRAW_FEEDBACK_LIMIT_MS=4*DRAW_PRESSURE_MS;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
type Style={id:string;kind:"pen"|"marker";color:string;weight:number;masks?:readonly InkMask[]};
type Local={
  stroke:ConfirmedStroke;points:InkPoint[];sent:number;finishSent:boolean;
  observed:boolean;verified:number;verifiedTail:InkChunk|null;beginApplied:boolean;
  hidden:boolean;queuedBegin:boolean;
};
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
type Clock={set:(fn:()=>void,ms:number)=>number;clear:(id:number)=>void;now?:()=>number};
const defaultClock:Clock={set:(fn,ms)=>window.setTimeout(fn,ms),clear:id=>window.clearTimeout(id)};
function point(raw:InkPoint):InkPoint{
  if(!Array.isArray(raw)||raw.length!==2||![raw[0],raw[1]].every(v=>Number.isFinite(v)&&Math.abs(v)<=10_000_000))
    throw new Error("invalid_local_point");
  return Object.freeze([raw[0],raw[1]] as [number,number]);
}
function chunk(previous:InkChunk|null,points:readonly InkPoint[]):InkChunk{
  return Object.freeze({previous,points:Object.freeze(points)});
}
type Options={
  store:ConfirmedInkStore;author:string;
  enqueue:(operations:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  canBindDraw?:()=>boolean;
  enqueueDraw?:(drafts:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  newId?:()=>string;clock?:Clock;onError?:(error:unknown)=>void;
  inFlightCount?:()=>number;
  drawInterval?:()=>number|undefined;
  retirementMs?:()=>number|undefined;
  onCompleted?:(stroke:ConfirmedStroke)=>void;
};
export function createLocalInkProjection(options:Options){
  const confirmed=options.store;
  if(!IDENT.test(options.author))throw new Error("invalid_local_author");
  const uid=options.newId??(()=>crypto.randomUUID());
  const clock=options.clock??defaultClock;
  const now=clock.now??(()=>globalThis.performance?.now()??Date.now());
  const locals=new Map<string,Local>(),listeners=new Set<Changes>();
  const dirty=new Set<string>();
  let total=0,timer:number|undefined,flushing:Promise<void>|null=null;
  let lastDispatch=-Infinity,deadline=0;
  let membership:{base:readonly string[];ids:readonly string[]}|undefined;
  let disposed=false,failed=false;
  function notify(keys:Set<string>,snapshot=false){
    for(const fn of [...listeners])try{fn(keys,snapshot)}catch(error){report(error)}
  }
  function report(error:unknown){try{options.onError?.(error)}catch{/* UI cannot mutate state */}}
  function drop(key:string,entry:Local){
    membership=undefined;locals.delete(key);dirty.delete(key);total-=entry.points.length;
  }
  function hide(key:string,entry:Local){
    // Retain original local samples for storage recovery; never paint them
    // above an authoritative delete/cut or overwrite the remote result.
    membership=undefined;entry.hidden=true;
    // Once a peer wins, don't generate further stale operations.
    dirty.delete(key);
  }
  function reconcile(key:string,entry:Local,snapshot:boolean){
    const remote=confirmed.get(key);
    if(!remote){
      if(entry.observed||entry.beginApplied||!snapshot)hide(key,entry);
      return;
    }
    entry.observed=true;
    if(entry.hidden)return;
    const local=entry.stroke;
    if(remote.author!==local.author||remote.generation!==1||remote.kind!==local.kind||
       remote.color!==local.color||remote.weight!==local.weight||!sameMasks(remote.masks,local.masks)||remote.count>local.count){
      hide(key,entry);return;
    }
    // Only check newly confirmed chunks on append. A replacement snapshot
    // has different immutable nodes and must verify the whole prefix once.
    let cursor:InkChunk|null=remote.tail;
    const unseen:InkChunk[]=[];
    while(cursor&&cursor!==entry.verifiedTail){unseen.push(cursor);cursor=cursor.previous}
    let offset=entry.verified;
    if(cursor!==entry.verifiedTail)offset=0;
    for(let i=unseen.length-1;i>=0;i--){
      for(const p of unseen[i].points){
        const q=entry.points[offset++];
        if(!q||p[0]!==q[0]||p[1]!==q[1]){hide(key,entry);return}
      }
    }
    if(offset!==remote.count){hide(key,entry);return}
    entry.verified=offset;entry.verifiedTail=remote.tail;
    if(remote.finished){
      if(remote.count!==local.count||!local.finished){hide(key,entry);return}
      // Keep local immutable geometry until appliedBatch retires finish.
    }
  }
  const unbind=confirmed.subscribeChanges((keys,snapshot)=>{
    const changed=new Set(keys);
    for(const key of keys){
      const entry=locals.get(key);
      if(entry)reconcile(key,entry,snapshot);
    }
    if(snapshot)for(const [key,entry] of locals){
      if(!keys.has(key))reconcile(key,entry,true);
      changed.add(key);
    }
    notify(changed,snapshot);
  });
  function get(key:string){
    const entry=locals.get(key);
    return entry&&!entry.hidden?entry.stroke:confirmed.get(key);
  }
  function getIds(){
    const keys=confirmed.getIds();
    if(!locals.size)return keys;
    // Appending points does not change membership. Retain the array until
    // a local member changes or the confirmed store publishes another list.
    if(membership?.base===keys)return membership.ids;
    const extra:string[]=[];
    for(const [id,entry] of locals)if(!entry.hidden&&!confirmed.get(id))extra.push(id);
    const ids=extra.length?Object.freeze([...keys,...extra]):keys;
    membership={base:keys,ids};
    return ids;
  }
  function arm(delay:number){
    deadline=now()+delay;
    timer=clock.set(()=>{timer=undefined;void drain(false).catch(()=>{})},delay);
  }
  function needsFeedback(entry:Local|undefined,flights:number){
    if(!entry?.queuedBegin||!options.retirementMs)return false;
    // Keep a slot for pen-up even if a previously fast link just stalled.
    // Once begin is confirmed we can pace up to three packets per RTT.
    if(flights>=3)return true;
    const measured=options.retirementMs();
    return !entry.beginApplied&&(measured===undefined||measured>3*DRAW_PRESSURE_MS);
  }
  // A full window or the first two sends can select the conservative
  // delay. Recheck once the transport has retired the entire ACK prefix.
  // Never postpone an existing timer or bypass a still-full window.
  function afterRetirement(){
    if(timer===undefined||!dirty.size||flushing||failed||disposed)return;
    // A previous stroke may retire while this begin is still in flight.
    const key=dirty.values().next().value;
    if(key!==undefined&&needsFeedback(locals.get(key),options.inFlightCount?.()??0))return;
    const interval=options.drawInterval?.();
    if(interval===undefined)return;
    const target=lastDispatch+Math.max(DRAW_CADENCE_MS,interval);
    if(target>=deadline)return;
    clock.clear(timer);
    arm(Math.max(0,target-now()));
  }
  function mark(key:string){
    dirty.add(key);notify(new Set([key]));
    scheduleDispatch(key);
  }
  function scheduleDispatch(key:string){
    if(timer===undefined&&!flushing&&!failed&&!disposed){
      // Anchor dense samples to dispatch time. Two outstanding writes
      // can be normal even on a fast connection. Adapt to their actual
      // retirement time instead of adding 64 ms to every pointer event.
      const entry=locals.get(key),flights=options.inFlightCount?.()??0;
      if(needsFeedback(entry,flights)){
        arm(Math.max(DRAW_IDLE_MS,DRAW_FEEDBACK_LIMIT_MS-(now()-lastDispatch)));
        return;
      }
      // Start pacing at the first outstanding packet on a measured link.
      // Otherwise two 25 ms sends race ahead of the first delayed ACK.
      const paced=entry?.queuedBegin&&flights>0&&options.retirementMs!==undefined;
      const pressured=entry?.queuedBegin&&flights>=DRAW_PRESSURE_FLIGHTS;
      const interval=paced||pressured?options.drawInterval?.():DRAW_CADENCE_MS;
      const delay=interval===undefined?DRAW_PRESSURE_MS:
        Math.max(DRAW_IDLE_MS,Math.max(DRAW_CADENCE_MS,interval)-(now()-lastDispatch));
      arm(Math.min(paced?DRAW_FEEDBACK_LIMIT_MS:DRAW_PRESSURE_MS,delay));
    }
  }
  function validateStart(style:Style){
    if(disposed||failed||!IDENT.test(style.id)||locals.has(style.id)||confirmed.get(style.id)
       ||locals.size>=LIMIT_LOCAL_STROKES||total>=LIMIT_POINTS||
       !["pen","marker"].includes(style.kind)||!/^#[a-fA-F0-9]{6}$/.test(style.color)
       ||!Number.isFinite(style.weight)||style.weight<=0||style.weight>100)throw new Error("local_begin_not_allowed");
  }
  function start(style:Style,raw:InkPoint){
    validateStart(style);
    const p=point(raw);
    const stroke:ConfirmedStroke=Object.freeze({...style,author:options.author,generation:1,
      count:1,finished:false,translation:Object.freeze([0,0] as [number,number]),rotation:0,tail:chunk(null,[p])});
    membership=undefined;
    locals.set(style.id,{stroke,points:[p],sent:0,finishSent:false,observed:false,
      verified:0,verifiedTail:null,beginApplied:false,hidden:false,queuedBegin:false});
    total++;mark(style.id);
  }
  function append(key:string,raw:readonly InkPoint[]){
    const entry=locals.get(key);
    if(!entry||entry.hidden||entry.stroke.finished||disposed||failed)throw new Error("local_append_not_allowed");
    if(!raw.length)return;
    if(raw.length>PACKET||total+raw.length>LIMIT_POINTS)throw new Error("local_point_capacity");
    const p=raw.map(point);
    entry.points.push(...p);total+=p.length;
    entry.stroke=Object.freeze({...entry.stroke,count:entry.points.length,tail:chunk(entry.stroke.tail,p)});
    mark(key);
  }
  function seal(key:string){
    const entry=locals.get(key);
    if(!entry||entry.hidden||entry.stroke.finished||disposed||failed)throw new Error("local_finish_not_allowed");
    entry.stroke=Object.freeze({...entry.stroke,finished:true});
    mark(key);
  }
  function finish(key:string){
    seal(key);
    // Final packet is not left waiting for another pointer event.
    return flush();
  }
  // Preflight the complete paste before creating a single identity. Keep
  // it in one existing FIFO transaction, including all finish operations.
  function insert(strokes:readonly {style:Style;points:readonly InkPoint[]}[]){
    if(locals.size||dirty.size||!strokes.length)throw Error("Дождитесь сохранения предыдущих штрихов.");
    let operations=0;
    const keys=new Set<string>();
    for(const {style,points} of strokes){
      validateStart(style);
      operations+=Math.ceil(points.length/PACKET)+1;
      if(operations>32)throw Error("Скопируйте меньше штрихов за один раз.");
      if(!points.length||keys.has(style.id))throw Error("invalid_pasted_ink");
      keys.add(style.id);
      for(const p of points)point(p);
    }
    for(const {style,points} of strokes){
      start(style,points[0]);
      for(let i=1;i<points.length;i+=PACKET)append(style.id,points.slice(i,i+PACKET));
      seal(style.id);
    }
    return flush();
  }
  function opId(){
    const key=uid();if(!IDENT.test(key))throw new Error("invalid_local_operation_id");return key;
  }
  let drainAll=false;
  function flush(){return drain(true)}
  function drain(force:boolean):Promise<void>{
    if(flushing){
      if(force)drainAll=true;
      return flushing;
    }
    if(disposed||failed)return Promise.reject(new Error("local_flush_blocked"));
    drainAll=force;
    if(timer!==undefined){clock.clear(timer);timer=undefined}
    // One writer, FIFO, immutable batches; up to 32 operations per batch.
    // On IDB failure the in-memory samples are retained and explicitly blocked.
    const run=async()=>{
      while(dirty.size&&!disposed&&!failed){
        // Draw reconciliation uses stroke_id. Only these new operations
        // can defer ID allocation until IDB assigns the queue position.
        const allocate=options.canBindDraw?.()?options.enqueueDraw:undefined;
        const ops:Record<string,unknown>[]=[];
        const advances:{key:string;entry:Local;sent:number;finished:boolean;begin:boolean}[]=[];
        for(const key of dirty){
          const entry=locals.get(key);
          if(!entry||entry.hidden){dirty.delete(key);continue}
          let sent=entry.sent,finished=entry.finishSent,begin=entry.queuedBegin;
          const s=entry.stroke;
          if(!begin&&ops.length<32){
            const p=entry.points.slice(0,PACKET);
            ops.push({type:"begin",...(allocate?{}:{op_id:opId()}),stroke_id:key,generation:1,kind:s.kind,color:s.color,weight:s.weight,...(s.masks?.length?{masks:s.masks}:{}),points:p});
            sent=p.length;begin=true;
          }
          while(sent<entry.points.length&&ops.length<32){
            const p=entry.points.slice(sent,sent+PACKET);
            ops.push({type:"append",...(allocate?{}:{op_id:opId()}),stroke_id:key,generation:1,offset:sent,points:p});
            sent+=p.length;
          }
          if(s.finished&&sent===s.count&&!finished&&ops.length<32){
            ops.push({type:"finish",...(allocate?{}:{op_id:opId()}),stroke_id:key,generation:1,offset:sent});
            finished=true;
          }
          advances.push({key,entry,sent,finished,begin});
          if(ops.length>=32)break;
        }
        if(!ops.length){for(const a of advances)dirty.delete(a.key);break}
        lastDispatch=now();
        await (allocate??options.enqueue)(ops);
        for(const a of advances){
          if(locals.get(a.key)!==a.entry)continue;
          a.entry.sent=a.sent;a.entry.finishSent=a.finished;a.entry.queuedBegin=a.begin;
          if(a.entry.hidden||a.sent===a.entry.stroke.count&&(!a.entry.stroke.finished||a.finished))dirty.delete(a.key);
        }
        // New samples arriving during a strict IDB write must follow the
        // same cadence as other pointer events. Finish, paste and explicit
        // flush still drain immediately, including full 32-operation batches.
        if(!drainAll&&ops.length<32)break;
      }
    };
    flushing=run().catch(error=>{failed=true;report(error);throw error}).finally(()=>{
      flushing=null;
      if(!dirty.size||failed||disposed)return;
      if(drainAll)return flush();
      const first=dirty.values().next().value;
      if(first!==undefined)scheduleDispatch(first);
    });
    return flushing;
  }
  function appliedBatch(batch:QueuedInkBatch){
    // Called only after validated durable ACK + confirmed sequence coverage.
    // If a snapshot omitted a just-created stroke (already erased), do not
    // let the local pending identity resurrect it.
    const operations=JSON.parse(batch.wire).operations as Record<string,unknown>[];
    const changed=new Set<string>();
    for(const op of operations){
      if(typeof op.stroke_id!=="string")continue;
      const key=op.stroke_id,entry=locals.get(key);
      if(!entry)continue;
      if(op.type==="begin")entry.beginApplied=true;
      reconcile(key,entry,true);
      if(op.type==="finish"){
        const live=confirmed.get(key);
        drop(key,entry);
        if(!entry.hidden&&live?.finished&&live.count===entry.stroke.count&&live.generation===1&&live.author===options.author){
          try{options.onCompleted?.(live)}catch(error){report(error)}
        }
      }
      changed.add(key);
    }
    if(changed.size)notify(changed);
    // onAppliedBatch runs just before the transport releases its slot.
    if(timer!==undefined&&options.drawInterval)void Promise.resolve().then(afterRetirement);
  }
  return {
    get,getIds,getPending:(id:string)=>{const entry=locals.get(id);return entry&&!entry.hidden?entry.stroke:undefined},
    subscribeChanges:(cb:Changes)=>{listeners.add(cb);return()=>listeners.delete(cb)},
    start,append,finish,insert,flush,appliedBatch,
    pendingCount:()=>locals.size,
    isBlocked:()=>failed,
    hasLockedTarget:(locked:(id:string)=>boolean)=>[...locals.keys()].some(locked),
    onBlocked(){
      // Retain every in-memory point and any already-started durable write,
      // but never generate another packet after the session is blocked.
      failed=true;if(timer!==undefined){clock.clear(timer);timer=undefined}
    },
    // Preserve unsaved samples for explicit export/recovery on storage error
    // or a conflicting remote edit. No automatic replay of stale geometry.
    recovery:()=>[...locals.values()].map(e=>({stroke:e.stroke,points:e.points.slice(),queued:e.sent,hidden:e.hidden})),
    dispose(){
      disposed=true;unbind();listeners.clear();
      if(timer!==undefined)clock.clear(timer);
    },
  };
}

