import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {webcrypto,createHash} from "node:crypto";
import ts from "typescript";
import vm from "node:vm";
const modules={},calls=[],created=[],revoked=[];
class TestURL extends URL{
  static createObjectURL(blob){const url="blob:attachment-"+created.length;created.push({url,blob});return url}
  static revokeObjectURL(url){revoked.push(url)}
}
const png=new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGP8zwAFTDAGAwATKQED8NgHhAAAAABJRU5ErkJggg==","base64"));
const pdf=new TextEncoder().encode("%PDF-1.4\nfixture");
const entry=(id,mime,bytes)=>({id,mime,size:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")});
const image=entry("photo","image/png",png),sheet=entry("sheet","application/pdf",pdf),hidden=entry("hidden","application/pdf",pdf);
const scope={board:"00000000-0000-4000-8000-000000000001",author:"00000000-0000-4000-8000-000000000002",pilotEpoch:1,legacyVersion:2,sourceDigest:"a".repeat(64),url:"ws://127.0.0.1:8080/ink"};
const item={kind:"pdf",assetId:"sheet",mime:"application/pdf",name:"sheet.pdf",text:"",x:0,y:0,width:40,height:30,pdfPage:2};
const doc={items:[item,{...item,pdfPage:1},{...item},{...item,pdfPage:3,hidden:true},{...item,assetId:"hidden",hidden:true},
  {...item,kind:"image",assetId:"photo",mime:"image/png",name:"photo.png",pdfPage:undefined}]};
const {url,...binding}=scope;
const grant={...binding,assets:[sheet,hidden,image],pdfEvidence:{sheet:{pageCount:3,pages:{1:[40,30],2:[30,40],3:[40,30]},pixels:32400},hidden:{pageCount:2,pages:{2:[40,30]},pixels:10800}}};
const response=(bytes,mime)=>new Response(bytes,{headers:{"content-type":mime,"content-length":String(bytes.length)}});
let reply=url=>url.endsWith("/photo")?response(png,"image/png"):response(pdf,"application/pdf");
let decode=async()=>({width:3,height:2,close(){}}),canvasCount=0;
const globals={URL:TestURL,Blob,crypto:webcrypto,AbortController,setTimeout,clearTimeout,createImageBitmap:blob=>decode(blob),
  document:{createElement(){canvasCount++;return {width:0,height:0,toBlob(fn){fn(new Blob(["preview"],{type:"image/png"}))}}}},
  fetch:async(url,init)=>{calls.push({url,init});return reply(url,init)}};
for(const name of ["controlledWriterEntry","inkPilotRasterPolicy","inkPilotRasterAssets","inkPilotPdfPolicy","inkPilotPdfPreview","inkPilotMixedAssets"]){
  const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/${name}.ts`,import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{...globals,exports,require:name=>modules[name]});modules["./"+name]=exports;
}
const {createPilotMixedAssets:create}=modules["./inkPilotMixedAssets"];
let opened=0,destroyed=0,rendered=[],readCalls=[],count=3,wrongView=false,holdRender=false,releaseRender,cancelled=0;
const backend=bytes=>{opened++;assert.deepEqual([...bytes],[...pdf]);return {async destroy(){destroyed++},promise:Promise.resolve({numPages:count,
  async getPage(n){return {viewport:()=>({width:wrongView?99:n===2?30:40,height:n===2?40:30}),render:()=>{
    rendered.push(n);return {promise:holdRender?new Promise(r=>releaseRender=r):Promise.resolve(),cancel(){cancelled++}}}}}})}};
let refresh=async(s,secret,signal)=>{readCalls.push({s,secret,signal});return grant};
const make=(initial=grant,s=scope,d=doc)=>create(s,"localhost",d,initial,(...args)=>refresh(...args),backend);
const signal=()=>new AbortController().signal;
for(const patch of [{board:scope.author},{sourceDigest:"b".repeat(64)},{assets:[sheet,image]},
  {assets:[sheet,hidden,image,image]},{pdfEvidence:{...grant.pdfEvidence,sheet:{...grant.pdfEvidence.sheet,pixels:1}}},
  {pdfEvidence:{...grant.pdfEvidence,sheet:{...grant.pdfEvidence.sheet,pages:{1:[40,30],2:[30,40],4:[40,30]}}}}])
  assert.throws(()=>make({...grant,...patch}),/pilot_/);
assert.throws(()=>make(grant,{...scope,url:"ws://example.com/ink"}),/scope/);
assert.throws(()=>make(grant,scope,{items:[...doc.items,{...item,assetId:"photo"}]}),/source/);
assert.equal(calls.length,0);
const mount=make();assert.throws(()=>mount.pdfUrl("sheet",1),/unavailable/);
await mount.prepare("one",signal());const blue=mount.pdfUrl("sheet",2),red=mount.pdfUrl("sheet",1),photo=mount.rasterUrl("photo");
assert.notEqual(blue,red);assert.deepEqual(rendered,[1,2]);assert.equal(opened,1);assert.equal(destroyed,1);
assert.equal(calls.length,2);assert.ok(calls.every(c=>c.init.headers.Authorization==="Bearer one"&&c.init.redirect==="error"&&c.init.credentials==="omit"&&c.init.cache==="no-store"&&c.url.includes(scope.board)));
assert.equal(readCalls[0].secret,"one");assert.throws(()=>mount.pdfUrl("sheet",3),/unavailable/);assert.throws(()=>mount.pdfUrl("hidden",2),/unavailable/);
await mount.prepare("two",signal());assert.ok([blue,red,photo].every(u=>revoked.includes(u)));assert.notEqual(mount.pdfUrl("sheet",2),blue);
assert.ok(calls.slice(2).every(c=>c.init.headers.Authorization==="Bearer two"));mount.revoke();mount.revoke();assert.throws(()=>mount.rasterUrl("photo"),/unavailable/);
const before=calls.length;refresh=async()=>({...grant,assets:[{...sheet,sha256:"b".repeat(64)},hidden,image]});
await assert.rejects(make().prepare("changed",signal()),/grant_changed/);assert.equal(calls.length,before);
refresh=async()=>grant;
for(const [r,error] of [[()=>new Response(null,{status:403}),/pdf_http_403/],
  [()=>response(pdf,"text/html"),/pdf_mime/],[()=>response(pdf.slice(1),"application/pdf"),/pdf_size/],
  [()=>response(new Uint8Array(pdf.length),"application/pdf"),/pdf_digest/]]){
  reply=url=>url.endsWith("/photo")?response(png,"image/png"):r();const n=created.length,prior=opened,m=make();
  await assert.rejects(m.prepare("token",signal()),error);assert.equal(opened,prior);assert.equal(created.length,n+1);assert.equal(revoked.at(-1),created.at(-1).url);assert.throws(()=>m.rasterUrl("photo"),/unavailable/);
}
reply=url=>url.endsWith("/photo")?response(png,"image/png"):response(pdf,"application/pdf");
count=2;await assert.rejects(make().prepare("token",signal()),/page_count/);count=3;
wrongView=true;await assert.rejects(make().prepare("token",signal()),/viewport_mismatch/);wrongView=false;
// Cancel a late grant before touching its data or making an asset GET.
let releaseGrant;refresh=()=>new Promise(r=>releaseGrant=r);const late=make(),n=calls.length,pending=late.prepare("old",signal());
late.revoke();await assert.rejects(pending,/cancelled/);releaseGrant(grant);assert.equal(calls.length,n);
refresh=async()=>grant;
// Cancel while the authenticated body stream is incomplete. An ignored
// transport abort must not let late bytes enter the PDF parser.
let streamController,bodyCancelled=0;
reply=url=>url.endsWith("/photo")?response(png,"image/png"):new Response(new ReadableStream({
  start(controller){streamController=controller;controller.enqueue(pdf.slice(0,5))},cancel(){bodyCancelled++}
}),{headers:{"content-type":"application/pdf"}});
const streamMount=make(),streamPending=streamMount.prepare("stream",signal()),priorOpen=opened;
for(let i=0;i<100&&!streamController;i++)await new Promise(r=>setTimeout(r,1));assert.ok(streamController);
streamMount.revoke();await assert.rejects(streamPending,/cancelled/);assert.equal(bodyCancelled,1);assert.equal(opened,priorOpen);
assert.throws(()=>streamMount.pdfUrl("sheet",1),/unavailable/);
reply=url=>url.endsWith("/photo")?response(png,"image/png"):response(pdf,"application/pdf");
// Cancel an active native render, then reconnect with the same scope.
holdRender=true;const race=make(),running=race.prepare("old",signal());
for(let i=0;i<100&&!releaseRender;i++)await new Promise(r=>setTimeout(r,1));assert.equal(typeof releaseRender,"function");
const oldRelease=releaseRender,oldCreated=created.length;race.revoke();await assert.rejects(running,/cancelled/);
assert.equal(cancelled,1);holdRender=false;await race.prepare("new",signal());const newUrl=race.pdfUrl("sheet",2);oldRelease();await Promise.resolve();
assert.equal(race.pdfUrl("sheet",2),newUrl);assert.equal(created.length,oldCreated+3);race.revoke();assert.ok(revoked.includes(newUrl));
// Actual raster header costs reserve the combined ceiling before any PDF GET.
const large=png.slice();const h=new DataView(large.buffer);h.setUint32(16,4000);h.setUint32(20,4000);
const a=entry("a","image/png",large),b=entry("b","image/png",large),largeGrant={...binding,assets:[sheet,hidden,a,b],pdfEvidence:grant.pdfEvidence};
const largeDoc={items:[...doc.items.filter(i=>i.kind!=="image"),...['a','b'].map(assetId=>({...doc.items.at(-1),assetId}))]};
refresh=async()=>largeGrant;reply=()=>response(large,"image/png");decode=async()=>({width:4000,height:4000,close(){}});const prior=calls.length;
await assert.rejects(make(largeGrant,scope,largeDoc).prepare("budget",signal()),/pixel_capacity/);assert.equal(calls.length,prior+2);
assert.ok(created.every(({url})=>revoked.includes(url)));assert.equal(opened,destroyed);assert.ok(canvasCount>0);
console.log("Pilot mixed attachment resources: exact grants, shared budget, authenticated bytes, page identity and generation cleanup PASS");


// Actual active connection adapter, with the existing injected resource
// backend and fetch fixture. A fresh authenticated envelope is mandatory.
const load=name=>{
  const exports={};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/"+name+".ts",import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {...globals,exports,require:name=>modules[name]});
  modules["./"+name]=exports;
};
load("controlledWriterEntry");load("inkPilotPreviewSlotResources");
modules["./pdfPagination"]={openPilotPdfPreview:backend};
load("inkPilotPdfConnection");
const {createPilotPdfConnection}=modules["./inkPilotPdfConnection"];
const activeConfig={...scope,legacyDocument:doc,pdfAttachmentGrant:grant,importedInkIds:[],canWrite:true};
const envelope={protocol:1,board:scope.board,account:scope.author,admission:{state:"pilot",epoch:scope.pilotEpoch,version:scope.legacyVersion},
  canWrite:true,canObserve:false,source:{epoch:scope.pilotEpoch,version:scope.legacyVersion,sourceDigest:scope.sourceDigest,
    document:doc,importedInkIds:[]},attachmentGrant:grant};
let activeEnvelope=envelope,scans=0,assigns=0;
function node(attrs){
  return {localName:"img",namespaceURI:"http://www.w3.org/1999/xhtml",getAttribute:key=>attrs[key]??null,
    setAttribute(key,value){assigns++;attrs[key]=value},removeAttribute(key){delete attrs[key]}};
}
const nodes=[node({"data-pilot-raster-id":"photo"}),node({"data-pilot-pdf-id":"sheet","data-pilot-pdf-page":"2"})];
const root={style:{},querySelectorAll(){scans++;return nodes}};
decode=async()=>({width:3,height:2,close(){}});
reply=(url,init)=>{
  if(url.includes("/test/pdf-active?")){
    const query=new URL(url);
    assert.equal(query.searchParams.get("epoch"),String(scope.pilotEpoch));
    assert.equal(query.searchParams.get("version"),String(scope.legacyVersion));
    assert.equal(query.searchParams.get("digest"),scope.sourceDigest);
    return new Response(JSON.stringify(activeEnvelope),{headers:{"content-type":"application/json"}});
  }
  return url.endsWith("/photo")?response(png,"image/png"):response(pdf,"application/pdf");
};
const active=createPilotPdfConnection(activeConfig,root,"localhost");
await active.prepare("active-secret",signal());active.reveal();
assert.equal(root.style.visibility,"visible");
const firstActive=nodes.map(n=>n.getAttribute("src")),beforeScan=scans,beforeAssign=assigns;
active.reveal();assert.equal(scans,beforeScan);assert.equal(assigns,beforeAssign);
active.revoke();assert.ok(firstActive.every(u=>revoked.includes(u)));
assert.ok(nodes.every(n=>n.getAttribute("src")===null));assert.equal(root.style.visibility,"hidden");
for(const invalid of [{...envelope,account:scope.board},{...envelope,canWrite:false,canObserve:true},
  {...envelope,admission:{...envelope.admission,epoch:scope.pilotEpoch+1}},
  {...envelope,source:{...envelope.source,document:{items:[]}}},
  {...envelope,source:{...envelope.source,importedInkIds:["wrong"]}}]){
  activeEnvelope=invalid;const count=calls.length;
  await assert.rejects(active.prepare("denied",signal()),/pilot_pdf_connection_denied/);
  assert.equal(calls.length,count+1);assert.equal(root.style.visibility,"hidden");
}
activeEnvelope={...envelope,canWrite:false,canObserve:true};
const viewer=createPilotPdfConnection({...activeConfig,canWrite:false},root,"localhost");
await viewer.prepare("observer",signal());viewer.reveal();viewer.revoke();
activeEnvelope=envelope;
await assert.rejects(viewer.prepare("promoted",signal()),/pilot_pdf_connection_denied/);
assert.ok(created.every(({url})=>revoked.includes(url)));
console.log("Pilot active PDF connection: exact scope and role, fresh HTTP, no repeated slot scan, revocation PASS");

const appOrigin="https://lektrus.test";
const realConfig={...activeConfig,applicationOrigin:appOrigin,
  url:modules["./controlledWriterEntry"].applicationSocketUrl(appOrigin,scope.board)};
activeEnvelope=envelope;
reply=(url,init)=>{
  assert.ok(url.startsWith(appOrigin+"/api/v1/boards/"+scope.board+"/"),url);
  if(url.endsWith("/ink-vnext/entry"))return new Response(JSON.stringify(activeEnvelope));
  return url.endsWith("/photo")?response(png,"image/png"):response(pdf,"application/pdf");
};
const application=createPilotPdfConnection(realConfig,root,"lektrus.test");
await application.prepare("application-secret",signal());application.reveal();
assert.equal(root.style.visibility,"visible");
application.revoke();assert.ok(created.every(({url})=>revoked.includes(url)));
