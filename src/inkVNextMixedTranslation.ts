/** A mixed selection uses one durable transaction, one flight and one absolute
 * pointer target. It never starts the ink and object controllers independently. */
import type {ConfirmedInkStore,ConfirmedObjectPose,ConfirmedStroke,InkPoint} from "./inkVNextStore";
import {validObjectMovePosition,type ObjectMoveBounds} from "./inkVNextObjectMove";
import {matchesQueuedInkIntent,type QueuedInkBatch} from "./inkVNextOutbox";
import {BoardMotionInterruption} from "./inkVNextMotionNotice";

export type MixedTranslationTarget={kind:"ink";value:ConfirmedStroke}|{kind:"object";value:ConfirmedObjectPose};
export type MixedTranslationSelection={ink:readonly string[];objects:readonly string[]};
export type MixedTranslationMap=ReadonlyMap<string,MixedTranslationTarget>;
type Clock={set:(fn:()=>void,ms:number)=>number;clear:(id:number)=>void;now?:()=>number};
type Options={
  store:ConfirmedInkStore;
  enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  canMoveInk:(stroke:ConfirmedStroke)=>boolean;
  canMoveObject:(pose:ConfirmedObjectPose)=>boolean;
  bounds:(id:string)=>ObjectMoveBounds|undefined;
  newId:()=>string;
  clock:Clock;
  onChange:(ids:ReadonlySet<string>)=>void;
  onError:(error:unknown)=>void;
  onInterrupted?:(error:MixedTranslationInterruption)=>void;
  onCompleted:(before:MixedTranslationMap,after:MixedTranslationMap)=>void;
};
type Flight={ops:readonly Record<string,unknown>[];expected:MixedTranslationMap;queued:boolean};
type Gesture={origin:MixedTranslationMap;current:MixedTranslationMap;target:MixedTranslationMap;
  delta:InkPoint;flight:Flight|null;last:number|null;ending:boolean};
export class MixedTranslationInterruption extends BoardMotionInterruption{}
const LIMIT=10_000_000;
const INTERVAL=40;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const equal=(a:InkPoint,b:InkPoint)=>a[0]===b[0]&&a[1]===b[1];
const near=(a:InkPoint,b:InkPoint)=>Math.abs(a[0]-b[0])<=1e-8&&Math.abs(a[1]-b[1])<=1e-8;

export function sameMixedTranslationBody(a:MixedTranslationTarget,b:MixedTranslationTarget){
  if(a.kind!==b.kind||a.value.id!==b.value.id)return false;
  if(a.kind==="object"&&b.kind==="object")return a.value.body===b.value.body;
  if(a.kind!=="ink"||b.kind!=="ink")return false;
  const x=a.value,y=b.value;
  return x.finished&&y.finished&&x.author===y.author&&x.kind===y.kind&&x.weight===y.weight&&
    x.color===y.color&&x.count===y.count&&x.tail===y.tail&&x.rotation===y.rotation;
}
export function mixedTranslationPosition(t:MixedTranslationTarget):InkPoint{
  return t.kind==="ink"?t.value.translation:[t.value.x,t.value.y];
}
export function applyMixedTranslationPosition(t:MixedTranslationTarget,p:InkPoint,generation=t.value.generation):MixedTranslationTarget{
  return t.kind==="ink"?{kind:"ink",value:Object.freeze({...t.value,translation:Object.freeze([p[0],p[1]] as const),generation})}:
    {kind:"object",value:Object.freeze({...t.value,x:p[0],y:p[1],generation})};
}
export function readMixedTranslationTarget(store:ConfirmedInkStore,id:string,kind:MixedTranslationTarget["kind"]):MixedTranslationTarget|undefined{
  if(kind==="ink"){const value=store.get(id);return value?{kind,value}:undefined}
  const value=store.getObjectPose(id);return value?{kind,value}:undefined;
}
export function matchesMixedTranslation(a:MixedTranslationTarget|undefined,b:MixedTranslationTarget){
  return !!a&&a.value.generation===b.value.generation&&sameMixedTranslationBody(a,b)&&
    equal(mixedTranslationPosition(a),mixedTranslationPosition(b));
}
export function mixedTranslationOperation(t:MixedTranslationTarget,target:InkPoint,op_id:string):Record<string,unknown>{
  if(!IDENT.test(op_id)||!target.every(Number.isFinite)||t.value.generation>=Number.MAX_SAFE_INTEGER)
    throw Error("mixed_translation_operation");
  if(t.kind==="ink"){
    const [x,y]=t.value.translation,dx=target[0]-x,dy=target[1]-y;
    if((!dx&&!dy)||Math.abs(dx)>LIMIT||Math.abs(dy)>LIMIT||!near([x+dx,y+dy],target))
      throw Error("mixed_translation_delta");
    return Object.freeze({type:"translate",stroke_id:t.value.id,op_id,generation:t.value.generation,dx,dy});
  }
  if(t.value.x===target[0]&&t.value.y===target[1])throw Error("mixed_translation_empty_object");
  return Object.freeze({type:"object_translate",object_id:t.value.id,op_id,generation:t.value.generation,x:target[0],y:target[1]});
}

export function createStreamingMixedTranslation(options:Options){
  const {store,clock}=options;
  const now=clock.now??(()=>globalThis.performance?.now()??Date.now());
  let active:Gesture|null=null,timer:number|undefined,disposed=false,blocked=false;
  let retained:{selection:MixedTranslationSelection;delta:InkPoint;operations:readonly Record<string,unknown>[];queued:boolean}|null=null;
  function clear(){if(timer!==undefined){clock.clear(timer);timer=undefined}}
  function publish(g:Gesture){options.onChange(new Set(g.origin.keys()))}
  function selection(g:Gesture):MixedTranslationSelection{
    const ink:string[]=[],objects:string[]=[];
    for(const [id,t] of g.origin)(t.kind==="ink"?ink:objects).push(id);
    return {ink,objects};
  }
  const recovery=()=>retained??(active?{selection:selection(active),delta:active.delta,
    operations:active.flight?.ops??[],queued:active.flight?.queued??false}:null);
  function stop(error?:unknown){
    if(blocked)return;
    const g=active;
    retained=recovery();blocked=true;active=null;clear();
    if(g)publish(g);
    if(error)options.onError(error);
  }
  function allowed(t:MixedTranslationTarget){
    if(t.value.generation>=Number.MAX_SAFE_INTEGER)return false;
    if(t.kind==="ink")return t.value.finished&&options.canMoveInk(t.value)&&
      t.value.translation.every(v=>Number.isFinite(v)&&Math.abs(v)<=3*LIMIT);
    const bounds=options.bounds(t.value.id);
    return !!bounds&&options.canMoveObject(t.value)&&validObjectMovePosition(t.value,bounds);
  }
  function conflict(g:Gesture,error:Error){
    // With no uncertain flight, prior rounds are already acknowledged,
    // applied and retired. Drop only the unsent pointer target. Do not bind
    // personal history or block subsequent gestures over a peer's state.
    if(g.flight===null&&options.onInterrupted){
      active=null;clear();publish(g);options.onInterrupted(new MixedTranslationInterruption(g.last!==null));
    }else stop(error);
  }
  function changed(kind:MixedTranslationTarget["kind"],keys:ReadonlySet<string>,snapshot:boolean){
    const g=active;
    if(!g||disposed||blocked)return;
    if(snapshot){conflict(g,Error("mixed_translation_snapshot"));return}
    for(const [id,previous] of g.current){
      if(previous.kind!==kind||!keys.has(id))continue;
      const actual=readMixedTranslationTarget(store,id,kind);
      if(actual?.value!==previous.value&&(!g.flight||!matchesMixedTranslation(actual,g.flight.expected.get(id)!))){
        conflict(g,Error("mixed_translation_conflict"));return;
      }
    }
  }
  const unbindInk=store.subscribeChanges((keys,snapshot)=>changed("ink",keys,snapshot));
  const unbindObjects=store.subscribeObjectPoses((keys,snapshot)=>changed("object",keys,snapshot));
  function begin(ids:MixedTranslationSelection){
    const all=[...ids.ink,...ids.objects];
    if(disposed||blocked||active||!store.objectMotion()||!store.hasSnapshot()||!ids.ink.length||!ids.objects.length||
      all.length>32||new Set(all).size!==all.length||!all.every(id=>IDENT.test(id)))throw Error("mixed_translation_unavailable");
    const origin=new Map<string,MixedTranslationTarget>();
    for(const [kind,group] of [["ink",ids.ink],["object",ids.objects]] as const)for(const id of group){
      const target=readMixedTranslationTarget(store,id,kind);
      if(!target||!allowed(target))throw Error("mixed_translation_target");
      origin.set(id,target);
    }
    active={origin,current:new Map(origin),target:new Map(origin),delta:[0,0],flight:null,last:null,ending:false};
  }
  function schedule(g:Gesture){
    if(active!==g||disposed||blocked||g.flight||timer!==undefined)return;
    if(![...g.current].some(([id,t])=>!near(mixedTranslationPosition(t),mixedTranslationPosition(g.target.get(id)!))))return;
    const delay=Math.max(0,INTERVAL-(g.last===null?0:Math.max(0,now()-g.last)));
    if(!delay){void flush(g);return}
    timer=clock.set(()=>{timer=undefined;void flush(g)},delay);
  }
  function update(dx:number,dy:number){
    const g=active;
    if(!g||g.ending||blocked||disposed)throw Error("mixed_translation_not_active");
    if(![dx,dy].every(v=>Number.isFinite(v)&&Math.abs(v)<=LIMIT))throw Error("mixed_translation_delta");
    const target=new Map<string,MixedTranslationTarget>();
    for(const [id,t] of g.origin){
      const [x,y]=mixedTranslationPosition(t);
      const next=applyMixedTranslationPosition(g.current.get(id)!,[x+dx,y+dy]);
      if(!allowed(next))throw Error("mixed_translation_out_of_bounds");
      target.set(id,next);
    }
    g.target=target;g.delta=[dx,dy];publish(g);schedule(g);
  }
  async function flush(g:Gesture){
    if(active!==g||disposed||blocked||g.flight)return;
    clear();
    try{
      const ops:Record<string,unknown>[]=[],expected=new Map<string,MixedTranslationTarget>(),opIds=new Set<string>();
      for(const [id,previous] of g.current){
        const target=g.target.get(id)!,position=mixedTranslationPosition(target);
        if(readMixedTranslationTarget(store,id,previous.kind)?.value!==previous.value||!allowed(previous)||!allowed(target))
          throw Error("mixed_translation_conflict");
        if(near(position,mixedTranslationPosition(previous)))continue;
        const opId=options.newId();if(opIds.has(opId))throw Error("mixed_translation_duplicate_op");
        opIds.add(opId);
        const op=mixedTranslationOperation(previous,position,opId);
        ops.push(op);
        // Replay adds a delta to the ink translation. Predict the resulting
        // float, not the pre-rounding pointer target; validate the echo exactly.
        const applied:InkPoint=previous.kind==="ink"?
          [previous.value.translation[0]+Number(op.dx),previous.value.translation[1]+Number(op.dy)]:position;
        expected.set(id,applyMixedTranslationPosition(previous,applied,previous.value.generation+1));
      }
      if(!ops.length){
        if(g.ending){
          active=null;
          try{options.onCompleted(g.origin,g.current)}catch(error){options.onError(error)}
          publish(g);
        }
        return;
      }
      // Never send a representationally partial delta. In particular tiny
      // pointer increments can round to no movement at one absolute origin.
      if(ops.length!==g.origin.size)throw Error("mixed_translation_partial_delta");
      const flight:Flight={ops:Object.freeze(ops),expected,queued:false};
      g.flight=flight;g.last=now();await options.enqueue(flight.ops);flight.queued=true;
    }catch(error){if(active===g&&!disposed)stop(error)}
  }
  function finish(){
    const g=active;
    if(!g||g.ending||blocked||disposed)throw Error("mixed_translation_not_active");
    g.ending=true;clear();
    if(!g.flight)void flush(g);
  }
  function appliedBatch(batch:QueuedInkBatch){
    const g=active,flight=g?.flight;
    if(!g||!flight||!matchesQueuedInkIntent(batch,flight.ops))return;
    const current=new Map<string,MixedTranslationTarget>();
    for(const [id,expected] of flight.expected){
      const actual=readMixedTranslationTarget(store,id,expected.kind);
      if(!actual||!matchesMixedTranslation(actual,expected)){stop(Error("mixed_translation_conflict"));return}
      current.set(id,actual);
    }
    g.current=current;g.flight=null;
    if(g.ending)void flush(g);
    else schedule(g);
  }
  return {begin,update,finish,appliedBatch,recovery,isBusy:()=>!!active,getProjected:(id:string)=>active?.target.get(id),
    onBlocked:()=>stop(),dispose(){disposed=true;clear();unbindInk();unbindObjects();active=null}};
}
