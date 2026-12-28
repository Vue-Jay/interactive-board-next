/** Explicit, optional mixed-order pull over the existing experimental socket.
 * One request at a time; no requests on ordinary point/transform traffic.
 */
import type {MixedOrderFrame,OrderedIdentity} from "./inkVNextMixedLiveOrder";
type Options={sequence:()=>number;canSend:()=>boolean;send:(frame:Record<string,unknown>)=>void;
  schedule:(fn:()=>void,ms:number)=>number;cancel:(id:number)=>void;
  onFrame:(frame:MixedOrderFrame|null)=>boolean|void;onFailure:(reason:string)=>void};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const MAX=10000;
const UNAVAILABLE_RETRIES=[250,500,1000] as const;
function check(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason)}
function record(value:unknown){check(value&&typeof value==="object"&&!Array.isArray(value),"mixed_wire_object");return value as Record<string,unknown>}
function version(value:unknown,min:number):number{check(typeof value==="number"&&Number.isSafeInteger(value)&&value>=min,"mixed_wire_fence");return value}
export function decodeMixedOrderFrame(raw:unknown):MixedOrderFrame{
  const value=record(raw);
  check(Array.isArray(value.entries)&&value.entries.length<=MAX,"mixed_wire_capacity");
  const seen=new Set<string>(),entries:OrderedIdentity[]=[];
  for(const rawEntry of value.entries){
    const entry=record(rawEntry),id=entry.id,layer=entry.layer;
    check(typeof id==="string"&&IDENT.test(id)&&!seen.has(id)&&(layer==="ink"||layer==="legacy"),"mixed_wire_identity");
    seen.add(id);entries.push(Object.freeze({id,layer}));
  }
  return Object.freeze({revision:version(value.revision,1),inkSequence:version(value.inkSequence,0),
    legacyVersion:version(value.legacyVersion,1),entries:Object.freeze(entries)});
}
export function createInkMixedOrderSync(options:Options){
  let nonce=0,flight:string|null=null,timer:number|undefined,retry:number|undefined;
  let active=false,wanted=false,ignoreFlight=false,floor=0,staged:MixedOrderFrame|null=null;
  let unavailableRetry:number|undefined,unavailableAttempts=0;
  let accepted:MixedOrderFrame|null=null;
  function notify(frame:MixedOrderFrame|null){
    accepted=null;
    try{if(options.onFrame(frame)===true)accepted=frame}catch{/* observer only */}
    return accepted!==null;
  }
  function clear(){if(timer!==undefined)options.cancel(timer);if(retry!==undefined)options.cancel(retry);timer=retry=undefined}
  function clearUnavailable(){
    if(unavailableRetry!==undefined)options.cancel(unavailableRetry);
    unavailableRetry=undefined;unavailableAttempts=0;
  }
  function reset(){clear();clearUnavailable();flight=null;active=wanted=ignoreFlight=false;staged=null;floor=options.sequence();notify(null)}
  function suspend(){
    // Snapshot frames and control replies can interleave on the same socket.
    // Consume an outstanding old reply without publishing it or reconnecting.
    active=wanted=false;staged=null;ignoreFlight=flight!==null;clearUnavailable();
    if(retry!==undefined)options.cancel(retry);retry=undefined;notify(null);
  }
  function pump(){
    if(!active||!wanted||flight||unavailableRetry!==undefined)return;
    if(!options.canSend()){
      if(retry===undefined)retry=options.schedule(()=>{retry=undefined;pump()},50);
      return;
    }
    if(retry!==undefined){options.cancel(retry);retry=undefined}
    wanted=false;const request="mixed"+(++nonce);flight=request;
    timer=options.schedule(()=>{timer=undefined;options.onFailure("mixed_order_timeout")},15000);
    try{options.send({type:"mixed_order",request_id:request})}catch{options.onFailure("mixed_order_send_failed")}
  }
  function publish(){
    if(!active||!staged)return;
    if(staged.inkSequence<floor){staged=null;wanted=true;return}
    if(staged.inkSequence<=options.sequence()){
      const frame=staged;staged=null;clearUnavailable();notify(frame);
    }
  }
  function request(){clearUnavailable();wanted=true;pump()}
  function caughtUp(){active=true;floor=options.sequence();request()}
  // Called only after store.apply validated the complete, contiguous page.
  // Never guess z-order from arrival. Each begin carries its committed
  // transaction revision and exact frozen source version, or we pull.
  function applyOrderedChanges(page:unknown){
    if(!accepted||!active||flight||staged||wanted||unavailableRetry!==undefined)return false;
    const base=accepted;
    let revision=base.revision;
    let entries=base.entries;
    try{
      const data=record(page);
      if(data.type!=="operations"||data.through!==options.sequence()||!Array.isArray(data.batches))return false;
      for(const batch of data.batches){
        if(!Array.isArray(batch))return false;
        const additions:OrderedIdentity[]=[];
        const cuts=new Map<string,OrderedIdentity[]>();
        let live:Set<string>|undefined;
        for(const row of batch){
          const effect=record(record(row).effect);
          if(effect.type==="append"||effect.type==="finish"||effect.type==="transform_stroke")continue;
          const replace=effect.type==="replace_fragments";
          const fence=replace?effect.orderReplace:effect.orderTail,id=effect.stroke_id;
          if(!Array.isArray(fence)||fence.length!==2||!Number.isSafeInteger(fence[0])||
            fence[0]!==revision+1||fence[1]!==base.legacyVersion||typeof id!=="string"||!IDENT.test(id))return false;
          if(replace){
            if(additions.length||cuts.has(id)||!Array.isArray(effect.children)||effect.children.length>32)return false;
            live??=new Set(entries.filter(entry=>entry.layer==="ink").map(entry=>entry.id));
            if(!live.delete(id))return false;
            const children:OrderedIdentity[]=[];
            for(const child of effect.children){
              const key=record(child).id;
              if(typeof key!=="string"||!IDENT.test(key)||live.has(key)||cuts.has(key)||key===id)return false;
              live.add(key);
              children.push(Object.freeze({id:key,layer:"ink"}));
            }
            cuts.set(id,children);
          }else if(effect.type==="begin"&&!cuts.size){
            additions.push(Object.freeze({id,layer:"ink"}));
          }else return false;
        }
        if(cuts.size){
          // Resolve children cut again in this transaction into their exact
          // order under the original slot, without fetching the board order.
          const next:OrderedIdentity[]=[];
          for(const entry of entries){
            const pending=[entry];
            while(pending.length){
              const parent=pending.pop()!;
              const children=cuts.get(parent.id);
              if(!children)next.push(parent);
              else{
                if(parent.layer!=="ink")return false;
                cuts.delete(parent.id);
                for(let i=children.length-1;i>=0;i--)pending.push(children[i]);
              }
            }
          }
          if(cuts.size||next.length>MAX)return false;
          entries=next;revision++;
        }else if(additions.length){
          if(entries.length+additions.length>MAX)return false;
          entries=[...entries,...additions];revision++;
        }
      }
    }catch{return false}
    if(revision===base.revision)return false;
    // The host still checks exact store membership and ownership via
    // MixedLiveOrder.install. A declined delta forces a fresh full frame.
    return notify(Object.freeze({revision,legacyVersion:base.legacyVersion,
      inkSequence:options.sequence(),entries:Object.freeze(entries)}));
  }
  function geometryAdvanced(membershipChanged:boolean,page?:unknown){
    if(membershipChanged){
      floor=options.sequence();
      if(applyOrderedChanges(page))return;
      accepted=null;wanted=true;
    }
    publish();pump();
  }
  function receive(raw:unknown){
    const response=record(raw);
    check(flight!==null&&response.type==="mixed_order"&&response.request_id===flight,"mixed_order_response_mismatch");
    check(response.status==="ready"||response.status==="unavailable","mixed_order_status");
    const frame=response.status==="ready"?decodeMixedOrderFrame(response.order):null;
    if(frame===null)check(response.order===null,"mixed_order_status");
    if(timer!==undefined)options.cancel(timer);timer=undefined;flight=null;
    if(ignoreFlight||!active){ignoreFlight=false;pump();return}
    if(frame){
      staged=frame;
      publish();
    }else{
      staged=null;notify(null);
      // A transient unavailable response closes admission but must not
      // strand a quiet board until another membership-changing operation.
      // Keep at most three delayed retries per unsuccessful episode.
      if(unavailableAttempts<UNAVAILABLE_RETRIES.length){
        wanted=true;
        const delay=UNAVAILABLE_RETRIES[unavailableAttempts++];
        unavailableRetry=options.schedule(()=>{unavailableRetry=undefined;pump()},delay);
      }else wanted=false;
    }
    pump();
  }
  return {caughtUp,request,geometryAdvanced,receive,reset,suspend};
}
