/** Ordered session-local history. No server archive data is stored here.
 * Logical revisions may be rebound only after validated own retirement.
 * Incompatible older cut trees (e.g. recreated descendants) fail closed.
 */
import type {ConfirmedInkStore,ConfirmedStroke} from "./inkVNextStore";
import type {QueuedInkBatch} from "./inkVNextOutbox";
import {matchesQueuedInkIntent} from "./inkVNextOutbox";
import {createInkMoveHistory} from "./inkVNextHistory";
import {createInkCutHistory} from "./inkVNextCutHistory";
import {createObjectMoveHistory} from "./inkVNextObjectHistory";
import type {ObjectMoveBounds} from "./inkVNextObjectMove";
type Direction="undo"|"redo";
type InkKind="draw"|"move"|"cut";
type Kind=InkKind|"objectMove";
type Options={
  store:ConfirmedInkStore;author:string;
  enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  canEdit:(stroke:ConfirmedStroke,kind:InkKind)=>boolean;
  canEditObject?:()=>boolean;objectBounds?:(id:string)=>ObjectMoveBounds|undefined;
  canRun?:()=>boolean;newId?:()=>string;limit?:number;
  onChange?:()=>void;onError?:(error:unknown)=>void;onObjectError?:(error:unknown)=>void;
};
type DrawEntry={id:string;token:object;generation:number;count:number;kind:ConfirmedStroke["kind"];color:string;weight:number};
type DrawFlight={direction:Direction;entry:DrawEntry;operation:Record<string,unknown>;queued:boolean};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
export function createInkUnifiedHistory(options:Options){
  const {store}=options;
  const uid=options.newId??(()=>crypto.randomUUID());
  const limit=options.limit??100;
  if(!IDENT.test(options.author)||!Number.isInteger(limit)||limit<1||limit>500)throw new Error("invalid_unified_history");
  const revisions=new WeakMap<ConfirmedStroke,object>();
  const undo:Kind[]=[],redo:Kind[]=[];
  const drawUndo:DrawEntry[]=[],drawRedo:DrawEntry[]=[];
  let drawFlight:DrawFlight|null=null,active:{kind:Kind;direction:Direction}|null=null,disposed=false,blocked=false;
  let muted=false;
  function notify(){if(!muted)try{options.onChange?.()}catch{/* observer only */}}
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function token(s:ConfirmedStroke){let t=revisions.get(s);if(!t){t={};revisions.set(s,t)}return t}
  // Only release retired personal entries, in the same writer FIFO. Never
  // infer abandonment from age, disconnect, disposal or a foreign change.
  function release(rows:readonly {id:string;generation:number}[]){
    for(let i=0;i<rows.length;i+=32){
      const commands=rows.slice(i,i+32).map(({id,generation})=>({
        type:"discard_undo",op_id:uid(),stroke_id:id,generation
      }));
      void options.enqueue(commands).catch(report);
    }
  }
  function recorded(kind:Kind){
    undo.push(kind);
    if(undo.length>limit){
      const expired=undo.shift()!;
      // If the entire stack is one kind its local limit already evicted it.
      // Otherwise remove the matching oldest entry from the other stack.
      if(expired==="draw"){if(drawUndo.length>undo.filter(k=>k==="draw").length)drawUndo.shift()}
      else{
        const h=expired==="cut"?cut:expired==="move"?move:ordinary;
        if(h.stats().undo>undo.filter(k=>k===expired).length)h.evictUndo();
      }
    }
    release(drawRedo);
    redo.length=drawRedo.length=0;
    muted=true;
    try{move.clearRedo();cut.clearRedo();ordinary.clearRedo()}finally{muted=false}
    notify();
  }
  const common={store,enqueue:options.enqueue,newId:uid,limit,revisions,onChange:notify,onError:report,
    canRun:()=>!disposed&&!blocked&&options.canRun?.()!==false};
  const move=createInkMoveHistory({...common,canEdit:s=>options.canEdit(s,"move"),onRecorded:()=>recorded("move")});
  const cut=createInkCutHistory({...common,release,canEdit:s=>options.canEdit(s,"cut"),onRecorded:()=>recorded("cut")});
  const ordinary=createObjectMoveHistory({store,release,revisions,canEditInk:options.canEdit,enqueue:options.enqueue,newId:uid,limit,
    bounds:id=>options.objectBounds?.(id),canEdit:()=>options.canEditObject?.()===true,
    canRun:common.canRun,onChange:notify,onError:error=>{report(error);options.onObjectError?.(error)},onRecorded:()=>recorded("objectMove")});
  function assertRecord(){
    if(disposed||blocked||active)throw new Error("unified_history_record_unavailable");
  }
  function recordDraw(s:ConfirmedStroke){
    assertRecord();
    if(store.get(s.id)!==s||!s.finished||s.generation!==1||s.author!==options.author)
      throw new Error("draw_history_record_conflict");
    drawUndo.push({id:s.id,token:token(s),generation:s.generation,count:s.count,kind:s.kind,color:s.color,weight:s.weight});
    if(drawUndo.length>limit)drawUndo.shift();
    recorded("draw");
  }
  function drawMatches(s:ConfirmedStroke|undefined,e:DrawEntry){
    return !!s&&s.author===options.author&&s.finished&&s.id===e.id&&s.count===e.count&&
      s.kind===e.kind&&s.color===e.color&&s.weight===e.weight;
  }
  function canDraw(direction:Direction){
    const e=(direction==="undo"?drawUndo:drawRedo).at(-1);
    if(!e)return false;
    const s=store.get(e.id);
    return direction==="undo"?!!s&&drawMatches(s,e)&&revisions.get(s)===e.token&&options.canEdit(s,"draw"):
      !s&&e.generation<Number.MAX_SAFE_INTEGER;
  }
  function available(direction:Direction){
    if(disposed||blocked||active||!store.hasSnapshot()||options.canRun?.()===false)return false;
    const kind=(direction==="undo"?undo:redo).at(-1);
    return kind==="draw"?canDraw(direction):kind==="move"?(direction==="undo"?move.canUndo():move.canRedo()):
      kind==="cut"?(direction==="undo"?cut.canUndo():cut.canRedo()):
      kind==="objectMove"?(direction==="undo"?ordinary.canUndo():ordinary.canRedo()):false;
  }
  function complete(){
    const a=active;if(!a)return;
    (a.direction==="undo"?undo:redo).pop();
    (a.direction==="undo"?redo:undo).push(a.kind);
    active=null;notify();
  }
  async function run(direction:Direction){
    if(!available(direction))throw new Error("unified_history_"+direction+"_conflict");
    const kind=(direction==="undo"?undo:redo).at(-1)!;
    active={kind,direction};notify();
    try{
      if(kind==="move"||kind==="cut"||kind==="objectMove"){
        const h=kind==="move"?move:kind==="cut"?cut:ordinary;
        await h[direction]();
        if(active?.kind===kind&&!h.stats().pending&&!h.stats().blocked)complete();
        return;
      }
      const entry=(direction==="undo"?drawUndo:drawRedo).at(-1)!;
      const id=uid();
      if(!IDENT.test(id))throw new Error("invalid_draw_history_op_id");
      const generation=direction==="undo"?store.get(entry.id)!.generation:entry.generation+1;
      const operation=Object.freeze({type:direction==="undo"?"erase":"restore",op_id:id,stroke_id:entry.id,generation,
        ...(direction==="redo"?{erased_generation:entry.generation}:{})});
      const flight:DrawFlight={direction,entry,operation,queued:false};
      drawFlight=flight;
      await options.enqueue([operation]);flight.queued=true;
    }catch(error){blocked=true;report(error);notify();throw error}
  }
  function appliedBatch(batch:QueuedInkBatch){
    const a=active;if(!a)return;
    if(a.kind==="move"||a.kind==="cut"||a.kind==="objectMove"){
      const h=a.kind==="move"?move:a.kind==="cut"?cut:ordinary;
      h.appliedBatch(batch);
      if(h.stats().blocked){blocked=true;notify()}
      else if(!h.stats().pending)complete();
      return;
    }
    const flight=drawFlight;if(!flight)return;
    if(!matchesQueuedInkIntent(batch,[flight.operation]))return;
    const {entry,direction}=flight,s=store.get(entry.id);
    if(direction==="undo"?!!s:!s||!drawMatches(s,entry)||s.generation!==flight.operation.generation){
      drawFlight=null;blocked=true;report(new Error("draw_history_applied_conflict"));notify();return;
    }
    entry.generation=flight.operation.generation as number;
    if(s)revisions.set(s,entry.token);
    (direction==="undo"?drawUndo:drawRedo).pop();
    (direction==="undo"?drawRedo:drawUndo).push(entry);
    drawFlight=null;complete();
  }
  function discardConflict(direction:Direction){
    if(disposed||blocked||active||options.canRun?.()===false||available(direction))return false;
    const stack=direction==="undo"?undo:redo,kind=stack.at(-1);
    if(!kind)return false;
    if(kind==="draw")(direction==="undo"?drawUndo:drawRedo).pop();
    else if(!(kind==="move"?move:kind==="cut"?cut:ordinary).discardConflict(direction))return false;
    stack.pop();notify();return true;
  }
  return {
    recordDraw,
    recordLayout(...args:Parameters<typeof ordinary.recordLayout>){assertRecord();ordinary.recordLayout(...args)},
    recordObjectMove(...args:Parameters<typeof ordinary.recordMove>){
      assertRecord();ordinary.recordMove(...args);
    },
    recordMove(...args:Parameters<typeof move.recordMove>){assertRecord();move.recordMove(...args)},
    recordCut(...args:Parameters<typeof cut.recordCut>){assertRecord();cut.recordCut(...args)},
    undo:()=>run("undo"),redo:()=>run("redo"),appliedBatch,discardConflict,
    canUndo:()=>available("undo"),canRedo:()=>available("redo"),
    stats:()=>({undo:undo.length,redo:redo.length,pending:!!active,blocked}),
    hasLockedTarget:(locked:(id:string)=>boolean)=>!!drawFlight&&locked(drawFlight.entry.id)||
      move.hasLockedTarget(locked)||cut.hasLockedTarget(locked)||ordinary.hasLockedTarget(locked),
    recovery:()=>drawFlight?{operations:[drawFlight.operation],queued:drawFlight.queued,direction:drawFlight.direction}:
      active?.kind==="move"?move.recovery():active?.kind==="cut"?cut.recovery():active?.kind==="objectMove"?ordinary.recovery():null,
    onBlocked(reason:string){blocked=true;report(new Error(reason));notify()},
    dispose(){disposed=true;move.dispose();cut.dispose();ordinary.dispose();undo.length=redo.length=drawUndo.length=drawRedo.length=0;drawFlight=null;active=null},
  };
}
