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
const data=new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGP8zwAFTDAGAwATKQED8NgHhAAAAABJRU5ErkJggg==","base64")),sha=createHash("sha256").update(data).digest("hex");
const entry={id:"asset",mime:"image/png",size:data.length,sha256:sha};
const scope={board:"00000000-0000-4000-8000-000000000001",author:"00000000-0000-4000-8000-000000000002",
  pilotEpoch:8,legacyVersion:2,url:"ws://127.0.0.1:8080/ink",token:async()=>"token-a"};
const grant={board:scope.board,author:scope.author,pilotEpoch:8,legacyVersion:2,assets:[entry]};
let reply=()=>new Response(data,{headers:{"content-type":"image/png","content-length":String(data.length)}});
let decode=async()=>({width:3,height:2,close(){closed++}}),closed=0;
const policy={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/inkPilotRasterPolicy.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
    exports:policy,createImageBitmap:blob=>decode(blob)
  });
const admission={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/controlledWriterEntry.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:admission,URL:TestURL});
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/inkPilotRasterAssets.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
    exports,require:name=>{if(name==="./controlledWriterEntry")return admission;assert.equal(name,"./inkPilotRasterPolicy");return policy},URL:TestURL,Blob,crypto:webcrypto,AbortController,setTimeout,clearTimeout,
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
  [()=>new Response(data,{headers:{"content-type":"image/png","content-length":String(data.length+1)}}),/pilot_raster_size/],
  [()=>new Response(data.slice(0,-1),{headers:{"content-type":"image/png"}}),/pilot_raster_size/],
  [()=>new Response(new Uint8Array(data.length+1),{headers:{"content-type":"image/png"}}),/pilot_raster_size/],
  [()=>new Response(new Uint8Array(data.length),{headers:{"content-type":"image/png"}}),/pilot_raster_digest/]]){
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
// Decode must complete before publication; failure/mismatch closes the temporary bitmap.
reply=()=>new Response(data,{headers:{"content-type":"image/png"}});
const beforeDecode=created.length,closedBefore=closed;
decode=async()=>({width:4,height:2,close(){closed++}});
await assert.rejects(make().prepare(["asset"]),/pilot_raster_decode_dimensions/);
assert.equal(closed,closedBefore+1);assert.equal(created.length,beforeDecode);
decode=async()=>{throw Error("native decoder")};
await assert.rejects(make().prepare(["asset"]),/pilot_raster_decode$/);
assert.equal(created.length,beforeDecode);
let releaseDecode;
decode=()=>new Promise(resolve=>{releaseDecode=resolve});
const decoding=make(),decodePending=decoding.prepare(["asset"]);
for(let i=0;i<100&&!releaseDecode;i++)await new Promise(resolve=>setTimeout(resolve,1));
assert.equal(typeof releaseDecode,"function");decoding.dispose();
releaseDecode({width:3,height:2,close(){closed++}});
await assert.rejects(decodePending,/pilot_raster_disposed/);
assert.equal(closed,closedBefore+2);assert.equal(created.length,beforeDecode);
const dims=policy.pilotRasterDimensions;
assert.equal(dims(data,"image/png").pixels,6);
assert.throws(()=>dims(data,"image/png",5),/pixel_capacity/);
const huge=data.slice();new DataView(huge.buffer).setUint32(16,8193);
assert.throws(()=>dims(huge,"image/png"),/pixel_capacity/);
const animated=data.slice();animated.set([97,99,84,76],37);
assert.throws(()=>dims(animated,"image/png"),/animation/);
assert.throws(()=>dims(data.slice(0,-1),"image/png"),/format/);
assert.throws(()=>dims(data,"image/jpeg"),/format/);
const webp=new Uint8Array(Buffer.from("UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=","base64"));
assert.equal(dims(webp,"image/webp").pixels,6);
const jpegHeader=new Uint8Array([255,216,255,192,0,8,8,0,2,0,3,1,255,218,0,2,255,217]);
assert.equal(dims(jpegHeader,"image/jpeg").pixels,6); // header only; native decoder must still reject it
const box={kind:"image",hidden:true,x:10,y:20,width:200,height:100,rotation:90};
policy.checkPilotRasterSource({items:[box,{kind:"text"}]});
for(const patch of [{width:0},{width:true},{x:NaN},{x:10_000_000},{rotation:null},{rotation:36001}])
  assert.throws(()=>policy.checkPilotRasterSource({items:[{...box,...patch}]}),/geometry/);
for(const imageCrop of [[],{x:0,y:0,width:1e-7,height:1},{x:.7,y:0,width:.4,height:1},{x:0,y:0,width:true,height:1}])
  assert.throws(()=>policy.checkPilotRasterSource({items:[{...box,imageCrop}]}),/crop/);
policy.checkPilotRasterSource({items:[{...box,imageCrop:{x:.1,y:.2,width:.9,height:.8}}]});
// Two concurrent decodes must reserve their full budgets before awaiting either.
const large=data.slice(),header=new DataView(large.buffer);header.setUint32(16,4000);header.setUint32(20,4000);
const largeEntry={...entry,size:large.length,sha256:createHash("sha256").update(large).digest("hex")};
const budgetEntries=[{...largeEntry,id:"large-a"},{...largeEntry,id:"large-b"},{...entry,id:"small"}];
let decodes=0;const releases=[];
decode=()=>{decodes++;return new Promise(resolve=>releases.push(()=>resolve({width:4000,height:4000,close(){closed++}})))};
reply=url=>new Response(url.endsWith("/small")?data:large,{headers:{"content-type":"image/png"}});
const capped=make({...grant,assets:budgetEntries}),budgetPending=capped.prepare(budgetEntries.map(e=>e.id));
for(let i=0;i<100&&releases.length<2;i++)await new Promise(resolve=>setTimeout(resolve,1));
assert.equal(releases.length,2);const budgetClosed=closed;
releases[0]();await assert.rejects(budgetPending,/pilot_raster_pixel_capacity/);
assert.equal(decodes,2);releases[1]();
for(let i=0;i<100&&closed<budgetClosed+2;i++)await new Promise(resolve=>setTimeout(resolve,1));
assert.equal(closed,budgetClosed+2);assert.throws(()=>capped.url("large-a"),/pilot_raster_disposed/);
assert.equal(revoked.at(-1),created.at(-1).url);
// A raster-only editable import may audit more than 32 MP cumulatively.
// Hold onto verified compressed blobs and release every decoded bitmap.
{
  const entries=["a","b","c"].map(id=>({...largeEntry,id}));
  let active=0,peak=0,finished=0;
  decode=async()=>{
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setTimeout(resolve,2));
    return {width:4000,height:4000,close(){active--;finished++}};
  };
  const loader=create(scope,"localhost",{...grant,assets:entries},true);
  await loader.prepare(entries.map(e=>e.id));
  assert.equal(loader.pixelCount(),48_000_000);
  assert.equal(finished,3);assert.equal(active,0);assert.ok(peak<=2);
  assert.equal(loader.source("c").blob.size,large.length);
  loader.dispose();
  assert.throws(()=>loader.source("c"),/pilot_raster_disposed/);
}
// Reconnect can start a new mount before unabortable native bitmap work in
// the previous mount finishes. The shared policy must keep both old slots
// reserved until close, and cancel a queued waiter without starting it.
{
  const starts=[],releases=[];
  let active=0,peak=0,finished=0;
  decode=()=>{
    starts.push(true);peak=Math.max(peak,++active);
    return new Promise(resolve=>releases.push(()=>resolve({width:3,height:2,close(){active--;finished++}})));
  };
  const old=new AbortController(),cancelled=new AbortController(),blob=new Blob([data]);
  const a=policy.verifyPilotRasterDecode(blob,3,2,old.signal);
  const b=policy.verifyPilotRasterDecode(blob,3,2,old.signal);
  await Promise.resolve();
  assert.equal(starts.length,2);
  old.abort();
  const drop=policy.verifyPilotRasterDecode(blob,3,2,cancelled.signal);
  const fresh=policy.verifyPilotRasterDecode(blob,3,2);
  await Promise.resolve();
  assert.equal(starts.length,2);
  cancelled.abort();await assert.rejects(drop,/pilot_raster_decode_cancelled/);
  releases.shift()();await a;await Promise.resolve();
  assert.equal(starts.length,3);
  releases.shift()();await b;releases.shift()();await fresh;
  assert.equal(peak,2);assert.equal(active,0);assert.equal(finished,3);
  let failed=false;
  decode=async()=>{if(!failed){failed=true;throw Error("native decoder")}return {width:3,height:2,close(){finished++}}};
  await assert.rejects(policy.verifyPilotRasterDecode(blob,3,2),/pilot_raster_decode$/);
  await policy.verifyPilotRasterDecode(blob,3,2);
  assert.equal(finished,4);
  await assert.rejects(policy.verifyPilotRasterDecode(blob,8192,8192),/pilot_raster_pixel_capacity/);
}
console.log("Pilot raster scope: grant, exact bytes, fresh authorization, atomic preparation and disposal passed");

const appOrigin="https://lektrus.test",appUrl=admission.applicationSocketUrl(appOrigin,scope.board);
const appMount=make(grant,{...scope,url:appUrl,applicationOrigin:appOrigin},"lektrus.test");
reply=()=>new Response(data,{headers:{"content-type":"image/png","content-length":String(data.length)}});
decode=async()=>({width:3,height:2,close(){}});
await appMount.prepare(["asset"]);
assert.equal(calls.at(-1).url,appOrigin+"/api/v1/boards/"+scope.board+"/assets/asset");
appMount.dispose();
assert.throws(()=>make(grant,{...scope,url:appUrl.replace("lektrus.test","evil.test"),applicationOrigin:appOrigin},"lektrus.test"),/loopback_only/);
