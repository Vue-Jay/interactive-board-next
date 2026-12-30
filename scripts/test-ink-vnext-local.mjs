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
const {createConfirmedInkStore,rawInkPoints}=load("inkVNextStore");
const {createLocalInkProjection}=load("inkVNextLocal");
const {makeInkBatch}=load("inkVNextOutbox");
const store=createConfirmedInkStore(),queue=[];
let id=0,timer=0;
const clock={set:()=>++timer,clear:()=>{}};
const local=createLocalInkProjection({store,author:"teacher",clock,newId:()=>"op"+(++id),
  enqueue:async ops=>{const batch={...makeInkBatch("test","req"+id,ops),key:id};queue.push(batch);return batch}});
const page=(start,...effects)=>({type:"operations",head:start+effects.length-1,through:start+effects.length-1,batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]});
store.apply({type:"snapshot_begin",sequence:0,stroke_count:0});store.apply({type:"snapshot_end",sequence:0});
local.start({id:"a",kind:"pen",color:"#123456",weight:3},[0,0]);
const first=local.get("a");
local.append("a",[[1,1],[2,2]]);
assert.equal(local.get("a").tail.previous,first.tail);
assert.equal(store.get("a"),undefined);
await local.flush();
assert.equal(queue.length,1);
const begin=JSON.parse(queue[0].wire).operations[0];
assert.equal(begin.points.length,3);
store.apply(page(1,{...begin,author:"teacher"}));
assert.equal(local.get("a").count,3);
assert.equal(local.getIds().filter(k=>k==="a").length,1);
local.appliedBatch(queue[0]);
local.append("a",[[3,3]]);
await local.finish("a");
assert.equal(queue.length,2);
const [append,finish]=JSON.parse(queue[1].wire).operations;
assert.equal(append.offset,3);assert.equal(finish.offset,4);
store.apply(page(2,append,finish));
assert.equal(local.get("a").count,4);
assert.ok(local.get("a").finished);
local.appliedBatch(queue[1]);
assert.equal(local.pendingCount(),0);assert.equal(local.get("a"),store.get("a"));
store.apply(page(4,{type:"erase",stroke_id:"a",generation:1}));
assert.equal(local.get("a"),undefined);
// Begin and erase in one committed page must never resurrect local ink.
local.start({id:"b",kind:"pen",color:"#123456",weight:3},[10,10]);
await local.flush();
const beginB=JSON.parse(queue[2].wire).operations[0];
store.apply(page(5,{...beginB,author:"teacher"},{type:"erase",stroke_id:"b",generation:1}));
assert.equal(local.get("b"),undefined);
assert.throws(()=>local.append("b",[[11,11]]),/local_append_not_allowed/);
local.appliedBatch(queue[2]);
assert.equal(local.recovery()[0].hidden,true);
// Snapshot skipping over committed begin + erase is resolved by ACK coverage.
local.start({id:"c",kind:"pen",color:"#123456",weight:3},[20,20]);
await local.flush();
store.apply({type:"snapshot_begin",sequence:8,stroke_count:0});store.apply({type:"snapshot_end",sequence:8});
assert.ok(local.get("c"));
local.appliedBatch(queue[3]);
assert.equal(local.get("c"),undefined);
// Storage failure blocks further operations and preserves unsaved samples.
const bad=createLocalInkProjection({store,author:"teacher",clock,newId:()=>"bad",
  enqueue:async()=>{throw Error("quota")}});
bad.start({id:"d",kind:"marker",color:"#123456",weight:3},[1,2]);
await assert.rejects(bad.flush(),/quota/);
assert.ok(bad.isBlocked());assert.equal(bad.recovery()[0].queued,0);
assert.equal(rawInkPoints(bad.get("d")).length,1);
assert.throws(()=>bad.append("d",[[2,3]]),/local_append_not_allowed/);
bad.dispose();local.dispose();
console.log("Ink vNext local: same identity, durable batching, confirmed deletion and quota recovery verified");
await import("./test-ink-vnext-draw-cadence.mjs");
