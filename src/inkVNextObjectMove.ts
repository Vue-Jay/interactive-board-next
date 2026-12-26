/** Stream atomic translations of objects and ink through the durable outbox.
 * A slow connection can send one successor using the previous batch's
 * expected generations. Further pointer movement coalesces in memory. */
import type {StrokeChange} from "./inkVNextSelection";
import {rawInkPoints,type ConfirmedInkStore,type ConfirmedObjectPose,type ConfirmedStroke,type InkPoint} from "./inkVNextStore";
import {matchesQueuedInkIntent,type QueuedInkBatch} from "./inkVNextOutbox";
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
export type ObjectMoveBounds=Readonly<{width:number;height:number;locked:boolean}>;
type Bounds=ObjectMoveBounds;
type Flight={ops:readonly Record<string,unknown>[];expected:Map<string,ConfirmedObjectPose>;queued:boolean};
type Gesture={ink:Map<string,ConfirmedStroke>;origin:Map<string,ConfirmedObjectPose>;current:Map<string,ConfirmedObjectPose>;
  target:Map<string,ConfirmedObjectPose>;bounds:Map<string,Bounds>;delta:InkPoint;flights:Flight[];
  ending:boolean;last:number|null};
type Options={store:ConfirmedInkStore;enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  bounds:(id:string)=>Bounds|undefined;canEdit:()=>boolean;newId:()=>string;
  clock:{set:(fn:()=>void,ms:number)=>number;clear:(id:number)=>void;now?:()=>number};
  onError:(error:unknown)=>void;onChange:()=>void;
  retirementMs?:()=>number|undefined;
  canMoveInk?:(s:ConfirmedStroke)=>boolean;
  onCompleted?:(before:ReadonlyMap<string,ConfirmedObjectPose>,after:ReadonlyMap<string,ConfirmedObjectPose>,ink:StrokeChange[])=>void};
const LIMIT=10000000,INTERVAL=40,IDENT=/^[A-Za-z0-9_-]{1,128}$/;
function same(a:ConfirmedObjectPose|undefined,b:ConfirmedObjectPose|undefined){
  return !!a&&!!b&&a.id===b.id&&a.generation===b.generation&&a.x===b.x&&a.y===b.y&&a.body===b.body;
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
  let retained:ReturnType<typeof recoveryState>|null=null;
  function recoveryState(g:Gesture){
    const [first,following]=g.flights;
    return {ids:[...g.origin.keys()],delta:g.delta,operations:first?.ops??[],queued:first?.queued??false,
      ...(following?{following:{operations:following.ops,queued:following.queued}}:{})};
  }
  function clear(){if(timer!==undefined){clock.clear(timer);timer=undefined}}
  function publish(keys:ReadonlySet<string>,snapshot=false){
    for(const cb of [...listeners])try{cb(keys,snapshot)}catch(error){options.onError(error)}
    options.onChange();
  }
  function block(){
    if(blocked)return false;
    blocked=true;
    clear();
    const g=active;
    if(g){
      retained=recoveryState(g);
      active=null;
      publish(new Set(g.origin.keys()));
    }
    return true;
  }
  function stop(reason:string){
    if(block())options.onError(Error(reason));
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
  function visiblePrefix(g:Gesture,snapshot=false){
    const actual=new Map<string,ConfirmedObjectPose>();
    for(const id of g.origin.keys()){
      const p=pose(id);
      const originalInk=g.ink.get(id);
      if(!p)return;
      if(originalInk){
        // A translation retains the immutable geometry and style.
        const s=store.get(id);
        if(!s||s.rotation!==originalInk.rotation||s.author!==originalInk.author||s.kind!==originalInk.kind||
           s.color!==originalInk.color||s.weight!==originalInk.weight||s.count!==originalInk.count)return;
        if(s.tail!==originalInk.tail){
          if(!snapshot)return;
          const originalPoints=rawInkPoints(originalInk);
          if(!rawInkPoints(s).every(([x,y],i)=>x===originalPoints[i][0]&&y===originalPoints[i][1]))return;
        }
      }
      actual.set(id,p);
    }
    // Both object poses and ink are installed before either store notification.
    // Accept a complete prefix, including two commits in the same page.
    for(let i=g.flights.length;i>=0;i--){
      const expected=i===0?g.current:g.flights[i-1].expected;
      const matches=[...actual].every(([id,p])=>{
        const prior=expected.get(id);
        if(!snapshot||p.body===prior?.body)return same(p,prior);
        return same({...p,body:prior?.body},prior)&&JSON.stringify(p.body)===JSON.stringify(prior?.body);
      });
      if(matches)return {count:i,actual};
    }
  }
  function changed(keys:ReadonlySet<string>,snapshot:boolean){
    const g=active;
    if(!g||blocked||disposed)return;
    if(!snapshot&&![...keys].some(id=>g.origin.has(id)))return;
    const prefix=visiblePrefix(g,snapshot);
    if(!prefix){stop("object_move_conflict");return}
    if(!snapshot)return;
    // A replacement snapshot rebuilds the objects and point chunks. Keep
    // the original history coordinates, but adopt equivalent new references.
    for(const [id,p] of prefix.actual){
      for(const poses of [g.current,...g.flights.map(flight=>flight.expected)]){
        poses.set(id,{...poses.get(id)!,body:p.body});
      }
      const originalInk=g.ink.get(id);
      if(originalInk)g.ink.set(id,{...originalInk,tail:store.get(id)!.tail});
    }
  }
  const unsubscribe=store.subscribeObjectPoses(changed);
  const unsubscribeInk=store.subscribeChanges((keys,snapshot)=>{
    if(!snapshot&&active?.ink.size)changed(keys,false);
  });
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
    active={ink,origin,current:new Map(origin),target:new Map(origin),bounds,delta:[0,0],flights:[],ending:false,last:null};
  }
  function interval(g:Gesture){
    if(!g.flights.length)return INTERVAL;
    if(g.flights.length!==1||!g.flights[0].queued)return;
    const latency=options.retirementMs?.();
    if(latency!==undefined&&latency>=2*INTERVAL)return Math.ceil(latency/2);
  }
  function schedule(g:Gesture){
    if(active!==g||disposed||blocked||timer!==undefined)return;
    const spacing=interval(g);
    if(spacing===undefined)return;
    const from=g.flights[0]?.expected??g.current;
    if(![...from].some(([id,p])=>{const t=g.target.get(id)!;return p.x!==t.x||p.y!==t.y}))return;
    const delay=Math.max(0,spacing-(g.last===null?0:Math.max(0,now()-g.last)));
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
    if(active!==g||blocked||disposed||interval(g)===undefined)return;
    clear();
    try{
      if(!options.canEdit()||!visiblePrefix(g))throw Error("object_move_conflict");
      const from=g.flights[0]?.expected??g.current;
      const ops:Record<string,unknown>[]=[],expected=new Map(from),seen=new Set<string>();
      for(const [id,p] of from){
        const t=g.target.get(id)!,b=options.bounds(id);
        if(!valid(t,g.ink,b)||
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
        expected.set(id,Object.freeze({...p,x:t.x,y:t.y,generation:p.generation+1}));
      }
      if(!ops.length){
        if(g.ending&&!g.flights.length){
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
      g.flights.push(flight);
      g.last=now();
      await options.enqueue(flight.ops);
      flight.queued=true;
      if(g.ending)void flush(g);
      else schedule(g);
    }catch(error){if(active===g&&!disposed)stop(String(error))}
  }
  function finish(){
    const g=active;if(!g||g.ending||blocked||disposed)throw Error("object_move_not_active");
    g.ending=true;
    clear();
    void flush(g);
  }
  function appliedBatch(batch:QueuedInkBatch){
    const g=active,first=g?.flights[0];
    if(!g||!first||!matchesQueuedInkIntent(batch,first.ops))return;
    const prefix=visiblePrefix(g);
    if(!prefix||prefix.count<1){stop("object_move_conflict");return}
    g.flights.shift();
    g.current=prefix.count===1?prefix.actual:first.expected;
    clear();
    if(g.ending)void flush(g);
    else schedule(g);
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
    onBlocked:()=>{block()},
    recovery:()=>retained??(active?recoveryState(active):null),
    dispose(){disposed=true;clear();unsubscribe();unsubscribeInk();listeners.clear();active=null}};
}
