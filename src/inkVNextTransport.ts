/** Experimental transport. Durable FIFO survives a disconnect, not an
 * optimistic renderer. Acknowledgment and visible projection are distinct.
 * Do not mount on a board that is still writable by the legacy protocol.
 */
import {INK_PROTOCOL,createConfirmedInkStore} from "./inkVNextStore";
import type {ConfirmedInkStore} from "./inkVNextStore";
import type {InkOutbox,QueuedInkBatch} from "./inkVNextOutbox";

export type InkConnectionState="offline"|"connecting"|"syncing"|"online"|"blocked"|"closed";
type Options={
  url:string;token:()=>Promise<string>;outbox:InkOutbox;store?:ConfirmedInkStore;
  socket?:(url:string)=>WebSocket;onState?:(state:InkConnectionState,reason?:string)=>void;
  onAppliedBatch?:(batch:QueuedInkBatch,sequence:number)=>void;
  schedule?:(fn:()=>void,ms:number)=>number;cancel?:(id:number)=>void;
};
const RETRYABLE=new Set(["room_busy","checkpoint_required"]);
const ACK_TIMEOUT=15000, HEARTBEAT=10000, MAX_BUFFER=1024*1024;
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
  const store=options.store??createConfirmedInkStore();
  const socket=options.socket??(url=>new WebSocket(url));
  const schedule=options.schedule??((fn,ms)=>window.setTimeout(fn,ms));
  const cancel=options.cancel??(id=>window.clearTimeout(id));
  let ws:WebSocket|null=null,epoch=0,stopped=false,blocked=false,ready=false,caught=false,forceSnapshot=false;
  let attempt=0,state:InkConnectionState="offline",retry:number|undefined,watch:number|undefined,heartbeat:number|undefined;
  let pending:{batch:QueuedInkBatch;ack?:number}|null=null,pumping=false,repump=false;
  const setState=(next:InkConnectionState,reason?:string)=>{
    state=next;
    try{options.onState?.(next,reason)}catch{/* UI cannot corrupt transport */}
  };
  function clearTimer(timer:number|undefined){if(timer!==undefined)cancel(timer)}
  function reset(){
    epoch++;
    clearTimer(watch);clearTimer(heartbeat);clearTimer(retry);
    watch=heartbeat=retry=undefined;
    ready=caught=false;
    pending=null;store.abortSnapshot();
    const old=ws;ws=null;
    if(old){old.onopen=old.onmessage=old.onclose=old.onerror=null;try{old.close()}catch{/* already closed */}}
  }
  function reconnect(reason:string,full=false){
    if(stopped||blocked)return;
    forceSnapshot ||= full;
    reset();setState("offline",reason);
    const delay=Math.min(10000,250*2**Math.min(attempt++,6));
    retry=schedule(()=>{retry=undefined;void connect()},delay);
  }
  function block(reason:string){
    blocked=true;reset();setState("blocked",reason);
  }
  function arm(){
    clearTimer(watch);
    watch=schedule(()=>reconnect("response_timeout"),ACK_TIMEOUT);
  }
  function send(value:string){
    if(!ws||ws.readyState!==1||ws.bufferedAmount>MAX_BUFFER)throw new Error("socket_backpressure");
    ws.send(value);
  }
  function ping(){
    clearTimer(heartbeat);
    heartbeat=schedule(()=>{
      if(!ws||stopped||blocked)return;
      // Do not extend an outstanding write or synchronization deadline.
      try{send('{"type":"ping"}');if(watch===undefined)arm()}catch{reconnect("heartbeat_failed");return}
      ping();
    },HEARTBEAT);
  }
  async function pump(){
    if(pumping){repump=true;return}
    if(!caught||!ready||!ws||stopped||blocked)return;
    pumping=true;
    const generation=epoch;
    try{
      if(pending){
        if(pending.ack===undefined||store.getSequence()<pending.ack)return;
        // Never retire after send alone or mere echo. ACK proves durability,
        // projection watermark proves the renderer has the committed prefix.
        const batch=pending.batch;
        await options.outbox.remove(batch);
        if(generation!==epoch)return;
        const applied=pending.ack;
        pending=null;
        try{options.onAppliedBatch?.(batch,applied)}catch{/* observer only */}
        clearTimer(watch);watch=undefined;
      }
      const batch=await options.outbox.first();
      if(generation!==epoch||!caught||!ready||!ws||stopped||blocked)return;
      if(batch){
        pending={batch};
        try{send(batch.wire);arm()}catch{reconnect("send_failed")}
      }
    }catch{if(generation===epoch)block("outbox_storage_error")}
    finally{
      pumping=false;
      if(repump){repump=false;void pump()}
    }
  }
  function message(raw:unknown){
    if(typeof raw!=="string"||raw.length>1024*1024)throw new Error("oversized_socket_frame");
    const frame=record(JSON.parse(raw));
    if(frame.type==="ready"){
      if(ready||frame.protocol!==INK_PROTOCOL)throw new Error("protocol_mismatch");
      ready=true;setState("syncing");arm();return;
    }
    if(!ready)throw new Error("missing_ready");
    if(frame.type==="caught_up"){
      if(!store.hasSnapshot()||seq(frame.sequence)!==store.getSequence())throw new Error("catchup_watermark");
      caught=true;forceSnapshot=false;attempt=0;
      if(!pending){clearTimer(watch);watch=undefined}
      setState("online");void pump();return;
    }
    if(frame.type==="pong"){
      if(caught&&!pending){clearTimer(watch);watch=undefined}
      return;
    }
    if(frame.type==="snapshot_begin"){
      caught=false;setState("syncing");arm();
    }
    if(frame.type==="snapshot_begin"||frame.type==="snapshot_part"||frame.type==="snapshot_end"||frame.type==="operations"){
      store.apply(frame);
      if(!caught)arm();
      void pump();return;
    }
    if(frame.type==="ack"){
      if(!pending||pending.ack!==undefined)throw new Error("unexpected_ack");
      pending.ack=ackWatermark(frame,pending.batch);
      arm();void pump();return;
    }
    if(frame.type==="rejected"){
      if(!pending||frame.request_id!==pending.batch.requestId||typeof frame.reason!=="string")
        throw new Error("unexpected_rejection");
      if(RETRYABLE.has(frame.reason))reconnect(frame.reason);
      else block(frame.reason); // preserve rejected batch and following edits
      return;
    }
    throw new Error("unknown_socket_frame");
  }
  async function connect(){
    if(stopped||blocked||ws)return;
    const generation=++epoch;
    setState("connecting");
    arm(); // token lookup can stall too; invalidate the attempt on timeout
    try{
      const token=await options.token();
      if(generation!==epoch||stopped||blocked)return;
      const next=socket(options.url);ws=next;arm();
      next.onopen=()=>{
        if(generation!==epoch)return;
        try{
          send(JSON.stringify({type:"hello",protocol:INK_PROTOCOL,token,after:!forceSnapshot&&store.hasSnapshot()?store.getSequence():null}));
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
        if([4400,4401,4403].includes(event.code))block("session_or_protocol_rejected");
        else reconnect("disconnected");
      };
    }catch{if(generation===epoch)reconnect("connect_failed")}
  }
  return {
    store,getState:()=>state,
    start:()=>{if(!stopped&&!blocked&&!ws&&retry===undefined&&state!=="connecting")void connect()},
    async enqueue(operations:readonly Record<string,unknown>[]){
      if(stopped)throw new Error("transport_closed");
      try{
        const batch=await options.outbox.enqueue(operations);
        void pump();return batch;
      }catch(error){block("outbox_storage_error");throw error}
    },
    // Explicit recovery after credentials/permissions are fixed; no implicit
    // deletion or rewrite of a rejected operation.
    retry:()=>{if(!stopped&&blocked){blocked=false;attempt=0;void connect()}},
    close:()=>{stopped=true;reset();setState("closed")},
  };
}
