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
const {createInkSpatialIndex}=load("inkVNextSpatial");
const {rawInkPoints,worldInkPoint}=load("inkVNextStore");
const store=createConfirmedInkStore();
const index=createInkSpatialIndex(store);
const meta=(count,finished=true,translation=[0,0],rotation=0,weight=2)=>({
  generation:1,author:"teacher",kind:"pen",color:"#123456",weight,count,finished,translation,rotation
});
const part=(id,points,stroke=meta(points.length))=>({id,offset:0,points,stroke});
store.apply({type:"snapshot_begin",sequence:0,stroke_count:10000});
for(let i=0;i<10000;i+=100){
  const records=Array.from({length:100},(_,j)=>{
    const n=i+j,x=(n%100)*256-12800,y=Math.floor(n/100)*256-12800;
    return part("s"+n,[[x,y],[x+10,y]],meta(2,n!==0));
  });
  store.apply({type:"snapshot_part",sequence:0,records});
}
store.apply({type:"snapshot_end",sequence:0});
assert.equal(index.metrics().geometryPoints,20000);
assert.ok(index.metrics().memberships<=40000);
assert.deepEqual(Array.from(index.candidates({start:[-12800,-12800],end:[-12790,-12800],radius:3})),["s0"]);
assert.ok(index.metrics().lastCandidates<=4);
assert.ok(index.metrics().lastCells<100);
let seq=1;
function page(...effects){
  store.apply({type:"operations",head:seq+effects.length-1,through:seq+effects.length-1,
    batches:[effects.map((effect,i)=>({sequence:seq+i,effect}))]});
  seq+=effects.length;
}
const before=index.metrics();
for(let i=0;i<200;i++)page({type:"append",stroke_id:"s0",generation:1,offset:i+2,points:[[-12790+i,-12800]]});
assert.equal(index.metrics().geometryPoints-before.geometryPoints,200);
assert.equal(index.metrics().updates-before.updates,200);
page({type:"finish",stroke_id:"s0",generation:1,offset:202});
const after=index.metrics().geometryPoints;
page({type:"transform_stroke",stroke_id:"s0",generation:1,translation:[12800,12800],rotation:90000});
assert.equal(index.metrics().geometryPoints,after);
assert.equal(index.query([-12802,-12802,-12785,-12798]).includes("s0"),false);
const actual=worldInkPoint(store.get("s0"),rawInkPoints(store.get("s0"))[0]);
assert.ok(index.query([actual[0],actual[1],actual[0],actual[1]]).includes("s0"));
page({type:"erase",stroke_id:"s0",generation:2});
assert.equal(index.bounds("s0"),undefined);
assert.equal(index.metrics().strokes,9999);
// Very long and rotated strokes, negative cells and thick edge hits.
const snapshotSeq=seq;
store.apply({type:"snapshot_begin",sequence:snapshotSeq,stroke_count:3});
store.apply({type:"snapshot_part",sequence:snapshotSeq,records:[
  part("long",[[-9000000,0],[9000000,0]],meta(2)),
  part("rotated",[[0,0],[100,0]],meta(2,true,[-200,-300],90000,10)),
  part("dot",[[128,128]],meta(1,true,[0,0],0,20))
]});
store.apply({type:"snapshot_end",sequence:snapshotSeq});seq=snapshotSeq+1;
assert.equal(index.metrics().strokes,3);
assert.ok(index.metrics().memberships<=12);
assert.ok(index.query([0,0,0,0]).includes("long"));
assert.ok(index.query([-205,-250,-205,-250]).includes("rotated"));
assert.ok(index.query([118,128,118,128]).includes("dot"));
assert.deepEqual(Array.from(index.query([-10000000,-10000000,10000000,10000000])).sort(),["dot","long","rotated"]);
page({type:"replace_fragments",stroke_id:"long",children:[{
  id:"child",generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,finished:true,points:[[1000,0],[1001,0]]
}]});
assert.equal(index.bounds("long"),undefined);
assert.ok(index.query([1000,0,1000,0]).includes("child"));
// Deterministic randomized broad-phase check against brute bounds, plus
// every actual transformed sample must be inside its conservative bounds.
let seed=1234567;
const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
store.apply({type:"snapshot_begin",sequence:seq,stroke_count:500});
for(let i=0;i<500;i+=100){
  const records=Array.from({length:100},(_,j)=>part("r"+(i+j),
    [[rand()*2000-1000,rand()*2000-1000],[rand()*2000-1000,rand()*2000-1000]],
    meta(2,true,[rand()*2000-1000,rand()*2000-1000],Math.floor(rand()*360000),rand()*99+1)));
  store.apply({type:"snapshot_part",sequence:seq,records});
}
store.apply({type:"snapshot_end",sequence:seq});
for(const id of store.getIds()){
  const s=store.get(id),b=index.bounds(id);
  for(const p of rawInkPoints(s).map(p=>worldInkPoint(s,p))){
    assert.ok(p[0]>=b[0]&&p[0]<=b[2]&&p[1]>=b[1]&&p[1]<=b[3]);
  }
}
for(let i=0;i<300;i++){
  const x=rand()*4000-2000,y=rand()*4000-2000,q=[x,y,x+rand()*200,y+rand()*200];
  const brute=store.getIds().filter(id=>{
    const b=index.bounds(id);return b[0]<=q[2]&&b[2]>=q[0]&&b[1]<=q[3]&&b[3]>=q[1];
  });
  assert.deepEqual(Array.from(index.query(q)).sort(),Array.from(brute).sort());
}
index.dispose();
assert.equal(index.metrics().strokes,0);
assert.throws(()=>index.query([0,0,1,1]),/disposed/);
console.log("Ink vNext spatial: 10k strokes, 200 append-only bound updates, long strokes, transforms, snapshots and 300 brute-force query comparisons");
