import {readArchivedInkSource} from "./archived-ink-source.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const modules={};
for(const name of ["inkPilotPdfPolicy","inkPilotPdfPreview"]){
  const exports={};new Function("exports","require",ts.transpileModule(readArchivedInkSource(name),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports,name=>modules[name]);
  modules["./"+name]=exports;
}
const {planPilotPdfSource:plan,pilotPdfViewport:view}=modules["./inkPilotPdfPolicy"];
const {createPilotPdfBudget:budget,renderPilotPdfPages:render}=modules["./inkPilotPdfPreview"];
const item={kind:"pdf",assetId:"sheet",mime:"application/pdf",name:"sheet.pdf",text:"",x:0,y:0,width:100,height:200,pdfPage:2};
const p=plan({items:[item,{...item,hidden:true},{...item,pdfPage:3,hidden:true},{...item,pdfPage:undefined}]});
assert.deepEqual([...p.get("sheet").pages],[2,3,1]);assert.deepEqual([...p.get("sheet").visible],[2,1]);
for(const patch of [{pdfPage:2.5},{pdfPage:257},{pdfPage:0},{pdfPage:true},{width:0},{rotation:36001},{x:1e7},{mime:"image/png"},{imageCrop:{}},{assetId:"../file"}])
  assert.throws(()=>plan({items:[{...item,...patch,hidden:true}]}),/pilot_pdf_/);
assert.throws(()=>plan({items:Array.from({length:33},(_,i)=>({...item,pdfPage:i+1}))}),/capacity/);
assert.throws(()=>plan({items:Array.from({length:9},(_,i)=>({...item,assetId:"x"+i}))}),/capacity/);
assert.ok(view(2000,3000,16_000_000).pixels<=1_500_000);assert.throws(()=>view(1,14400,1),/capacity/);
const bytes=new TextEncoder().encode("%PDF-1.7\n");
function fixture({count=3,hold=false,holdOpen=false}={}){
  const calls=[],canvases=[];let destroyed=0,cancelled=0,release,releaseOpen;
  const pdf={numPages:count,async getPage(n){calls.push(n);return {viewport:()=>({width:100,height:200}),render:()=>({
    promise:hold?new Promise(r=>release=r):Promise.resolve(),cancel(){cancelled++}})}}};
  const open=()=>({promise:holdOpen?new Promise(r=>releaseOpen=()=>r(pdf)):Promise.resolve(pdf),async destroy(){destroyed++}});
  const canvas=()=>{const c={width:0,height:0,toBlob(fn){fn(new Blob(["png"],{type:"image/png"}))}};canvases.push(c);return c};
  return {open,canvas,calls,canvases,get destroyed(){return destroyed},get cancelled(){return cancelled},get release(){return release},get releaseOpen(){return releaseOpen}};
}
const run=(f,pages,b=budget(),signal=new AbortController().signal,ms=30000)=>render(bytes,pages,signal,f.open,b,f.canvas,ms);
let f=fixture(),b=budget();const result=await run(f,[2,2,1],b);
assert.deepEqual([...result.keys()],[2,1]);assert.deepEqual(f.calls,[2,1]);assert.equal(f.destroyed,1);assert.ok(f.canvases.every(c=>c.width===0&&c.height===0));
assert.equal(b.pixels,16_000_000-2*300*600);assert.equal(b.bytes,32*1024*1024-6);
assert.equal(b.inputBytes,32*1024*1024-bytes.length);assert.equal(b.files,7);assert.equal(b.pages,30);
for(const limited of [{inputBytes:1},{files:0},{pages:0}]){f=fixture();await assert.rejects(run(f,[1],{...budget(),...limited}),/capacity/);assert.equal(f.destroyed,0)}
assert.throws(()=>view(100,200,100),/pixel_capacity/);
for(const [count,pages] of [[257,[1]],[1,[2]]]){f=fixture({count});await assert.rejects(run(f,pages),/page_count/);assert.deepEqual(f.calls,[]);assert.equal(f.destroyed,1)}
f=fixture();await assert.rejects(run(f,[1],{...budget(),pixels:0,bytes:1}),/viewport/);assert.equal(f.destroyed,1);
f=fixture();await assert.rejects(run(f,[1],{...budget(),pixels:1000000,bytes:1}),/output_capacity/);assert.equal(f.canvases[0].width,0);
let c=new AbortController();f=fixture({hold:true});let pending=run(f,[1,2],budget(),c.signal);
while(!f.release)await Promise.resolve();c.abort();await assert.rejects(pending,/cancelled/);f.release();assert.equal(f.cancelled,1);assert.equal(f.destroyed,1);assert.deepEqual(f.calls,[1]);assert.equal(f.canvases[0].width,0);
f=fixture({holdOpen:true});await assert.rejects(run(f,[1],budget(),new AbortController().signal,10),/cancelled/);f.releaseOpen();assert.equal(f.destroyed,1);assert.deepEqual(f.calls,[]);
c=new AbortController();c.abort();f=fixture();await assert.rejects(run(f,[1],budget(),c.signal),/cancelled/);assert.deepEqual(f.calls,[]);
console.log("Pilot PDF preview: raw source, hidden limits, exact page, bounded canvas, output budget and cancellation PASS");
