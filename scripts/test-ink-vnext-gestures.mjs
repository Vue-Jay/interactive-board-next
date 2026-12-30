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
const {createInkGestureProjection}=load("inkVNextGestures");
const {makeInkBatch}=load("inkVNextOutbox");
const page=(start,...effects)=>({type:"operations",head:start+effects.length-1,through:start+effects.length-1,batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]});
const store=createConfirmedInkStore();
store.apply({type:"snapshot_begin",sequence:0,stroke_count:3});
store.apply({type:"snapshot_part",sequence:0,records:["a","b","c"].map((id,i)=>({
  id,offset:0,points:[[i,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:1,finished:true,translation:[0,0],rotation:0}
}))});
store.apply({type:"snapshot_end",sequence:0});
let n=0;const batches=[],errors=[];
const gesture=createInkGestureProjection({confirmed:store,base:store,canEdit:s=>s.id!=="c",newId:()=>"g"+(++n),
  enqueue:async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};batches.push(batch);return batch},
  onError:e=>errors.push(String(e))});
const a=store.get("a"),b=store.get("b"),c=store.get("c");
assert.throws(()=>gesture.beginMove(["a","c"]),/target_not_available/);
assert.equal(gesture.isBusy(),false);
let atomic=false;
gesture.subscribeChanges(keys=>{if(keys.has("a")&&keys.has("b"))atomic=gesture.get("a")?.translation[0]===gesture.get("b")?.translation[0]});
gesture.beginMove(["a","b"]);
gesture.updateMove(10,20);
assert.ok(atomic);
assert.equal(gesture.get("a").tail,a.tail);
assert.equal(gesture.get("b").tail,b.tail);
assert.equal(gesture.get("c"),c);
assert.equal(store.get("a"),a);
gesture.updateMove(12,21);
await gesture.commitMove();
assert.equal(batches.length,1);
const ops=JSON.parse(batches[0].wire).operations;
assert.equal(ops.length,2);
assert.ok(ops.every(op=>op.dx===12&&op.dy===21&&op.generation===1));
assert.throws(()=>gesture.beginMove(["a"]),/not_available/);
store.apply(page(1,...ops.map(op=>({type:"transform_stroke",stroke_id:op.stroke_id,generation:1,translation:[12,21],rotation:0}))));
assert.equal(gesture.get("a"),store.get("a"));
gesture.appliedBatch(batches[0]);
assert.equal(gesture.isBusy(),false);
// A concurrent erase cancels the entire local group, never resurrects a.
gesture.beginMove(["a","b"]);
gesture.updateMove(100,100);
store.apply(page(3,{type:"erase",stroke_id:"a",generation:2}));
assert.equal(gesture.get("a"),undefined);
assert.equal(gesture.get("b"),store.get("b"));
assert.equal(gesture.isBusy(),false);
assert.ok(errors.some(e=>e.includes("conflict")));
assert.equal(batches.length,1);
// Whole erase is immediate and still only one durable operation.
const erasing=gesture.erase(["b"]);
assert.equal(gesture.get("b"),undefined);
assert.equal(gesture.getIds().includes("b"),false);
assert.ok(store.get("b"));
await erasing;
assert.equal(JSON.parse(batches[1].wire).operations[0].generation,2);
store.apply(page(4,{type:"erase",stroke_id:"b",generation:2}));
gesture.appliedBatch(batches[1]);
assert.equal(gesture.isBusy(),false);
assert.equal(gesture.get("b"),undefined);
assert.equal(gesture.get("c"),c);
// On storage failure show authoritative state, retain the failed intent.
const bad=createInkGestureProjection({confirmed:store,base:store,canEdit:()=>true,newId:()=>"bad",
  enqueue:async()=>{throw Error("quota")}});
await assert.rejects(bad.erase(["c"]),/quota/);
assert.equal(bad.get("c"),c);
assert.equal(bad.isBlocked(),true);
assert.equal(bad.recovery().operations[0].stroke_id,"c");
bad.dispose();gesture.dispose();
console.log("Ink vNext gestures: atomic local group motion, confirmed erase, conflict and storage rollback");
