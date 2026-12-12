/**
 * History of a completed, durably retired eraser gesture. Store only cut
 * commands and small root descriptors, not point chains. Undo consumes the
 * explicit nested lineage on the server; redo recomputes the original cuts
 * in one transaction using fresh child identities. Separate experimental
 * history, not yet the unified board undo stack.
 */
import type {ConfirmedInkStore,ConfirmedStroke,InkPoint} from "./inkVNextStore";
import type {QueuedInkBatch} from "./inkVNextOutbox";
import {cutHistoryFits,INK_CUT_TREE_MAX} from "./inkVNextCutLimits";
import {hasLockedInkTarget} from "./inkVNextGuardAdmission";
export type InkCutCommand=Readonly<{
  type:"cut_sweep"|"cut_whole";op_id:string;stroke_id:string;generation:number;offset:number;
  x:number;y:number;end_x:number;end_y:number;radius:number;children:readonly string[];
}>;
export type RetiredInkCut=Readonly<{
  operation:InkCutCommand;source:ConfirmedStroke;children:readonly ConfirmedStroke[];
}>;
type Token=object;
type Root=Readonly<{
  id:string;generation:number;author:ConfirmedStroke["author"];kind:ConfirmedStroke["kind"];color:string;
  weight:number;count:number;translation:InkPoint;rotation:number;
}>;
type Tree={root:Root;branches:string[];leaves:string[]};
type Entry={steps:readonly InkCutCommand[];trees:readonly Tree[];
  leaves:Map<string,Token>;restored:Map<string,Token>;rootTokens:Map<string,Token>};
type Pending={direction:"undo"|"redo";entry:Entry;next:Entry;
  operations:readonly Record<string,unknown>[];queued:boolean};
type Options={
  store:ConfirmedInkStore;enqueue:(ops:readonly Record<string,unknown>[])=>Promise<QueuedInkBatch>;
  canEdit:(stroke:ConfirmedStroke)=>boolean;canRun?:()=>boolean;newId?:()=>string;
  limit?:number;onChange?:()=>void;onError?:(error:unknown)=>void;
  revisions?:WeakMap<ConfirmedStroke,object>;
  onRecorded?:()=>void;
};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const MAX_NODES=INK_CUT_TREE_MAX;
function descriptor(s:ConfirmedStroke):Root{
  return Object.freeze({id:s.id,generation:s.generation,author:s.author,kind:s.kind,
    color:s.color,weight:s.weight,count:s.count,translation:Object.freeze([s.translation[0],s.translation[1]] as [number,number]),
    rotation:s.rotation});
}
function styleMatches(s:ConfirmedStroke,r:Root){
  return s.finished&&s.author===r.author&&s.kind===r.kind&&s.color===r.color&&s.weight===r.weight;
}
function rootMatches(s:ConfirmedStroke|undefined,r:Root,generation:number){
  return !!s&&s.id===r.id&&s.generation===generation&&styleMatches(s,r)&&s.count===r.count&&
    s.rotation===r.rotation&&s.translation[0]===r.translation[0]&&s.translation[1]===r.translation[1];
}
function buildTrees(steps:readonly InkCutCommand[],roots:Map<string,Root>):Tree[]{
  if(!steps.length||!cutHistoryFits(steps))throw new Error("cut_history_gesture_capacity");
  const trees:Tree[]=[],owner=new Map<string,Tree>(),used=new Set<string>(),nodeCount=new Map<Tree,number>();
  for(const step of steps){
    let tree=owner.get(step.stroke_id);
    if(tree){
      if(!tree.leaves.includes(step.stroke_id)||step.generation!==1)throw new Error("cut_history_lineage");
      tree.leaves=tree.leaves.filter(id=>id!==step.stroke_id);
      tree.branches.push(step.stroke_id);
    }else{
      const root=roots.get(step.stroke_id);
      if(!root||used.has(root.id)||step.generation!==root.generation||step.offset!==root.count)
        throw new Error("cut_history_root");
      tree={root,branches:[],leaves:[]};trees.push(tree);used.add(root.id);nodeCount.set(tree,1);
      owner.set(root.id,tree);
    }
    for(const id of step.children){
      if(!IDENT.test(id)||used.has(id))throw new Error("cut_history_identity");
      used.add(id);owner.set(id,tree);tree.leaves.push(id);
      const n=nodeCount.get(tree)!+1;
      if(n>MAX_NODES)throw new Error("cut_history_tree_capacity");
      nodeCount.set(tree,n);
    }
  }
  if(trees.length!==roots.size)throw new Error("cut_history_root");
  return trees;
}
export function createInkCutHistory(options:Options){
  const store=options.store,uid=options.newId??(()=>crypto.randomUUID());
  const limit=options.limit??100;
  if(!Number.isInteger(limit)||limit<1||limit>500)throw new Error("invalid_cut_history_limit");
  const undo:Entry[]=[],redo:Entry[]=[];
  const tokens=options.revisions??new WeakMap<ConfirmedStroke,Token>();
  let pending:Pending|null=null,disposed=false,blocked=false;
  function token(s:ConfirmedStroke){let t=tokens.get(s);if(!t){t={};tokens.set(s,t)}return t}
  function notify(){try{options.onChange?.()}catch{/* observer only */}}
  function report(error:unknown){try{options.onError?.(error)}catch{/* observer only */}}
  function recordCut(steps:readonly RetiredInkCut[]){
    if(disposed||blocked||pending||!steps.length||!cutHistoryFits(steps.map(step=>step.operation)))throw new Error("cut_history_record_unavailable");
    const roots=new Map<string,Root>(),leaves=new Map<string,ConfirmedStroke>(),seen=new Set<string>();
    const commands:InkCutCommand[]=[],rootTokens=new Map<string,Token>();
    for(const {operation:op,source,children} of steps){
      if(op.stroke_id!==source.id||op.generation!==source.generation||op.offset!==source.count||!source.finished||
        op.children.length!==children.length||store.get(source.id))throw new Error("cut_history_record_conflict");
      const prior=leaves.get(source.id);
      if(prior){
        if(prior!==source)throw new Error("cut_history_record_conflict");
        leaves.delete(source.id);
      }else{
        if(seen.has(source.id))throw new Error("cut_history_record_conflict");
        roots.set(source.id,descriptor(source));rootTokens.set(source.id,token(source));seen.add(source.id);
      }
      for(let i=0;i<children.length;i++){
        const s=children[i];
        if(s.id!==op.children[i]||seen.has(s.id)||s.generation!==1||!styleMatches(s,descriptor(source)))
          throw new Error("cut_history_record_conflict");
        seen.add(s.id);leaves.set(s.id,s);
      }
      commands.push(Object.freeze({...op,children:Object.freeze([...op.children])}));
    }
    const trees=buildTrees(commands,roots),leafTokens=new Map<string,Token>();
    for(const [id,s] of leaves){
      if(store.get(id)!==s)throw new Error("cut_history_record_conflict");
      leafTokens.set(id,token(s));
    }
    undo.push({steps:Object.freeze(commands),trees,leaves:leafTokens,restored:new Map(),rootTokens});
    if(undo.length>limit)undo.shift();
    redo.length=0;options.onRecorded?.();notify();
  }
  function available(direction:Pending["direction"]){
    if(disposed||blocked||pending||!store.hasSnapshot()||options.canRun?.()===false)return false;
    const entry=(direction==="undo"?undo:redo).at(-1);
    if(!entry)return false;
    for(const tree of entry.trees){
      const r=tree.root,s=store.get(r.id);
      if(direction==="undo"){
        if(s||r.generation>=Number.MAX_SAFE_INTEGER)return false;
      }else if(!s||!rootMatches(s,r,s.generation)||tokens.get(s)!==entry.restored.get(r.id)||
        !options.canEdit(s)||s.generation>=Number.MAX_SAFE_INTEGER)return false;
      if(tree.branches.some(id=>!!store.get(id)))return false;
      for(const id of tree.leaves){
        const leaf=store.get(id);
        if(direction==="undo"){
          if(!leaf||leaf.generation!==1||tokens.get(leaf)!==entry.leaves.get(id)||!options.canEdit(leaf))return false;
        }else if(leaf)return false;
      }
    }
    return true;
  }
  async function run(direction:Pending["direction"]){
    if(!available(direction))throw new Error("cut_history_"+direction+"_conflict");
    const entry=(direction==="undo"?undo:redo).at(-1)!;
    const used=new Set<string>(),operations:Record<string,unknown>[]=[];
    function fresh(){
      const id=uid();
      if(!IDENT.test(id)||used.has(id)||store.get(id))throw new Error("invalid_cut_history_id");
      used.add(id);return id;
    }
    let next=entry;
    if(direction==="undo"){
      for(const tree of entry.trees){
        const r=tree.root;
        operations.push(Object.freeze({type:tree.branches.length?"undo_cut_tree":"undo_cut",
          op_id:fresh(),stroke_id:r.id,generation:r.generation+1,erased_generation:r.generation,
          ...(tree.branches.length?{descendants:Object.freeze([...tree.branches])}:{})}));
      }
    }else{
      const roots=new Map<string,Root>(),remap=new Map<string,string>(),steps:InkCutCommand[]=[];
      for(const tree of entry.trees){
        const s=store.get(tree.root.id)!;
        roots.set(s.id,descriptor(s));remap.set(s.id,s.id);
      }
      for(const op of entry.steps){
        const source=remap.get(op.stroke_id);
        if(!source)throw new Error("cut_history_lineage");
        const children=Object.freeze(op.children.map(old=>{const id=fresh();remap.set(old,id);return id}));
        const step:InkCutCommand=Object.freeze({...op,op_id:fresh(),stroke_id:source,
          generation:roots.get(source)?.generation??1,children});
        steps.push(step);operations.push(step);
      }
      next={steps:Object.freeze(steps),trees:buildTrees(steps,roots),leaves:new Map(),restored:new Map(),rootTokens:entry.rootTokens};
    }
    const flight:Pending={direction,entry,next,operations:Object.freeze(operations),queued:false};
    pending=flight;notify();
    try{await options.enqueue(flight.operations);flight.queued=true}
    catch(error){blocked=true;report(error);notify();throw error}
  }
  function appliedBatch(batch:QueuedInkBatch){
    const flight=pending;
    if(!flight)return;
    const ops=JSON.parse(batch.wire).operations as Record<string,unknown>[];
    if(ops.length!==flight.operations.length||!ops.every((op,i)=>op.op_id===flight.operations[i].op_id))return;
    const next=flight.next,bindings=new Map<string,Token>();
    let valid=true;
    for(const tree of next.trees){
      const r=tree.root,s=store.get(r.id);
      if(tree.branches.some(id=>!!store.get(id))){valid=false;break}
      if(flight.direction==="undo"){
        if(!s||!rootMatches(s,r,r.generation+1)||tree.leaves.some(id=>!!store.get(id))){valid=false;break}
        bindings.set(r.id,next.rootTokens.get(r.id)!);
      }else{
        if(s){valid=false;break}
        for(const id of tree.leaves){
          const leaf=store.get(id);
          if(!leaf||leaf.generation!==1||!styleMatches(leaf,r)){valid=false;break}
          bindings.set(id,token(leaf));
        }
      }
      if(!valid)break;
    }
    if(!valid){pending=null;blocked=true;report(new Error("cut_history_applied_conflict"));notify();return}
    if(flight.direction==="undo"){
      for(const [id,t] of bindings)tokens.set(store.get(id)!,t);
      next.restored=bindings;undo.pop();redo.push(next);
    }else{
      next.leaves=bindings;redo.pop();undo.push(next);
    }
    pending=null;notify();
  }
  const unsubscribe=store.subscribeChanges(()=>notify());
  function discardConflict(direction:Pending["direction"]){
    if(disposed||blocked||pending||options.canRun?.()===false||available(direction))return false;
    const stack=direction==="undo"?undo:redo;
    if(!stack.length)return false;
    stack.pop();notify();return true;
  }
  return {recordCut,undo:()=>run("undo"),redo:()=>run("redo"),appliedBatch,discardConflict,
    canUndo:()=>available("undo"),canRedo:()=>available("redo"),
    stats:()=>({undo:undo.length,redo:redo.length,pending:!!pending,blocked}),
    hasLockedTarget:(locked:(id:string)=>boolean)=>!!pending&&
      (hasLockedInkTarget(pending.operations,locked)||pending.entry.trees.some(tree=>
        locked(tree.root.id)||tree.branches.some(locked)||tree.leaves.some(locked))),
    recovery:()=>pending?{operations:pending.operations,queued:pending.queued,direction:pending.direction}:null,
    onBlocked(reason:string){blocked=true;report(new Error(reason));notify()},
    clearRedo(){redo.length=0;notify()},
    dispose(){disposed=true;unsubscribe();undo.length=redo.length=0;pending=null},
  };
}
