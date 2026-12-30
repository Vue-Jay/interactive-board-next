/**
 * Streaming translation of a confirmed selection. On delayed FIFO links
 * allow one generation-checked successor to a durable group. Coalesce newer
 * pointer targets until ACK + applied watermark. No peer overlay and
 * no transient server geometry. Compose above the freehand/gesture view.
 */
import type {ConfirmedInkStore,ConfirmedStroke,InkPoint} from "./inkVNextStore";
import type {QueuedInkBatch} from "./inkVNextOutbox";
import {matchesQueuedInkIntent} from "./inkVNextOutbox";
type View=Pick<ConfirmedInkStore,"get"|"getIds"|"subscribeChanges">;
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
type Clock={set:(fn:()=>void,ms:number)=>number;clear:(id:number)=>void;now?:()=>number};
const defaultClock:Clock={set:(fn,ms)=>window.setTimeout(fn,ms),clear:id=>window.clearTimeout(id)};
const MAX_COORD=10_000_000, MAX_GROUP=32, INTERVAL=40;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
type Flight={
  operations:readonly Record<string,unknown>[];
  expected:Map<string,ConfirmedStroke>;
  queued:boolean;
};
type Gesture={
  origin:Map<string,ConfirmedStroke>;
  current:Map<string,ConfirmedStroke>;
  projected:Map<string,ConfirmedStroke>;
  target:InkPoint;
  lastSentAt:number|null;
  flights:Flight[];
  ending:boolean;
  invalid:boolean;
};
type Options={
  confirmed:ConfirmedInkStore;base:View;
  enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  canEdit:(stroke:ConfirmedStroke)=>boolean;
  // Only a live, serial, stop-on-rejection transport may opt in.
  retirementMs?:()=>number|undefined;
  newId?:()=>string;clock?:Clock;onError?:(error:unknown)=>void;
  onCompleted?:(before:ReadonlyMap<string,ConfirmedStroke>,after:ReadonlyMap<string,ConfirmedStroke>)=>void;
};
function sameEffect(a:ConfirmedStroke|undefined,b:ConfirmedStroke){
  return !!a&&a.id===b.id&&a.generation===b.generation&&a.author===b.author&&
    a.finished===b.finished&&a.kind===b.kind&&a.color===b.color&&a.weight===b.weight&&
    a.count===b.count&&a.tail===b.tail&&a.rotation===b.rotation&&
    a.translation[0]===b.translation[0]&&a.translation[1]===b.translation[1];
}
function moved(s:ConfirmedStroke,x:number,y:number,generation=s.generation):ConfirmedStroke{
  return Object.freeze({...s,generation,translation:Object.freeze([x,y] as [number,number])});
}
export function createStreamingInkMove(options:Options){
  const {base,confirmed}=options;
  const uid=options.newId??(()=>crypto.randomUUID());
  const clock=options.clock??defaultClock;
  const now=clock.now??(()=>globalThis.performance?.now()??Date.now());
  const listeners=new Set<Changes>();
  let active:Gesture|null=null,timer:number|undefined,disposed=false,blocked=false;
  let blockedIntent:{ids:readonly string[];target:InkPoint}|null=null;
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function publish(keys:ReadonlySet<string>,snapshot=false){
    for(const cb of [...listeners])try{cb(keys,snapshot)}catch(error){report(error)}
  }
  function clearTimer(){if(timer!==undefined){clock.clear(timer);timer=undefined}}
  function invalidate(g:Gesture,error?:unknown){
    if(g.invalid)return;
    clearTimer();g.invalid=true;
    if(!g.flights.length&&active===g)active=null;
    publish(new Set(g.origin.keys()));
    if(error)report(error);
  }
  // A single page can contain both translations before either receipt
  // retires. Every member must match the SAME prefix, never a mixture.
  function visiblePrefix(g:Gesture){
    for(let i=g.flights.length;i>=0;i--){
      const expected=i?g.flights[i-1].expected:g.current;
      let matches=true;
      for(const [key,stroke] of expected){
        const live=confirmed.get(key);
        if(base.get(key)!==live||(i?!sameEffect(live,stroke):live!==stroke)){
          matches=false;break;
        }
      }
      if(matches)return i;
    }
    return -1;
  }
  const unsubscribe=base.subscribeChanges((keys,snapshot)=>{
    const g=active;
    if(!g||g.invalid||(!snapshot&&![...keys].some(key=>g.origin.has(key)))){
      publish(keys,snapshot);return;
    }
    // Never rebase an active gesture across a replacement snapshot.
    if(snapshot||visiblePrefix(g)<0){
      clearTimer();g.invalid=true;
      if(!g.flights.length)active=null;
      report(new Error("stream_move_conflict"));
    }
    publish(new Set([...keys,...g.origin.keys()]),snapshot);
  });
  function get(key:string){
    const g=active;
    return g&&!g.invalid&&g.projected.has(key)?g.projected.get(key):base.get(key);
  }
  function begin(ids:readonly string[]){
    if(disposed||blocked||active||!confirmed.hasSnapshot()||!ids.length||
      ids.length>MAX_GROUP||new Set(ids).size!==ids.length)throw new Error("stream_move_unavailable");
    const origin=new Map<string,ConfirmedStroke>();
    for(const key of ids){
      const s=confirmed.get(key);
      if(!s||base.get(key)!==s||!s.finished||!options.canEdit(s)||
        s.generation>=Number.MAX_SAFE_INTEGER)throw new Error("stream_move_target_unavailable");
      origin.set(key,s);
    }
    active={origin,current:new Map(origin),projected:new Map(origin),
      target:[0,0],lastSentAt:null,flights:[],ending:false,invalid:false};
  }
  function cadence(g:Gesture){
    if(!g.flights.length)return INTERVAL;
    if(g.flights.length!==1||!g.flights[0].queued)return;
    const latency=options.retirementMs?.();
    if(latency===undefined||latency<2*INTERVAL)return;
    return Math.max(INTERVAL,Math.ceil(latency/2));
  }
  function schedule(g:Gesture){
    if(disposed||blocked||g.invalid||active!==g||timer!==undefined)return;
    const interval=cadence(g);
    if(interval===undefined)return;
    // A return to the original position still needs a reverse delta if
    // the outgoing group has not yet been echoed.
    const pending=[...(g.flights[0]?.expected??g.current)].some(([key,s])=>{
      const target=g.projected.get(key)!;
      return target.translation[0]!==s.translation[0]||target.translation[1]!==s.translation[1];
    });
    if(!pending)return;
    // Count time spent waiting for storage and network toward the interval.
    const elapsed=g.lastSentAt===null?0:Math.max(0,now()-g.lastSentAt);
    const delay=Math.max(0,interval-elapsed);
    if(delay===0){void flush(g);return}
    timer=clock.set(()=>{timer=undefined;void flush(g)},delay);
  }
  function update(dx:number,dy:number){
    const g=active;
    if(!g||g.invalid||g.ending||blocked||disposed)throw new Error("stream_move_not_active");
    if(![dx,dy].every(v=>Number.isFinite(v)&&Math.abs(v)<=MAX_COORD))
      throw new Error("invalid_stream_move");
    const next=new Map<string,ConfirmedStroke>();
    for(const [key,s] of g.origin){
      const x=s.translation[0]+dx,y=s.translation[1]+dy;
      if(Math.abs(x)>3*MAX_COORD||Math.abs(y)>3*MAX_COORD)throw new Error("stream_move_out_of_bounds");
      next.set(key,moved(g.current.get(key)!,x,y));
    }
    g.target=[dx,dy];g.projected=next;
    publish(new Set(g.origin.keys()));
    schedule(g);
  }
  async function flush(g:Gesture){
    if(disposed||blocked||g.invalid||active!==g||cadence(g)===undefined)return;
    clearTimer();
    try{
      const operations:Record<string,unknown>[]=[];
      if(visiblePrefix(g)<0)throw new Error("stream_move_conflict");
      const from=g.flights[0]?.expected??g.current;
      const expected=new Map(from),ids=new Set<string>();
      for(const [key,previous] of from){
        if(!options.canEdit(confirmed.get(key)!)||
           previous.generation>=Number.MAX_SAFE_INTEGER)throw new Error("stream_move_conflict");
        const target=g.projected.get(key)!;
        const dx=target.translation[0]-previous.translation[0],dy=target.translation[1]-previous.translation[1];
        if(!dx&&!dy)continue;
        if(Math.abs(dx)>MAX_COORD||Math.abs(dy)>MAX_COORD)throw new Error("stream_move_delta_limit");
        const opId=uid();
        if(!IDENT.test(opId)||ids.has(opId))throw new Error("invalid_stream_move_op_id");
        ids.add(opId);
        operations.push(Object.freeze({type:"translate",stroke_id:key,op_id:opId,generation:previous.generation,dx,dy}));
        expected.set(key,moved(previous,previous.translation[0]+dx,previous.translation[1]+dy,previous.generation+1));
      }
      if(!operations.length){
        if(g.ending&&!g.flights.length){
          active=null;
          // All prior batches have durable retirement, and the final target
          // equals the confirmed state. One history entry for the gesture.
          try{options.onCompleted?.(new Map(g.origin),new Map(g.current))}catch(error){report(error)}
          publish(new Set(g.origin.keys()));
        }
        return;
      }
      const flight:Flight={operations:Object.freeze(operations),expected,queued:false};
      g.flights.push(flight);
      g.lastSentAt=now();
      await options.enqueue(flight.operations);
      flight.queued=true;
      if(!g.ending)schedule(g);
    }catch(error){
      // A stale intent or storage failure is not safe to silently retry.
      // Keep any serialized intent accessible, show confirmed geometry.
      blocked=g.flights.length>0;
      invalidate(g,error);
    }
  }
  function finish(){
    const g=active;
    if(!g||g.invalid||g.ending||disposed||blocked)throw new Error("stream_move_not_active");
    g.ending=true;clearTimer();
    // If a group is in flight, its retirement will flush the newest target.
    if(!g.flights.length)void flush(g);
  }
  function appliedBatch(batch:QueuedInkBatch){
    const g=active,flight=g?.flights[0];
    if(!g||!flight||!matchesQueuedInkIntent(batch,flight.operations))return;
    // Retire only the exact FIFO head, even when both effects are visible.
    clearTimer();
    const prefix=visiblePrefix(g);
    g.flights.shift();
    if(g.invalid){if(!g.flights.length)active=null;return}
    if(prefix<1){invalidate(g,new Error("stream_move_conflict"));return}
    // The first echo might already be superseded in the store. Retain its
    // expected state until the successor's own durable receipt arrives.
    g.current=prefix===1?new Map([...g.origin.keys()].map(key=>[key,confirmed.get(key)!])):flight.expected;
    if(g.ending){
      if(!g.flights.length)void flush(g);
    }else schedule(g);
  }
  function cancel(){
    const g=active;
    if(!g)return;
    // Cancel only unsent intent. Already durable motion remains in history.
    invalidate(g);
  }
  function onBlocked(reason:string){
    blocked=true;
    if(active){
      blockedIntent={ids:[...active.origin.keys()],target:[...active.target] as [number,number]};
      invalidate(active,new Error(reason));
    }
  }
  return {
    get,getIds:()=>base.getIds(),
    getProjected:(id:string)=>active&&!active.invalid?active.projected.get(id):undefined,
    subscribeChanges:(fn:Changes)=>{listeners.add(fn);return()=>listeners.delete(fn)},
    begin,update,finish,cancel,appliedBatch,onBlocked,
    isBusy:()=>!!active,isBlocked:()=>blocked,
    hasLockedTarget:(locked:(id:string)=>boolean)=>!!active&&[...active.origin.keys()].some(locked),
    recoveryIntent:()=>blockedIntent,
    recovery:()=>{
      const [first,next]=active?.flights??[];
      return first?{operations:first.operations,queued:first.queued,
        ...(next?{following:{operations:next.operations,queued:next.queued}}:{})}:null;
    },
    dispose(){disposed=true;clearTimer();unsubscribe();listeners.clear();active=null},
  };
}
