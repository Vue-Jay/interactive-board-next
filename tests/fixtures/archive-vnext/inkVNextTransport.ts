/** Experimental transport. Durable FIFO survives a disconnect, not an
 * optimistic renderer. Acknowledgment and visible projection are distinct.
 * Do not mount on a board that is still writable by the legacy protocol.
 */
import {INK_PROTOCOL,createConfirmedInkStore} from "./inkVNextStore";
import type {ConfirmedInkStore} from "./inkVNextStore";
import type {RemoteCursor} from "../../../src/boardBroadcast";
import type {InkOutbox,QueuedInkBatch} from "./inkVNextOutbox";
import {isPhysicalSample,type PhysicalSample} from "../../../src/inkPhysicalPreview";
import {canBindInkEdit} from "./inkVNextOutbox";
import {createInkGuardSync} from "./inkVNextGuards";
import {createInkMixedOrderSync} from "./inkVNextMixedWire";
import type {MixedOrderFrame} from "./inkVNextMixedLiveOrder";
import {hasLockedInkTarget} from "./inkVNextGuardAdmission";
import {createInkRejectionBudget,isRetryableInkRejection} from "./inkVNextRetryBudget";
import {checkedInkBoard,matchesInkBoard} from "./inkPilotBoardScope";
import {createQueueConfirmation} from "./inkVNextQueueConfirmation";

export type InkConnectionState="offline"|"connecting"|"syncing"|"online"|"blocked"|"closed";
// Only the admission adapter may identify a transient failure. Never
// reinterpret an authorization, scope or protocol rejection as retryable.
export class InkAdmissionUnavailable extends Error {}
export type InkConnectionAdmission={prepare:(token:string,signal:AbortSignal)=>Promise<void>;revoke:()=>void};
/** Application-only lease; isolated token providers remain unchanged.
 * expiresAt is Unix milliseconds, never inferred from untrusted wire data. */
export type InkCredentialLease={
  read:()=>Promise<{token:string;expiresAt:number}|null>;
  replaced:(token:string)=>boolean;
  now?:()=>number;
};
type Options={
  url:string;token:()=>Promise<string>;credentialLease?:InkCredentialLease;outbox?:InkOutbox;store?:ConfirmedInkStore;pilotEpoch?:number;expectedBoard?:string;objectMotion?:boolean;
  socket?:(url:string)=>WebSocket;onState?:(state:InkConnectionState,reason?:string)=>void;
  onAppliedBatch?:(batch:QueuedInkBatch,sequence:number)=>void;
  onTiming?:(event:InkTimingEvent)=>void;
  windowSize?:number;
  presenceVisibility?:()=>boolean;
  cursorExchange?:(rows:RemoteCursor[])=>void;
  onPhysical?:(sample:PhysicalSample|null)=>void;
  onFocus?:(command:InkFocusCommand)=>void;
  connectionAdmission?:InkConnectionAdmission;
  guardMetadata?:{refreshMs?:number;onChange?:()=>void};
  mixedOrder?:{onFrame:(frame:MixedOrderFrame|null)=>boolean|void;requireAcceptedFrame?:boolean;onAdmissionChange?:()=>void};
  schedule?:(fn:()=>void,ms:number)=>number;cancel?:(id:number)=>void;
};
export type InkTimingEvent={phase:"input"|"outbox"|"send"|"receive"|"apply"|"ack"|"retire"|"projection"|"render_commit"|"next_frame";
  requestId?:string;sequence?:number;samples?:number;elapsedMs?:number};
export type InkFocusCommand={senderName:string;centerX:number;centerY:number;zoom:number};
const ACK_TIMEOUT=15000, HEARTBEAT=10000, MAX_BUFFER=1024*1024;
const CONNECTION_ADMISSION_TIMEOUT=120000;
const MAX_IN_FLIGHT_BYTES=2*1024*1024;
function record(x:unknown):Record<string,unknown>{
  if(!x||typeof x!=="object"||Array.isArray(x))throw new Error("invalid_socket_frame");
  return x as Record<string,unknown>;
}
function seq(x:unknown):number{
  if(typeof x!=="number"||!Number.isSafeInteger(x)||x<0)throw new Error("invalid_sequence");
  return x;
}
function ackWatermark(frame:Record<string,unknown>,batch:QueuedInkBatch):number{
  if(frame.request_id!==batch.requestId||!Array.isArray(frame.receipts))throw new Error("unexpected_ack");
  const ids=(JSON.parse(batch.wire).operations as Record<string,unknown>[]).map(op=>op.op_id);
  if(frame.receipts.length!==ids.length)throw new Error("incomplete_ack");
  let max=0;const seen=new Set<number>();
  for(let i=0;i<ids.length;i++){
    const r=record(frame.receipts[i]),n=seq(r.sequence);
    if(r.op_id!==ids[i]||!n||seen.has(n)||typeof r.duplicate!=="boolean")throw new Error("invalid_ack");
    seen.add(n);max=Math.max(max,n);
  }
  return max;
}
export function createInkTransport(options:Options){
  const objectMotion=options.objectMotion===true;
  const store=options.store??createConfirmedInkStore(undefined,objectMotion);
  if(store.objectMotion()!==objectMotion)throw Error("object_motion_capability_mismatch");
  // No queue means a receive-only transport, including catch-up/reconnect.
  const outbox=options.outbox;
  const socket=options.socket??(url=>new WebSocket(url));
  const schedule=options.schedule??((fn,ms)=>window.setTimeout(fn,ms));
  const cancel=options.cancel??(id=>window.clearTimeout(id));
  let ws:WebSocket|null=null,epoch=0,stopped=false,blocked=false,ready=false,caught=false,forceSnapshot=false;
  let lastPresenceSent:boolean|undefined;
  let physicalCapable=false;
  let cursorCapable=false,focusCapable=false,cursorTimer:number|undefined,cursorAwaiting=false,cursorSentAt=0;
  let cursorPosition:[number,number]|null=null;
  let attempt=0,state:InkConnectionState="offline",retry:number|undefined,watch:number|undefined,heartbeat:number|undefined;
  let admissionAbort:AbortController|undefined,rotation:number|undefined;
  const lease=options.credentialLease,now=lease?.now??Date.now;
  let credential:{token:string;expiresAt:number}|undefined;
  const ROTATION_LEAD=55000,HARD_LEAD=20000;
  const pilotEpoch=options.pilotEpoch;
  const expectedBoard=checkedInkBoard(options.expectedBoard);
  if(objectMotion&&(pilotEpoch===undefined||expectedBoard===undefined))throw Error("object_motion_scope_required");
  if(pilotEpoch!==undefined&&(!Number.isSafeInteger(pilotEpoch)||pilotEpoch<1))throw new Error("invalid_pilot_epoch");
  const windowSize=options.windowSize??4;
  if(!Number.isInteger(windowSize)||windowSize<1||windowSize>8)throw new Error("invalid_pipeline_window");
  // Include the confirmed echo and IndexedDB retirement, not just the
  // socket ACK. A slot in this ordered window isn't reusable until then.
  const monotonic=()=>globalThis.performance?.now()??Date.now();
  let retirementMs:number|undefined;
  type Flight={batch:QueuedInkBatch;ack?:number;timeout:number;sentAt:number};
  const pending=new Map<string,Flight>();
  const rejectionBudget=createInkRejectionBudget();
  let drawBound=false,editBound=false,objectBound=false,layeredBound=false;
  const confirmation=createQueueConfirmation({
    read:outbox?.retiredPrefix?()=>outbox.retiredPrefix!():undefined,
    canSend:()=>!!ws&&ready&&caught&&!stopped&&!blocked&&pending.size===0&&ws.readyState===1&&ws.bufferedAmount<=MAX_BUFFER,
    sequence:()=>store.getSequence(),
    send:claim=>send(JSON.stringify({type:"queue_retire",request_id:claim.requestId,receipt_through:claim.receiptThrough})),
  });
  // A short peek under the exclusive writer lease covers the entire FIFO.
  // Removing its acknowledged prefix cannot expose any more unsent rows.
  // If enqueue completes during peek, keep the newer notification pending.
  let enqueueVersion=0,drainedVersion=-1;
  let pumping=false,repump=false,guardDeferred=false,bufferRetry:number|undefined,bufferDeadline:number|undefined;
  const setState=(next:InkConnectionState,reason?:string)=>{
    state=next;
    try{options.onState?.(next,reason)}catch{/* UI cannot corrupt transport */}
  };
  function clearTimer(timer:number|undefined){if(timer!==undefined)cancel(timer)}
  function reset(){
    epoch++;
    admissionAbort?.abort();admissionAbort=undefined;
    try{options.connectionAdmission?.revoke()}catch{/* continue closing the socket */}
    clearTimer(watch);clearTimer(heartbeat);clearTimer(retry);clearTimer(rotation);
    watch=heartbeat=retry=rotation=undefined;credential=undefined;
    ready=caught=drawBound=editBound=objectBound=layeredBound=false;guardDeferred=false;
    clearTimer(bufferRetry);clearTimer(bufferDeadline);bufferRetry=bufferDeadline=undefined;
    for(const entry of pending.values())clearTimer(entry.timeout);
    drainedVersion=-1;pending.clear();retirementMs=undefined;store.abortSnapshot();
    const old=ws;ws=null;
    if(old){old.onopen=old.onmessage=old.onclose=old.onerror=null;try{old.close()}catch{/* already closed */}}
    guard?.reset();mixed?.reset();confirmation.reset();
    physicalCapable=false;
    clearTimer(cursorTimer);cursorTimer=undefined;cursorCapable=focusCapable=cursorAwaiting=false;cursorPosition=null;cursorSentAt=0;
    try{options.cursorExchange?.([]);options.onPhysical?.(null)}catch{/* observer only */}
  }
  function reconnect(reason:string,full=false,minimumDelay=0){
    if(stopped||blocked)return;
    forceSnapshot ||= full;
    reset();setState("offline",reason);
    if(stopped||blocked)return;
    const delay=Math.max(minimumDelay,Math.min(10000,250*2**Math.min(attempt++,6)));
    retry=schedule(()=>{retry=undefined;void connect()},delay);
  }
  function block(reason:string){
    if(stopped)return;
    blocked=true;reset();setState("blocked",reason);
  }
  function replacementKnown(){
    if(!lease||!credential)return false;
    try{return lease.replaced(credential.token)||credential.expiresAt<=now()}catch{return false}
  }
  function armRotation(){
    if(!credential||!lease)return;
    const generation=epoch;
    clearTimer(rotation);
    // Allow ordinary ACK+watermark retirement until the hard deadline.
    // The durable FIFO still preserves exact bytes if a batch remains.
    const rotate=()=>{
      rotation=undefined;
      if(generation!==epoch||stopped||blocked||!credential)return;
      if(pending.size&&credential.expiresAt-now()>HARD_LEAD&&!replacementKnown()){
        rotation=schedule(rotate,250);return;
      }
      reconnect("credential_rotation");
    };
    const remaining=credential.expiresAt-now();
    // A concurrent legacy socket may briefly defer shared refresh. Avoid
    // reconnecting every second on the same still-valid short lease.
    rotation=schedule(rotate,remaining>ROTATION_LEAD?remaining-ROTATION_LEAD:
      Math.max(1000,Math.min(5000,remaining-HARD_LEAD)));
  }
  function arm(){
    clearTimer(watch);
    watch=schedule(()=>reconnect("response_timeout"),ACK_TIMEOUT);
  }
  function send(value:string){
    if(!ws||ws.readyState!==1||ws.bufferedAmount>MAX_BUFFER)throw new Error("socket_backpressure");
    ws.send(value);
  }
  function syncPresence(){
    if(!options.presenceVisibility||!ready||!ws||stopped||blocked)return;
    const visible=options.presenceVisibility();
    if(visible===lastPresenceSent)return;
    try{send(JSON.stringify({type:"presence_visibility",visible}));lastPresenceSent=visible}
    catch{reconnect("presence_update_failed")}
  }
  // Cursor traffic is optional, lossy and paced separately from durable ink.
  // At most one outstanding exchange; skip a congested socket or hidden tab.
  function pollCursors(){
    if(!options.cursorExchange||!cursorCapable||!caught||!ready||stopped||blocked||cursorTimer!==undefined)return;
    cursorTimer=schedule(()=>{
      cursorTimer=undefined;
      // A rate-limited or lost ephemeral response must not stall presence forever.
      if(cursorAwaiting&&Date.now()-cursorSentAt>=3000)cursorAwaiting=false;
      if(!cursorAwaiting&&ws?.readyState===1&&ws.bufferedAmount<32768&&
        (typeof document==="undefined"||!document.hidden)){
        const position=options.presenceVisibility?.()===false?null:cursorPosition;
        cursorPosition=null;
        try{send(JSON.stringify({type:"cursor_exchange",position}));cursorAwaiting=true;cursorSentAt=Date.now()}catch{/* Drop ephemeral traffic. */}
      }
      pollCursors();
    },300);
  }
  function setCursor(x:number,y:number){
    if(!options.cursorExchange||!caught||!cursorCapable||options.presenceVisibility?.()===false)return;
    if(Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=1e8&&Math.abs(y)<=1e8)cursorPosition=[x,y];
  }
  function sendPhysical(sample:PhysicalSample){
    if(!physicalCapable||!caught||!ready||stopped||blocked||ws?.readyState!==1||ws.bufferedAmount>=32768||
        options.presenceVisibility?.()===false||!isPhysicalSample(sample))return;
    try{send(JSON.stringify({...sample,type:"physical_preview"}))}catch{/* Ephemeral, never retry. */}
  }
  const canFocus=()=>focusCapable&&caught&&ready&&!stopped&&!blocked&&ws?.readyState===1&&ws.bufferedAmount<32768&&options.presenceVisibility?.()!==false;
  function sendFocus(targets:readonly string[],x:number,y:number,zoom:number):boolean{
    if(!canFocus()||!targets.length||targets.length>64||!targets.every(id=>/^[0-9a-f-]{36}$/i.test(id))||
      !Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>1e8||Math.abs(y)>1e8||!Number.isFinite(zoom)||zoom<.1||zoom>8)return false;
    try{send(JSON.stringify({type:"focus_view",targets:[...new Set(targets)],center:[x,y],zoom}));return true}catch{return false}
  }
  // Explicit opt-in; legacy clients and existing browser load fixtures send no metadata queries.
  const guard=options.guardMetadata?createInkGuardSync({schedule,cancel,
    refreshMs:options.guardMetadata.refreshMs,onChange(){
      try{options.guardMetadata?.onChange?.()}catch{/* observer only */}
      if(guardDeferred&&guard?.status().ready&&caught&&!stopped&&!blocked)void pump();
    },
    sequence:()=>store.getSequence(),
    canSend:()=>!!ws&&ready&&caught&&!stopped&&!blocked&&ws.readyState===1&&ws.bufferedAmount<=MAX_BUFFER,
    send:frame=>send(JSON.stringify(frame)),onFailure:reason=>reconnect(reason),
  }):null;
  let mixedAdmitted=!options.mixedOrder?.requireAcceptedFrame;
  const mixed=options.mixedOrder?createInkMixedOrderSync({schedule,cancel,
    sequence:()=>store.getSequence(),
    canSend:()=>!!ws&&ready&&caught&&!stopped&&!blocked&&ws.readyState===1&&ws.bufferedAmount<=MAX_BUFFER,
    send:frame=>send(JSON.stringify(frame)),onFrame:frame=>{
      if(options.mixedOrder?.requireAcceptedFrame){
        const before=mixedAdmitted;
        if(!frame)mixedAdmitted=false;
        let accepted=false;
        try{accepted=options.mixedOrder.onFrame(frame)===true}catch{/* fail closed */}
        mixedAdmitted=!!frame&&accepted;
        if(before!==mixedAdmitted)try{options.mixedOrder.onAdmissionChange?.()}catch{/* observer only */}
        if(mixedAdmitted&&!before)void pump();
        return mixedAdmitted;
      }else options.mixedOrder?.onFrame(frame);
    },
    onFailure:reason=>reconnect(reason),
  }):null;
  function ping(){
    clearTimer(heartbeat);
    heartbeat=schedule(()=>{
      if(!ws||stopped||blocked)return;
      // Do not extend an outstanding write or synchronization deadline.
      try{send('{"type":"ping"}');if(watch===undefined)arm()}catch{reconnect("heartbeat_failed");return}
      // Coalesce reports outside the per-operation/ACK hot path.
      void confirmation.poll();
      ping();
    },HEARTBEAT);
  }
  function bufferWait(){
    if(bufferRetry===undefined)bufferRetry=schedule(()=>{bufferRetry=undefined;void pump()},20);
    if(bufferDeadline===undefined)bufferDeadline=schedule(()=>reconnect("buffer_timeout"),ACK_TIMEOUT);
  }
  function clearBufferWait(){
    clearTimer(bufferRetry);clearTimer(bufferDeadline);
    bufferRetry=bufferDeadline=undefined;
  }
  async function pump(){
    if(!outbox)return;
    if(pumping){repump=true;return}
    if(!caught||!ready||!ws||stopped||blocked)return;
    pumping=true;
    const generation=epoch;
    try{
      // Retire only a contiguous, durably acknowledged and applied prefix.
      // Never delete a later row around a rejected or uncertain predecessor.
      while(pending.size){
        const ready=[];
        for(const entry of pending.values()){
          if(entry.ack===undefined||store.getSequence()<entry.ack)break;
          ready.push({batch:entry.batch,receiptThrough:entry.ack,timeout:entry.timeout,sentAt:entry.sentAt});
          if(!outbox.removePrefix)break;
        }
        if(!ready.length)break;
        if(ready.length>1)await outbox.removePrefix!(ready);
        else await outbox.remove(ready[0].batch,ready[0].receiptThrough);
        rejectionBudget.progress();
        // All of these rows are now durable retirements, even if a callback
        // or a socket reset changed the epoch during the IDB transaction.
        for(const {batch,receiptThrough,timeout,sentAt} of ready){
          if(generation===epoch){
            const elapsed=Math.max(0,monotonic()-sentAt);
            retirementMs=retirementMs===undefined?elapsed:retirementMs*.75+elapsed*.25;
          }
          try{options.onAppliedBatch?.(batch,receiptThrough)}catch{/* observer only */}
          options.onTiming?.({phase:"retire",requestId:batch.requestId,sequence:receiptThrough});
          if(generation===epoch){clearTimer(timeout);pending.delete(batch.requestId)}
        }
        if(generation!==epoch)return;
      }
      if(generation!==epoch||!caught||!ready||!ws||stopped||blocked)return;
      if(pending.size>=windowSize){clearBufferWait();return}
      // Gate only new sends; ACK/echo retirement above is independent of
      // metadata readiness. A deferred pump resumes once, not every poll.
      if(guard&&!guard.status().ready){guardDeferred=true;clearBufferWait();return}
      guardDeferred=false;
      if(!mixedAdmitted||drainedVersion===enqueueVersion){clearBufferWait();return}
      const peekVersion=enqueueVersion;
      const batches=await outbox.peek(windowSize);
      if(generation!==epoch||!caught||!ready||!ws||stopped||blocked)return;
      if(guard&&!guard.status().ready){guardDeferred=true;clearBufferWait();return}
      if(!mixedAdmitted)return;
      let bytes=0;
      for(const entry of pending.values())bytes+=entry.batch.bytes;
      let lastKey=0;
      for(const batch of batches){
        if(!Number.isSafeInteger(batch.key)||batch.key<=lastKey)throw new Error("invalid_outbox_order");
        lastKey=batch.key;
        const existing=pending.get(batch.requestId);
        if(existing){
          if(existing.batch.key!==batch.key||existing.batch.wire!==batch.wire)throw new Error("outbox_identity_mismatch");
          continue;
        }
        if(pending.size>=windowSize||bytes+batch.bytes>MAX_IN_FLIGHT_BYTES)break;
        // Stop at the first protected durable batch. Neither it nor a
        // dependent suffix may be dropped, rewritten, or sent around it.
        if(guard&&hasLockedInkTarget(JSON.parse(batch.wire).operations,guard.isLocked)){
          block("protected_object");return;
        }
        if(ws.bufferedAmount+batch.bytes>MAX_BUFFER){bufferWait();return}
        clearBufferWait();
        // Server serially commits batches and stops at the first rejection.
        const timeout=schedule(()=>reconnect("batch_timeout"),ACK_TIMEOUT);
        pending.set(batch.requestId,{batch,timeout,sentAt:monotonic()});
        try{send(batch.wire)}catch{reconnect("send_failed");return}
        options.onTiming?.({phase:"send",requestId:batch.requestId});
        bytes+=batch.bytes;
      }
      if(generation===epoch&&batches.length<windowSize&&batches.every(b=>pending.has(b.requestId)))
        drainedVersion=peekVersion;
      clearBufferWait();
    }catch{if(generation===epoch)block("outbox_storage_error")}
    finally{
      pumping=false;
      if(repump){repump=false;void pump()}
    }
  }
  function retireIfReady(){
    // Incoming peer geometry does not create durable local work. A pump
    // caused by ACK/echo is useful only when the FIFO head can retire.
    // Enqueue completion, catch-up and buffer retry still pump independently.
    const first=pending.values().next().value as Flight|undefined;
    if(first?.ack!==undefined&&store.getSequence()>=first.ack)void pump();
  }
  function message(raw:unknown){
    if(typeof raw!=="string"||raw.length>1024*1024)throw new Error("oversized_socket_frame");
    const frame=record(JSON.parse(raw));
    if(frame.type==="ready"){
      if(ready||frame.protocol!==INK_PROTOCOL)throw new Error("protocol_mismatch");
      if(frame.pilot_epoch!==pilotEpoch){block("pilot_epoch_mismatch");return}
      if(frame.object_motion!==(objectMotion?true:undefined)){block("object_motion_capability_mismatch");return}
      if(!matchesInkBoard(expectedBoard,frame.board_id)){block("pilot_board_mismatch");return}
      if(frame.queue_retirement_observation===true)confirmation.enable();
      drawBound=!!expectedBoard&&frame.draw_receipts===2&&!!outbox?.enqueueDraw;
      editBound=!!expectedBoard&&frame.edit_receipts===2&&!!outbox?.enqueueEdit;
      objectBound=objectMotion&&frame.object_receipts===2;
      layeredBound=objectBound&&frame.layered_receipts===2;
      cursorCapable=frame.cursor_exchange===true&&!!options.cursorExchange;
      focusCapable=cursorCapable&&frame.focus_view===true;
      physicalCapable=objectMotion&&cursorCapable&&frame.physical_previews===true&&!!options.onPhysical;
      ready=true;setState("syncing");arm();syncPresence();return;
    }
    if(!ready)throw new Error("missing_ready");
    if(frame.type==="caught_up"){
      if(!store.hasSnapshot()||seq(frame.sequence)!==store.getSequence())throw new Error("catchup_watermark");
      caught=true;forceSnapshot=false;attempt=0;
      clearTimer(watch);watch=undefined;
      setState("online");
      if(caught&&ready&&ws&&!stopped&&!blocked){guard?.caughtUp();mixed?.caughtUp()}
      if(physicalCapable)send(JSON.stringify({type:"watch_physics"}));
      void pump();void confirmation.poll();pollCursors();return;
    }
    if(frame.type==="physical_previews"){
      if(physicalCapable&&caught&&Array.isArray(frame.samples)&&frame.samples.length<=64)
        for(const sample of frame.samples)if(isPhysicalSample(sample)){
          try{options.onPhysical?.(sample)}catch{/* observer only */}
        }
      return;
    }
    if(frame.type==="cursor_exchange"){
      if(!cursorCapable||!cursorAwaiting)return;
      cursorAwaiting=false;
      if(!Array.isArray(frame.cursors)||frame.cursors.length>64)return;
      const rows:RemoteCursor[]=[];
      for(const row of frame.cursors){
        if(!row||typeof row.user_id!=="string"||typeof row.name!=="string"||
          !(row.role==="owner"||row.role==="editor"||row.role==="viewer")||
          typeof row.x!=="number"||typeof row.y!=="number"||!Number.isFinite(row.x)||!Number.isFinite(row.y))continue;
        rows.push({userId:row.user_id,name:row.name,role:row.role,x:row.x,y:row.y,updatedAt:Date.now()});
      }
      try{options.cursorExchange?.(rows)}catch{/* observer only */}
      const f=frame.focus;
      if(focusCapable&&caught&&f&&typeof f==="object"&&!Array.isArray(f)){
        const cmd=f as Record<string,unknown>,center=cmd.center,zoom=cmd.zoom;
        if(typeof cmd.sender_name==="string"&&Array.isArray(center)&&center.length===2&&
          center.every(v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=1e8)&&
          typeof zoom==="number"&&Number.isFinite(zoom)&&zoom>=.1&&zoom<=8){
          try{options.onFocus?.({senderName:cmd.sender_name,centerX:center[0],centerY:center[1],zoom})}catch{/* observer only */}
        }
      }
      return;
    }
    if(frame.type==="queue_retirement_observed"){
      confirmation.receive(frame);return;
    }
    if(frame.type==="pong"){
      if(caught){clearTimer(watch);watch=undefined}
      return;
    }
    if(frame.type==="mixed_order"){
      if(!mixed)throw new Error("unexpected_mixed_order");
      mixed.receive(frame);return;
    }
    if(frame.type==="guard_page"){
      if(!guard)throw new Error("unexpected_guard_page");
      guard.receive(frame);return;
    }
    if(frame.type==="snapshot_begin"){
      caught=false;clearTimer(cursorTimer);cursorTimer=undefined;cursorPosition=null;
      try{options.cursorExchange?.([]);options.onPhysical?.(null)}catch{/* observer only */}
      guard?.suspend();mixed?.suspend();setState("syncing");arm();
    }
    if(frame.type==="snapshot_begin"||frame.type==="snapshot_part"||frame.type==="object_pose_part"||frame.type==="snapshot_end"||frame.type==="operations"){
      const receive=frame.type==="operations"&&options.onTiming?monotonic():undefined;
      if(receive!==undefined)options.onTiming!({phase:"receive",sequence:seq(frame.through)});
      const oldIds=mixed?store.getIds():null,oldObjects=mixed?store.getObjectPoseIds():null;
      const applied=store.apply(frame);
      if(receive!==undefined)options.onTiming!({phase:"apply",sequence:store.getSequence(),elapsedMs:monotonic()-receive});
      if(caught){
        guard?.geometryAdvanced();
        mixed?.geometryAdvanced(applied.snapshotInstalled||oldIds!==store.getIds()||oldObjects!==store.getObjectPoseIds(),frame);
      }
      if(!caught)arm();
      retireIfReady();return;
    }
    if(frame.type==="ack"){
      const entry=typeof frame.request_id==="string"?pending.get(frame.request_id):undefined;
      if(!entry||entry.ack!==undefined)throw new Error("unexpected_ack");
      const expected=[...pending.values()].find(e=>e.ack===undefined);
      if(entry!==expected)throw new Error("out_of_order_ack");
      entry.ack=ackWatermark(frame,entry.batch);
      options.onTiming?.({phase:"ack",requestId:entry.batch.requestId,sequence:entry.ack});
      retireIfReady();return;
    }
    if(frame.type==="rejected"){
      const expected=[...pending.values()].find(e=>e.ack===undefined);
      if(!expected||frame.request_id!==expected.batch.requestId||typeof frame.reason!=="string")
        throw new Error("unexpected_rejection");
      if(isRetryableInkRejection(frame.reason)){
        const decision=rejectionBudget.reject(frame.reason);
        if(decision.blockedReason!==null)block(decision.blockedReason);
        else reconnect(frame.reason,false,decision.delayMs);
      }else block(frame.reason); // preserve rejected batch and following edits
      return;
    }
    throw new Error("unknown_socket_frame");
  }
  async function connect(){
    if(stopped||blocked||ws)return;
    const generation=++epoch;
    setState("connecting");
    if(generation!==epoch||stopped||blocked)return;
    arm(); // token lookup can stall too; invalidate the attempt on timeout
    try{
      const value=lease?await lease.read():undefined;
      const token=lease?value?.token:await options.token();
      if(generation!==epoch||stopped||blocked)return;
      if(lease){
        if(!value||typeof token!=="string"||!token||!Number.isSafeInteger(value.expiresAt)||value.expiresAt<=now()){
          block("credential_unavailable");return;
        }
        credential=value;
        armRotation();
      }
      if(typeof token!=="string"||!token){block("credential_unavailable");return;}
      if(options.connectionAdmission){
        const controller=new AbortController();admissionAbort=controller;
        clearTimer(watch);
        watch=schedule(()=>block("connection_admission_timeout"),CONNECTION_ADMISSION_TIMEOUT);
        try{await options.connectionAdmission.prepare(token,controller.signal)}
        catch(error){if(generation===epoch&&!stopped&&!blocked){
          if(replacementKnown())reconnect("credential_replaced");
          else if(error instanceof InkAdmissionUnavailable)reconnect("admission_unavailable");
          else block("connection_admission_denied");
        }return}
        if(generation!==epoch||stopped||blocked||controller.signal.aborted)return;
      }
      const next=socket(options.url);ws=next;arm();
      next.onopen=()=>{
        if(generation!==epoch)return;
        try{
          lastPresenceSent=options.presenceVisibility?.();
          send(JSON.stringify({type:"hello",protocol:INK_PROTOCOL,token,after:!forceSnapshot&&store.hasSnapshot()?store.getSequence():null,
            ...(lastPresenceSent===undefined?{}:{presence_visible:lastPresenceSent}),
            ...(options.cursorExchange?{cursor_exchange:true}:{}),
            ...(pilotEpoch===undefined?{}:{pilot_epoch:pilotEpoch}),
            ...(expectedBoard===undefined?{}:{board_id:expectedBoard}),
            ...(objectMotion?{object_motion:true}:{})}));
          arm();ping();
        }catch{reconnect("hello_failed")}
      };
      next.onmessage=event=>{
        if(generation!==epoch)return;
        try{message(event.data)}catch{reconnect("protocol_error",true)}
      };
      next.onerror=()=>{if(generation===epoch)reconnect("network_error")};
      next.onclose=event=>{
        if(generation!==epoch)return;
        // Do not turn a permission/protocol refusal into an endless retry.
        // Only a locally known expired or replaced bearer warrants a fresh
        // authenticated entry; the new grant must still match board/role/epoch.
        if((event.code===4401||event.code===4403)&&replacementKnown())reconnect("credential_replaced");
        else if([4400,4401,4403].includes(event.code))block("session_or_protocol_rejected");
        else reconnect("disconnected");
      };
    }catch{if(generation===epoch)reconnect("connect_failed")}
  }
  return {
    store,getState:()=>state,getInFlightCount:()=>pending.size,
    // Keep room for a finish or a burst. Full windows retain conservative
    // coalescing until ACKs drain. Reset the estimate on every new socket.
    getRetirementMs:()=>retirementMs,
    drawInterval:()=>retirementMs===undefined||pending.size>=windowSize?undefined:
      Math.ceil(retirementMs/Math.max(1,windowSize-1)),setPresenceVisible:syncPresence,setCursor,canFocus,sendFocus,sendPhysical,
    getGuardState:()=>guard?.status()??null,
    refreshMixedOrder:()=>mixed?.request(),
    isMixedAdmitted:()=>mixedAdmitted,
    isLockedInk:(id:string)=>guard?.isLocked(id)??false,
    start:()=>{if(!stopped&&!blocked&&!ws&&retry===undefined&&state!=="connecting")void connect()},
    canBindDraw:()=>drawBound,
    async enqueue(operations:readonly Record<string,unknown>[],bindDraw=false,policy?:{atomicSelection:true}){
      if(!outbox)throw new Error("transport_read_only");
      if(stopped||blocked)throw new Error("transport_not_writable");
      try{
        const queuedAt=options.onTiming?monotonic():undefined;
        if(bindDraw&&(!drawBound||!outbox.enqueueDraw))throw Error("draw_binding_not_negotiated");
        const batch=await (bindDraw?outbox.enqueueDraw!(operations):
          editBound&&canBindInkEdit(operations,objectBound,layeredBound)?outbox.enqueueEdit!(operations):outbox.enqueue(operations));
        if(queuedAt!==undefined)options.onTiming!({phase:"outbox",requestId:batch.requestId,elapsedMs:monotonic()-queuedAt});
        enqueueVersion++;void pump();return batch;
      }catch(error){
        // The outbox checks the final UTF-8 size, including bound IDs,
        // before adding a row. A rejected atomic selection has no unsent
        // samples or committed prefix. Keep streaming failures fail-closed.
        if(policy?.atomicSelection&&error instanceof Error&&error.message==="outbox_batch_too_large")
          throw Error("Слишком большое выделение. Разделите его на части.");
        block(error instanceof Error&&error.message==="outbox_capacity"?"outbox_capacity":"outbox_storage_error");
        throw error;
      }
    },
    // Explicit recovery after credentials/permissions are fixed; no implicit
    // deletion or rewrite of a rejected operation.
    retry:()=>{if(!stopped&&blocked){blocked=false;attempt=0;rejectionBudget.progress();void connect()}},
    close:()=>{stopped=true;reset();setState("closed")},
  };
}
