/** One durable batch per ordinary-object gesture. Latest unsent absolute
 * pointer target is coalesced; committed operations are never rewritten.
 * Explicit isolated capability only; no separate socket or visual overlay. */
import type {ConfirmedInkStore,ConfirmedObjectPose,InkPoint} from "./inkVNextStore";
import {matchesQueuedInkIntent,type QueuedInkBatch} from "./inkVNextOutbox";
import {BoardMotionInterruption} from "./inkVNextMotionNotice";
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
export type ObjectMoveBounds=Readonly<{width:number;height:number;locked:boolean}>;
type Bounds=ObjectMoveBounds;
type Flight={ops:readonly Record<string,unknown>[];expected:Map<string,ConfirmedObjectPose>;queued:boolean};
type Gesture={origin:Map<string,ConfirmedObjectPose>;current:Map<string,ConfirmedObjectPose>;
  target:Map<string,ConfirmedObjectPose>;bounds:Map<string,Bounds>;delta:InkPoint;flight:Flight|null;
  ending:boolean;last:number|null};
type Options={store:ConfirmedInkStore;enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  bounds:(id:string)=>Bounds|undefined;canEdit:()=>boolean;newId:()=>string;
  clock:{set:(fn:()=>void,ms:number)=>number;clear:(id:number)=>void;now?:()=>number};
  onError:(error:unknown)=>void;onInterrupted?:(error:BoardMotionInterruption)=>void;onChange:()=>void;
  onCompleted?:(before:ReadonlyMap<string,ConfirmedObjectPose>,after:ReadonlyMap<string,ConfirmedObjectPose>)=>void};
const LIMIT=10000000,INTERVAL=40,IDENT=/^[A-Za-z0-9_-]{1,128}$/;
function same(a:ConfirmedObjectPose|undefined,b:ConfirmedObjectPose|undefined){
  return !!a&&!!b&&a.id===b.id&&a.generation===b.generation&&a.x===b.x&&a.y===b.y;
}
export function validObjectMovePosition(p:ConfirmedObjectPose,b:Bounds){
  const radius=(b.width+b.height)/2;
  return !b.locked&&p.body?.locked!==true&&Number.isFinite(b.width)&&Number.isFinite(b.height)&&b.width>0&&b.height>0&&
    Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.abs(p.x+b.width/2)+radius<=LIMIT&&Math.abs(p.y+b.height/2)+radius<=LIMIT;
}
export function createStreamingObjectMove(options:Options){
  const {store,clock}=options;
  const now=clock.now??(()=>globalThis.performance?.now()??Date.now());
  const listeners=new Set<Changes>();
  let active:Gesture|null=null,timer:number|undefined,disposed=false,blocked=false;
  let retained:{ids:string[];delta:InkPoint;operations:readonly Record<string,unknown>[];queued:boolean}|null=null;
  function clear(){if(timer!==undefined){clock.clear(timer);timer=undefined}}
  function publish(keys:ReadonlySet<string>,snapshot=false){
    for(const cb of [...listeners])try{cb(keys,snapshot)}catch(error){options.onError(error)}
    options.onChange();
  }
  function stop(reason:string){
    clear();const g=active;
    if(g){retained={ids:[...g.origin.keys()],delta:g.delta,operations:g.flight?.ops??[],queued:g.flight?.queued??false};active=null;
      publish(new Set(g.origin.keys()))}
    if(!blocked){blocked=true;options.onError(Error(reason))}
  }
  const unsubscribe=store.subscribeObjectPoses((keys,snapshot)=>{
    const g=active;if(!g||blocked||disposed)return;
    for(const [id,previous] of g.current){
      if(!snapshot&&!keys.has(id))continue;
      const actual=store.getObjectPose(id);
      if(!same(actual,previous)&&!same(actual,g.flight?.expected.get(id))){
        if(g.flight||!options.onInterrupted)stop("object_move_conflict");
        else{
          clear();active=null;
          publish(new Set(g.origin.keys()));
          options.onInterrupted(new BoardMotionInterruption(g.last!==null));
        }
        return;
      }
    }
  });
  function begin(ids:readonly string[]){
    if(disposed||blocked||active||!store.objectMotion()||!store.hasSnapshot()||!options.canEdit()||
      !ids.length||ids.length>32||new Set(ids).size!==ids.length)throw Error("object_move_unavailable");
    const origin=new Map<string,ConfirmedObjectPose>(),bounds=new Map<string,Bounds>();
    for(const id of ids){
      const p=store.getObjectPose(id),b=options.bounds(id);
      if(!p||!b||!validObjectMovePosition(p,b)||p.generation>=Number.MAX_SAFE_INTEGER)throw Error("object_move_target_unavailable");
      origin.set(id,p);bounds.set(id,b);
    }
    active={origin,current:new Map(origin),target:new Map(origin),bounds,delta:[0,0],flight:null,ending:false,last:null};
  }
  function schedule(g:Gesture){
    if(active!==g||disposed||blocked||g.flight||timer!==undefined)return;
    if(![...g.current].some(([id,p])=>{const t=g.target.get(id)!;return p.x!==t.x||p.y!==t.y}))return;
    const delay=Math.max(0,INTERVAL-(g.last===null?0:Math.max(0,now()-g.last)));
    if(!delay){void flush(g);return}
    timer=clock.set(()=>{timer=undefined;void flush(g)},delay);
  }
  function update(dx:number,dy:number){
    const g=active;
    if(!g||g.ending||blocked||disposed)throw Error("object_move_not_active");
    if(!Number.isFinite(dx)||!Number.isFinite(dy))throw Error("invalid_object_move");
    const next=new Map<string,ConfirmedObjectPose>();
    for(const [id,p] of g.origin){
      const target=Object.freeze({...g.current.get(id)!,x:p.x+dx,y:p.y+dy});
      if(!validObjectMovePosition(target,g.bounds.get(id)!))throw Error("object_move_out_of_bounds");
      next.set(id,target);
    }
    g.delta=[dx,dy];g.target=next;publish(new Set(next.keys()));schedule(g);
  }
  async function flush(g:Gesture){
    if(active!==g||blocked||disposed||g.flight)return;
    clear();
    try{
      const ops:Record<string,unknown>[]=[],expected=new Map<string,ConfirmedObjectPose>(),seen=new Set<string>();
      for(const [id,p] of g.current){
        const t=g.target.get(id)!,b=options.bounds(id);
        if(!same(store.getObjectPose(id),p)||!options.canEdit()||!b||!validObjectMovePosition(t,b)||
          p.generation>=Number.MAX_SAFE_INTEGER)throw Error("object_move_conflict");
        if(t.x===p.x&&t.y===p.y)continue;
        const op_id=options.newId();if(!IDENT.test(op_id)||seen.has(op_id))throw Error("object_move_id");
        seen.add(op_id);
        ops.push(Object.freeze({type:"object_translate",object_id:id,op_id,generation:p.generation,x:t.x,y:t.y}));
        expected.set(id,Object.freeze({...t,generation:p.generation+1}));
      }
      if(!ops.length){
        if(g.ending){
          options.onCompleted?.(new Map(g.origin),new Map(g.current));
          active=null;publish(new Set(g.origin.keys()));
        }
        return;
      }
      const flight:Flight={ops:Object.freeze(ops),expected,queued:false};
      g.flight=flight;g.last=now();await options.enqueue(flight.ops);flight.queued=true;
    }catch(error){if(active===g&&!disposed)stop(String(error))}
  }
  function finish(){
    const g=active;if(!g||g.ending||blocked||disposed)throw Error("object_move_not_active");
    g.ending=true;clear();if(!g.flight)void flush(g);
  }
  function appliedBatch(batch:QueuedInkBatch){
    const g=active,f=g?.flight;if(!g||!f)return;
    if(!matchesQueuedInkIntent(batch,f.ops))return;
    const next=new Map<string,ConfirmedObjectPose>();
    for(const [id,p] of g.current){
      const actual=store.getObjectPose(id);
      if(!actual||!same(actual,f.expected.get(id)??p)){stop("object_move_conflict");return}
      next.set(id,actual);
    }
    g.current=next;g.flight=null;
    if(g.ending)void flush(g);else schedule(g);
    options.onChange();
  }
  return {begin,update,finish,appliedBatch,isBusy:()=>!!active,
    getProjected:(id:string)=>active?.target.get(id),
    subscribeChanges:(fn:Changes)=>{listeners.add(fn);return()=>listeners.delete(fn)},
    onBlocked(_reason:string){if(!blocked){blocked=true;clear();const g=active;
      if(g){retained={ids:[...g.origin.keys()],delta:g.delta,operations:g.flight?.ops??[],queued:g.flight?.queued??false};active=null;publish(new Set(g.origin.keys()))}}},
    recovery:()=>retained??(active?{ids:[...active.origin.keys()],delta:active.delta,operations:active.flight?.ops??[],queued:active.flight?.queued??false}:null),
    dispose(){disposed=true;clear();unsubscribe();listeners.clear();active=null}};
}
