/** One durable batch per ordinary-object gesture. Latest unsent absolute
 * pointer target is coalesced; committed operations are never rewritten.
 * Explicit isolated capability only; no separate socket or visual overlay. */
import type {StrokeChange} from "./inkVNextSelection";
import type {ConfirmedInkStore,ConfirmedObjectPose,ConfirmedStroke,InkPoint} from "./inkVNextStore";
import {matchesQueuedInkIntent,type QueuedInkBatch} from "./inkVNextOutbox";
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
export type ObjectMoveBounds=Readonly<{width:number;height:number;locked:boolean}>;
type Bounds=ObjectMoveBounds;
type Flight={ops:readonly Record<string,unknown>[];expected:Map<string,ConfirmedObjectPose>;queued:boolean};
type Gesture={ink:Map<string,ConfirmedStroke>;origin:Map<string,ConfirmedObjectPose>;current:Map<string,ConfirmedObjectPose>;
  target:Map<string,ConfirmedObjectPose>;bounds:Map<string,Bounds>;delta:InkPoint;flight:Flight|null;
  ending:boolean;last:number|null};
type Options={store:ConfirmedInkStore;enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  bounds:(id:string)=>Bounds|undefined;canEdit:()=>boolean;newId:()=>string;
  clock:{set:(fn:()=>void,ms:number)=>number;clear:(id:number)=>void;now?:()=>number};
  onError:(error:unknown)=>void;onChange:()=>void;
  canMoveInk?:(s:ConfirmedStroke)=>boolean;
  onCompleted?:(before:ReadonlyMap<string,ConfirmedObjectPose>,after:ReadonlyMap<string,ConfirmedObjectPose>,ink:StrokeChange[])=>void};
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
  function pose(id:string){
    const object=store.getObjectPose(id);
    if(object)return object;
    const s=store.get(id);
    if(s?.finished&&options.canMoveInk?.(s))return {id,generation:s.generation,x:s.translation[0],y:s.translation[1]};
  }
  function valid(p:ConfirmedObjectPose,ink:Map<string,ConfirmedStroke>,b?:Bounds){
    return ink.has(p.id)?Math.abs(p.x)<=3*LIMIT&&Math.abs(p.y)<=3*LIMIT:!!b&&validObjectMovePosition(p,b);
  }
  function changed(keys:ReadonlySet<string>,snapshot:boolean){
    const g=active;if(!g||blocked||disposed)return;
    for(const [id,previous] of g.current){
      if(!snapshot&&!keys.has(id))continue;
      const actual=pose(id);
      if(!same(actual,previous)&&!same(actual,g.flight?.expected.get(id))){
        stop("object_move_conflict");return;
      }
    }
  }
  const unsubscribe=store.subscribeObjectPoses(changed);
  const unsubscribeInk=store.subscribeChanges((keys,snapshot)=>{if(active?.ink.size)changed(keys,snapshot)});
  function begin(ids:readonly string[]){
    if(disposed||blocked||active||!store.objectMotion()||!store.hasSnapshot()||!options.canEdit()||
      !ids.length||ids.length>32||new Set(ids).size!==ids.length)throw Error("object_move_unavailable");
    const ink=new Map<string,ConfirmedStroke>();
    const origin=new Map<string,ConfirmedObjectPose>(),bounds=new Map<string,Bounds>();
    for(const id of ids){
      const p=pose(id),b=options.bounds(id),s=store.get(id);
      if(s)ink.set(id,s);
      if(!p||!valid(p,ink,b)||p.generation>=Number.MAX_SAFE_INTEGER)throw Error("object_move_target_unavailable");
      origin.set(id,p);if(b)bounds.set(id,b);
    }
    if(ink.size===ids.length)throw Error("object_move_target_unavailable");
    active={ink,origin,current:new Map(origin),target:new Map(origin),bounds,delta:[0,0],flight:null,ending:false,last:null};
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
      if(!valid(target,g.ink,g.bounds.get(id)))throw Error("object_move_out_of_bounds");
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
        if(!same(pose(id),p)||!options.canEdit()||!valid(t,g.ink,b)||
          p.generation>=Number.MAX_SAFE_INTEGER)throw Error("object_move_conflict");
        if(t.x===p.x&&t.y===p.y)continue;
        const op_id=options.newId();if(!IDENT.test(op_id)||seen.has(op_id))throw Error("object_move_id");
        seen.add(op_id);
        if(g.ink.has(id)){
          const dx=t.x-p.x,dy=t.y-p.y;
          if(Math.abs(dx)>LIMIT||Math.abs(dy)>LIMIT)throw Error("object_move_out_of_bounds");
          ops.push(Object.freeze({type:"translate",stroke_id:id,op_id,generation:p.generation,dx,dy}));
          const result={...t,x:p.x+dx,y:p.y+dy,generation:p.generation+1};
          expected.set(id,result);
          g.target.set(id,result);
          continue;
        }
        ops.push(Object.freeze({type:"object_translate",object_id:id,op_id,generation:p.generation,x:t.x,y:t.y}));
        expected.set(id,Object.freeze({...t,generation:p.generation+1}));
      }
      if(!ops.length){
        if(g.ending){
          const before=new Map(g.origin),after=new Map(g.current);
          const changes:StrokeChange[]=[];
          for(const [id,stroke] of g.ink){
            before.delete(id);after.delete(id);
            changes.push({id,before:stroke,after:store.get(id)});
          }
          options.onCompleted?.(before,after,changes);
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
      const actual=pose(id);
      if(!actual||!same(actual,f.expected.get(id)??p)){stop("object_move_conflict");return}
      next.set(id,actual);
    }
    g.current=next;g.flight=null;
    if(g.ending)void flush(g);else schedule(g);
    options.onChange();
  }
  return {begin,update,finish,appliedBatch,isBusy:()=>!!active,
    hasLockedTarget:(locked:(id:string)=>boolean)=>!!active&&[...active.ink.keys()].some(locked),
    getProjected:(id:string)=>active?.ink.has(id)?undefined:active?.target.get(id),
    getProjectedInk(id:string):ConfirmedStroke|undefined{
      const p=active?.target.get(id),s=active?.ink.get(id);
      if(p&&s)return {...s,translation:[p.x,p.y]};
    },
    subscribeChanges:(fn:Changes)=>{listeners.add(fn);return()=>listeners.delete(fn)},
    onBlocked(_reason:string){if(!blocked){blocked=true;clear();const g=active;
      if(g){retained={ids:[...g.origin.keys()],delta:g.delta,operations:g.flight?.ops??[],queued:g.flight?.queued??false};active=null;publish(new Set(g.origin.keys()))}}},
    recovery:()=>retained??(active?{ids:[...active.origin.keys()],delta:active.delta,operations:active.flight?.ops??[],queued:active.flight?.queued??false}:null),
    dispose(){disposed=true;clear();unsubscribe();unsubscribeInk();listeners.clear();active=null}};
}
