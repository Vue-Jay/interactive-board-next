import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const exports={};
new Function("exports",ts.transpileModule(readFileSync(new URL("../tests/fixtures/archive-vnext/controlledWriterEntry.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports);
const {classifyControlledEntry:select,controlledAdmissionUrl:url,readControlledEntry:read}=exports;
const scope={board:"b",author:"a",pilotEpoch:3,legacyVersion:2};
const source={epoch:3,version:2,document:{items:[]},importedInkIds:["s"],sourceDigest:"a".repeat(64),rasterAssets:[]};
const good={board:"b",account:"a",protocol:1,admission:{state:"pilot",epoch:3,version:2},canWrite:true,source};
assert.deepEqual(select(good,scope),{kind:"pilot",source});
assert.deepEqual(select({...good,canWrite:false,canObserve:true},scope),{kind:"observer",source});
assert.equal(select({...good,canWrite:false,canObserve:true,source:null},scope).kind,"recovery");
assert.equal(select({...good,canWrite:false,canObserve:true,admission:{...good.admission,epoch:2}},scope).kind,"recovery");
assert.equal(select({...good,canWrite:"false",canObserve:true},scope).kind,"recovery");
for(const state of ["legacy","preparing","suspended","rollback_staged","rollback_grant_required","blocked","unknown"]){
  const d=select({...good,admission:{...good.admission,state}},scope);
  assert.equal(d.kind,"recovery");assert.equal(d.authenticated,true);
}
for(const bad of [{...good,account:"other"},{...good,board:"other"},null]){
  assert.equal(select(bad,scope).authenticated,false);
}
for(const bad of [{protocol:2},{canWrite:false},{admission:{...good.admission,epoch:2}},
  {admission:{...good.admission,version:3}},{source:{...source,epoch:4}},
  {source:{...source,importedInkIds:["s","s"]}},{source:{...source,document:null}},
  {source:{...source,sourceDigest:"bad"}},{source:null}]){
  assert.equal(select({...good,...bad},scope).kind,"recovery");
}
const asset={id:"photo",mime:"image/png",size:3,sha256:"a".repeat(64)};
const image={id:"img",kind:"image",assetId:"photo",mime:"image/png"};
const imageSource={...source,document:{items:[image,{...image,id:"copy",hidden:true}]},rasterAssets:[asset]};
const selected=select({...good,source:imageSource},scope);
assert.deepEqual(selected,{kind:"pilot",source:imageSource});
assert.notEqual(selected.source.rasterAssets,imageSource.rasterAssets);
assert.notEqual(selected.source.rasterAssets[0],asset);
for(const inventory of [undefined,null,[],[asset,asset],[{...asset,id:"other"}],
  [{...asset,mime:"image/svg+xml"}],[{...asset,size:0}],[{...asset,size:3.5}],
  [{...asset,sha256:"bad"}],[{...asset,storage:"private"}],[{...asset,url:"https://example.com"}]])
  assert.equal(select({...good,source:{...imageSource,rasterAssets:inventory}},scope).kind,"recovery");
assert.equal(select({...good,source:{...source,rasterAssets:[asset]}},scope).kind,"recovery");
assert.equal(select({...good,source:{...imageSource,document:{items:[{...image,kind:"pdf"}]}}},scope).kind,"recovery");
assert.equal(select({...good,source:{...imageSource,document:{items:[{...image,kind:"text"}]}}},scope).kind,"recovery");
assert.equal(url("ws://127.0.0.1:8080/ink","localhost"),"http://127.0.0.1:8080/test/writer-admission");
for(const v of ["ws://example.com/ink","ws://localhost/other","ws://localhost/ink?token=x","ws://a:b@localhost/ink"]){
  assert.throws(()=>url(v,"localhost"),/loopback_only/);
}
let calls=0;
const signal=new AbortController().signal;
const fetcher=async (target,init)=>{
  calls++;assert.equal(target,"http://127.0.0.1:8080/test/writer-admission");
  assert.equal(init.headers.Authorization,"Bearer test");assert.equal(init.redirect,"error");
  assert.equal(init.credentials,"omit");assert.equal(init.cache,"no-store");
  return {ok:true,json:async()=>good};
};
assert.equal((await read(scope,"ws://127.0.0.1:8080/ink","localhost",async()=>"test",signal,fetcher)).kind,"pilot");
assert.equal((await read(scope,"ws://127.0.0.1:8080/ink","example.com",async()=>"test",signal,fetcher)).authenticated,false);
const aborted=new AbortController();aborted.abort();
assert.equal((await read(scope,"ws://127.0.0.1:8080/ink","localhost",async()=>"test",aborted.signal,fetcher)).kind,"recovery");
assert.equal(calls,1);
assert.equal((await read(scope,"ws://127.0.0.1:8080/ink","localhost",async()=>"test",signal,async()=>({ok:false}))).authenticated,false);
assert.equal((await read(scope,"ws://127.0.0.1:8080/ink","localhost",async()=>"test",signal,async()=>{throw Error("network")})).kind,"recovery");
console.log("Controlled writer entry: strict state, scope, epoch, capability and loopback transport PASS");

assert.equal(select({...good,source:{...imageSource,document:{items:[{...image,mime:"image/jpeg"}]}}},scope).kind,"recovery");


// Even a transport/body reader that ignores AbortSignal may complete late.
// No parsing/classification of the obsolete scope and no authenticated
// recovery state should survive the cancellation.
const cancelled={kind:"recovery",reason:"cancelled",authenticated:false};
const endpoint="ws://127.0.0.1:8080/ink";
{
  const c=new AbortController();
  let resolveResponse,called=0;
  const pending=read(scope,endpoint,"localhost",async()=>"test",c.signal,
    async()=>new Promise(resolve=>{resolveResponse=resolve}));
  await Promise.resolve();
  assert.equal(typeof resolveResponse,"function");
  c.abort();
  resolveResponse({ok:true,json:async()=>{called++;return good}});
  assert.deepEqual(await pending,cancelled);assert.equal(called,0);
}
{
  const c=new AbortController();
  let resolveBody,classified=0;
  const pending=read(scope,endpoint,"localhost",async()=>"test",c.signal,
    async()=>({ok:true,json:()=>new Promise(resolve=>{resolveBody=resolve})}));
  for(let i=0;i<10&&!resolveBody;i++)await Promise.resolve();
  assert.equal(typeof resolveBody,"function");
  c.abort();
  resolveBody(new Proxy(good,{get(target,key){if(key!=="then")classified++;return target[key]}}));
  assert.deepEqual(await pending,cancelled);assert.equal(classified,0);
}
{
  const c=new AbortController();
  let releaseToken,requests=0;
  const pending=read(scope,endpoint,"localhost",()=>new Promise(resolve=>{releaseToken=resolve}),c.signal,
    async()=>{requests++;return {ok:true,json:async()=>good}});
  c.abort();releaseToken("old-token");
  assert.deepEqual(await pending,cancelled);assert.equal(requests,0);
}
console.log("Controlled entry: late token, response and JSON discarded before obsolete source inspection PASS");

const appBoard="00000000-0000-4000-8000-000000000001",appActor="00000000-0000-4000-8000-000000000002",origin="https://lektrus.test";
const real={...good,board:appBoard,account:appActor,canObserve:false};
const config=exports.classifyApplicationEntry(real,appBoard,appActor,origin);
assert.equal(config.writer,"application-ink-v1");
assert.equal(config.url,"wss://lektrus.test/api/v1/boards/"+appBoard+"/ink-vnext/events");
assert.equal(url(config.url,"localhost",appBoard,origin),origin+"/api/v1/boards/"+appBoard+"/ink-vnext/entry");
assert.throws(()=>url(config.url,"localhost"),/loopback_only/);
for(const target of [config.url.replace("lektrus.test","evil.test"),config.url.replace(appBoard,appActor),config.url+"?token=x",config.url.replace("wss:","ws:")])
  assert.throws(()=>url(target,"localhost",appBoard,origin),/application_ink_endpoint/);
for(const patch of [{account:"other"},{board:appActor},{canObserve:true},{admission:{...good.admission,state:"suspended"}},{source:{...source,sourceDigest:"bad"}}])
  assert.throws(()=>exports.classifyApplicationEntry({...real,...patch},appBoard,appActor,origin),/application_ink_/);


// Application capability is granted by the authenticated envelope, not URL,
// local settings or the static source. Reauthorization must match it exactly.
const motion={...real,objectMotion:true};
const editable={...motion,importedEditor:true,editableImport:true,source:{...motion.source,editableImport:true}};
assert.equal(exports.classifyApplicationEntry(editable,appBoard,appActor,origin).editableImport,true);
for(const patch of [{source:motion.source},{importedEditor:undefined},{editableImport:undefined},{nativeBoard:true}]){
  assert.throws(()=>exports.classifyApplicationEntry({...editable,...patch},appBoard,appActor,origin),/application_ink_/);
}
const opted=exports.classifyApplicationEntry(motion,appBoard,appActor,origin);
assert.equal(opted.objectMotion,true);
assert.equal(config.objectMotion,undefined);
assert.equal(select(motion,opted).kind,"pilot");
assert.equal(select(real,opted).kind,"recovery","downgrade denied on reconnect");
assert.equal(select(motion,config).kind,"recovery","unexpected capability change denied");
assert.equal(exports.classifyApplicationEntry({...motion,canWrite:false,canObserve:true},appBoard,appActor,origin).objectMotion,true);
for(const objectMotion of [false,null,1,"true",{},[]]){
  assert.throws(()=>exports.classifyApplicationEntry({...real,objectMotion},appBoard,appActor,origin),/application_ink_capability/);
  assert.equal(select({...real,objectMotion},config).kind,"recovery");
}
const pdfSource={...source,document:{items:[{id:"pdf",kind:"pdf"}]},rasterAssets:undefined};
const pdfEnvelope={...motion,source:pdfSource,attachmentGrant:{board:appBoard,author:appActor,pilotEpoch:good.admission.epoch,
  legacyVersion:good.admission.version,sourceDigest:source.sourceDigest,assets:[],pdfEvidence:{sheet:{pageCount:1}}}};
assert.equal(exports.classifyApplicationEntry(pdfEnvelope,appBoard,appActor,origin).objectMotion,true);
assert.throws(()=>exports.classifyApplicationEntry({...pdfEnvelope,objectMotion:"true"},appBoard,appActor,origin),/application_ink_capability/);
console.log("Application ordinary motion capability: strict board grant, observer, reconnect mismatch and PDF admission PASS");

// Rollback transport distinguishes a proven stale CAS from every ambiguous
// or permission failure. No generic 409 can reopen the scoped editor.
{
  const rollback={};
  new Function("exports",ts.transpileModule(readFileSync(new URL("../src/legacyRollbackEditor.ts",import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(rollback);
  const {rollbackConflictVersion,RollbackVersionConflict,prepareLegacyRollback}=rollback;
  const stale={detail:"Версия доски изменилась: 9."};
  assert.equal(rollbackConflictVersion(409,stale,8),9);
  for(const body of [null,{}, {detail:"legacy_rollback_grant_invalid"},{detail:"legacy_protocol_frozen"},
    {detail:"Версия доски изменилась: 8."},{detail:"Версия доски изменилась: 7."},
    {detail:"Версия доски изменилась: 9007199254740992."},{detail:"Версия доски изменилась: 09."},
    {detail:"Версия доски изменилась: 9. extra"}])assert.equal(rollbackConflictVersion(409,body,8),null);
  assert.equal(rollbackConflictVersion(403,stale,8),null);
  const originalFetch=globalThis.fetch;
  const grant={board:appBoard,actor:appActor,epoch:3,version:8,document:{items:[]},grant:"a".repeat(64),token:"test",apiOrigin:origin};
  const editor=prepareLegacyRollback(grant,appBoard,appActor,"localhost",appBoard,{origin,token:async()=>"current"});
  try{
    globalThis.fetch=async()=>new Response(JSON.stringify(stale),{status:409});
    await assert.rejects(editor.save(8,grant.document),e=>e instanceof RollbackVersionConflict&&e.currentVersion===9);
    for(const body of [{detail:"legacy_rollback_grant_invalid"},{detail:"legacy_protocol_frozen"},null]){
      globalThis.fetch=async()=>new Response(JSON.stringify(body),{status:409});
      await assert.rejects(editor.save(8,grant.document),e=>!(e instanceof RollbackVersionConflict)&&e.message==="rollback_http_409");
    }
    globalThis.fetch=async()=>{throw Error("lost acknowledgement")};
    await assert.rejects(editor.save(8,grant.document),/lost acknowledgement/);
  }finally{globalThis.fetch=originalFetch}
  console.log("Rollback: strict CAS classification only; invalid grant, frozen protocol and lost ACK remain fail closed PASS");
}
