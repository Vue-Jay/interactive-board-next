/** Advisory post-IDB observation. Never gates edits, retires rows or authorizes GC. */
import type {RetiredInkPrefix} from "./inkVNextOutbox";

export function createQueueConfirmation(options:{
  read?:()=>Promise<RetiredInkPrefix|null>;
  canSend:()=>boolean;
  sequence:()=>number;
  send:(claim:RetiredInkPrefix)=>void;
}){
  let generation=0,enabled=false,reading=false,settled=false;
  let last:RetiredInkPrefix|null=null;
  function reset(){
    generation++;enabled=reading=settled=false;last=null;
  }
  async function poll(){
    if(!enabled||reading||!options.read||!options.canSend())return;
    const current=generation;
    reading=true;
    try{
      const claim=await options.read();
      if(current!==generation||!enabled||!options.canSend()||!claim||
          options.sequence()<claim.receiptThrough)return;
      if(last?.requestId===claim.requestId&&last.receiptThrough===claim.receiptThrough&&settled)return;
      last=claim;settled=false;
      options.send(claim);
    }catch{/* advisory: retry on a subsequent idle heartbeat, not by blocking writes */}
    finally{if(current===generation)reading=false}
  }
  function receive(frame:Record<string,unknown>){
    if(!enabled||!last||frame.request_id!==last.requestId)return;
    if(frame.confirmed===true&&frame.receipt_through===last.receiptThrough){
      // A verified claim need not finish all packing work. Keep the same
      // exact IDB claim eligible on the next idle heartbeat, not immediately.
      // An omitted field is the original server response.
      settled=frame.more_packable===undefined||frame.more_packable===false;
    }else if(frame.confirmed===false&&frame.receipt_through===null)settled=true;
    // Negative proof never drops data or denies normal operation admission.
    // Retry an unchanged negative proof on a later connection, not each tick.
  }
  return {reset,enable:()=>{enabled=true},poll,receive};
}
