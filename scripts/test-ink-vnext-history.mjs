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
const {createInkMoveHistory}=load("inkVNextHistory");
const {createStreamingInkMove}=load("inkVNextStreamMove");
const {makeInkBatch}=load("inkVNextOutbox");
const store=createConfirmedInkStore();
store.apply({type:"snapshot_begin",sequence:0,stroke_count:3});
store.apply({type:"snapshot_part",sequence:0,records:["a","b","c"].map((id,i)=>({
  id,offset:0,points:[[i,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:1,finished:true,translation:[0,0],rotation:0}
}))});
store.apply({type:"snapshot_end",sequence:0});
let n=0,seq=1,timer=0;
const batches=[],timers=new Map(),errors=[];
const clock={set:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},clear:id=>timers.delete(id)};
const tick=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
const fire=async()=>{const item=[...timers][0];assert.ok(item);timers.delete(item[0]);item[1].fn();await tick()};
const enqueue=async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};batches.push(batch);return batch};
const uid=()=>"h"+(++n);
const history=createInkMoveHistory({store,enqueue,newId:uid,canEdit:()=>true,onError:e=>errors.push(String(e))});
const motion=createStreamingInkMove({confirmed:store,base:store,clock,enqueue,newId:uid,canEdit:()=>true,
  onCompleted:history.recordMove,onError:e=>errors.push(String(e))});
const original=store.get("a").tail,unrelated=store.get("c");
function page(...effects){
  store.apply({type:"operations",head:seq+effects.length-1,through:seq+effects.length-1,
    batches:[effects.map((effect,i)=>({sequence:seq+i,effect}))]});
  seq+=effects.length;
}
function apply(batch){
  const ops=JSON.parse(batch.wire).operations;
  page(...ops.map(op=>{
    const s=store.get(op.stroke_id);
    return {type:"transform_stroke",stroke_id:op.stroke_id,generation:op.generation,
      translation:[s.translation[0]+op.dx,s.translation[1]+op.dy],rotation:s.rotation};
  }));
}
async function retireMove(){
  const batch=batches.at(-1);apply(batch);motion.appliedBatch(batch);await tick();
}
async function finishHistory(direction){
  await history[direction]();
  const batch=batches.at(-1);
  assert.equal(history.stats().pending,true);
  apply(batch);
  assert.equal(history.stats().pending,true,"echo alone is not retirement");
  history.appliedBatch(batch);
  assert.equal(history.stats().pending,false);
}
motion.begin(["a","b"]);motion.update(10,20);await fire();await retireMove();
assert.equal(history.stats().undo,0,"intermediate packet is not an undo item");
motion.update(20,30);await fire();await retireMove();
motion.update(30,40);motion.finish();await tick();await retireMove();
assert.equal(motion.isBusy(),false);
assert.equal(history.stats().undo,1);
assert.equal(store.get("a").translation[0],30);
assert.equal(store.get("b").translation[1],40);
motion.begin(["a"]);motion.update(7,8);motion.finish();await tick();await retireMove();
assert.equal(history.stats().undo,2);
assert.equal(store.get("a").translation[0],37);
await finishHistory("undo");
assert.equal(store.get("a").translation[0],30);
assert.equal(history.canUndo(),true,"own undo rebinds previous logical revision");
await finishHistory("undo");
assert.equal(store.get("a").translation[0],0);
assert.equal(store.get("b").translation[1],0);
assert.equal(history.stats().undo,0);
await finishHistory("redo");
assert.equal(store.get("a").translation[0],30);
await finishHistory("redo");
assert.equal(store.get("a").translation[0],37);
assert.equal(store.get("a").tail,original);
assert.equal(store.get("c"),unrelated);
await finishHistory("undo");
motion.begin(["a"]);motion.update(5,6);motion.finish();await tick();await retireMove();
assert.equal(history.stats().redo,0,"new gesture clears redo");
assert.equal(history.canUndo(),true);
// A different participant can even move the object to the same position;
// the new confirmed object/generation must not inherit the history token.
const a=store.get("a");
page({type:"transform_stroke",stroke_id:"a",generation:a.generation,translation:a.translation,rotation:a.rotation});
assert.equal(history.canUndo(),false);
const count=batches.length;
await assert.rejects(history.undo(),/history_undo_conflict/);
assert.equal(batches.length,count);
assert.equal(history.discardConflict("undo"),true);
assert.equal(history.canUndo(),false);
assert.equal(errors.length,0);
history.dispose();motion.dispose();
console.log("Ink vNext move history: one gesture per entry, consecutive undo/redo, group generations, foreign conflict and exact retirement");
