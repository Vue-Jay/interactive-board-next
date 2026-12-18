/** A mixed command is one entry in the existing personal history. Reuse the
 * logical revisions of ordinary commands; do not rebase after a foreign edit. */
import type {ConfirmedInkStore,ConfirmedObjectPose,ConfirmedStroke,InkPoint} from "./inkVNextStore";
import {matchesQueuedInkIntent,type QueuedInkBatch} from "./inkVNextOutbox";
import {validObjectMovePosition,type ObjectMoveBounds} from "./inkVNextObjectMove";
import {applyMixedTranslationPosition,matchesMixedTranslation,mixedTranslationOperation,
  mixedTranslationPosition,readMixedTranslationTarget,sameMixedTranslationBody,
  type MixedTranslationMap,type MixedTranslationTarget} from "./inkVNextMixedTranslation";

type Direction="undo"|"redo";
type Position={id:string;kind:MixedTranslationTarget["kind"];before:InkPoint;after:InkPoint;beforeToken:object;afterToken:object};
type Entry=readonly Position[];
type Expected={target:MixedTranslationTarget;token:object};
type Pending={direction:Direction;entry:Entry;expected:ReadonlyMap<string,Expected>;
  operations:readonly Record<string,unknown>[];queued:boolean};
export type ObjectTranslationRevisions=Map<string,{pose:ConfirmedObjectPose;token:object}>;
type Options={
  store:ConfirmedInkStore;
  inkRevisions:WeakMap<ConfirmedStroke,object>;
  objectRevisions:ObjectTranslationRevisions;
  canRun:()=>boolean;
  canMoveInk:(stroke:ConfirmedStroke)=>boolean;
  canMoveObject:(pose:ConfirmedObjectPose)=>boolean;
  bounds:(id:string)=>ObjectMoveBounds|undefined;
  enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  newId:()=>string;
  limit:number;
  onRecorded:()=>void;
  onChange:()=>void;
  onError:(error:unknown)=>void;
};
const exact=(a:InkPoint,b:InkPoint)=>a[0]===b[0]&&a[1]===b[1];
const copy=(p:InkPoint):InkPoint=>Object.freeze([p[0],p[1]] as const);
export function createMixedTranslationHistory(options:Options){
  const {store}=options;
  const undo:Entry[]=[],redo:Entry[]=[];
  let pending:Pending|null=null,blocked=false,disposed=false;
  function token(current:MixedTranslationTarget){
    if(current.kind==="ink")return options.inkRevisions.get(current.value);
    const previous=options.objectRevisions.get(current.value.id);
    return previous&&matchesMixedTranslation({kind:"object",value:previous.pose},current)?previous.token:undefined;
  }
  function bind(current:MixedTranslationTarget,t:object){
    if(current.kind==="ink")options.inkRevisions.set(current.value,t);
    else options.objectRevisions.set(current.value.id,{pose:current.value,token:t});
  }
  function recordMove(before:MixedTranslationMap,after:MixedTranslationMap){
    if(disposed||blocked||pending||before.size<2||before.size>32||before.size!==after.size)
      throw Error("mixed_history_record_unavailable");
    const validated:{start:MixedTranslationTarget;end:MixedTranslationTarget}[]=[];
    for(const [id,start] of before){
      const end=after.get(id);
      if(!end||id!==start.value.id||!sameMixedTranslationBody(start,end)||
        readMixedTranslationTarget(store,id,end.kind)?.value!==end.value||end.value.generation<start.value.generation||
        (end.value.generation===start.value.generation&&!exact(mixedTranslationPosition(start),mixedTranslationPosition(end))))
          throw Error("mixed_history_record_conflict");
      validated.push({start,end});
    }
    const ink=validated.filter(({start})=>start.kind==="ink").length;
    if(!ink||ink===validated.length)throw Error("mixed_history_record_selection");
    const changed=validated.filter(({start,end})=>!exact(mixedTranslationPosition(start),mixedTranslationPosition(end)));
    if(changed.length&&changed.length!==validated.length)throw Error("mixed_history_record_partial");
    const entries:Position[]=[];
    for(const {start,end} of validated){
      const beforeToken=token(start)??{};
      if(!changed.length){bind(end,beforeToken);continue}
      const afterToken={};bind(end,afterToken);
      entries.push(Object.freeze({id:start.value.id,kind:start.kind,before:copy(mixedTranslationPosition(start)),
        after:copy(mixedTranslationPosition(end)),beforeToken,afterToken}));
    }
    if(entries.length){undo.push(Object.freeze(entries));if(undo.length>options.limit)undo.shift();redo.length=0;options.onRecorded()}
    options.onChange();
  }
  function targetFor(item:Position,direction:Direction){
    const current=readMixedTranslationTarget(store,item.id,item.kind);
    const target=direction==="undo"?item.before:item.after;
    if(!current||token(current)!==(direction==="undo"?item.afterToken:item.beforeToken)||
      current.value.generation>=Number.MAX_SAFE_INTEGER||exact(mixedTranslationPosition(current),target))return;
    if(current.kind==="ink"){
      const [x,y]=current.value.translation;
      if(!current.value.finished||!options.canMoveInk(current.value)||
        Math.abs(target[0]-x)>1e7||Math.abs(target[1]-y)>1e7)return;
    }else{
      const bounds=options.bounds(item.id),pose={...current.value,x:target[0],y:target[1]};
      if(!bounds||!options.canMoveObject(current.value)||!validObjectMovePosition(pose,bounds))return;
    }
    return {current,target};
  }
  function available(direction:Direction){
    if(disposed||blocked||pending||!store.hasSnapshot()||!options.canRun())return false;
    const entry=(direction==="undo"?undo:redo).at(-1);
    return !!entry&&entry.every(item=>!!targetFor(item,direction));
  }
  async function run(direction:Direction){
    if(!available(direction))throw Error("mixed_history_conflict");
    const entry=(direction==="undo"?undo:redo).at(-1)!;
    const expected=new Map<string,Expected>(),operations:Record<string,unknown>[]=[],opIds=new Set<string>();
    for(const item of entry){
      const {current,target}=targetFor(item,direction)!;
      const id=options.newId();if(opIds.has(id))throw Error("mixed_history_duplicate_op");
      opIds.add(id);
      const op=mixedTranslationOperation(current,target,id);
      const actual:InkPoint=current.kind==="ink"?
        [current.value.translation[0]+Number(op.dx),current.value.translation[1]+Number(op.dy)]:target;
      operations.push(op);
      expected.set(item.id,{target:applyMixedTranslationPosition(current,actual,current.value.generation+1),
        token:direction==="undo"?item.beforeToken:item.afterToken});
    }
    const f:Pending={direction,entry,expected,operations:Object.freeze(operations),queued:false};
    pending=f;options.onChange();
    try{await options.enqueue(f.operations);f.queued=true}
    catch(error){blocked=true;options.onError(error);options.onChange();throw error}
  }
  function appliedBatch(batch:QueuedInkBatch){
    const f=pending;if(!f||blocked||!matchesQueuedInkIntent(batch,f.operations))return;
    const actual=new Map<string,MixedTranslationTarget>();
    for(const [id,e] of f.expected){
      const target=readMixedTranslationTarget(store,id,e.target.kind);
      if(!target||!matchesMixedTranslation(target,e.target)){
        blocked=true;options.onError(Error("mixed_history_applied_conflict"));options.onChange();return;
      }
      actual.set(id,target);
    }
    for(const [id,target] of actual)bind(target,f.expected.get(id)!.token);
    (f.direction==="undo"?undo:redo).pop();
    (f.direction==="undo"?redo:undo).push(f.entry);
    pending=null;options.onChange();
  }
  function discardConflict(direction:Direction){
    if(disposed||blocked||pending||!options.canRun()||available(direction))return false;
    const stack=direction==="undo"?undo:redo,entry=stack.at(-1);
    if(!entry||entry.some(item=>item.kind==="object"&&options.bounds(item.id)?.locked))return false;
    stack.pop();options.onChange();return true;
  }
  return {recordMove,appliedBatch,discardConflict,
    undo:()=>run("undo"),redo:()=>run("redo"),canUndo:()=>available("undo"),canRedo:()=>available("redo"),
    stats:()=>({pending:!!pending,blocked}),clearRedo(){redo.length=0;options.onChange()},
    hasLockedTarget:(locked:(id:string)=>boolean)=>!!pending&&pending.entry.some(item=>item.kind==="ink"&&locked(item.id)),
    recovery:()=>pending?{operations:pending.operations,queued:pending.queued,direction:pending.direction}:null,
    dispose(){disposed=true;undo.length=redo.length=0;pending=null}};
}
