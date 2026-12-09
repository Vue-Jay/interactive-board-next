/** Read-only mixed SVG projection of the real confirmed store. The caller
 * supplies authenticated legacy bodies and a committed server order. No
 * optimistic strokes or second writer, and no per-packet inventory scan.
 */
import type {ConfirmedInkStore} from "./inkVNextStore";
import {createStreamingInkNode} from "./inkVNextRenderer";
import {mountMixedSlots,type MixedSlotBody} from "./inkVNextMixedSlots";
import type {MixedOrderFrame} from "./inkVNextMixedLiveOrder";

type LegacyBody=Readonly<{id:string}>;
type LegacyProjection=Readonly<{version:number;items:ReadonlyMap<string,MixedSlotBody>}>;
type Clock={request:(cb:()=>void)=>number;cancel:(id:number)=>void};
type Options={renderLegacy:(body:LegacyBody,doc:Document)=>SVGElement;
  clock?:Clock;onError?:(error:unknown)=>void;onWaiting?:(waiting:boolean)=>void};
type Store=Pick<ConfirmedInkStore,"get"|"getIds"|"getSequence"|"hasSnapshot"|"subscribeChanges">;
const defaultClock:Clock={request:cb=>requestAnimationFrame(cb),cancel:id=>cancelAnimationFrame(id)};
function check(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason)}
export function mountMixedInkRenderer(world:SVGGElement,store:Store,options:Options){
  const clock=options.clock??defaultClock;
  type Handle=ReturnType<typeof createStreamingInkNode>;
  let handles=new Map<string,Handle>(),wrappers=new Map<string,MixedSlotBody>();
  let staging:Map<string,Handle>|null=null;
  let knownIds=store.getIds(),suspended=true;
  let membershipFloor=store.getSequence(),lastServerHead=-1;
  let disposed=false,busy=false,scheduled:number|undefined,waiting=true;
  let reconciles=0,updates=0,frames=0;
  const dirty=new Set<string>(),blocked=new Set<string>();
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function setWaiting(value:boolean){
    if(waiting!==value){waiting=value;try{options.onWaiting?.(value)}catch{/* observer only */}}
  }
  const mounted=mountMixedSlots(world,(layer,body,doc)=>{
    const before=store.getSequence(),ids=store.getIds();
    let content:SVGElement;
    if(layer==="legacy")content=options.renderLegacy(body,doc);
    else{
      const stroke=store.get(body.id);check(stroke&&staging,"mixed_missing_confirmed_stroke");
      const handle=createStreamingInkNode(doc,stroke);staging.set(body.id,handle);content=handle.node;
    }
    check(before===store.getSequence()&&ids===store.getIds(),"mixed_store_changed_during_install");
    return content;
  });
  function syncDirty(force=false){
    for(const id of dirty){
      if(!force&&blocked.has(id))continue;
      const handle=handles.get(id),stroke=store.get(id);
      if(handle&&stroke){handle.update(stroke);updates++}
      dirty.delete(id);
    }
  }
  function flush(){
    scheduled=undefined;
    if(disposed||busy||suspended)return;
    try{syncDirty();frames++}catch(error){suspended=true;setWaiting(true);report(error)}
  }
  function schedule(){if(!disposed&&scheduled===undefined)scheduled=clock.request(flush)}
  function install(frame:MixedOrderFrame,legacy:LegacyProjection){
    check(!disposed&&!busy,"mixed_renderer_unavailable");busy=true;
    try{
      const ids=store.getIds(),head=store.getSequence();
      check(store.hasSnapshot()&&Number.isSafeInteger(frame.inkSequence)&&frame.inkSequence>=membershipFloor&&
        frame.inkSequence>=lastServerHead&&frame.inkSequence<=head,"mixed_renderer_ink_fence");
      check(legacy.version===frame.legacyVersion,"mixed_renderer_legacy_fence");
      // The reference is stable for geometry-only updates. Each new identity
      // gets one wrapper and one renderer handle. Reconcile only on order frames.
      const next=new Map<string,MixedSlotBody>();
      for(const id of ids){
        check(store.get(id),"mixed_missing_confirmed_stroke");
        next.set(id,wrappers.get(id)??Object.freeze({body:Object.freeze({id}),hidden:false,groupId:null}));
      }
      staging=new Map();
      const accepted=mounted.reconcile({...frame,inkSequence:head},{inkSequence:head,legacyVersion:legacy.version,
        ink:next,legacy:legacy.items});
      const retained=new Map<string,Handle>();
      for(const id of ids){
        const handle=staging.get(id)??handles.get(id);check(handle,"mixed_missing_renderer_handle");
        retained.set(id,handle);
      }
      handles=retained;wrappers=next;suspended=false;lastServerHead=frame.inkSequence;
      if(scheduled!==undefined){clock.cancel(scheduled);scheduled=undefined}
      // Surviving geometry may have changed while waiting for the order. The
      // committed store validates all stroke data before notifying us.
      syncDirty(true);blocked.clear();reconciles++;setWaiting(false);
      return accepted;
    }finally{staging=null;busy=false}
  }
  const unsubscribe=store.subscribeChanges((keys,snapshot)=>{
    if(disposed)return;
    const ids=store.getIds();
    const membershipChanged=ids!==knownIds;
    if(snapshot||membershipChanged){
      knownIds=ids;membershipFloor=store.getSequence();setWaiting(true);
      if(snapshot)suspended=true;
    }
    let visibleDirty=false;
    for(const id of keys)if(handles.has(id)){
      dirty.add(id);
      // A removed source stays unchanged until its authoritative replacement
      // order arrives. Unrelated existing strokes may continue to animate.
      if(membershipChanged&&!store.get(id))blocked.add(id);
      if(!blocked.has(id))visibleDirty=true;
    }
    if(!suspended&&visibleDirty)schedule();
  });
  return {install,get:mounted.get,waiting:()=>waiting,
    suspend(){
      if(disposed)return;check(!busy,"mixed_renderer_unavailable");
      suspended=true;membershipFloor=store.getSequence();setWaiting(true);
    },
    metrics:()=>({reconciles,updates,frames,strokes:handles.size}),
    dispose(){
      if(disposed)return;check(!busy,"mixed_renderer_unavailable");disposed=true;unsubscribe();
      if(scheduled!==undefined)clock.cancel(scheduled);
      dirty.clear();blocked.clear();handles.clear();wrappers.clear();mounted.dispose();
    }};
}
