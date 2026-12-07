import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/inkVNextStore.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
const {createConfirmedInkStore,rawInkPoints,worldInkPoint}=exports;
const clone=x=>JSON.parse(JSON.stringify(x));
const store=createConfirmedInkStore();
const begin=(id,points=[[0,0]])=>({type:"begin",stroke_id:id,generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,points});
const page=(start,...effects)=>({type:"operations",head:start+effects.length-1,through:start+effects.length-1,
  batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]});
store.apply({type:"snapshot_begin",sequence:0,stroke_count:0});
store.apply({type:"snapshot_end",sequence:0});
store.apply(page(1,begin("a"),begin("b")));
const original=store.get("a"),unrelated=store.get("b"),ids=store.getIds();
let a=0,b=0,membership=0;
store.subscribe("a",()=>a++);
store.subscribe("b",()=>b++);
store.subscribeMembership(()=>membership++);
let seq=3;
for(let i=0;i<100;i++){
  const prior=store.get("a");
  store.apply(page(seq++,{type:"append",stroke_id:"a",generation:1,offset:i+1,points:[[i+1,1]]}));
  assert.equal(store.get("a").tail.previous,prior.tail);
  assert.equal(store.get("b"),unrelated);
  assert.equal(store.getIds(),ids);
}
assert.equal(original.count,1);
assert.equal(a,100);assert.equal(b,0);assert.equal(membership,0);
assert.equal(rawInkPoints(store.get("a")).length,101);
store.apply(page(seq++,{type:"finish",stroke_id:"a",generation:1,offset:101}));
store.apply(page(seq++,{type:"finish",stroke_id:"b",generation:1,offset:1}));
const before=store.get("a");
const move={type:"translate",stroke_id:"a",generation:1,dx:10,dy:20};
assert.throws(()=>store.apply(page(seq,move,{type:"translate",stroke_id:"b",generation:2,dx:1,dy:1})),/stale_generation/);
assert.equal(store.get("a"),before);assert.equal(store.getSequence(),seq-1);
let sawGroup=false;
store.subscribe("a",()=>{sawGroup=store.get("b").generation===2});
store.apply(page(seq,move,{type:"rotate",stroke_id:"b",generation:1,x:0,y:0,millidegrees:90000}));
seq+=2;
assert.ok(sawGroup);assert.equal(store.get("a").tail,before.tail);
assert.deepEqual(clone(worldInkPoint(store.get("a"),[0,0])),[10,20]);
const cut={type:"replace_fragments",stroke_id:"a",children:[
  {id:"left",generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,points:[[0,0],[1,1]],finished:true}
]};
store.apply(page(seq++,cut));
assert.equal(store.get("a"),undefined);assert.ok(store.get("left"));assert.equal(membership,1);
const oldIds=store.getIds();
store.apply({type:"snapshot_begin",sequence:seq,stroke_count:1});
store.apply({type:"snapshot_part",sequence:seq,records:[{id:"recovered",offset:0,points:[[1,2]],
  stroke:{generation:2,author:"student",kind:"marker",color:"#000000",weight:2,count:2,finished:true,translation:[0,0],rotation:0}}]});
assert.equal(store.getIds(),oldIds);assert.equal(store.get("recovered"),undefined);
assert.throws(()=>store.apply({type:"snapshot_end",sequence:seq}),/snapshot_point_gap/);
assert.equal(store.getIds(),oldIds);
store.apply({type:"snapshot_begin",sequence:seq,stroke_count:1});
store.apply({type:"snapshot_part",sequence:seq,records:[{id:"recovered",offset:0,points:[[1,2],[3,4]],
  stroke:{generation:2,author:"student",kind:"marker",color:"#000000",weight:2,count:2,finished:true,translation:[0,0],rotation:0}}]});
assert.ok(store.apply({type:"snapshot_end",sequence:seq}).snapshotInstalled);
assert.deepEqual(clone(store.getIds()),["recovered"]);
assert.equal(store.getPointCount(),2);
assert.throws(()=>store.apply(page(seq+2,{type:"noop"})),/sequence_gap/);
assert.deepEqual(clone(store.apply(page(seq+1,{type:"noop",own_op_id:"own"})).ownOperations),["own"]);
assert.throws(()=>store.apply({type:"snapshot_begin",sequence:0,stroke_count:0}),/snapshot_regressed/);
// Large board: unchanged object/map membership references are preserved.
const big=createConfirmedInkStore();
big.apply({type:"snapshot_begin",sequence:0,stroke_count:10000});
for(let i=0;i<10000;i+=100){
  big.apply({type:"snapshot_part",sequence:0,records:Array.from({length:100},(_,j)=>({id:"s"+(i+j),offset:0,points:[[0,0]],
    stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:1,finished:false,translation:[0,0],rotation:0}}))});
}
big.apply({type:"snapshot_end",sequence:0});
const bigIds=big.getIds(),last=big.get("s9999");
let updates=0;big.subscribe("s9999",()=>updates++);
for(let i=0;i<200;i++)big.apply(page(i+1,{type:"append",stroke_id:"s0",generation:1,offset:i+1,points:[[i,1]]}));
assert.equal(big.getIds(),bigIds);assert.equal(big.get("s9999"),last);assert.equal(updates,0);
console.log("Ink vNext keyed store: atomic pages, snapshot staging, immutable append and 10k unrelated strokes verified");
