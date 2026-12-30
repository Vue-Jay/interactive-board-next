/** Personal history for ordinary-object translation, sharing the existing
 * unified chronological stack and durable FIFO. Only retired own gestures
 * and exact retired history commands may bind a logical revision. */
import type {LayerData} from "./inkVNextLayout";
import {selectionHistory,type StrokeChange} from "./inkVNextSelection";
import type {ConfirmedInkStore,ConfirmedObjectPose,ConfirmedStroke} from "./inkVNextStore";
import {matchesQueuedInkIntent,type QueuedInkBatch} from "./inkVNextOutbox";
import {validObjectMovePosition,type ObjectMoveBounds} from "./inkVNextObjectMove";
type Direction="undo"|"redo";
type Position=Pick<ConfirmedObjectPose,"x"|"y"|"body">;
type Item=Readonly<{id:string;before:Position;after:Position;beforeToken:object;afterToken:object}>;
type Selection=ReturnType<typeof selectionHistory>;
type Entry={layout?:{before:LayerData;after:LayerData};objects:readonly Item[];ink:ReturnType<Selection["record"]>};
type Expected={pose:ConfirmedObjectPose;token:object};
type Flight={targets:ReturnType<Selection["prepare"]>;direction:Direction;entry:Entry;expected:Map<string,Expected>;operations:readonly Record<string,unknown>[];queued:boolean};
type Options={store:ConfirmedInkStore;enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  revisions?:WeakMap<ConfirmedStroke,object>;
  canEditInk?:(s:ConfirmedStroke,kind:"move"|"cut")=>boolean;
  bounds:(id:string)=>ObjectMoveBounds|undefined;canEdit:()=>boolean;canRun:()=>boolean;newId:()=>string;limit:number;
  release?:(rows:readonly {id:string;generation:number}[])=>void;
  onRecorded:()=>void;onChange:()=>void;onError:(error:unknown)=>void};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
function sameBody(a:Position,b:Position){
  if(a.body===b.body)return true;
  const left=a.body,right=b.body;
  if(!left||!right||Object.keys(left).length!==Object.keys(right).length)return false;
  // The server sorts body keys. Locally synthesized undo adds hidden last.
  return Object.keys(left).every(key=>Object.hasOwn(right,key)&&JSON.stringify(left[key])===JSON.stringify(right[key]));
}
function equal(a:Position,b:Position){return a.x===b.x&&a.y===b.y&&sameBody(a,b)}
function pureLockChange(a:Position,b:Position){
  if(!a.body||!b.body||a.x!==b.x||a.y!==b.y||a.body.hidden||b.body.hidden||
    (a.body.locked===true)===(b.body.locked===true))return false;
  return sameBody({...a,body:{...a.body,locked:false}},{...b,body:{...b.body,locked:false}});
}
function exact(a:ConfirmedObjectPose|undefined,b:ConfirmedObjectPose){return !!a&&a.id===b.id&&a.generation===b.generation&&equal(a,b)}
function copy(p:Position):Position{return Object.freeze({x:p.x,y:p.y,...(p.body?{body:p.body}:{})})}
export function createObjectMoveHistory(options:Options){
  const {store}=options;
  const selection=selectionHistory(store,options.revisions??new WeakMap(),options.canEditInk??(()=>false),options.newId);
  const undo:Entry[]=[],redo:Entry[]=[];
  const revisions=new Map<string,{pose:ConfirmedObjectPose;token:object}>();
  let pending:Flight|null=null,disposed=false,blocked=false;
  function token(p:ConfirmedObjectPose){
    const previous=revisions.get(p.id);
    return previous&&exact(previous.pose,p)?previous.token:undefined;
  }
  function bind(p:ConfirmedObjectPose,t:object){revisions.set(p.id,{pose:p,token:t})}
  function evictUndo(){
    const entry=undo.shift();
    if(entry)options.release?.(entry.ink.filter(i=>!i.after).map(({id,generation})=>({id,generation})));
  }
  function clearRedo(){
    for(const entry of redo)options.release?.(entry.ink.filter(i=>!i.before).map(({id,generation})=>({id,generation})));
    redo.length=0;
  }
  function recordMove(before:ReadonlyMap<string,ConfirmedObjectPose>,after:ReadonlyMap<string,ConfirmedObjectPose>,changes:readonly StrokeChange[]=[]){
    if(disposed||blocked||pending||!store.objectMotion()||(!before.size&&!changes.length)||before.size>32||before.size!==after.size)
      throw Error("object_history_record_unavailable");
    const pairs:{a:ConfirmedObjectPose;b:ConfirmedObjectPose}[]=[];
    for(const [id,a] of before){
      const b=after.get(id);
      if(!b||a.id!==id||b.id!==id||!exact(store.getObjectPose(id),b)||
        b.generation<a.generation||(!equal(a,b)&&b.generation===a.generation))throw Error("object_history_record_conflict");
      pairs.push({a,b});
    }
    const ink=selection.record(changes);
    const items:Item[]=[];
    for(const {a,b} of pairs){
      const beforeToken=token(a)??{};
      if(equal(a,b)){bind(b,beforeToken);continue}
      const afterToken={};bind(b,afterToken);
      items.push(Object.freeze({id:a.id,before:copy(a),after:copy(b),beforeToken,afterToken}));
    }
    if(items.length||ink.length){
      undo.push({objects:Object.freeze(items),ink});if(undo.length>options.limit)evictUndo();
      clearRedo();options.onRecorded();
    }
    options.onChange();
  }
  function recordLayout(before:LayerData,after:LayerData){
    if(disposed||blocked||pending)throw Error("layout_history_unavailable");
    undo.push({layout:{before,after},objects:[],ink:[]});
    if(undo.length>options.limit)evictUndo();
    clearRedo();options.onRecorded();options.onChange();
  }
  // A toolbar refresh can run every frame. Compare immutable layer
  // snapshots once per pair, even while the pen keeps advancing the head.
  const comparedLayers=new WeakMap<LayerData,{expected:LayerData;equal:boolean}>();
  function matchesLayout(expected:LayerData){
    const live=store.getLayout().data;
    if(live===expected)return true;
    const cached=comparedLayers.get(live);
    if(cached?.expected===expected)return cached.equal;
    const equal=JSON.stringify(live)===JSON.stringify(expected);
    comparedLayers.set(live,{expected,equal});
    return equal;
  }
  function available(direction:Direction){
    if(disposed||blocked||pending||!store.objectMotion()||!store.hasSnapshot()||!options.canRun()||!options.canEdit())return false;
    const entry=(direction==="undo"?undo:redo).at(-1);
    if(entry?.layout)return matchesLayout(direction==="undo"?entry.layout.after:entry.layout.before);
    return !!entry&&selection.available(entry.ink,direction)&&entry.objects.every(item=>{
      const p=store.getObjectPose(item.id),bounds=options.bounds(item.id);
      const target=direction==="undo"?item.before:item.after;
      if(!p||!bounds||p.generation>=Number.MAX_SAFE_INTEGER||
        token(p)!==(direction==="undo"?item.afterToken:item.beforeToken))return false;
      const lockOnly=pureLockChange(p,target);
      return (p.body?.locked!==true||lockOnly)&&validObjectMovePosition(
        {...p,...target,body:lockOnly?{...target.body,locked:false}:target.body},lockOnly?{...bounds,locked:false}:bounds);
    });
  }
  async function run(direction:Direction){
    if(!available(direction))throw Error("object_history_"+direction+"_conflict");
    const entry=(direction==="undo"?undo:redo).at(-1)!;
    const operations:Record<string,unknown>[]=[],expected=new Map<string,Expected>(),seen=new Set<string>();
    if(entry.layout)operations.push({type:"layout",op_id:options.newId(),revision:store.getLayout().revision,
      layout:direction==="undo"?entry.layout.before:entry.layout.after});
    for(const item of entry.objects){
      const p=store.getObjectPose(item.id)!;
      const target=direction==="undo"?item.before:item.after;
      const t=direction==="undo"?item.beforeToken:item.afterToken;
      if(equal(p,target))throw Error("object_history_empty_translation");
      const op_id=options.newId();if(!IDENT.test(op_id)||seen.has(op_id))throw Error("object_history_id");
      seen.add(op_id);
      operations.push(Object.freeze({...(sameBody(p,target)?{type:"object_translate"}:{type:"object_set",body:target.body}),object_id:item.id,generation:p.generation,op_id,x:target.x,y:target.y}));
      expected.set(item.id,{pose:Object.freeze({...p,...target,generation:p.generation+1}),token:t});
    }
    // A group rotation can change the centre alone for one object. Keep
    // the whole command in object_set mode if any body needs updating.
    if(operations.some(op=>op.type==="object_set")){
      for(const [i,op] of operations.entries())if(op.type==="object_translate"){
        operations[i]=Object.freeze({...op,type:"object_set",body:expected.get(String(op.object_id))!.pose.body});
      }
    }
    const targets=selection.prepare(entry.ink,direction,operations);
    const f:Flight={targets,direction,entry,expected,operations:Object.freeze(operations),queued:false};
    pending=f;options.onChange();
    try{await options.enqueue(f.operations);f.queued=true}
    catch(error){blocked=true;options.onError(error);options.onChange();throw error}
  }
  function appliedBatch(batch:QueuedInkBatch){
    const f=pending;if(!f||blocked)return;
    if(!matchesQueuedInkIntent(batch,f.operations))return;
    // Validate the entire group before assigning any old logical revision.
    // If a later foreign operation is already visible, retain the evidence
    // and fail closed instead of rebinding that participant's generation.
    for(const [id,e] of f.expected)if(!exact(store.getObjectPose(id),e.pose)){
      blocked=true;options.onError(Error("object_history_applied_conflict"));options.onChange();return;
    }
    if(f.entry.layout&&!matchesLayout(f.direction==="undo"?f.entry.layout.before:f.entry.layout.after)){
      blocked=true;options.onError(Error("layout_history_applied_conflict"));options.onChange();return;
    }
    if(!selection.confirm(f.targets)){
      blocked=true;options.onError(Error("selection_history_applied_conflict"));options.onChange();return;
    }
    for(const [id,e] of f.expected)bind(store.getObjectPose(id)!,e.token);
    (f.direction==="undo"?undo:redo).pop();(f.direction==="undo"?redo:undo).push(f.entry);
    pending=null;options.onChange();
  }
  function discardConflict(direction:Direction){
    if(disposed||blocked||pending||!options.canRun()||!options.canEdit()||available(direction))return false;
    const stack=direction==="undo"?undo:redo,entry=stack.at(-1);
    if(!entry||entry.objects.some(item=>options.bounds(item.id)?.locked))return false;
    stack.pop();options.onChange();return true;
  }
  const unsubscribe=store.subscribeObjectPoses(()=>options.onChange());
  return {recordMove,recordLayout,
    hasLockedTarget:(locked:(id:string)=>boolean)=>!!pending?.targets.some(t=>locked(t.item.id)),
    undo:()=>run("undo"),redo:()=>run("redo"),appliedBatch,discardConflict,
    canUndo:()=>available("undo"),canRedo:()=>available("redo"),
    stats:()=>({undo:undo.length,redo:redo.length,pending:!!pending,blocked}),
    recovery:()=>pending?{operations:pending.operations,queued:pending.queued,direction:pending.direction}:null,
    evictUndo,clearRedo(){clearRedo();options.onChange()},
    dispose(){disposed=true;unsubscribe();undo.length=redo.length=0;revisions.clear();pending=null}};
}
