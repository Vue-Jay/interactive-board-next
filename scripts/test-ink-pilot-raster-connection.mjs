import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
let decision,readPending,loadPending,reads=[],loads=[],disposed=0,queries=0;
const deps={
  "./inkPilotBoardScope":{checkedInkBoard:value=>{assert.match(value,/^[0-9a-f-]{36}$/);return value}},
  "./controlledWriterEntry":{controlledAdmissionUrl:(url,host)=>{assert.equal(host,"localhost");assert.equal(url,"ws://localhost/ink")},readControlledEntry:async(scope,url,host,token,signal)=>{
    reads.push({scope,url,host,secret:await token(),signal});
    return readPending?await readPending:decision;
  }},
  "./inkPilotRasterAssets":{createPilotRasterAssets(scope,host,grant){
    let dead=false;const gen=loads.length+1;
    loads.push({scope,host,grant});
    return {async prepare(ids){assert.equal(ids.join(","),"photo");if(loadPending)await loadPending;if(dead)throw Error("disposed")},
      url(id){assert.equal(dead,false);assert.equal(id,"photo");return "blob:"+gen},
      dispose(){if(!dead){dead=true;disposed++}}};
  }}
};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/inkPilotRasterConnection.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>deps[name]});
const create=exports.createPilotRasterConnection;
const entry={id:"photo",mime:"image/png",size:5,sha256:"a".repeat(64)};
const board="00000000-0000-0000-0000-000000000001",author="00000000-0000-0000-0000-000000000002";
const config={board,author,pilotEpoch:1,legacyVersion:2,url:"ws://localhost/ink",sourceDigest:"b".repeat(64),canWrite:true,
  rasterGrant:{board,author,pilotEpoch:1,legacyVersion:2,assets:[entry]}};
const source={epoch:1,version:2,sourceDigest:config.sourceDigest,rasterAssets:[entry]};
const good={kind:"pilot",source};decision=good;
const attributes=new Map([["data-pilot-raster-id","photo"]]);
const node={getAttribute:k=>attributes.get(k),setAttribute:(k,v)=>attributes.set(k,v),removeAttribute:k=>attributes.delete(k)};
const root={style:{},querySelectorAll(){queries++;return [node]}};
assert.equal(create({...config,rasterGrant:undefined},root,[],"localhost"),undefined);
assert.throws(()=>create({...config,sourceDigest:undefined},root,["photo"],"localhost"),/scope/);
const gate=create(config,root,["photo"],"localhost");
assert.equal(root.style.visibility,"hidden");assert.throws(()=>gate.url("photo"),/unavailable/);
let controller=new AbortController();await gate.prepare("secret1",controller.signal);
assert.equal(reads.at(-1).secret,"secret1");assert.equal(await loads.at(-1).scope.token(),"secret1");
assert.equal(root.style.visibility,"hidden");gate.reveal();assert.equal(attributes.get("src"),"blob:1");
const count=queries;gate.reveal();assert.equal(queries,count); // not per order frame
gate.revoke();assert.equal(root.style.visibility,"hidden");assert.equal(attributes.has("src"),false);assert.equal(disposed,1);
controller=new AbortController();await gate.prepare("secret2",controller.signal);gate.reveal();
assert.equal(attributes.get("src"),"blob:2");assert.equal(reads.at(-1).secret,"secret2");
gate.revoke();
for(const bad of [{kind:"recovery",reason:"scope",authenticated:false},{kind:"observer",source},
  {kind:"pilot",source:{...source,sourceDigest:"c".repeat(64)}},
  {kind:"pilot",source:{...source,rasterAssets:[]}},
  {kind:"pilot",source:{...source,rasterAssets:[{...entry,sha256:"d".repeat(64)}]}}]){
  decision=bad;const count=loads.length;
  await assert.rejects(gate.prepare("wrong",new AbortController().signal),/denied/);
  assert.equal(loads.length,count);assert.equal(root.style.visibility,"hidden");
}
decision=good;
let release;readPending=new Promise(resolve=>{release=resolve});
controller=new AbortController();const old=gate.prepare("old",controller.signal);
const beforeOld=reads.length;for(let i=0;i<20&&reads.length===beforeOld;i++)await Promise.resolve();
assert.equal(reads.length,beforeOld+1);
controller.abort();readPending=undefined;await gate.prepare("new",new AbortController().signal);gate.reveal();
release(good);await assert.rejects(old,/cancelled/);assert.equal(attributes.get("src"),"blob:3");
gate.revoke();
loadPending=new Promise(resolve=>{release=resolve});
controller=new AbortController();const downloading=gate.prepare("pending",controller.signal);
for(let i=0;i<20;i++)await Promise.resolve();
assert.equal(loads.length,4);controller.abort();loadPending=undefined;release();
await assert.rejects(downloading,/disposed/);assert.equal(root.style.visibility,"hidden");assert.equal(attributes.has("src"),false);
const observer=create({...config,canWrite:false},root,["photo"],"localhost");
decision={kind:"observer",source};await observer.prepare("reader",new AbortController().signal);observer.reveal();observer.revoke();
console.log("Pilot raster reconnect: fresh identity and digest, role, revoke, stale completion and retained DOM PASS");
