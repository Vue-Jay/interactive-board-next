/** Post-IDB observation. Never gates edits or independently authorizes GC. */
import type {RetiredInkPrefix} from "./inkVNextOutbox";

// A checkpoint may not advance for a quiet board. Recheck at most once per
// six eligible idle heartbeats (currently one minute), not on every tick.
const CHECKPOINT_BACKOFF_POLLS=6;
export function createQueueConfirmation(options:{
  read?:()=>Promise<RetiredInkPrefix|null>;
  canSend:()=>boolean;
  sequence:()=>number;
  send:(claim:RetiredInkPrefix)=>void;
}){
  let generation=0,enabled=false,reading=false,settled=false,checkpointDelay=0;
  let last:RetiredInkPrefix|null=null;
  function reset(){
    generation++;enabled=reading=settled=false;last=null;checkpointDelay=0;
  }
  async function poll(){
    if(!enabled||reading||!options.read||!options.canSend())return;
    const current=generation;
    reading=true;
    try{
      const claim=await options.read();
      if(current!==generation||!enabled||!options.canSend()||!claim||
          options.sequence()<claim.receiptThrough)return;
      if(last?.requestId===claim.requestId&&last.receiptThrough===claim.receiptThrough){
        if(settled)return;
        if(checkpointDelay>0&&--checkpointDelay>0)return;
      }
      last=claim;settled=false;checkpointDelay=0;
      options.send(claim);
    }catch{/* advisory: retry on a subsequent idle heartbeat, not by blocking writes */}
    finally{if(current===generation)reading=false}
  }
  function receive(frame:Record<string,unknown>){
    if(!enabled||!last||frame.request_id!==last.requestId)return;
    if(frame.confirmed===true&&frame.receipt_through===last.receiptThrough){
      // A verified claim need not finish all packing work. Keep the same
      // exact IDB claim eligible; do not loop while waiting for a checkpoint.
      checkpointDelay=frame.more_packable===true?0:
        frame.awaiting_checkpoint===true?CHECKPOINT_BACKOFF_POLLS:0;
      settled=(frame.more_packable===undefined||frame.more_packable===false)&&
        (frame.awaiting_checkpoint===undefined||frame.awaiting_checkpoint===false);
    }else if(frame.confirmed===false&&frame.receipt_through===null){settled=true;checkpointDelay=0}
    // Negative proof never drops data or denies normal operation admission.
    // Retry an unchanged negative proof on a later connection, not each tick.
  }
  return {reset,enable:()=>{enabled=true},poll,receive};
}
