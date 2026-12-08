import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const modules=new Map();
function load(name){
  if(modules.has(name))return modules.get(name);
  const exports={};modules.set(name,exports);
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/"+name+".ts",import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports,require:path=>load(path.slice(2)),TextEncoder});
  return exports;
}
const {createConfirmedInkStore}=load("inkVNextStore");
const {createStreamingInkErase}=load("inkVNextStreamErase");
const {createInkCutHistory}=load("inkVNextCutHistory");
const {clipInkSweep}=load("inkVNextClipping");
const {makeInkBatch}=load("inkVNextOutbox");
const {rawInkPoints}=load("inkVNextStore");
const store=createConfirmedInkStore();
store.apply({type:"snapshot_begin",sequence:0,stroke_count:2});
store.apply({type:"snapshot_part",sequence:0,records:[
  {id:"a",offset:0,points:[[-20,0],[20,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,count:2,finished:true,translation:[0,0],rotation:0}},
  {id:"b",offset:0,points:[[100,100]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,count:1,finished:true,translation:[0,0],rotation:0}}
]});
store.apply({type:"snapshot_end",sequence:0});
let n=0,seq=1;const batches=[],errors=[],archives=new Map();
const clone=x=>JSON.parse(JSON.stringify(x));
const tick=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
const enqueue=async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};batches.push(batch);return batch};
const uid=()=>"h"+(++n);
const history=createInkCutHistory({store,enqueue,newId:uid,canEdit:()=>true,onError:e=>errors.push(String(e))});
const eraser=createStreamingInkErase({confirmed:store,base:store,enqueue,newId:uid,canEdit:()=>true,
  onCompleted:history.recordCut,onError:e=>errors.push(String(e))});
const unrelated=store.get("b");
function page(effects){
  const packet={type:"operations",head:seq+effects.length-1,through:seq+effects.length-1,batches:[effects.map((effect,i)=>({sequence:seq+i,effect}))]};
  seq+=effects.length;store.apply(packet);
}
// Simulated authority independently executes ordered commands in a
// transaction overlay. Real PostgreSQL tree semantics are covered in CI.
function apply(batch){
  const ops=JSON.parse(batch.wire).operations;
  const live=new Map(store.getIds().map(id=>[id,{...store.get(id),points:rawInkPoints(store.get(id))}]));
  const effects=[];
  for(const op of ops){
    if(op.type==="cut_sweep"){
      const s=live.get(op.stroke_id);
      assert.equal(s.generation,op.generation);
      const runs=clipInkSweep(s.points,[op.x,op.y],[op.end_x,op.end_y],op.radius+s.weight/2);
      assert.equal(runs.length,op.children.length);
      const children=op.children.map((id,i)=>({
        id,generation:1,author:s.author,kind:s.kind,color:s.color,weight:s.weight,finished:true,points:runs[i]
      }));
      live.delete(s.id);
      archives.set(s.id,{stroke:s,children:op.children});
      for(const child of children)live.set(child.id,child);
      effects.push({type:"replace_fragments",stroke_id:s.id,children});
    }else{
      const saved=archives.get(op.stroke_id);
      assert.equal(op.erased_generation,saved.stroke.generation);
      const removed=[],todo=[...saved.children],branches=new Set(op.descendants??[]);
      while(todo.length){
        const id=todo.shift();
        if(branches.has(id)){todo.push(...archives.get(id).children);archives.delete(id)}
        else{assert.ok(live.has(id));removed.push(id);live.delete(id)}
      }
      archives.delete(op.stroke_id);
      const s=saved.stroke;
      const stroke={id:s.id,generation:op.generation,author:s.author,kind:s.kind,color:s.color,
        weight:s.weight,points:s.points,finished:true,translation:s.translation,rotation:s.rotation};
      live.set(s.id,stroke);
      effects.push({type:"restore_stroke",stroke_id:s.id,removed,stroke});
    }
  }
  page(effects);
}
eraser.begin([0,-10],2);eraser.update([0,10]);await tick();
const first=JSON.parse(batches[0].wire).operations[0];
eraser.update([10,10]);eraser.update([10,-10]);eraser.finish();
apply(batches[0]);
assert.equal(history.stats().undo,0);
eraser.appliedBatch(batches[0]);await tick();
const second=JSON.parse(batches[1].wire).operations[0];
assert.equal(second.stroke_id,first.children[1]);
apply(batches[1]);eraser.appliedBatch(batches[1]);await tick();
assert.equal(eraser.isBusy(),false);
assert.equal(history.stats().undo,1);
assert.ok(history.canUndo());
await history.undo();
const undoBatch=batches.at(-1),undo=JSON.parse(undoBatch.wire).operations;
assert.equal(undo.length,1);assert.equal(undo[0].type,"undo_cut_tree");
assert.deepEqual(undo[0].descendants,[first.children[1]]);
apply(undoBatch);
assert.equal(history.stats().pending,true);
assert.equal(history.canRedo(),false);
history.appliedBatch(undoBatch);
assert.ok(history.canRedo());
assert.equal(store.get("a").generation,2);
assert.deepEqual(clone(rawInkPoints(store.get("a"))),[[-20,0],[20,0]]);
await history.redo();
const redoBatch=batches.at(-1),redo=JSON.parse(redoBatch.wire).operations;
assert.equal(redo.length,2);
assert.equal(redo[0].generation,2);
assert.equal(redo[1].stroke_id,redo[0].children[1]);
assert.equal(redo[1].generation,1);
assert.ok(redo[0].children.every(id=>!first.children.includes(id)));
apply(redoBatch);history.appliedBatch(redoBatch);
assert.ok(history.canUndo());
assert.equal(store.get("a"),undefined);
assert.equal(store.get("b"),unrelated);
await history.undo();const secondUndo=batches.at(-1);apply(secondUndo);history.appliedBatch(secondUndo);
assert.equal(store.get("a").generation,3);
assert.ok(history.canRedo());
// Even an identical foreign transform invalidates the restored identity.
const a=store.get("a");
page([{type:"transform_stroke",stroke_id:"a",generation:a.generation,translation:a.translation,rotation:a.rotation}]);
assert.equal(history.canRedo(),false);
const total=batches.length;
await assert.rejects(history.redo(),/cut_history_redo_conflict/);
assert.equal(batches.length,total);
assert.equal(errors.length,0);
history.dispose();eraser.dispose();
console.log("Ink vNext cut history: one nested gesture, atomic undo, fresh-ID redo, repeated undo and foreign revision guard");

// A real client projection/history/store path with simulated authority.
// At the 129th cut, the accepted prefix must remain one undoable gesture.
const denseKeys=Array.from({length:129},(_,i)=>"dense"+i);
for(let start=0;start<denseKeys.length;start+=16){
  const effects=[];
  for(let i=start;i<Math.min(start+16,denseKeys.length);i++){
    const id=denseKeys[i];
    effects.push({type:"begin",stroke_id:id,generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,points:[[1000+i*10,1000]]},
      {type:"finish",stroke_id:id,generation:1,offset:1});
  }
  page(effects);
}
const capacityErrors=[];
const boundedHistory=createInkCutHistory({store,enqueue,newId:uid,canEdit:()=>true,onError:e=>capacityErrors.push(String(e))});
const boundedEraser=createStreamingInkErase({confirmed:store,base:store,enqueue,newId:uid,canEdit:()=>true,
  onCompleted:boundedHistory.recordCut,onError:e=>capacityErrors.push(String(e))});
boundedEraser.begin([995,1000],1);
await tick();
for(let i=0;i<128;i++){
  const previous=batches.length;
  boundedEraser.update([1000+i*10,1000]);
  await tick();
  assert.equal(batches.length,previous+1);
  const batch=batches.at(-1);
  assert.equal(JSON.parse(batch.wire).operations[0].stroke_id,denseKeys[i]);
  apply(batch);boundedEraser.appliedBatch(batch);await tick();
}
const beforeLimit=batches.length;
boundedEraser.update([2280,1000]);await tick();
assert.equal(batches.length,beforeLimit);
assert.equal(boundedEraser.recovery().limited,true);
assert.ok(store.get(denseKeys[128]));
assert.equal(capacityErrors.length,1);
assert.match(capacityErrors[0],/cut_history_gesture_capacity/);
boundedEraser.update([2281,1000]);await tick();
assert.equal(capacityErrors.length,1);
boundedEraser.finish();await tick();
assert.equal(boundedEraser.isBusy(),false);
assert.equal(boundedHistory.stats().undo,1);
await boundedHistory.undo();
const denseUndo=batches.at(-1);
assert.equal(JSON.parse(denseUndo.wire).operations.length,128);
apply(denseUndo);boundedHistory.appliedBatch(denseUndo);
assert.ok(denseKeys.every(id=>store.get(id)));
assert.ok(boundedHistory.canRedo());
await boundedHistory.redo();
const denseRedo=batches.at(-1);
assert.equal(JSON.parse(denseRedo.wire).operations.length,128);
apply(denseRedo);boundedHistory.appliedBatch(denseRedo);
assert.ok(denseKeys.slice(0,128).every(id=>!store.get(id)));
assert.ok(store.get(denseKeys[128]));
assert.ok(boundedHistory.canUndo());
assert.equal(capacityErrors.length,1);
boundedHistory.dispose();boundedEraser.dispose();
console.log("Ink vNext dense gesture: 128 cuts, explicit capacity stop, single atomic undo/redo");
await import("./test-ink-vnext-cut-limits.mjs");
