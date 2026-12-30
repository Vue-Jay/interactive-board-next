import {readArchivedInkSource} from "./archived-ink-source.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const modules=new Map();
function load(name){
  if(modules.has(name))return modules.get(name);
  const exports={};modules.set(name,exports);
  vm.runInNewContext(ts.transpileModule(readArchivedInkSource(name),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports,require:path=>load(path.slice(2)),TextEncoder});
  return exports;
}
const {createConfirmedInkStore}=load("inkVNextStore");
const {createStreamingInkErase}=load("inkVNextStreamErase");
const {createInkCutHistory}=load("inkVNextCutHistory");
const {clipInkSweep,hitsInkSweep}=load("inkVNextClipping");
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
    if(op.type==="cut_sweep"||op.type==="cut_whole"){
      const s=live.get(op.stroke_id);
      assert.equal(s.generation,op.generation);
      const start=[op.x,op.y],end=[op.end_x,op.end_y],radius=op.radius+s.weight/2;
      const runs=op.type==="cut_whole"?(hitsInkSweep(s.points,start,end,radius)?[]:null):clipInkSweep(s.points,start,end,radius);
      assert.ok(runs!==null);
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
assert.equal(batches.length,beforeLimit+1,"the next root is retained beyond the undo packet boundary");
const lastDenseCut=batches.at(-1);
apply(lastDenseCut);boundedEraser.appliedBatch(lastDenseCut);await tick();
assert.equal(store.get(denseKeys[128]),undefined);
boundedEraser.update([2281,1000]);await tick();
boundedEraser.finish();await tick();
assert.equal(boundedEraser.isBusy(),false);
assert.equal(boundedHistory.stats().undo,2);
await boundedHistory.undo();
const lastDenseUndo=batches.at(-1);
assert.equal(JSON.parse(lastDenseUndo.wire).operations.length,1);
apply(lastDenseUndo);boundedHistory.appliedBatch(lastDenseUndo);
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
await boundedHistory.redo();
const lastDenseRedo=batches.at(-1);
apply(lastDenseRedo);boundedHistory.appliedBatch(lastDenseRedo);
assert.equal(store.get(denseKeys[128]),undefined);
assert.ok(boundedHistory.canUndo());
assert.deepEqual(capacityErrors,[]);
boundedHistory.dispose();boundedEraser.dispose();
console.log("Ink vNext dense gesture: all 129 roots persist, bounded undo and redo across independent roots");
await import("./test-ink-vnext-cut-limits.mjs");


// Whole-stroke gestures reuse the cut history with zero children. Multiple
// separate wire batches retire as one personal history entry, not one per hit.
const wholeIds=["whole-a","whole-b","whole-protected"];
for(let i=0;i<wholeIds.length;i++){
  const id=wholeIds[i],y=2000+i*20;
  page([{type:"begin",stroke_id:id,generation:1,author:i===1?"student":"teacher",kind:"pen",color:"#123456",weight:3,points:[[1900,y],[2100,y]]},
    {type:"finish",stroke_id:id,generation:1,offset:2}]);
}
const originals=wholeIds.map(id=>store.get(id)),wholeErrors=[];
const wholeHistory=createInkCutHistory({store,enqueue,newId:uid,canEdit:s=>s.id!==wholeIds[2],onError:e=>wholeErrors.push(String(e))});
const wholeEraser=createStreamingInkErase({confirmed:store,base:store,enqueue,newId:uid,canEdit:s=>s.id!==wholeIds[2],
  onCompleted:wholeHistory.recordCut,onError:e=>wholeErrors.push(String(e))});
const firstWholeIndex=batches.length;
wholeEraser.begin([2000,2000],2,"stroke");await tick();
assert.equal(batches.length,firstWholeIndex+1);
const wholeFirst=batches.at(-1),firstCommand=JSON.parse(wholeFirst.wire).operations[0];
assert.equal(firstCommand.type,"cut_whole");
assert.deepEqual(firstCommand.children,[]);
assert.equal(wholeEraser.get(wholeIds[0]),undefined);
assert.deepEqual(clone(wholeEraser.getCutPreview(wholeIds[0])),[]);
assert.equal(store.get(wholeIds[0]),originals[0]);
wholeEraser.update([2000,2040]);wholeEraser.finish();
apply(wholeFirst);await tick();
assert.equal(batches.length,firstWholeIndex+1,"echo alone must not release next whole hit");
wholeEraser.appliedBatch(wholeFirst);await tick();
assert.equal(batches.length,firstWholeIndex+2);
const wholeSecond=batches.at(-1),secondCommand=JSON.parse(wholeSecond.wire).operations[0];
assert.equal(secondCommand.stroke_id,wholeIds[1]);
assert.equal(secondCommand.type,"cut_whole");
assert.deepEqual(secondCommand.children,[]);
apply(wholeSecond);wholeEraser.appliedBatch(wholeSecond);await tick();
assert.equal(wholeEraser.isBusy(),false);
assert.equal(wholeHistory.stats().undo,1);
assert.equal(store.get(wholeIds[2]),originals[2]);
assert.ok(wholeIds.slice(0,2).every(id=>!store.get(id)));
await wholeHistory.undo();
const wholeUndo=batches.at(-1);
assert.equal(JSON.parse(wholeUndo.wire).operations.length,2);
apply(wholeUndo);wholeHistory.appliedBatch(wholeUndo);
for(let i=0;i<2;i++){
  const restored=store.get(wholeIds[i]);
  assert.equal(restored.generation,2);
  assert.equal(restored.author,originals[i].author);
  assert.deepEqual(clone(rawInkPoints(restored)),clone(rawInkPoints(originals[i])));
}
await wholeHistory.redo();
const wholeRedo=batches.at(-1);
assert.equal(JSON.parse(wholeRedo.wire).operations.length,2);
assert.ok(JSON.parse(wholeRedo.wire).operations.every(op=>op.type==="cut_whole"&&op.generation===2&&!op.children.length));
apply(wholeRedo);wholeHistory.appliedBatch(wholeRedo);
assert.ok(wholeIds.slice(0,2).every(id=>!store.get(id)));
assert.equal(store.get(wholeIds[2]),originals[2]);
assert.equal(wholeErrors.length,0);
wholeHistory.dispose();wholeEraser.dispose();
console.log("Ink vNext whole stroke: optimistic zero fragments, ACK-gated multi-hit, protected target, grouped undo/redo and preserved authors PASS");


// Regression: a reconnect can install the exact same watermark while an
// earlier cut has retired and the pointer is still held down. Rebuilding
// identical stroke objects used to lose the entire gesture's undo history.
page([{type:"begin",stroke_id:"reconnect-stroke",generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,points:[[2980,3000],[3020,3000]]},
  {type:"finish",stroke_id:"reconnect-stroke",generation:1,offset:2}]);
const reconnectErrors=[];
const reconnectHistory=createInkCutHistory({store,enqueue,newId:uid,canEdit:()=>true,onError:e=>reconnectErrors.push(String(e))});
const reconnectEraser=createStreamingInkErase({confirmed:store,base:store,enqueue,newId:uid,canEdit:()=>true,
  onCompleted:reconnectHistory.recordCut,onError:e=>reconnectErrors.push(String(e))});
reconnectEraser.begin([3000,2990],2);reconnectEraser.update([3000,3010]);await tick();
const reconnectFirst=batches.at(-1),firstReconnectOp=JSON.parse(reconnectFirst.wire).operations[0];
apply(reconnectFirst);reconnectEraser.appliedBatch(reconnectFirst);await tick();
function reinstallSnapshot(sequence){
  const records=store.getIds().map(id=>{const s=store.get(id);return {id,offset:0,points:rawInkPoints(s),stroke:{generation:s.generation,author:s.author,kind:s.kind,color:s.color,weight:s.weight,count:s.count,finished:s.finished,translation:s.translation,rotation:s.rotation}}});
  store.apply({type:"snapshot_begin",sequence,stroke_count:records.length});
  for(let i=0;i<records.length;i+=128)store.apply({type:"snapshot_part",sequence,records:records.slice(i,i+128)});
  store.apply({type:"snapshot_end",sequence});
}
const sameLeaf=store.get(firstReconnectOp.children[1]);
reinstallSnapshot(store.getSequence());
assert.equal(store.get(sameLeaf.id),sameLeaf,"same watermark retains exact revision identity");
const beforeFollow=batches.length;
reconnectEraser.update([3010,3010]);reconnectEraser.update([3010,2990]);reconnectEraser.finish();await tick();
for(let i=beforeFollow;i<batches.length;i++){apply(batches[i]);reconnectEraser.appliedBatch(batches[i]);await tick();}
assert.equal(reconnectEraser.isBusy(),false);
assert.equal(reconnectHistory.stats().undo,1);
assert.deepEqual(reconnectErrors,[]);
await reconnectHistory.undo();const reconnectUndo=batches.at(-1);apply(reconnectUndo);reconnectHistory.appliedBatch(reconnectUndo);
assert.deepEqual(clone(rawInkPoints(store.get("reconnect-stroke"))),[[2980,3000],[3020,3000]]);
assert.ok(reconnectHistory.canRedo());
const restoredReconnect=store.get("reconnect-stroke");
reinstallSnapshot(store.getSequence()+1);
assert.notEqual(store.get(restoredReconnect.id),restoredReconnect,"advanced watermark invalidates identity even if coordinates match");
assert.equal(reconnectHistory.canRedo(),false,"unknown intervening revision must not authorize redo");
reconnectEraser.dispose();reconnectHistory.dispose();
console.log("Ink vNext reconnect: same-watermark nested cut history survives, advanced snapshot remains conservative");
