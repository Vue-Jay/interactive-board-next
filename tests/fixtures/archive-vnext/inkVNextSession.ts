import {readLayout,type LayerData} from "./inkVNextLayout";
import {selectionPackets,type SelectionEdit,type StrokeChange} from "./inkVNextSelection";
import {createStreamingObjectMove} from "./inkVNextObjectMove";
/**
 * Isolated ink-only session. The embedding application must enforce exclusive
 * protocol ownership of the board and supply current authorization policy.
 * No legacy BoardApp or production route is enabled by this module.
 */
import {createConfirmedInkStore} from "./inkVNextStore";
import type {ConfirmedStroke,InkPoint,ConfirmedInkStore} from "./inkVNextStore";
import type {MixedOrderFrame} from "./inkVNextMixedLiveOrder";
import type {RemoteCursor} from "../../../src/boardBroadcast";
import type {InkFocusCommand} from "./inkVNextTransport";
import {createPhysicalPreviews} from "../../../src/inkPhysicalPreview";
import {createInkTransport} from "./inkVNextTransport";
import type {InkConnectionState,InkConnectionAdmission,InkCredentialLease,InkTimingEvent} from "./inkVNextTransport";
import {matchesQueuedInkIntent,openInkOutbox} from "./inkVNextOutbox";
import type {AppliedBatch,InkOutbox,QueuedInkBatch} from "./inkVNextOutbox";
import {createLocalInkProjection} from "./inkVNextLocal";
import {createStreamingInkMove} from "./inkVNextStreamMove";
import {createStreamingInkErase,type StreamingEraserMode} from "./inkVNextStreamErase";
import {createInkUnifiedHistory} from "./inkVNextUnifiedHistory";
import {flattenRecoveryDraw} from "./inkVNextRecoveryExport";
export function isResourceRefusal(reason:string|null){
  return !!reason&&["outbox_capacity","archive_capacity","ink_capacity","ink_mask_capacity","pilot_resource_capacity",
    "pilot_encoded_capacity","cut_point_capacity","cut_fragment_capacity","retry_exhausted_checkpoint_required",
    "retry_exhausted_room_busy","mixed_slots_capacity","batch_too_large"].includes(reason);
}
type Kind="draw"|"move"|"cut";
type GestureKind=Kind|"objectMove";
type Changes=(keys:ReadonlySet<string>,snapshot:boolean)=>void;
type Options={
  author:string;url:string;token:()=>Promise<string>;credentialLease?:InkCredentialLease;pilotEpoch?:number;expectedBoard?:string;objectMotion?:boolean;nativeObjects?:boolean;areaErase?:boolean;
  canEdit:(stroke:ConfirmedStroke,kind:Kind)=>boolean;
  canDraw:()=>boolean;
  objectBounds?:(id:string)=>Readonly<{width:number;height:number;locked:boolean}>|undefined;
  guardMetadata?:{refreshMs?:number};
  connectionAdmission?:InkConnectionAdmission;
  mixedOrder?:{onFrame:(frame:MixedOrderFrame|null)=>boolean|void;requireAcceptedFrame?:boolean};
  newId?:()=>string;socket?:(url:string)=>WebSocket;presenceVisibility?:()=>boolean;cursorExchange?:boolean;
  schedule?:(fn:()=>void,ms:number)=>number;cancel?:(id:number)=>void;
  onChange?:()=>void;onError?:(error:unknown)=>void;
  onTiming?:(event:InkTimingEvent)=>void;
};
type OwnedOptions=Options&{board:string;writer:string;factory?:IDBFactory;locks?:LockManager};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
/** Injected outbox is for tests or an embedding owner that already holds an
 * exclusive scope lease. Use openOwnedInkSession for the browser default. */
export function createInkSession(options:Options,outbox?:InkOutbox){
  if(!IDENT.test(options.author))throw new Error("invalid_session_author");
  const uid=options.newId??(()=>crypto.randomUUID());
  const clock={set:options.schedule??((fn,ms)=>window.setTimeout(fn,ms)),
    clear:options.cancel??(id=>window.clearTimeout(id))};
  const store=createConfirmedInkStore(report,options.objectMotion===true,options.nativeObjects===true);
  const listeners=new Set<Changes>(),storage=new Set<Promise<unknown>>();
  let state:InkConnectionState="offline",recovered=false,closed=false,blocked=false;
  let connectionEpoch=0;
  let blockedReason:string|null=null;
  let pointer:{kind:GestureKind;id?:string}|null=null,closing:Promise<ReturnType<typeof recovery>>|null=null;
  function notify(){try{options.onChange?.()}catch{/* observer only */}}
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  const trace=options.onTiming;
  function publish(keys:ReadonlySet<string>,snapshot:boolean){
    for(const fn of [...listeners])try{fn(keys,snapshot)}catch(error){report(error)}
  }
  function tracked<T>(work:()=>Promise<T>):Promise<T>{
    const p=Promise.resolve().then(work);
    storage.add(p);void p.then(()=>storage.delete(p),()=>storage.delete(p));
    return p;
  }
  const trackedOutbox:InkOutbox|undefined=outbox?{
    enqueue:ops=>tracked(()=>outbox.enqueue(ops)),
    ...(outbox.enqueueDraw?{enqueueDraw:(ops:readonly Record<string,unknown>[])=>tracked(()=>outbox.enqueueDraw!(ops))}:{}),
    ...(outbox.enqueueEdit?{enqueueEdit:(ops:readonly Record<string,unknown>[])=>tracked(()=>outbox.enqueueEdit!(ops))}:{}),
    first:()=>tracked(()=>outbox.first()),
    peek:n=>tracked(()=>outbox.peek(n)),
    remove:(b,through)=>tracked(()=>outbox.remove(b,through)),
    ...(outbox.removePrefix?{removePrefix:(entries:readonly AppliedBatch[])=>tracked(()=>outbox.removePrefix!(entries))}:{}),
    ...(outbox.retiredPrefix?{retiredPrefix:()=>tracked(()=>outbox.retiredPrefix!())}:{}),
  }:undefined;
  async function checkRecovered(){
    if(recovered||closed||blocked)return;
    try{
      const first=await trackedOutbox?.first();
      if(!closed&&!blocked&&!first){recovered=true;notify()}
    }catch(error){fail("outbox_recovery_failed");report(error)}
  }
  function enqueue(ops:readonly Record<string,unknown>[]){return transport.enqueue(ops)}
  type Pose=NonNullable<ReturnType<typeof store.getObjectPose>>;
  type ObjectEdit=Required<Pose>;
  let setting:{layout?:{before:LayerData;after:LayerData};ops:readonly Record<string,unknown>[];before:Map<string,Pose>;ink:StrokeChange[];resolve:()=>void;reject:(error:unknown)=>void}|null=null;
  async function setLayout(data:LayerData){
    if(!options.nativeObjects||!canStartGesture("objectMove"))throw Error("Дождитесь сохранения изменений.");
    const {revision,data:before}=store.getLayout();
    const after=readLayout({revision,data},store.getSequence()).data;
    if(JSON.stringify(before)===JSON.stringify(after))return;
    const ops=[{type:"layout",op_id:uid(),revision,layout:after}];
    return new Promise<void>((resolve,reject)=>{
      setting={ops,before:new Map(),ink:[],layout:{before,after},resolve,reject};
      notify();
      void enqueue(ops).catch(error=>{
        if(setting?.ops===ops){setting=null;notify()}
        reject(error);
      });
    });
  }
  async function setObjects(changes:readonly ObjectEdit[],strokes:readonly SelectionEdit[]=[],order?:readonly string[],layers?:LayerData){
    if(!options.nativeObjects||!canStartGesture("objectMove"))throw Error("Дождитесь подтверждения предыдущего изменения.");
    if((!changes.length&&!strokes.length)||changes.length>32)throw Error("За одно действие можно изменить до 32 объектов.");
    const before=new Map<string,Pose>();
    const operations:Record<string,unknown>[]=changes.map(({id,generation,x,y,body})=>{
      const old=store.getObjectPose(id);
      if(before.has(id)||(old?.generation??0)!==generation)throw Error("Объект изменился. Повторите действие.");
      before.set(id,old??{id,x,y,generation:0});
      return {type:"object_set",op_id:uid(),object_id:id,generation,x,y,body};
    });
    const ink:StrokeChange[]=[];
    for(const edit of strokes){
      const {id,generation}=edit,old=store.get(id);
      if(!IDENT.test(id)||before.has(id)||ink.some(c=>c.id===id)||store.getObjectPose(id)||
         transport.isLockedInk(id)||(old?.generation??0)!==generation||old&&(!old.finished||!canEdit(old,edit.reshape?"move":"cut")))
        throw Error("Штрих изменился или защищён.");
      if(edit.reshape&&(!old||old.count!==edit.points.length||old.kind!==edit.kind))
        throw Error("Геометрия штриха изменилась. Повторите действие.");
      ink.push({id,before:old,reshape:edit.reshape});
      operations.push(...selectionPackets(edit,uid));
      if(operations.length>32)throw Error("Слишком большое выделение. Разделите его на части.");
    }
    if(order&&ink.length){
      const slots=new Map(order.map((id,i)=>[id,i]));
      const rank=(op:Record<string,unknown>)=>slots.get(String(op.object_id??op.stroke_id))??-1;
      operations.sort((a,b)=>rank(a)-rank(b));
    }
    if(layers){
      const revision=store.getLayout().revision;
      operations.push({type:"layout",op_id:uid(),revision,layout:readLayout({revision,data:layers},store.getSequence()).data});
      if(operations.length>32)
        throw Error("Слишком большое выделение. Разделите его на части.");
    }
    return new Promise<void>((resolve,reject)=>{
      setting={ops:operations,before,ink,resolve,reject};
      notify();
      void transport.enqueue(operations,false,{atomicSelection:true}).catch(error=>{
        if(setting?.before===before){setting=null;notify()}
        reject(error);
      });
    });
  }
  function idle(){return !setting&&!pointer&&!local.pendingCount()&&!move.isBusy()&&!erase.isBusy()&&!objectMove.isBusy()}
  function guardReady(){return !options.guardMetadata||transport.getGuardState()?.ready===true}
  function writable(){return !!trackedOutbox&&!closed&&!blocked&&state==="online"&&recovered&&guardReady()&&transport.isMixedAdmitted()}
  let hiddenIds=store.getLayout().data.hidden;
  let hidden=new Set(hiddenIds);
  function canEdit(s:ConfirmedStroke,kind:Kind){
    // An eraser sweep can touch thousands of candidates in one frame.
    const next=store.getLayout().data.hidden;
    if(next!==hiddenIds){hiddenIds=next;hidden=new Set(next)}
    return !transport.isLockedInk(s.id)&&!hidden.has(s.id)&&options.canEdit(s,kind);
  }
  function guardChanged(){
    if(closed||blocked)return;
    if(transport.getGuardState()?.ready){
      const locked=transport.isLockedInk;
      if(setting?.ink.some(c=>locked(c.id))||objectMove.hasLockedTarget(locked)||local.hasLockedTarget(locked)||move.hasLockedTarget(locked)||erase.hasLockedTarget(locked)||history.hasLockedTarget(locked)){
        fail("protected_object");return;
      }
    }
    notify();
  }
  function fail(reason:string){
    if(closed||blocked)return;
    // Capture the displayed IDs BEFORE projections invalidate predictions.
    // In particular, an in-flight eraser owns temporary fragment identities
    // that disappear from erase.getIds() when onBlocked invalidates the cut.
    const visible=new Set(erase.getIds());
    blocked=true;blockedReason=reason;pointer=null;
    setting?.reject(Error(reason));setting=null;
    local.onBlocked();move.onBlocked(reason);erase.onBlocked(reason);objectMove.onBlocked();history.onBlocked(reason);
    // Session boundary hides all private geometry, including optimistic
    // drawing. Keep pending samples/IDB for explicit recovery, not display.
    publish(visible,true);
    transport.close();notify();
  }
  function onApplied(batch:QueuedInkBatch){
    if(closed||blocked)return;
    local.appliedBatch(batch);move.appliedBatch(batch);erase.appliedBatch(batch);objectMove.appliedBatch(batch);history.appliedBatch(batch);
    if(setting){
      if(matchesQueuedInkIntent(batch,setting.ops)){
        const {before,ink,layout,resolve,reject}=setting;
        setting=null;
        if(layout){
          if(JSON.stringify(store.getLayout().data)!==JSON.stringify(layout.after))reject(Error("Слои изменились у другого участника."));
          else{history.recordLayout(layout.before,layout.after);resolve()}
          notify();return;
        }
        const after=new Map<string,Pose>();
        for(const [id,old] of before){
          const current=store.getObjectPose(id);
          if(!current?.body||current.generation!==old.generation+1)break;
          if(!old.generation)before.set(id,{...old,body:Object.freeze({...current.body,hidden:true})});
          after.set(id,current);
        }
        for(const c of ink)c.after=store.get(c.id);
        const conflict=ink.some(c=>c.reshape?c.after?.generation!==c.before!.generation+1:c.before?!!c.after:!c.after?.finished||c.after.author!==options.author||c.after.generation!==1);
        if(conflict||after.size!==before.size)reject(Error("Объект изменился у другого участника."));
        else{
          history.recordObjectMove(before,after,ink);
          resolve();
        }
      }
    }
    void checkRecovered();notify();
  }
  const physical=createPhysicalPreviews(id=>{
    if(closed||blocked||!options.nativeObjects||state!=="online"||!transport.isMixedAdmitted())return;
    const pose=store.getObjectPose(id);
    return pose?.body?.kind==="graph"&&!pose.body.locked&&!pose.body.hidden?pose.generation:undefined;
  },sample=>{if(writable())transport.sendPhysical(sample)});
  const cursorListeners=new Set<(rows:RemoteCursor[])=>void>();
  const focusListeners=new Set<(command:InkFocusCommand)=>void>();
  const transport=createInkTransport({url:options.url,token:options.token,credentialLease:options.credentialLease,pilotEpoch:options.pilotEpoch,expectedBoard:options.expectedBoard,objectMotion:options.objectMotion,presenceVisibility:options.presenceVisibility,cursorExchange:options.cursorExchange?rows=>{for(const fn of cursorListeners)try{fn(rows)}catch{/* observer only */}}:undefined,store,outbox:trackedOutbox,
    onPhysical:options.nativeObjects?physical.receive:undefined,
    onFocus:command=>{for(const fn of focusListeners)try{fn(command)}catch{/* observer only */}},
    socket:options.socket,schedule:clock.set,cancel:clock.clear,onAppliedBatch:onApplied,onTiming:trace,connectionAdmission:options.connectionAdmission,
    guardMetadata:options.guardMetadata?{...options.guardMetadata,onChange:guardChanged}:undefined,
    mixedOrder:options.mixedOrder?{...options.mixedOrder,onAdmissionChange:notify}:undefined,
    onState(next,reason){
      if(next==="online"&&state!=="online")connectionEpoch++;
      state=next;
      if(next==="blocked"){fail(reason??"transport_blocked");return}
      if(next==="online")void checkRecovered();
      notify();
    }});
  const history=createInkUnifiedHistory({store,author:options.author,enqueue,newId:uid,
    canEdit,canEditObject:()=>options.objectMotion===true&&options.canDraw(),
    objectBounds:options.objectBounds,canRun:()=>writable()&&idle(),onChange:notify,onError:report,
    onObjectError:()=>fail("object_history_conflict")});
  const local=createLocalInkProjection({store,author:options.author,enqueue,newId:uid,clock,
    canBindDraw:transport.canBindDraw,enqueueDraw:ops=>transport.enqueue(ops,true),
    drawInterval:transport.drawInterval,
    retirementMs:()=>state==="online"?transport.getRetirementMs():0,
    inFlightCount:()=>state==="online"?transport.getInFlightCount():0,
    onCompleted:history.recordDraw,onError:report});
  const move=createStreamingInkMove({confirmed:store,base:local,enqueue,newId:uid,clock,
    retirementMs:()=>writable()?transport.getRetirementMs():undefined,
    canEdit:s=>canEdit(s,"move"),onCompleted:history.recordMove,onError:report});
  const erase=createStreamingInkErase({confirmed:store,base:move,enqueue,newId:uid,areaErase:options.areaErase,
    schedulePreview:fn=>clock.set(fn,16),cancelPreview:clock.clear,
    canEdit:s=>canEdit(s,"cut"),onCompleted:history.recordCut,onError:error=>{
      report(error);
      // An invalidated cut owns unsent samples or an uncertain transaction.
      // Surface recovery instead of leaving a supposedly writable editor
      // permanently busy. Let the current store notification finish first.
      if(erase.isInvalid()&&!blocked)void Promise.resolve().then(()=>fail("erase_recovery_required"));
    }});
  const objectMove=createStreamingObjectMove({store,enqueue,newId:uid,clock,bounds:id=>options.objectBounds?.(id),
    retirementMs:()=>writable()?transport.getRetirementMs():undefined,
    canEdit:()=>!closed&&!blocked&&options.objectMotion===true&&options.canDraw(),
    onChange:notify,onError:error=>{report(error);fail("object_move_conflict")},
    canMoveInk:s=>canEdit(s,"move"),onCompleted:history.recordObjectMove});
  const unbind=erase.subscribeChanges((keys,snapshot)=>{
    if(!closed&&!blocked)publish(keys,snapshot);
  });
  // Keep the public readiness query and the actual admission gate identical.
  // Drawing can pipeline. Erasing accepts samples over local pending strokes
  // and waits for their authority before submitting a cut.
  function admissionError(kind:GestureKind){
    if(!writable()||setting||pointer||history.stats().pending||move.isBusy()||objectMove.isBusy()||
       (kind==="cut"?!erase.canBegin():erase.isBusy())||
       (kind!=="draw"&&kind!=="cut"&&local.pendingCount()))return "ink_session_busy";
    if((kind==="draw"||kind==="objectMove")&&!options.canDraw())return "ink_session_read_only";
    if(kind==="objectMove"&&(!options.objectMotion||!options.objectBounds))return "object_motion_not_enabled";
    return null;
  }
  function canStartGesture(kind:GestureKind){return admissionError(kind)===null}
  function admit(kind:GestureKind){
    const reason=admissionError(kind);
    if(reason)throw new Error(reason);
  }
  function requirePointer(kind:GestureKind){
    if(closed||blocked||pointer?.kind!==kind)throw new Error("ink_session_pointer");
    return pointer;
  }
  function startDraw(style:{kind:"pen"|"marker";color:string;weight:number},p:InkPoint){
    admit("draw");
    const id=uid();
    if(transport.isLockedInk(id))throw new Error("protected_object");
    trace?.({phase:"input",samples:1});
    local.start({...style,id},p);pointer={kind:"draw",id};notify();return id;
  }
  function appendDraw(points:readonly InkPoint[]){
    const id=requirePointer("draw").id!;
    if(points.length)trace?.({phase:"input",samples:points.length});
    local.append(id,points);
  }
  async function finishDraw(){
    const id=requirePointer("draw").id!;
    pointer=null;
    try{await local.finish(id)}catch(error){fail("draw_storage_failed");throw error}
    finally{notify()}
  }
  function insertInk(copies:readonly {kind:"pen"|"marker";color:string;weight:number;points:readonly InkPoint[];masks?:readonly import("../../../src/inkAreaMask").InkMask[]}[]){
    admit("draw");
    const strokes=copies.map(({points,...style})=>{
      const id=uid();
      if(transport.isLockedInk(id)||store.getObjectPose(id))throw Error("protected_object");
      return {style:{...style,id},points};
    });
    void local.insert(strokes).catch(error=>{report(error);fail("draw_storage_failed")});
    notify();
    return strokes.map(({style})=>style.id);
  }
  function deleteInk(ids:readonly string[]){
    admit("cut");
    if(erase.isBusy())throw Error("Дождитесь сохранения стирания, чтобы удалить выделение.");
    erase.removeSelection(ids);notify();
  }
  function beginMove(ids:readonly string[]){admit("move");move.begin(ids);pointer={kind:"move"};notify()}
  function updateMove(dx:number,dy:number){requirePointer("move");move.update(dx,dy)}
  function finishMove(){requirePointer("move");pointer=null;move.finish();notify()}
  function beginObjectMove(ids:readonly string[]){admit("objectMove");objectMove.begin(ids);pointer={kind:"objectMove"};notify()}
  function updateObjectMove(dx:number,dy:number){requirePointer("objectMove");objectMove.update(dx,dy)}
  function finishObjectMove(){requirePointer("objectMove");pointer=null;objectMove.finish();notify()}
  function beginErase(p:InkPoint,radius:number,mode:StreamingEraserMode="partial"){
    admit("cut");trace?.({phase:"input",samples:1});
    erase.begin(p,radius,mode);pointer={kind:"cut"};notify();
  }
  function updateEraseSamples(points:readonly InkPoint[]){
    requirePointer("cut");
    if(points.length)trace?.({phase:"input",samples:points.length});
    erase.updateMany(points);
  }
  function updateErase(p:InkPoint){updateEraseSamples([p])}
  function finishErase(){requirePointer("cut");pointer=null;erase.finish();notify()}
  function recovery(){return {draw:local.recovery(),move:move.recovery(),moveIntent:move.recoveryIntent(),
    erase:erase.recovery(),history:history.recovery(),objectMove:objectMove.recovery(),blockedReason}}
  async function readBlockedRecovery(){
    if(!blocked||closed)throw new Error("ink_recovery_requires_blocked_session");
    // All producers have been stopped by fail(). Wait for writes/removals
    // already started before taking the memory snapshot.
    while(storage.size)await Promise.allSettled([...storage]);
    if(closed)throw new Error("ink_recovery_session_closed");
    const memory=recovery();
    return {...memory,draw:flattenRecoveryDraw(memory.draw),sequence:store.getSequence()};
  }
  async function close(force=false){
    if(closing)return closing;
    if(!force&&!blocked&&!idle())throw new Error("ink_session_unfinished_gesture");
    if(!force&&!blocked&&history.stats().pending)throw new Error("ink_session_history_pending");
    const visible=new Set(erase.getIds());
    closed=true;pointer=null;setting?.reject(Error("Сессия закрыта"));setting=null;transport.close();
    publish(visible,true);unbind();listeners.clear();
    // Stop timers first, then settle any already-started storage transactions
    // before an owner releases the exclusive browser lock.
    const snapshot=recovery();
    erase.dispose();move.dispose();local.dispose();objectMove.dispose();history.dispose();
    closing=(async()=>{
      while(storage.size)await Promise.allSettled([...storage]);
      return snapshot;
    })();
    return closing;
  }
  // Explicit read-only confirmed projection; not a second mutable store.
  const confirmedView:Pick<ConfirmedInkStore,"get"|"getIds"|"getSequence"|"hasSnapshot"|"subscribeChanges"|
    "objectMotion"|"getObjectPose"|"getObjectPoseIds"|"subscribeObjectPoses">={
    get:id=>closed||blocked?undefined:store.get(id),
    getIds:()=>closed||blocked?[]:store.getIds(),
    getSequence:store.getSequence,
    objectMotion:store.objectMotion,
    getObjectPose:id=>closed||blocked?undefined:store.getObjectPose(id),
    getObjectPoseIds:()=>closed||blocked?[]:store.getObjectPoseIds(),
    subscribeObjectPoses:fn=>store.subscribeObjectPoses((keys,snapshot)=>{if(!closed&&!blocked)fn(keys,snapshot)}),
    hasSnapshot:()=>!closed&&!blocked&&store.hasSnapshot(),
    subscribeChanges:fn=>store.subscribeChanges((keys,snapshot)=>{if(!closed&&!blocked)fn(keys,snapshot)}),
  };
  return {
    mixedConfirmedView:()=>options.mixedOrder&&!closed&&!blocked?confirmedView:null,
    getConfirmedObjectPose:(id:string)=>confirmedView.getObjectPose(id),
    getConfirmedInk:(id:string)=>confirmedView.get(id),
    mixedLocalGestures:()=>options.mixedOrder&&!closed&&!blocked?{
      getMove:(id:string)=>closed||blocked?undefined:objectMove.getProjectedInk(id)??move.getProjected(id),
      getCut:(id:string)=>closed||blocked?undefined:erase.getCutPreview(id),
      subscribeChanges:(fn:Changes)=>erase.subscribeChanges((keys,snapshot)=>{if(!closed&&!blocked)fn(keys,snapshot)})
    }:null,
    mixedObjectMove:()=>options.objectMotion&&!closed&&!blocked?{
      getProjected:(id:string)=>closed||blocked?undefined:objectMove.getProjected(id),
      subscribeChanges:(fn:Changes)=>objectMove.subscribeChanges((keys,snapshot)=>{if(!closed&&!blocked)fn(keys,snapshot)})
    }:null,
    mixedLocalDraw:()=>options.mixedOrder&&!closed&&!blocked?{
      getPending:(id:string)=>closed||blocked?undefined:local.getPending(id),
      subscribeChanges:(fn:Changes)=>local.subscribeChanges((keys,snapshot)=>{if(!closed&&!blocked)fn(keys,snapshot)})
    }:null,
    get:(id:string)=>closed||blocked?undefined:objectMove.getProjectedInk(id)??erase.get(id),
    getIds:():readonly string[]=>closed||blocked?[]:erase.getIds(),
    subscribeChanges:(fn:Changes)=>{listeners.add(fn);return()=>listeners.delete(fn)},
    start:()=>{if(!closed&&!blocked)transport.start()},
    setPresenceVisible:()=>{if(!closed&&!blocked)transport.setPresenceVisible()},
    sendCursor:(x:number,y:number)=>{if(!closed&&!blocked)transport.setCursor(x,y)},
    subscribeCursors:(fn:(rows:RemoteCursor[])=>void)=>{cursorListeners.add(fn);return()=>{cursorListeners.delete(fn)}},
    physicalPreviews:physical.channel,
    canFocus:transport.canFocus,sendFocus:transport.sendFocus,
    subscribeFocus:(fn:(command:InkFocusCommand)=>void)=>{focusListeners.add(fn);return()=>{focusListeners.delete(fn)}},
    setLayout,getLayout:store.getLayout,setObjects,insertInk,deleteInk,canStartGesture,startDraw,appendDraw,finishDraw,beginMove,updateMove,finishMove,beginObjectMove,updateObjectMove,finishObjectMove,beginErase,updateErase,updateEraseSamples,finishErase,
    resumePath(...args:Parameters<typeof erase.resumePath>){
      admit("cut");erase.resumePath(...args);notify();
    },
    undo:history.undo,redo:history.redo,canUndo:history.canUndo,canRedo:history.canRedo,
    // A temporary lock must not be mistaken for an irrecoverable history
    // conflict. Conservatively disable discard while any lock is observed.
    discardHistoryConflict:(direction:"undo"|"redo")=>
      guardReady()&&!(transport.getGuardState()?.count)&&history.discardConflict(direction),
    isLockedInk:transport.isLockedInk,
    status:()=>({connectionEpoch,state:closed?"closed":blocked?"blocked":state,recovered,sequence:store.getSequence(),
      pointer:pointer?.kind??null,pendingDraw:local.pendingCount(),move:move.isBusy()||objectMove.isBusy(),erase:erase.isBusy(),
      history:history.stats(),inFlight:transport.getInFlightCount(),writable:writable(),
      guards:transport.getGuardState(),blockedReason}),
    recovery,readBlockedRecovery,close,
  };
}
/** Web Locks provide one writer per account/board/writer across tabs, even
 * with duplicated sessionStorage. Fail closed if unavailable. The caller
 * must supply a stable writer identity and explicit board admission. */
export async function openOwnedInkSession(options:OwnedOptions){
  if(![options.author,options.board,options.writer].every(v=>IDENT.test(v)))
    throw new Error("invalid_session_scope");
  if(options.expectedBoard!==undefined&&options.expectedBoard!==options.board)throw Error("ink_session_board_mismatch");
  const locks=options.locks??navigator.locks;
  if(!locks)throw new Error("ink_writer_lock_unavailable");
  const name="lektrus-ink-writer:"+JSON.stringify([options.author,options.board,options.writer]);
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve});
  let granted!:()=>void,denied!:(error:unknown)=>void;
  const acquired=new Promise<void>((resolve,reject)=>{granted=resolve;denied=reject});
  const lease=locks.request(name,{mode:"exclusive",ifAvailable:true},async lock=>{
    if(!lock){denied(new Error("ink_writer_already_open"));return}
    granted();await held;
  });
  void lease.catch(denied);
  await acquired;
  let db:Awaited<ReturnType<typeof openInkOutbox>>|undefined;
  try{
    db=await openInkOutbox(options.author,options.board,options.writer,options.factory,options.pilotEpoch);
    const session=createInkSession(options,db);
    return {...session,
      async pauseRejected(){
        const memory=await session.readBlockedRecovery();
        if(!isResourceRefusal(memory.blockedReason))throw Error("not_resource_refusal");
        return db!.park(memory);
      },
      parked:db.parked,readParked:db.readParked,
      async resumeParked(key:IDBValidKey){
        if(!session.status().writable||!session.canStartGesture("move")||session.status().inFlight)
          throw Error("Дождитесь сохранения изменений.");
        await session.close();
        await db!.readParked(key,true);
      },
      listRetainedOutboxes:db.listRetained,readRetainedOutbox:db.readRetained,
      async exportBlockedRecovery(){
        const memory=await session.readBlockedRecovery();
        // A storage error can be the reason we are blocked. Preserve the
        // in-memory evidence even if IndexedDB itself cannot be read.
        const durable=await db!.readCurrent().then(data=>({status:"read" as const,data}),
          ()=>({status:"unavailable" as const}));
        if(session.status().state!=="blocked")throw new Error("ink_recovery_session_closed");
        return {format:"lektrus-ink-blocked-recovery-v1",account:options.author,board:options.board,
          writer:options.writer,epoch:options.pilotEpoch??null,memory,durable};
      },
      async close(force=false){
      const recovery=await session.close(force);
      db!.close();release();await lease;return recovery;
    }};
  }catch(error){db?.close();release();await lease;throw error}
}

