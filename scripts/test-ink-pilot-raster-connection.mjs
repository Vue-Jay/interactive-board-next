import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
let decision,readPending,loadPending,reads=[],loads=[],disposed=0,queries=0;
const deps={
  "./inkPilotRasterPolicy":{MAX_RASTER_BOARD_PIXELS:32_000_000},
  "./inkPilotRasterCanvas":{mountPilotRasterCanvas(){throw Error("unexpected large canvas in small fixture")}},
  "./inkPilotBoardScope":{checkedInkBoard:value=>{assert.match(value,/^[0-9a-f-]{36}$/);return value}},
  "./controlledWriterEntry":{controlledAdmissionUrl:(url,host)=>{assert.equal(host,"localhost");assert.equal(url,"ws://localhost/ink")},readControlledEntry:async(scope,url,host,token,signal)=>{
    reads.push({scope,url,host,secret:await token(),signal});
    return readPending?await readPending:decision;
  }},
  "./inkPilotRasterAssets":{createPilotRasterAssets(scope,host,grant){
    let dead=false;const gen=loads.length+1;
    loads.push({scope,host,grant});
    return {async prepare(ids){assert.equal(ids.join(","),"photo");if(loadPending)await loadPending;if(dead)throw Error("disposed")},
      pixelCount(){return 6},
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


// Run the actual classifier, loader and connection together on the same
// simulated HTTP boundary, rather than relying on a mocked grant decision.
const {webcrypto,createHash}=await import("node:crypto");
const bytes=new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGP8zwAFTDAGAwATKQED8NgHhAAAAABJRU5ErkJggg==","base64"));
const realEntry={...entry,size:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
const realConfig={...config,rasterGrant:{...config.rasterGrant,assets:[realEntry]}};
const envelope={board,account:author,protocol:1,admission:{state:"pilot",epoch:1,version:2},canWrite:true,canObserve:true,
  source:{...source,document:{items:[{id:"image",kind:"image",assetId:"photo",mime:"image/png"}]},importedInkIds:[],rasterAssets:[realEntry]}};
let response=envelope,assetStatus=200,nextUrl=0;
const http=[],revoked=[];
class ScopedURL extends URL{
  static createObjectURL(){return "blob:real-"+(++nextUrl)}
  static revokeObjectURL(value){revoked.push(value)}
}
const modules=new Map();
const context=vm.createContext({URL:ScopedURL,Blob,crypto:webcrypto,AbortController,setTimeout,clearTimeout,
  createImageBitmap:async()=>({width:3,height:2,close(){}}),fetch:async(url,init)=>{
    http.push({url,secret:init.headers.Authorization});
    if(url.endsWith("/test/writer-admission"))return new Response(JSON.stringify(response));
    assert.equal(url,"http://localhost/api/v1/boards/"+board+"/assets/photo");
    return new Response(assetStatus===200?bytes:null,{status:assetStatus,headers:{"content-type":"image/png"}});
  }});
function actual(name){
  if(modules.has(name))return modules.get(name);
  const output={};modules.set(name,output);
  const compiled=ts.transpileModule(readFileSync(new URL("../src/"+name+".ts",import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInContext("(function(exports,require){"+compiled+"\n})",context)(output,p=>actual(p.slice(2)));
  return output;
}
const real=actual("inkPilotRasterConnection").createPilotRasterConnection(realConfig,root,["photo"],"localhost");
await real.prepare("session-one",new AbortController().signal);real.reveal();
assert.equal(attributes.get("src"),"blob:real-1");
assert.deepEqual(http.map(x=>x.secret),["Bearer session-one","Bearer session-one"]);
real.revoke();assert.deepEqual(revoked,["blob:real-1"]);
for(const bad of [{...envelope,account:board},{...envelope,board:author},
  {...envelope,admission:{...envelope.admission,epoch:2}},
  {...envelope,canWrite:false},
  {...envelope,source:{...envelope.source,version:3}}]){
  response=bad;const count=http.length;
  await assert.rejects(real.prepare("session-two",new AbortController().signal),/denied/);
  assert.equal(http.length,count+1);assert.equal(root.style.visibility,"hidden");
}
response=envelope;assetStatus=403;
await assert.rejects(real.prepare("session-three",new AbortController().signal),/http_403/);
assert.equal(nextUrl,1);assert.equal(attributes.has("src"),false);
assetStatus=200;await real.prepare("session-four",new AbortController().signal);real.reveal();
assert.equal(attributes.get("src"),"blob:real-2");real.revoke();
assert.deepEqual(revoked,["blob:real-1","blob:real-2"]);
console.log("Actual admission parser + raster loader: account, board, epoch, version, role, GET denial and fresh URL PASS");

/* Actual viewport scheduler under deterministic geometry and camera callbacks. */
{
  let x=0,frames=new Map(),seq=0,watch,resize,removed=0,reads=0,changes=[],observed=[];
  const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
  const view={getBoundingClientRect:()=>rect(0,0,800,600)};
  class Observer{constructor(cb){this.cb=cb}observe(target,options){watch=this;observed.push(target);assert.equal(options.attributes,true);assert.equal(Array.from(options.attributeFilter).join(","),"transform")}disconnect(){removed++}}
  class Resize{constructor(cb){this.cb=cb}observe(target){assert.equal(target,view);resize=this}disconnect(){removed++}}
  const win={MutationObserver:Observer,ResizeObserver:Resize,requestAnimationFrame:cb=>{frames.set(++seq,cb);return seq},cancelAnimationFrame:id=>frames.delete(id),addEventListener(){},removeEventListener(){removed++}};
  const root={ownerSVGElement:view,ownerDocument:{defaultView:win}};
  function make(id,base){let src;const wrapper={id};return {wrapper,closest(selector){return selector==="[data-mixed-id]"?wrapper:{getBoundingClientRect(){reads++;return rect(base+x,100,100,100)}}},hasAttribute(){return src!==undefined},getAttribute(){return src},setAttribute(k,v){assert.equal(k,"src");changes.push([id,"set"]);src=v},removeAttribute(){changes.push([id,"remove"]);src=undefined},get src(){return src}}}
  const a=make("a",100),b=make("b",2000),c=make("c",900);let errors=[];
  const stop=exports.mountPilotRasterViewport(root,[{node:a,src:"blob:a"},{node:b,src:"blob:b"},{node:c,src:"blob:c"}],e=>errors.push(e));
  assert.equal(a.src,"blob:a");assert.equal(b.src,undefined);assert.equal(c.src,"blob:c");
  assert.deepEqual(observed,[root,a.wrapper,b.wrapper,c.wrapper]);
  const run=()=>{const f=[...frames.values()];frames.clear();for(const cb of f)cb()};
  changes=[];x=-1700;watch.cb();watch.cb();resize.cb();assert.equal(frames.size,1);run();
  assert.deepEqual(changes,[["a","remove"],["c","remove"],["b","set"]]);assert.equal(b.src,"blob:b");
  x=0;watch.cb();run();assert.equal(a.src,"blob:a");assert.equal(b.src,undefined);assert.equal(c.src,"blob:c");
  const before=reads;watch.cb();stop();assert.equal(frames.size,0);watch.cb();assert.equal(frames.size,0);
  assert.equal(reads,before);assert.equal(removed,3);assert.deepEqual(errors,[]);
  console.log("Pilot raster viewport: camera-only scan, overscan, release before attach, original URL and disposal PASS");
}

// Allocation works on the actual module. All visible assets receive a
// positive backing and the aggregate stays within the explicit budget.
{
  const allocate=actual("inkPilotRasterCanvas").allocatePilotRasterCanvases;
  for(const n of [1,2,7,30,2000]){
    const inputs=Array.from({length:n},(_,i)=>({width:i%3===0?8192:1+(i*79)%4000,height:i%3===1?8192:1+(i*137)%4000}));
    const sizes=allocate(inputs);
    assert.equal(sizes.length,n);
    assert.ok(sizes.every((s,i)=>s.width>=1&&s.height>=1&&s.width<=Math.min(8192,inputs[i].width)&&s.height<=Math.min(8192,inputs[i].height)));
    assert.ok(sizes.reduce((sum,s)=>sum+s.width*s.height,0)<=16_000_000);
  }
}
