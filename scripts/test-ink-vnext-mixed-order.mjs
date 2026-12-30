import {readArchivedInkSource} from "./archived-ink-source.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
vm.runInNewContext(ts.transpileModule(readArchivedInkSource("inkVNextMixedOrder"),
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
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../tests/fixtures/archive-vnext/inkPilotSourcePartition.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:partitionExports});
const {partitionPilotSource,pilotLegacyMetadata}=partitionExports;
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
const grouped=[{id:"a",kind:"text",groupId:"g",locked:true},source[1],{id:"b",kind:"shape",groupId:"g",hidden:true}];
const beforeGrouped=JSON.stringify(grouped);
assert.equal(partitionPilotSource(grouped,["old"]).map(x=>x.id).join(","),"a,b");
assert.deepEqual(clone(pilotLegacyMetadata(grouped[0])),{hidden:false,groupId:"g"});
assert.deepEqual(clone(pilotLegacyMetadata(grouped[2])),{hidden:true,groupId:"g"});
assert.equal(JSON.stringify(grouped),beforeGrouped);
assert.deepEqual(clone(pilotLegacyMetadata({id:"c",kind:"text",groupId:""})),{hidden:false,groupId:null});
for(const meta of [{hidden:"true"},{locked:1},{groupId:"a".repeat(129)},{groupId:42}])
  assert.throws(()=>partitionPilotSource([{id:"x",kind:"text",...meta}]),/pilot_unsupported_legacy_metadata/);
for(const kind of ["image","pdf","quiz","instrument"])
  assert.throws(()=>partitionPilotSource([{id:"x",kind,hidden:true}]),/pilot_unsupported_legacy_object/);
assert.throws(()=>partitionPilotSource([{id:"a",kind:"shape",assetId:"asset"}]),/pilot_unsupported_legacy_metadata/);
assert.throws(()=>partitionPilotSource([{id:"a",kind:"shape",points:[]}]),/pilot_unsupported_legacy_metadata/);
assert.throws(()=>partitionPilotSource(grouped,["old","a"]),/pilot_import_identity/);
const retained=[{...source[1],id:"hidden",hidden:true},{...source[1],id:"grouped",kind:"marker",groupId:"g"}];
const retainedSource=[retained[0],...source,retained[1]];
const retainedBefore=JSON.stringify(retainedSource);
assert.equal(partitionPilotSource(retainedSource,["old"]).map(x=>x.id).join(","),"hidden,a,b,grouped");
assert.equal(partitionPilotSource(retainedSource,["old"]).map(x=>x.id).join(","),"hidden,a,b,grouped");
assert.equal(JSON.stringify(retainedSource),retainedBefore);
for(const id of ["hidden","grouped"])assert.throws(()=>partitionPilotSource(retainedSource,["old",id]),/pilot_unowned_source_ink/);
for(const meta of [{points:[]},{points:undefined},{assetId:"asset"},{groupId:null}])
  assert.throws(()=>partitionPilotSource([{...retained[1],...meta}]),/pilot_unowned_source_ink/);
const plain=[{id:"note",kind:"sticky",stickerInk:[],locked:true},{id:"frame",kind:"frame",groupId:"g"}];
assert.equal(partitionPilotSource(plain).map(x=>x.id).join(","),"note,frame");
assert.throws(()=>partitionPilotSource(plain,["note"]),/pilot_import_identity/);
for(const nested of [[{id:"nested"}],{},false,1,"bad"])
  for(const hidden of [true,false])assert.throws(()=>partitionPilotSource([{...plain[0],stickerInk:nested,hidden}]),/pilot_unsupported_legacy_metadata/);
assert.throws(()=>partitionPilotSource([{...plain[1],stickerInk:[]}]),/pilot_unsupported_legacy_metadata/);
const localInk={id:"old",kind:"marker",color:"#123456",weight:.04,points:[{x:-.1,y:.2},{x:1.2,y:.7}]};
const card={...plain[0],x:10,y:20,width:200,height:120,rotation:90,stickerInk:[localInk]};
assert.equal(partitionPilotSource([card,source[1]],["old"])[0],card);
for(const nested of [[localInk,localInk],[{...localInk,points:[{x:1e8,y:0}]}],[{...localInk,weight:0}],[{...localInk,color:"red"}]])
  assert.throws(()=>partitionPilotSource([{...card,stickerInk:nested,hidden:true}]),/pilot_unsupported_legacy_metadata/);
console.log("Pilot frozen source partition: retained ink, sticky-local ink/frame, no duplicate body or unsupported ownership transfer");


// Fresh rollback admission never restores the old board cache or carries
// its capability into the normal socket. Test the actual isolated helper.
const rollbackExports={};
const rollbackCalls=[];
let rollbackResult={version:3},rollbackStatus=200;
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/legacyRollbackEditor.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
    exports:rollbackExports,URL,AbortController,setTimeout,clearTimeout,
    fetch:async(url,init)=>{rollbackCalls.push({url,init});return {
      ok:rollbackStatus===200,status:rollbackStatus,json:async()=>rollbackResult};}
  });
const {prepareLegacyRollback,rollbackStorageScope}=rollbackExports;
const boardId="00000000-0000-4000-8000-000000000001",actorId="00000000-0000-4000-8000-000000000002",
  instanceId="00000000-0000-4000-8000-000000000003";
const grant={board:boardId,actor:actorId,epoch:8,version:2,document:{items:[]},
  grant:"a".repeat(64),token:"test-token",apiOrigin:"http://127.0.0.1:8080"};
const makeRollback=(overrides={},host="localhost")=>prepareLegacyRollback({...grant,...overrides},boardId,actorId,host,instanceId);
assert.equal(rollbackStorageScope("old",8,instanceId),"old.rollback.8."+instanceId);
assert.notEqual(rollbackStorageScope("old",8,instanceId),rollbackStorageScope("old",9,instanceId));
assert.throws(()=>rollbackStorageScope("old",0,instanceId),/invalid_scope/);
assert.throws(()=>makeRollback({},"example.com"),/loopback_only/);
assert.throws(()=>makeRollback({apiOrigin:"https://example.com"}),/loopback_only/);
assert.throws(()=>makeRollback({apiOrigin:"http://localhost/redirect"}),/loopback_only/);
assert.throws(()=>makeRollback({board:actorId}),/invalid_grant/);
assert.throws(()=>makeRollback({actor:boardId}),/invalid_grant/);
assert.throws(()=>makeRollback({grant:"bad"}),/invalid_grant/);
const rollback=makeRollback();
await assert.rejects(rollback.save(1,{}),/invalid_revision/);
assert.equal(rollbackCalls.length,0);
assert.deepEqual(await rollback.save(2,{items:[]}),{version:3});
assert.equal(rollbackCalls[0].init.headers["X-Lektrus-Rollback-Grant"],grant.grant);
assert.equal(rollbackCalls[0].init.headers.Authorization,"Bearer test-token");
assert.equal(rollbackCalls[0].init.redirect,"error");
rollbackResult={board_id:boardId,version:3,document:{items:[]}};
assert.equal((await rollback.read()).version,3);
assert.equal(rollbackCalls[1].init.headers["X-Lektrus-Rollback-Grant"],undefined);
rollbackResult={board_id:actorId,version:3,document:{items:[]}};
await assert.rejects(rollback.read(),/invalid_snapshot/);
rollbackResult={version:9};await assert.rejects(rollback.save(3,{}),/invalid_ack/);
rollbackStatus=409;await assert.rejects(rollback.save(3,{}),/rollback_http_409/);
assert.equal(rollbackCalls.length,5);
console.log("Fresh legacy rollback: 21 scope, admission, transport and fail-closed assertions passed");

await import("./test-controlled-writer-entry.mjs");

await import("./test-ink-pilot-raster-assets.mjs");

await import("./test-ink-pilot-raster-connection.mjs");

// Raster slots may be preserved but not imported as editable ink.
const image={id:"image-ok",kind:"image",assetId:"photo",mime:"image/png",name:"photo.png",text:""};
assert.equal(partitionPilotSource([image,{...image,id:"hidden-image",hidden:true}]).length,2);
assert.throws(()=>partitionPilotSource([image],[image.id]),/pilot_import_identity/);
for(const patch of [{mime:"image/svg+xml"},{assetId:"../photo"},{points:[]},{name:null}])
  assert.throws(()=>partitionPilotSource([{...image,...patch}]),/pilot_unsupported_legacy_object/);

await import("./test-ink-pilot-pdf.mjs");

await import("./test-ink-pilot-mixed-assets.mjs");
