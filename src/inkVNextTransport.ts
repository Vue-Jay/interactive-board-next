/** Experimental transport. Durable FIFO survives a disconnect, not an
 * optimistic renderer. Acknowledgment and visible projection are distinct.
 * Do not mount on a board that is still writable by the legacy protocol.
 */
import {INK_PROTOCOL,createConfirmedInkStore} from "./inkVNextStore";
import type {ConfirmedInkStore} from "./inkVNextStore";
import type {RemoteCursor} from "./boardBroadcast";
import type {InkOutbox,QueuedInkBatch,TerminalSweepRejection} from "./inkVNextOutbox";
import {canBindInkEdit,isBoundInkSweep,isMixedInkTranslation,isOutboxQuotaError} from "./inkVNextOutbox";
import {createInkGuardSync} from "./inkVNextGuards";
import {createInkMixedOrderSync} from "./inkVNextMixedWire";
import type {MixedOrderFrame} from "./inkVNextMixedLiveOrder";
import {hasLockedInkTarget} from "./inkVNextGuardAdmission";
import {createInkRejectionBudget,isRetryableInkRejection} from "./inkVNextRetryBudget";
import {checkedInkBoard,matchesInkBoard} from "./inkPilotBoardScope";
import {createQueueConfirmation} from "./inkVNextQueueConfirmation";
import {boardIdleAge,boardIdleExpired,boardIdleRemaining} from "./boardIdle";

export type InkConnectionState="offline"|"connecting"|"syncing"|"online"|"blocked"|"closed";
export type InkConnectionAdmission={prepare:(token:string,signal:AbortSignal)=>Promise<void>;revoke:()=>void};
/** Application-only lease; isolated token providers remain unchanged.
 * expiresAt is Unix milliseconds, never inferred from untrusted wire data. */
export type InkCredentialLease={
  read:()=>Promise<{token:string;expiresAt:number}|null>;
  replaced:(token:string)=>boolean;
  pendingReplacement?:(token:string)=>Promise<string|null>|null;
  now?:()=>number;
};
type Options={
  url:string;token:()=>Promise<string>;credentialLease?:InkCredentialLease;outbox?:InkOutbox;store?:ConfirmedInkStore;pilotEpoch?:number;expectedBoard?:string;objectMotion?:boolean;
  socket?:(url:string)=>WebSocket;onState?:(state:InkConnectionState,reason?:string)=>void;
  onAppliedBatch?:(batch:QueuedInkBatch,sequence:number)=>void;
  onRejectedSweep?:(evidence:TerminalSweepRejection)=>void;
  gestureActive?:()=>boolean;
  windowSize?:number;
  presenceVisibility?:()=>boolean;
  pageHidden?:()=>boolean;
  idleNow?:()=>number;
  cursorExchange?:(rows:RemoteCursor[])=>void;
  onFocus?:(command:InkFocusCommand)=>void;
  connectionAdmission?:InkConnectionAdmission;
  guardMetadata?:{refreshMs?:number;onChange?:()=>void};
  mixedOrder?:{onFrame:(frame:MixedOrderFrame|null)=>boolean|void;requireAcceptedFrame?:boolean;onAdmissionChange?:()=>void};
  schedule?:(fn:()=>void,ms:number)=>number;cancel?:(id:number)=>void;
};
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
  const ops=JSON.parse(batch.wire).operations as Record<string,unknown>[];
  const ids=ops.map(op=>op.op_id),mixed=isMixedInkTranslation(ops);
  if(frame.receipts.length!==ids.length)throw new Error("incomplete_ack");
  let max=0,previous=0,duplicate:boolean|undefined;const seen=new Set<number>();
  for(let i=0;i<ids.length;i++){
    const r=record(frame.receipts[i]),n=seq(r.sequence);
    if(r.op_id!==ids[i]||!n||seen.has(n)||typeof r.duplicate!=="boolean")throw new Error("invalid_ack");
    if(mixed&&i>0&&(n!==previous+1||r.duplicate!==duplicate))throw new Error("invalid_mixed_translation_ack");
    previous=n;duplicate=r.duplicate;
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
  const idleNow=options.idleNow??(()=>Date.now());
  let hiddenSince:number|null=null,idleTimer:number|undefined,idlePaused=false;
  let backgroundCapable=false,backgroundSent=false;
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
  let drawBound=false,editBound=false,objectBound=false,mixedTranslation=false,terminalSweep=false;
  // Rejection stops the socket reader. Preserve only validated proof across
  // the reconnect; the source itself remains in the durable FIFO until settled.
  let negative:TerminalSweepRejection|null=null;
  const confirmation=createQueueConfirmation({
    read:outbox?.retiredPrefix?()=>outbox.retiredPrefix!():undefined,
    canSend:()=>!!ws&&ready&&caught&&!stopped&&!blocked&&pending.size===0&&ws.readyState===1&&ws.bufferedAmount<=MAX_BUFFER,
    sequence:()=>store.getSequence(),
    send:claim=>send(JSON.stringify({type:"queue_retire",request_id:claim.requestId,receipt_through:claim.receiptThrough})),
  });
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
    ready=caught=drawBound=editBound=objectBound=mixedTranslation=terminalSweep=false;guardDeferred=false;
    backgroundCapable=backgroundSent=false;
    clearTimer(bufferRetry);clearTimer(bufferDeadline);bufferRetry=bufferDeadline=undefined;
    for(const entry of pending.values())clearTimer(entry.timeout);
    pending.clear();retirementMs=undefined;store.abortSnapshot();
    const old=ws;ws=null;
    if(old){old.onopen=old.onmessage=old.onclose=old.onerror=null;try{old.close()}catch{/* already closed */}}
    guard?.reset();mixed?.reset();confirmation.reset();
    clearTimer(cursorTimer);cursorTimer=undefined;cursorCapable=focusCapable=cursorAwaiting=false;cursorPosition=null;cursorSentAt=0;
    try{options.cursorExchange?.([])}catch{/* observer only */}
  }
  function reconnect(reason:string,full=false,minimumDelay=0,replacement?:string){
    if(stopped||blocked)return;
    forceSnapshot ||= full;
    if(options.pageHidden?.()&&boardIdleExpired(hiddenSince,idleNow())){
      pauseForIdle();return;
    }
    reset();setState("offline",reason);
    if(stopped||blocked)return;
    const delay=Math.max(minimumDelay,Math.min(10000,250*2**Math.min(attempt++,6)));
    retry=schedule(()=>{retry=undefined;void connect(replacement)},delay);
  }
  function block(reason:string){
    if(stopped)return;
    blocked=true;idlePaused=false;clearTimer(idleTimer);idleTimer=undefined;reset();setState("blocked",reason);
  }
  function replacementKnown(){
    if(!lease||!credential)return false;
    try{return lease.replaced(credential.token)||credential.expiresAt<=now()}catch{return false}
  }
  function credentialRefused(){
    if(replacementKnown()){reconnect("credential_replaced");return}
    let flight:Promise<string|null>|null=null;
    try{if(credential)flight=lease?.pendingReplacement?.(credential.token)??null}catch{/* fail closed */}
    if(!flight){block("session_or_protocol_rejected");return}
    // The old bearer can be revoked while the already-started HTTP refresh
    // response is still on the wire. Freeze writes, then retry only with a
    // positively confirmed replacement. Fresh board admission still applies.
    reset();
    const generation=epoch;
    setState("offline","credential_refresh_pending");
    if(generation!==epoch||stopped||blocked)return;
    const settle=(replacement:string|null)=>{
      if(generation!==epoch||stopped||blocked)return;
      if(replacement)reconnect("credential_replaced",false,0,replacement);
      else block("session_or_protocol_rejected");
    };
    watch=schedule(()=>settle(null),2500);
    void flight.then(settle,()=>settle(null));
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
      if((pending.size||options.gestureActive?.())&&credential.expiresAt-now()>HARD_LEAD&&!replacementKnown()){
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
  function pauseForIdle(){
    if(stopped||blocked||idlePaused)return;
    idlePaused=true;
    clearTimer(idleTimer);idleTimer=undefined;
    // reset only the socket/in-memory flights. The IndexedDB FIFO and
    // confirmed store survive exactly as on an ordinary disconnection.
    reset();setState("offline","board_background_idle");
  }
  function armBackgroundDeadline(){
    clearTimer(idleTimer);idleTimer=undefined;
    if(hiddenSince===null||idlePaused)return;
    const remaining=boardIdleRemaining(hiddenSince,idleNow());
    if(!remaining){pauseForIdle();return}
    idleTimer=schedule(updatePageVisibility,remaining);
  }
  function syncBackground(){
    if(!ready||!backgroundCapable||!ws||stopped||blocked||idlePaused)return;
    const hidden=hiddenSince!==null;
    if(hidden===backgroundSent)return;
    try{
      send(JSON.stringify({type:"board_background",hidden,age_ms:Math.floor(boardIdleAge(hiddenSince,idleNow()))}));
      backgroundSent=hidden;
    }catch{reconnect("background_update_failed")}
  }
  function updatePageVisibility(){
    if(!options.pageHidden||stopped||blocked)return;
    clearTimer(idleTimer);idleTimer=undefined;
    if(options.pageHidden()){
      hiddenSince??=idleNow();
      if(boardIdleExpired(hiddenSince,idleNow())){pauseForIdle();return}
      syncBackground();armBackgroundDeadline();return;
    }
    const resume=idlePaused||boardIdleExpired(hiddenSince,idleNow());
    hiddenSince=null;
    if(resume){
      if(!idlePaused)pauseForIdle();
      idlePaused=false;attempt=0;
      void connect();
    }else syncBackground();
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
      if(!mixedAdmitted){clearBufferWait();return}
      const batches=await outbox.peek(windowSize);
      if(generation!==epoch||!caught||!ready||!ws||stopped||blocked)return;
      if(guard&&!guard.status().ready){guardDeferred=true;clearBufferWait();return}
      if(!mixedAdmitted)return;
      if(negative&&batches[0]?.requestId===negative.batch.requestId&&!pending.size){
        if(!terminalSweep||store.getSequence()<negative.observedHead){block("terminal_sweep_proof_not_covered");return}
        const evidence=negative;
        await outbox.settleRejectedSweep!(evidence);
        if(negative===evidence)negative=null;
        rejectionBudget.progress();
        if(!stopped&&!blocked)try{options.onRejectedSweep?.(evidence)}catch{/* observer only */}
        repump=true;return;
      }
      let bytes=0;
      for(const entry of pending.values())bytes+=entry.batch.bytes;
      let lastKey=0;
      for(const batch of batches){
        if(negative?.batch.requestId===batch.requestId)break;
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
        const operations=guard||objectMotion?JSON.parse(batch.wire).operations:undefined;
        // A later connection may have rolled back to a server without this
        // capability. Keep the whole serialized group and dependent suffix.
        if(objectMotion&&!mixedTranslation&&isMixedInkTranslation(operations)){
          block("mixed_translation_not_negotiated");return;
        }
        if(guard&&hasLockedInkTarget(operations,guard.isLocked)){
          block("protected_object");return;
        }
        if(ws.bufferedAmount+batch.bytes>MAX_BUFFER){bufferWait();return}
        clearBufferWait();
        // Server serially commits batches and stops at the first rejection.
        const timeout=schedule(()=>reconnect("batch_timeout"),ACK_TIMEOUT);
        pending.set(batch.requestId,{batch,timeout,sentAt:monotonic()});
        try{send(batch.wire)}catch{reconnect("send_failed");return}
        bytes+=batch.bytes;
      }
      clearBufferWait();
    }catch(error){if(generation===epoch)block(isOutboxQuotaError(error)?"outbox_quota_exceeded":"outbox_storage_error")}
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
      mixedTranslation=editBound&&objectBound&&frame.mixed_translation===true;
      terminalSweep=editBound&&frame.terminal_sweep_rejection===true&&!!outbox?.settleRejectedSweep&&!!options.onRejectedSweep;
      if(terminalSweep)send(JSON.stringify({type:"enable_terminal_sweep_rejection"}));
      cursorCapable=frame.cursor_exchange===true&&!!options.cursorExchange;
      focusCapable=cursorCapable&&frame.focus_view===true;
      backgroundCapable=frame.background_idle===true&&!!options.pageHidden;
      ready=true;setState("syncing");arm();syncPresence();syncBackground();return;
    }
    if(!ready)throw new Error("missing_ready");
    if(frame.type==="caught_up"){
      if(!store.hasSnapshot()||seq(frame.sequence)!==store.getSequence())throw new Error("catchup_watermark");
      caught=true;forceSnapshot=false;attempt=0;
      clearTimer(watch);watch=undefined;
      setState("online");
      if(caught&&ready&&ws&&!stopped&&!blocked){guard?.caughtUp();mixed?.caughtUp()}
      void pump();void confirmation.poll();pollCursors();return;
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
      try{options.cursorExchange?.([])}catch{/* observer only */}
      guard?.suspend();mixed?.suspend();setState("syncing");arm();
    }
    if(frame.type==="snapshot_begin"||frame.type==="snapshot_part"||frame.type==="object_pose_part"||frame.type==="snapshot_end"||frame.type==="operations"){
      const oldIds=mixed?store.getIds():null,oldObjects=mixed?store.getObjectPoseIds():null;
      const applied=store.apply(frame);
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
      retireIfReady();return;
    }
    if(frame.type==="rejected"){
      const expected=[...pending.values()].find(e=>e.ack===undefined);
      if(!expected||frame.request_id!==expected.batch.requestId||typeof frame.reason!=="string")
        throw new Error("unexpected_rejection");
      if(frame.terminal_sweep===true){
        if(!terminalSweep||negative||frame.reason!=="missing_or_stale_stroke"||!isBoundInkSweep(expected.batch))
          throw new Error("unexpected_terminal_sweep");
        const observedHead=seq(frame.observed_head);
        if(!observedHead)throw new Error("invalid_terminal_sweep_watermark");
        negative=Object.freeze({batch:expected.batch,observedHead});
        reconnect("terminal_sweep_rejection");return;
      }
      if(isRetryableInkRejection(frame.reason)){
        const decision=rejectionBudget.reject(frame.reason);
        if(decision.blockedReason!==null)block(decision.blockedReason);
        else reconnect(frame.reason,false,decision.delayMs);
      }else block(frame.reason); // preserve rejected batch and following edits
      return;
    }
    throw new Error("unknown_socket_frame");
  }
  async function connect(replacement?:string){
    if(stopped||blocked||idlePaused||ws||state==="connecting")return;
    if(options.pageHidden?.()&&boardIdleExpired(hiddenSince,idleNow())){pauseForIdle();return}
    const generation=++epoch;
    setState("connecting");
    if(generation!==epoch||stopped||blocked)return;
    arm(); // token lookup can stall too; invalidate the attempt on timeout
    try{
      const value=lease?await lease.read():undefined;
      const token=lease?value?.token:await options.token();
      if(generation!==epoch||stopped||blocked)return;
      if(replacement!==undefined&&token!==replacement){block("credential_scope_changed");return;}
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
        catch{if(generation===epoch&&!stopped&&!blocked){
          if(replacementKnown())reconnect("credential_replaced");
          else block("connection_admission_denied");
        }return}
        if(generation!==epoch||stopped||blocked||controller.signal.aborted)return;
      }
      if(replacement&&lease?.replaced(replacement)){block("credential_scope_changed");return;}
      const next=socket(options.url);ws=next;arm();
      next.onopen=()=>{
        if(generation!==epoch)return;
        try{
          if(replacement&&lease?.replaced(replacement)){block("credential_scope_changed");return;}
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
        if(event.code===4410&&backgroundCapable){
          if(options.pageHidden?.())pauseForIdle();
          else{hiddenSince=null;reconnect("board_background_idle")}
        }else if(event.code===4401||event.code===4403)credentialRefused();
        else if(event.code===4400)block("session_or_protocol_rejected");
        else reconnect("disconnected");
      };
    }catch{if(generation===epoch)reconnect("connect_failed")}
  }
  return {
    store,getState:()=>state,getInFlightCount:()=>pending.size,
    // Keep room for a finish or a burst. Full windows retain conservative
    // coalescing until ACKs drain. Reset the estimate on every new socket.
    drawInterval:()=>retirementMs===undefined||pending.size>=windowSize?undefined:
      Math.ceil(retirementMs/Math.max(1,windowSize-1)),setPresenceVisible:syncPresence,setCursor,canFocus,sendFocus,
    getGuardState:()=>guard?.status()??null,
    refreshMixedOrder:()=>mixed?.request(),
    isMixedAdmitted:()=>mixedAdmitted,
    isLockedInk:(id:string)=>guard?.isLocked(id)??false,
    start:()=>{
      if(stopped||blocked||ws||retry!==undefined||state==="connecting")return;
      updatePageVisibility();
      void connect();
    },
    updatePageVisibility,
    canBindDraw:()=>drawBound,
    canTranslateMixed:()=>mixedTranslation,
    async enqueue(operations:readonly Record<string,unknown>[],bindDraw=false){
      if(!outbox)throw new Error("transport_read_only");
      if(stopped||blocked)throw new Error("transport_not_writable");
      if(objectMotion&&isMixedInkTranslation(operations)&&!mixedTranslation)
        throw Error("mixed_translation_not_negotiated");
      try{
        if(bindDraw&&(!drawBound||!outbox.enqueueDraw))throw Error("draw_binding_not_negotiated");
        const batch=await (bindDraw?outbox.enqueueDraw!(operations):
          editBound&&canBindInkEdit(operations,objectBound,mixedTranslation)?outbox.enqueueEdit!(operations):outbox.enqueue(operations));
        void pump();return batch;
      }catch(error){block(isOutboxQuotaError(error)?"outbox_quota_exceeded":"outbox_storage_error");throw error}
    },
    // Explicit recovery after credentials/permissions are fixed; no implicit
    // deletion or rewrite of a rejected operation.
    canSettleRejectedSweep:()=>terminalSweep,
    retry:()=>{if(!stopped&&blocked){blocked=false;attempt=0;rejectionBudget.progress();updatePageVisibility();void connect()}},
    close:()=>{stopped=true;clearTimer(idleTimer);idleTimer=undefined;reset();setState("closed")},
  };
}
