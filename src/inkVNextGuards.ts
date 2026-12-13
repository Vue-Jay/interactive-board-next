/** Experimental lock metadata projection, separate from the ink journal.
 * Never publish a partial page set or a snapshot ahead of geometry.
 * Readiness is a last-observed hint, not authorization to write on the server.
 */
export type InkGuardQuery=Readonly<{revision:number|null;after:string|null}>;
const PAGE=256, MAX_IDS=10_000;
type Snapshot={revision:number;head:number;ids:Set<string>};
type Stage={query:InkGuardQuery;ids:Set<string>;complete:Snapshot|null};
function requireGuard(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason)}
function integer(x:unknown):number{
  requireGuard(typeof x==="number"&&Number.isSafeInteger(x)&&x>=0,"invalid_guard_watermark");return x;
}
function identifier(x:unknown):x is string{
  return typeof x==="string"&&x.length>=1&&x.length<=128&&!/[^A-Za-z0-9_-]/.test(x);
}
export function createInkGuardProjection(){
  let published:Snapshot|null=null,stage:Stage|null=null,usable=false,observedRevision=0,observedHead=0;
  function begin():InkGuardQuery{
    requireGuard(!stage,"guard_refresh_pending");
    const query={revision:usable&&published?published.revision:null,after:null};
    stage={query,ids:new Set(),complete:null};return query;
  }
  function receive(value:unknown):{kind:"next";query:InkGuardQuery}|{kind:"wait"|"restart"}{
    const s=stage;
    requireGuard(s&&!s.complete,"unexpected_guard_page");
    requireGuard(value&&typeof value==="object"&&!Array.isArray(value),"invalid_guard_page");
    const f=value as Record<string,unknown>;
    requireGuard(Object.keys(f).length===7&&f.type==="guard_page"&&identifier(f.request_id)&&
      Array.isArray(f.locked_ids)&&f.locked_ids.length<=PAGE&&
      (f.next_after===null||identifier(f.next_after)),"invalid_guard_page");
    const revision=integer(f.revision),head=integer(f.head),q=s.query;
    requireGuard(revision>=observedRevision&&head>=observedHead,"regressed_guard_page");
    const ids=f.locked_ids;
    if(f.status==="restart"){
      requireGuard(q.after!==null&&q.revision!==null&&revision>q.revision&&
        ids.length===0&&f.next_after===null,"invalid_guard_restart");
      observedRevision=revision;observedHead=head;stage=null;usable=false;
      return {kind:"restart"};
    }
    if(f.status==="unchanged"){
      requireGuard(q.after===null&&published&&q.revision===revision&&published.revision===revision&&
        ids.length===0&&f.next_after===null,"invalid_guard_unchanged");
      s.complete={revision,head,ids:published.ids};
    }else{
      requireGuard(f.status==="page"&&
        (q.after===null?(q.revision===null||revision>q.revision):revision===q.revision&&ids.length>0),
        "invalid_guard_revision");
      requireGuard(f.next_after===null||(ids.length===PAGE&&f.next_after===ids[ids.length-1]),"invalid_guard_cursor");
      requireGuard(s.ids.size+ids.length<=MAX_IDS&&
        (f.next_after===null||s.ids.size+ids.length<MAX_IDS),"guard_capacity");
      // PostgreSQL collation defines keyset order; JS lexical order need not
      // match it. Validate identity uniqueness and exact continuation instead.
      const page=new Set<string>();
      for(const id of ids){
        requireGuard(identifier(id)&&!s.ids.has(id)&&!page.has(id),"duplicate_or_invalid_guard_id");page.add(id);
      }
      for(const id of page)s.ids.add(id);
      usable=false;
      if(f.next_after!==null){
        s.query={revision,after:f.next_after as string};
        observedRevision=revision;observedHead=head;
        return {kind:"next",query:s.query};
      }
      s.complete={revision,head,ids:s.ids};
    }
    observedRevision=revision;observedHead=head;
    return {kind:"wait"};
  }
  function advance(sequence:number):boolean{
    const next=stage?.complete;
    if(!next||integer(sequence)<next.head)return false;
    published=next;stage=null;usable=true;return true;
  }
  return {begin,receive,advance,
    reset(){published=null;stage=null;usable=false;observedRevision=observedHead=0},
    isLocked:(id:string)=>published?.ids.has(id)??false,
    status:()=>({ready:usable,pending:stage!==null,revision:published?.revision??null,
      head:published?.head??null,count:published?.ids.size??0}),
  };
}

type SyncOptions={
  send:(frame:InkGuardQuery&{type:"guard_page";request_id:string})=>void;
  canSend:()=>boolean;sequence:()=>number;
  schedule:(fn:()=>void,ms:number)=>number;cancel:(id:number)=>void;
  onChange?:()=>void;onFailure:(reason:string)=>void;refreshMs?:number;
};
const GUARD_TIMEOUT=15_000, BUFFER_RETRY=100;
/** Opt-in explicit pull scheduler. One request in flight, one bounded staged
 * snapshot, independent deadline including buffer and geometry-barrier wait.
 * No event-per-point refresh, no unsolicited messages for old clients.
 */
export function createInkGuardSync(options:SyncOptions){
  const projection=createInkGuardProjection();
  const interval=options.refreshMs??2000;
  requireGuard(Number.isSafeInteger(interval)&&interval>=500&&interval<=60_000,"invalid_guard_refresh_interval");
  let active=false,discard=false,serial=0;
  let pending:string|null=null,next:InkGuardQuery|null=null,timer:number|undefined,deadline:number|undefined;
  const notify=()=>{try{options.onChange?.()}catch{/* observer only */}};
  function clearTimer(){if(timer!==undefined)options.cancel(timer);timer=undefined}
  function clearDeadline(){if(deadline!==undefined)options.cancel(deadline);deadline=undefined}
  function schedule(delay:number){
    if(!active||timer!==undefined)return;
    timer=options.schedule(()=>{timer=undefined;kick()},delay);
  }
  function kick(){
    if(!active||pending||timer!==undefined)return;
    if(!next){
      if(projection.status().pending)return; // waiting for geometry barrier
      next=projection.begin();
      deadline=options.schedule(()=>{deadline=undefined;options.onFailure("guard_refresh_timeout")},GUARD_TIMEOUT);
    }
    if(!options.canSend()){schedule(BUFFER_RETRY);return}
    const query=next;next=null;
    pending="guard-"+(++serial);
    try{options.send({type:"guard_page",request_id:pending,...query})}
    catch{options.onFailure("guard_send_failed")}
  }
  function geometryAdvanced(){
    if(active&&projection.advance(options.sequence())){
      clearDeadline();schedule(interval);notify();
    }
  }
  function receive(frame:Record<string,unknown>){
    requireGuard(frame.type==="guard_page"&&pending!==null&&frame.request_id===pending,"unexpected_guard_response");
    pending=null;
    // Replacement geometry snapshot may overtake an outstanding metadata
    // response. Consume that correlation only, then fetch a fresh first page.
    if(discard){discard=false;clearDeadline();kick();return}
    const step=projection.receive(frame);
    if(step.kind==="next"){next=step.query;kick();notify()}
    else if(step.kind==="restart"){clearDeadline();schedule(interval);notify()}
    else{
      const completed=projection.status().pending;
      geometryAdvanced();
      if(completed&&projection.status().pending)notify();
    }
  }
  function suspend(){
    active=false;clearTimer();next=null;projection.reset();
    discard=pending!==null;
    if(!discard)clearDeadline();
    notify();
  }
  function reset(){
    active=false;discard=false;pending=null;next=null;clearTimer();clearDeadline();projection.reset();notify();
  }
  return {receive,geometryAdvanced,suspend,reset,
    caughtUp(){active=true;kick();geometryAdvanced()},
    status:()=>({...projection.status(),ready:active&&projection.status().ready}),
    isLocked:projection.isLocked,
  };
}
