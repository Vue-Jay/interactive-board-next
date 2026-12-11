import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {webcrypto,createHash} from "node:crypto";
import ts from "typescript";
import vm from "node:vm";
const exports={},calls=[],created=[],revoked=[];
class TestURL extends URL{
  static createObjectURL(blob){const url="blob:pilot-"+created.length;created.push({url,blob});return url}
  static revokeObjectURL(url){revoked.push(url)}
}
const data=new Uint8Array([1,2,3]),sha=createHash("sha256").update(data).digest("hex");
const entry={id:"asset",mime:"image/png",size:data.length,sha256:sha};
const scope={board:"00000000-0000-4000-8000-000000000001",author:"00000000-0000-4000-8000-000000000002",
  pilotEpoch:8,legacyVersion:2,url:"ws://127.0.0.1:8080/ink",token:async()=>"token-a"};
const grant={board:scope.board,author:scope.author,pilotEpoch:8,legacyVersion:2,assets:[entry]};
let reply=()=>new Response(data,{headers:{"content-type":"image/png","content-length":"3"}});
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/inkPilotRasterAssets.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
    exports,URL:TestURL,Blob,crypto:webcrypto,AbortController,setTimeout,clearTimeout,
    fetch:async(url,init)=>{calls.push({url,init});return reply(url,init)}
  });
const {createPilotRasterAssets:create}=exports;
const make=(g=grant,s=scope,host="localhost")=>create(s,host,g);
for(const patch of [{board:scope.author},{author:scope.board},{pilotEpoch:9},{legacyVersion:3}])
  assert.throws(()=>make({...grant,...patch}),/pilot_raster_grant/);
for(const url of ["wss://example.com/ink","ws://localhost/other","ws://localhost/ink?q=1","ws://a:b@localhost/ink"])
  assert.throws(()=>make(grant,{...scope,url}),/pilot_raster_loopback_only/);
assert.throws(()=>make(grant,scope,"example.com"),/pilot_raster_loopback_only/);
for(const patch of [{id:"../x"},{mime:"image/svg+xml"},{mime:"application/pdf"},{size:0},{size:50*1024*1024+1},{sha256:"bad"}])
  assert.throws(()=>make({...grant,assets:[{...entry,...patch}]}),/pilot_raster_inventory/);
assert.throws(()=>make({...grant,assets:[entry,entry]}),/pilot_raster_inventory/);
assert.throws(()=>make({...grant,assets:Array.from({length:6},(_,i)=>({...entry,id:"a"+i,size:50*1024*1024}))}),/pilot_raster_capacity/);
const none=create(scope,"localhost");await none.prepare([]);assert.throws(()=>none.url("asset"),/pilot_raster_unavailable/);none.dispose();
const ungranted=make();await assert.rejects(ungranted.prepare(["asset","other"]),/pilot_raster_ungranted/);assert.equal(calls.length,0);
const mount=make();assert.throws(()=>mount.url("asset"),/pilot_raster_unavailable/);
await mount.prepare(["asset","asset"]);const first=mount.url("asset");assert.equal(calls.length,1);
assert.equal(calls[0].url,"http://127.0.0.1:8080/api/v1/boards/"+scope.board+"/assets/asset");
assert.equal(calls[0].init.headers.Authorization,"Bearer token-a");
assert.equal(calls[0].init.redirect,"error");assert.equal(calls[0].init.credentials,"omit");assert.equal(calls[0].init.cache,"no-store");
assert.equal(created[0].blob.type,"image/png");assert.deepEqual(new Uint8Array(await created[0].blob.arrayBuffer()),data);
await assert.rejects(mount.prepare([]),/pilot_raster_already_prepared/);mount.dispose();mount.dispose();
assert.deepEqual(revoked,[first]);assert.throws(()=>mount.url("asset"),/pilot_raster_disposed/);
const nextScope={...scope,author:scope.board,board:scope.author,pilotEpoch:9,token:async()=>"token-b"};
const next=make({...grant,board:nextScope.board,author:nextScope.author,pilotEpoch:9},nextScope);
await next.prepare(["asset"]);assert.notEqual(next.url("asset"),first);assert.equal(calls[1].init.headers.Authorization,"Bearer token-b");
assert.match(calls[1].url,new RegExp(nextScope.board));next.dispose();
for(const [response,error] of [
  [()=>new Response(null,{status:403}),/pilot_raster_http_403/],
  [()=>new Response(null,{status:404}),/pilot_raster_http_404/],
  [()=>new Response(data,{headers:{"content-type":"image/svg+xml"}}),/pilot_raster_mime/],
  [()=>new Response(data,{headers:{"content-type":"image/png","content-length":"4"}}),/pilot_raster_size/],
  [()=>new Response(new Uint8Array([1,2]),{headers:{"content-type":"image/png"}}),/pilot_raster_size/],
  [()=>new Response(new Uint8Array([1,2,3,4]),{headers:{"content-type":"image/png"}}),/pilot_raster_size/],
  [()=>new Response(new Uint8Array([3,2,1]),{headers:{"content-type":"image/png"}}),/pilot_raster_digest/]]){
  reply=response;const failed=make();const count=created.length;await assert.rejects(failed.prepare(["asset"]),error);
  assert.equal(created.length,count);assert.throws(()=>failed.url("asset"),/pilot_raster_disposed/);
}
let releaseToken;const delayed=make(grant,{...scope,token:()=>new Promise(resolve=>{releaseToken=resolve})});
const before=calls.length,wait=delayed.prepare(["asset"]);delayed.dispose();releaseToken("late");
await assert.rejects(wait,/pilot_raster_disposed/);assert.equal(calls.length,before);
let releaseFetch;reply=()=>new Promise(resolve=>{releaseFetch=resolve});const racing=make(),pending=racing.prepare(["asset"]);
for(let i=0;i<100&&!releaseFetch;i++)await new Promise(resolve=>setTimeout(resolve,1));
assert.equal(typeof releaseFetch,"function");const last=calls.at(-1),count=created.length;
racing.dispose();assert.equal(last.init.signal.aborted,true);
releaseFetch(new Response(data,{headers:{"content-type":"image/png"}}));await assert.rejects(pending,/pilot_raster_disposed/);
assert.equal(created.length,count);
// Partial failure must revoke every verified URL; late siblings cannot publish.
const other={...entry,id:"other"};let releaseOther;
reply=url=>url.endsWith("/other")?new Promise(resolve=>{releaseOther=resolve}):new Response(data,{headers:{"content-type":"image/png"}});
const both=make({...grant,assets:[entry,other]}),running=both.prepare(["asset","other"]);
for(let i=0;i<100&&created.length===count;i++)await new Promise(resolve=>setTimeout(resolve,1));
assert.equal(created.length,count+1);assert.throws(()=>both.url("asset"),/pilot_raster_unavailable/);
releaseOther(new Response(null,{status:403}));await assert.rejects(running,/pilot_raster_http_403/);
assert.equal(revoked.at(-1),created.at(-1).url);
console.log("Pilot raster scope: grant, exact bytes, fresh authorization, atomic preparation and disposal passed");
