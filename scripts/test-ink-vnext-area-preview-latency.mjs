import {readArchivedInkSource} from "./archived-ink-source.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
import {spawnSync} from "node:child_process";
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
const {makeInkBatch}=load("inkVNextOutbox");
const clone=x=>JSON.parse(JSON.stringify(x));
const store=createConfirmedInkStore();
store.apply({type:"snapshot_begin",sequence:2,stroke_count:1});
store.apply({type:"snapshot_part",sequence:2,records:[{id:"a",offset:0,points:[[0,0],[1000,0]],
 stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:20,count:2,finished:true,translation:[0,0],rotation:0}}]});
store.apply({type:"snapshot_end",sequence:2});
let n=0;const batches=[],errors=[];
const erase=createStreamingInkErase({confirmed:store,base:store,areaErase:true,canEdit:()=>true,newId:()=>"e"+(++n),
 enqueue:async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};batches.push(batch);return batch},onError:e=>errors.push(String(e))});
erase.begin([10,8],4);
// Simulate an entire 100-sample fast pass while the server deliberately
// withholds the first ACK. Every local sample must remain visible.
for(let i=11;i<=110;i++)erase.update([i,8]);
const preview=erase.getCutPreview("a");
assert.equal(preview.length,1);
assert.deepEqual(clone(preview[0].masks),[[10,8,110,8,4]],"local preview must not stall at the 32-operation wire batch boundary");
assert.equal(batches.length,1,"not permitted to send a dependent durable batch before confirmation");
assert.equal(store.get("a").masks,undefined,"confirmed stroke is not modified");
assert.deepEqual(errors,[]);
erase.finish();
// A later gesture is also visible while the preceding one has not retired.
erase.begin([110,8],4);
for(let i=111;i<=150;i++)erase.update([i,8]);
erase.finish();
function visibleMask(){
  const ids=erase.getIds();assert.equal(ids.length,1);
  return clone(erase.get(ids[0]).masks);
}
assert.deepEqual(visibleMask(),[[10,8,150,8,4]],"following input gesture must also paint before the first ACK");
assert.equal(batches.length,1);
const tick=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
await tick();
let snap={sequence:2,strokes:[{id:"a",generation:1,author:"teacher",kind:"pen",color:"#123456",weight:20,points:[[0,0],[1000,0]],finished:true,bounds:[0,0,1000,0]}],tombstones:{},archive:{},cut_children:{}};
for(let cursor=0;cursor<batches.length;cursor++){
  const batch=batches[cursor],ops=JSON.parse(batch.wire).operations;
  assert.ok(ops.length<=32);
  const py=spawnSync("python",["-c",`
import json,sys
from ink_operations import InkReplay,parse_ink_operation
d=json.load(sys.stdin); r=InkReplay.from_snapshot(d["snap"]); effects=[]
for op in d["ops"]:
 r.apply_confirmed(r.sequence+1,"teacher",parse_ink_operation(op))
 current={s["id"]:s for s in r.snapshot()["strokes"]}
 effects.append({"sequence":r.sequence,"effect":{"type":"replace_fragments","stroke_id":op["stroke_id"],"children":[current[key] for key in op["children"]]}})
print(json.dumps({"snapshot":r.snapshot(),"effects":effects}))
`],{cwd:new URL("../server/",import.meta.url),input:JSON.stringify({snap,ops}),encoding:"utf8"});
  assert.equal(py.status,0,py.stderr);
  const result=JSON.parse(py.stdout);snap=result.snapshot;
  store.apply({type:"operations",head:snap.sequence,through:snap.sequence,batches:[result.effects]});
  assert.deepEqual(visibleMask(),[[10,8,150,8,4]],"server echo may not resurrect already preview-erased pixels");
  erase.appliedBatch(batch);await tick();
  assert.deepEqual(visibleMask(),[[10,8,150,8,4]],"retirement may not rewind the visible eraser position");
}
assert.deepEqual(errors,[]);
assert.equal(erase.isBusy(),false);
assert.equal(batches.length,3,"the long straight gesture and the following gesture each retire as one exact capsule");
assert.ok(batches.every(batch=>JSON.parse(batch.wire).operations.length===1));
assert.deepEqual(snap.strokes[0].masks,[[10,8,150,8,4]]);
console.log("100-sample area preview reaches pointer before held ACK; later gesture and all durable echoes remain visually continuous.");


// Non-collinear sweeps cannot be combined. Verify visual progress exceeds
// both one durable packet and editor projection recalculation boundaries.
const curved=createConfirmedInkStore();
curved.apply({type:"snapshot_begin",sequence:2,stroke_count:1});
curved.apply({type:"snapshot_part",sequence:2,records:[{id:"a",offset:0,points:[[0,0],[1000,0]],
 stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:20,count:2,finished:true,translation:[0,0],rotation:0}}]});
curved.apply({type:"snapshot_end",sequence:2});
const curvedBatches=[];
const curve=createStreamingInkErase({confirmed:curved,base:curved,areaErase:true,canEdit:()=>true,newId:()=>"curve"+(++n),
 enqueue:async ops=>{const batch={...makeInkBatch("test","curve"+n,ops),key:n};curvedBatches.push(batch);return batch}});
curve.begin([10,8],4);
for(let i=11;i<=130;i++)curve.update([i,i%2?9:8]);
curve.finish();
const masks=curve.getCutPreview("a")[0].masks;
assert.equal(masks.length,120,"zero-length first circle merges into the first actual sweep");
assert.deepEqual(clone(masks.at(-1)),[129,9,130,8,4]);
assert.equal(curvedBatches.length,1);
console.log("Non-collinear 120-sample drag previews the final point while the first batch is held.");
