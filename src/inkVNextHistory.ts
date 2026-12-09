/**
 * Experimental per-client history of completed streaming move gestures.
 * A logical revision token identifies a previously observed own state.
 * Only our validated undo/redo may assign an old token to a new generation.
 * Foreign edits (even visually identical ones) and snapshots never inherit
 * that token. History stores coordinates/IDs, not entire point chains.
 */
import type {ConfirmedInkStore,ConfirmedStroke,InkPoint} from "./inkVNextStore";
import type {QueuedInkBatch} from "./inkVNextOutbox";
type Revision=object;
type Item=Readonly<{id:string;before:InkPoint;after:InkPoint;beforeToken:Revision;afterToken:Revision}>;
type Entry=readonly Item[];
type Expected={source:ConfirmedStroke;target:InkPoint;generation:number;token:Revision};
type Pending={direction:"undo"|"redo";entry:Entry;expected:Map<string,Expected>;
  operations:readonly Record<string,unknown>[];queued:boolean};
type Options={
  store:ConfirmedInkStore;
  enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  canEdit:(stroke:ConfirmedStroke)=>boolean;
  canRun?:()=>boolean;
  newId?:()=>string;limit?:number;
  onChange?:()=>void;onError?:(error:unknown)=>void;
  revisions?:WeakMap<ConfirmedStroke,object>;
  onRecorded?:()=>void;
};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const MAX_DELTA=10_000_000,EPSILON=1e-7;
function sameGeometry(a:ConfirmedStroke,b:ConfirmedStroke){
  return a.id===b.id&&a.author===b.author&&a.kind===b.kind&&a.color===b.color&&
    a.weight===b.weight&&a.count===b.count&&a.tail===b.tail&&a.finished&&b.finished&&a.rotation===b.rotation;
}
function equal(a:InkPoint,b:InkPoint){return a[0]===b[0]&&a[1]===b[1]}
function near(a:InkPoint,b:InkPoint){return Math.abs(a[0]-b[0])<=EPSILON&&Math.abs(a[1]-b[1])<=EPSILON}
function copy(p:InkPoint):InkPoint{return Object.freeze([p[0],p[1]] as [number,number])}
export function createInkMoveHistory(options:Options){
  const store=options.store,uid=options.newId??(()=>crypto.randomUUID());
  const limit=options.limit??100;
  if(!Number.isInteger(limit)||limit<1||limit>500)throw new Error("invalid_history_limit");
  const undo:Entry[]=[],redo:Entry[]=[];
  const tokens=options.revisions??new WeakMap<ConfirmedStroke,Revision>();
  let pending:Pending|null=null,blocked=false,disposed=false;
  function notify(){try{options.onChange?.()}catch{/* observer only */}}
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function token(s:ConfirmedStroke){
    let t=tokens.get(s);
    if(!t){t={};tokens.set(s,t)}
    return t;
  }
  function recordMove(before:ReadonlyMap<string,ConfirmedStroke>,after:ReadonlyMap<string,ConfirmedStroke>){
    if(disposed||blocked||pending||before.size!==after.size||!before.size||before.size>32)
      throw new Error("history_record_unavailable");
    // Validate the entire group before assigning any logical revision.
    const pairs:{a:ConfirmedStroke;b:ConfirmedStroke}[]=[];
    for(const [id,a] of before){
      const b=after.get(id);
      if(!b||a.id!==id||b.id!==id||store.get(id)!==b||!sameGeometry(a,b)||
        b.generation<a.generation||(!equal(a.translation,b.translation)&&b.generation===a.generation))
        throw new Error("history_record_conflict");
      pairs.push({a,b});
    }
    const items:Item[]=[];
    for(const {a,b} of pairs){
      const beforeToken=token(a);
      if(equal(a.translation,b.translation)){
        // A gesture returning to its origin changes only the generation.
        // Preserve the logical revision for prior own history entries.
        tokens.set(b,beforeToken);continue;
      }
      const afterToken={};
      tokens.set(b,afterToken);
      items.push(Object.freeze({id:a.id,before:copy(a.translation),after:copy(b.translation),beforeToken,afterToken}));
    }
    if(items.length){
      undo.push(Object.freeze(items));
      if(undo.length>limit)undo.shift();
      redo.length=0;
      options.onRecorded?.();
    }
    notify();
  }
  function available(direction:Pending["direction"]){
    if(disposed||blocked||pending||options.canRun?.()===false||!store.hasSnapshot())return false;
    const entry=(direction==="undo"?undo:redo).at(-1);
    if(!entry)return false;
    return entry.every(item=>{
      const s=store.get(item.id);
      if(!s||!s.finished||!options.canEdit(s)||s.generation>=Number.MAX_SAFE_INTEGER)return false;
      const expected=direction==="undo"?item.afterToken:item.beforeToken;
      const target=direction==="undo"?item.before:item.after;
      return tokens.get(s)===expected&&target.every((v,i)=>Math.abs(v-s.translation[i])<=MAX_DELTA);
    });
  }
  async function run(direction:Pending["direction"]){
    if(!available(direction))throw new Error("history_"+direction+"_conflict");
    const entry=(direction==="undo"?undo:redo).at(-1)!;
    const expected=new Map<string,Expected>(),operations:Record<string,unknown>[]=[],ids=new Set<string>();
    for(const item of entry){
      const s=store.get(item.id)!;
      const target=direction==="undo"?item.before:item.after;
      const nextToken=direction==="undo"?item.beforeToken:item.afterToken;
      const dx=target[0]-s.translation[0],dy=target[1]-s.translation[1];
      if(!dx&&!dy){
        expected.set(item.id,{source:s,target:s.translation,generation:s.generation,token:nextToken});
        continue;
      }
      const opId=uid();
      if(!IDENT.test(opId)||ids.has(opId))throw new Error("invalid_history_op_id");
      ids.add(opId);
      const computed:InkPoint=[s.translation[0]+dx,s.translation[1]+dy];
      if(!near(computed,target))throw new Error("history_translation_precision");
      expected.set(item.id,{source:s,target:computed,generation:s.generation+1,token:nextToken});
      operations.push(Object.freeze({type:"translate",stroke_id:item.id,generation:s.generation,op_id:opId,dx,dy}));
    }
    if(!operations.length){
      for(const e of expected.values())tokens.set(e.source,e.token);
      (direction==="undo"?undo:redo).pop();
      (direction==="undo"?redo:undo).push(entry);
      notify();return;
    }
    const flight:Pending={direction,entry,expected,operations:Object.freeze(operations),queued:false};
    pending=flight;notify();
    try{
      await options.enqueue(flight.operations);
      flight.queued=true;
    }catch(error){
      blocked=true;report(error);notify();throw error;
    }
  }
  function appliedBatch(batch:QueuedInkBatch){
    const flight=pending;
    if(!flight)return;
    const ops=JSON.parse(batch.wire).operations as Record<string,unknown>[];
    if(ops.length!==flight.operations.length||!ops.every((op,i)=>op.op_id===flight.operations[i].op_id))return;
    const actual=new Map<string,ConfirmedStroke>();
    for(const [id,e] of flight.expected){
      const s=store.get(id);
      if(!s||!sameGeometry(e.source,s)||s.generation!==e.generation||!equal(s.translation,e.target)){
        // ACK may cover an operation followed by a foreign edit. Do not
        // assign an old logical token or permit another stale undo.
        pending=null;blocked=true;report(new Error("history_applied_conflict"));notify();return;
      }
      actual.set(id,s);
    }
    for(const [id,s] of actual)tokens.set(s,flight.expected.get(id)!.token);
    (flight.direction==="undo"?undo:redo).pop();
    (flight.direction==="undo"?redo:undo).push(flight.entry);
    pending=null;notify();
  }
  // Foreign edits change object identity, automatically invalidating the
  // logical token. Do not silently skip an incompatible history entry.
  const unbind=store.subscribeChanges(()=>notify());
  function discardConflict(direction:Pending["direction"]){
    if(disposed||blocked||pending||available(direction)||options.canRun?.()===false)return false;
    const stack=direction==="undo"?undo:redo;
    if(!stack.length)return false;
    stack.pop();notify();return true;
  }
  return {
    recordMove,undo:()=>run("undo"),redo:()=>run("redo"),appliedBatch,discardConflict,
    canUndo:()=>available("undo"),canRedo:()=>available("redo"),
    stats:()=>({undo:undo.length,redo:redo.length,pending:!!pending,blocked}),
    hasLockedTarget:(locked:(id:string)=>boolean)=>!!pending&&[...pending.expected.keys()].some(locked),
    recovery:()=>pending?{operations:pending.operations,queued:pending.queued,direction:pending.direction}:null,
    onBlocked(reason:string){blocked=true;report(new Error(reason));notify()},
    clearRedo(){redo.length=0;notify()},
    dispose(){disposed=true;unbind();undo.length=redo.length=0;pending=null},
  };
}
