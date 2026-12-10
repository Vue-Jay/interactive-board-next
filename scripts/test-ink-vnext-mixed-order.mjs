import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/inkVNextMixedOrder.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,structuredClone});
const {decodeFrozenMixedOrder}=exports;
const clone=x=>JSON.parse(JSON.stringify(x));
const base={source_version:1,sequence:1,source_digest:"a".repeat(64),entries:[
  {id:"hidden",layer:"legacy",hidden:true,groupId:null,item:{id:"hidden",kind:"pen",hidden:true,points:[{x:1,y:2}]}},
  {id:"note",layer:"legacy",hidden:false,groupId:"g",item:{id:"note",kind:"text",groupId:"g",text:"note"}},
  {id:"grouped",layer:"legacy",hidden:false,groupId:"g",item:{id:"grouped",kind:"marker",groupId:"g",points:[{x:2,y:3}]}},
  {id:"live",layer:"ink",hidden:false,groupId:null,stroke:{id:"live",kind:"pen",generation:1,finished:true,points:[[3,4]]}},
]};
const decoded=decodeFrozenMixedOrder(base);
assert.deepEqual(clone(decoded.entries.map(e=>e.id)),["hidden","note","grouped","live"]);
assert.deepEqual(clone(decoded.entries.map(e=>e.layer)),["legacy","legacy","legacy","ink"]);
decoded.entries[0].body.points[0].x=99;
assert.equal(base.entries[0].item.points[0].x,1);
function rejects(change,reason){
  const bad=clone(base);change(bad);
  assert.throws(()=>decodeFrozenMixedOrder(bad),new RegExp(reason));
}
rejects(b=>b.sequence=2,"invalid_mixed_baseline");
rejects(b=>b.source_version=0,"invalid_mixed_baseline");
rejects(b=>b.source_digest="invalid","invalid_mixed_baseline");
rejects(b=>b.entries.push(b.entries[0]),"mixed_identity_conflict");
rejects(b=>b.entries[0].hidden=false,"mixed_body_metadata");
rejects(b=>b.entries[1].groupId="other","mixed_body_metadata");
rejects(b=>b.entries[2].groupId=1,"invalid_mixed_metadata");
rejects(b=>b.entries[2].item.id="different","mixed_body_identity");
rejects(b=>{b.entries[2].groupId=null;delete b.entries[2].item.groupId},"mixed_ink_ownership");
rejects(b=>b.entries[3].hidden=true,"invalid_mixed_stream_ink");
rejects(b=>b.entries[3].stroke.finished=false,"invalid_mixed_stream_ink");
rejects(b=>b.entries[3].stroke.generation=2,"invalid_mixed_stream_ink");
rejects(b=>b.entries[3].item=b.entries[3].stroke,"mixed_duplicate_body");
rejects(b=>b.entries[3].stroke.points=[],"invalid_mixed_points");
rejects(b=>b.entries[3].stroke.points=Array(500000).fill([0,0]),"mixed_point_capacity");
console.log("Ink vNext mixed order: detached metadata, disjoint ownership and malformed baseline rejection passed");

const partitionExports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/inkPilotSourcePartition.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:partitionExports});
const {partitionPilotSource}=partitionExports;
const source=[{id:"a",kind:"text"},{id:"old",kind:"pen",points:[{x:1,y:2}]},{id:"b",kind:"shape"}];
assert.equal(partitionPilotSource(source,["old"]).map(x=>x.id).join(","),"a,b");
assert.equal(partitionPilotSource(source,["old"]).map(x=>x.id).join(","),"a,b"); // reconnect after erase
assert.equal(source.length,3);
assert.throws(()=>partitionPilotSource(source),/pilot_unowned_source_ink/);
assert.throws(()=>partitionPilotSource(source,["old","old"]),/pilot_import_identity/);
assert.throws(()=>partitionPilotSource(source,["a","old"]),/pilot_import_identity/);
assert.throws(()=>partitionPilotSource(source,["old","missing"]),/pilot_import_identity/);
assert.throws(()=>partitionPilotSource([...source,source[0]],["old"]),/pilot_import_identity/);
assert.throws(()=>partitionPilotSource(source.map(x=>x.id==="old"?{...x,hidden:true}:x),["old"]),/pilot_unowned_source_ink/);
assert.throws(()=>partitionPilotSource(source.map(x=>x.id==="old"?{...x,groupId:"g"}:x),["old"]),/pilot_unowned_source_ink/);
assert.throws(()=>partitionPilotSource(source.map(x=>x.id==="b"?{...x,kind:"image"}:x),["old"]),/pilot_unsupported_legacy_object/);
assert.equal(partitionPilotSource([source[0],source[2]]).length,2);
console.log("Pilot frozen source partition: no duplicate body or unsupported ownership transfer");
