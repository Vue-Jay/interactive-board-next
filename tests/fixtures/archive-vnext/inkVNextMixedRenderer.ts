/** Read-only mixed SVG projection of the real confirmed store. The caller
 * supplies authenticated legacy bodies and a committed server order. No
 * second writer or per-packet inventory scan. Optional local freehand nodes
 * retain the same identity and are adopted by the committed slot.
 */
import type {ConfirmedInkStore,ConfirmedStroke,ConfirmedObjectPose} from "../../../src/inkVNextStore";
import {createStreamingInkNode} from "./inkVNextRenderer";
import {mountMixedSlots,type MixedSlotBody} from "./inkVNextMixedSlots";
import type {MixedOrderFrame} from "../../../src/inkVNextMixedLiveOrder";

type LegacyBody=Readonly<{id:string}>;
type LegacyProjection=Readonly<{version:number;items:ReadonlyMap<string,MixedSlotBody>}>;
type Clock={request:(cb:()=>void)=>number;cancel:(id:number)=>void};
type LocalDraw={getPending:(id:string)=>ConfirmedStroke|undefined;
  subscribeChanges:(fn:(keys:ReadonlySet<string>,snapshot:boolean)=>void)=>()=>void};
type LocalGestures={getMove:(id:string)=>ConfirmedStroke|undefined;getCut:(id:string)=>readonly ConfirmedStroke[]|undefined;
  subscribeChanges:(fn:(keys:ReadonlySet<string>,snapshot:boolean)=>void)=>()=>void};
type Options={localDraw?:LocalDraw;localGestures?:LocalGestures;
  localObjectMove?:{getProjected:(id:string)=>ConfirmedObjectPose|undefined;subscribeChanges:(fn:(keys:ReadonlySet<string>,snapshot:boolean)=>void)=>()=>void};renderLegacy:(body:LegacyBody,doc:Document)=>SVGElement;
  clock?:Clock;onError?:(error:unknown)=>void;onWaiting?:(waiting:boolean)=>void};
type Store=Pick<ConfirmedInkStore,"get"|"getIds"|"getSequence"|"hasSnapshot"|"subscribeChanges">&
  Partial<Pick<ConfirmedInkStore,"objectMotion"|"getObjectPose"|"getObjectPoseIds"|"subscribeObjectPoses">>;
const defaultClock:Clock={request:cb=>requestAnimationFrame(cb),cancel:id=>cancelAnimationFrame(id)};
function check(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason)}
export function mountMixedInkRenderer(world:SVGGElement,store:Store,options:Options){
  const clock=options.clock??defaultClock;
  type Handle=ReturnType<typeof createStreamingInkNode>;
  let handles=new Map<string,Handle>(),wrappers=new Map<string,MixedSlotBody>();
  let staging:Map<string,Handle>|null=null;
  const pending=new Map<string,Handle>();
  type CutView={group:SVGGElement;children:Map<string,Handle>};
  const cuts=new Map<string,CutView>(),previewOwners=new Map<string,string>();
  function forgetCut(id:string){
    const cut=cuts.get(id);if(!cut)return;
    for(const key of cut.children.keys())previewOwners.delete(key);
    cuts.delete(id);
  }
  let legacyIds=new Set<string>();
  type PoseSource={x:number;y:number;locked:boolean;width:number;height:number};
  let poseSources=new Map<string,PoseSource>();
  const poseDirty=new Set<string>();
  const motion=store.objectMotion?.()===true;
  function poseSource(id:string,legacy:LegacyProjection){
    const entry=legacy.items.get(id),body=entry?.body as (LegacyBody&{kind?:string;x?:number;y?:number;width?:number;height?:number;locked?:boolean})|undefined;
    check(entry&&!entry.hidden&&entry.groupId===null&&body&&
      (body.kind==="text"||body.kind==="shape"||body.kind==="image")&&typeof body.x==="number"&&Number.isFinite(body.x)&&
      typeof body.y==="number"&&Number.isFinite(body.y)&&
      typeof body.width==="number"&&Number.isFinite(body.width)&&body.width>0&&
      typeof body.height==="number"&&Number.isFinite(body.height)&&body.height>0,"mixed_pose_source");
    return {x:body.x,y:body.y,width:body.width,height:body.height,locked:body.locked===true};
  }
  function poseOffset(id:string,base:PoseSource|undefined,local=false){
    const confirmed=store.getObjectPose?.(id),prediction=local?options.localObjectMove?.getProjected(id):undefined;
    const pose=prediction??confirmed;
    check(base&&pose,"mixed_pose_source");
    const radius=(base.width+base.height)/2;
    check(Math.abs(pose.x+base.width/2)+radius<=10000000&&
      Math.abs(pose.y+base.height/2)+radius<=10000000&&
      (!base.locked||pose.generation===1)&&
      (prediction!==undefined||pose.generation!==1||(pose.x===base.x&&pose.y===base.y)),"mixed_pose_geometry");
    return {id,dx:pose.x-base.x,dy:pose.y-base.y};
  }
  function syncPoses(){
    const offsets=[...poseDirty].map(id=>poseOffset(id,poseSources.get(id),true));
    for(const {id,dx,dy} of offsets)mounted.setObjectOffset(id,dx,dy);
    poseDirty.clear();
  }
  const pendingRoot=options.localDraw?world.ownerDocument.createElementNS("http://www.w3.org/2000/svg","g"):undefined;
  pendingRoot?.setAttribute("data-mixed-local-draw","true");
  pendingRoot?.setAttribute("pointer-events","none");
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
      const handle=pending.get(body.id)??createStreamingInkNode(doc,options.localDraw?.getPending(body.id)??stroke);
      staging.set(body.id,handle);content=handle.node;
    }
    check(before===store.getSequence()&&ids===store.getIds(),"mixed_store_changed_during_install");
    return content;
  },pendingRoot);
  function syncCut(id:string):boolean{
    const prediction=options.localGestures?.getCut(id);
    let cut=cuts.get(id);
    if(prediction!==undefined){
      if(!cut){
        const group=world.ownerDocument.createElementNS("http://www.w3.org/2000/svg","g");
        group.setAttribute("data-mixed-cut-preview",id);
        cut={group,children:new Map()};cuts.set(id,cut);
        mounted.setInkPreview(id,group);
      }
      const next=new Set(prediction.map(s=>s.id));
      for(const [key,child] of cut.children)if(!next.has(key)){
        child.node.remove();cut.children.delete(key);previewOwners.delete(key);
      }
      for(const stroke of prediction){
        let child=cut.children.get(stroke.id);
        const live=store.get(stroke.id);
        if(!child){
          child=createStreamingInkNode(world.ownerDocument,live??stroke);
          cut.children.set(stroke.id,child);previewOwners.set(stroke.id,id);cut.group.appendChild(child.node);
        }else child.update(live??stroke);
      }
      return true;
    }
    if(!cut)return false;
    if(store.get(id)){
      // Conflict/cancel or restore: the source is authoritative again.
      mounted.setInkPreview(id,null);forgetCut(id);return false;
    }
    // A cut may retire its receipt before the order frame arrives. Keep the
    // old source hidden, update confirmed children, never re-show a child
    // that has already been consumed by a subsequent committed cut.
    for(const [key,child] of cut.children){
      const live=store.get(key);
      if(live)child.update(live);
      else{child.node.remove();cut.children.delete(key);previewOwners.delete(key)}
    }
    return true;
  }
  function markDirty(id:string){dirty.add(id);const root=previewOwners.get(id);if(root)dirty.add(root)}
  function syncDirty(force=false){
    for(const id of dirty){
      const local=options.localDraw?.getPending(id),handle=handles.get(id);
      if(handle){
        const motion=options.localGestures?.getMove(id);
        if(syncCut(id)){dirty.delete(id);continue}
        if(!force&&(blocked.has(id)||(suspended&&!local&&!motion)))continue;
        const stroke=local??motion??store.get(id);
        if(stroke){handle.update(stroke);updates++}
      }else if(pendingRoot){
        let node=pending.get(id);
        // Keep the same node until its server slot is installed, even if the
        // final durable receipt retires the local drawing before order arrives.
        const stroke=legacyIds.has(id)?undefined:local??(node?store.get(id):undefined);
        if(stroke){
          if(!node){node=createStreamingInkNode(world.ownerDocument,stroke);pending.set(id,node);pendingRoot.appendChild(node.node)}
          else node.update(stroke);
          updates++;
        }else if(node){node.node.remove();pending.delete(id)}
      }
      dirty.delete(id);
    }
  }
  function flush(){
    scheduled=undefined;
    if(disposed||busy||(suspended&&!options.localDraw&&!options.localGestures))return;
    try{syncDirty();if(!suspended&&motion)syncPoses();frames++}catch(error){suspended=true;setWaiting(true);report(error)}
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
      const sources=new Map<string,PoseSource>();
      if(motion){
        check(store.getObjectPoseIds&&store.getObjectPose&&store.subscribeObjectPoses,"mixed_pose_store");
        for(const id of store.getObjectPoseIds()){
          const source=poseSource(id,legacy);
          poseOffset(id,source);sources.set(id,source);
        }
      }
      staging=new Map();
      const accepted=mounted.reconcile({...frame,inkSequence:head},{inkSequence:head,legacyVersion:legacy.version,
        ink:next,legacy:legacy.items});
      const retained=new Map<string,Handle>();
      for(const id of ids){
        const handle=staging.get(id)??handles.get(id);check(handle,"mixed_missing_renderer_handle");
        retained.set(id,handle);
      }
      for(const id of cuts.keys())if(!retained.has(id))forgetCut(id);
      handles=retained;wrappers=next;suspended=false;lastServerHead=frame.inkSequence;
      if(options.localGestures)for(const id of staging.keys())dirty.add(id);
      legacyIds=new Set(legacy.items.keys());
      for(const id of staging.keys())if(pending.delete(id))dirty.add(id);
      for(const id of pending.keys())if(legacyIds.has(id))dirty.add(id);
      if(scheduled!==undefined){clock.cancel(scheduled);scheduled=undefined}
      // Surviving geometry may have changed while waiting for the order. The
      // committed store validates all stroke data before notifying us.
      syncDirty(true);
      if(motion){
        poseSources=sources;
        for(const id of sources.keys())poseDirty.add(id);
        syncPoses();
      }
      blocked.clear();reconciles++;setWaiting(false);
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
    for(const id of keys)if(handles.has(id)||pending.has(id)||previewOwners.has(id)){
      markDirty(id);
      // A removed source stays unchanged until its authoritative replacement
      // order arrives. Unrelated existing strokes may continue to animate.
      if(membershipChanged&&!store.get(id))blocked.add(id);
      if(!blocked.has(id))visibleDirty=true;
    }
    if((!suspended||options.localDraw||options.localGestures)&&visibleDirty)schedule();
  });
  const unbindPoses=motion?store.subscribeObjectPoses?.((keys,snapshot)=>{
    if(disposed)return;
    for(const id of keys)poseDirty.add(id);
    if(snapshot){suspended=true;setWaiting(true)}
    if(!suspended&&poseDirty.size)schedule();
  }):undefined;
  const unbindObjectMove=options.localObjectMove?.subscribeChanges(keys=>{
    if(disposed)return;
    for(const id of keys)poseDirty.add(id);
    if(!suspended&&poseDirty.size)schedule();
  });
  const unbindLocal=options.localDraw?.subscribeChanges((keys,snapshot)=>{
    if(disposed)return;
    if(snapshot)for(const id of pending.keys())dirty.add(id);
    for(const id of keys)if(pending.has(id)||options.localDraw?.getPending(id)||handles.has(id))dirty.add(id);
    if(dirty.size)schedule();
  });
  const unbindGestures=options.localGestures?.subscribeChanges((keys,snapshot)=>{
    if(disposed)return;
    if(snapshot)for(const id of cuts.keys())dirty.add(id);
    for(const id of keys)if(handles.has(id)||previewOwners.has(id))markDirty(id);
    if(dirty.size)schedule();
  });
  return {install,get:mounted.get,waiting:()=>waiting,
    suspend(){
      if(disposed)return;check(!busy,"mixed_renderer_unavailable");
      suspended=true;membershipFloor=store.getSequence();setWaiting(true);
    },
    metrics:()=>({reconciles,updates,frames,strokes:handles.size}),
    dispose(){
      if(disposed)return;check(!busy,"mixed_renderer_unavailable");disposed=true;unsubscribe();unbindPoses?.();unbindObjectMove?.();unbindLocal?.();unbindGestures?.();
      if(scheduled!==undefined)clock.cancel(scheduled);
      poseDirty.clear();poseSources.clear();dirty.clear();blocked.clear();handles.clear();wrappers.clear();pending.clear();cuts.clear();previewOwners.clear();mounted.dispose();
    }};
}
