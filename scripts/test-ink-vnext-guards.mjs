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
const {createInkGuardProjection}=load("inkVNextGuards");
const plain=v=>JSON.parse(JSON.stringify(v));
const page=(revision,head,locked_ids=[],next_after=null,status="page",request_id="guard-1")=>
  ({type:"guard_page",request_id,revision,head,locked_ids,next_after,status});
const ids=Array.from({length:256},(_,i)=>"ink-"+String(i).padStart(3,"0"));
{
  const g=createInkGuardProjection();
  assert.deepEqual(plain(g.begin()),{revision:null,after:null});
  assert.deepEqual(plain(g.receive(page(4,5,ids,ids.at(-1)))),{kind:"next",query:{revision:4,after:ids.at(-1)}});
  assert.equal(g.advance(99),false);assert.equal(g.status().ready,false);assert.equal(g.isLocked(ids[0]),false);
  assert.deepEqual(plain(g.receive(page(4,8,["last"]))),{kind:"wait"});
  assert.equal(g.advance(7),false);assert.equal(g.status().count,0);
  assert.equal(g.advance(8),true);assert.equal(g.status().ready,true);assert.equal(g.status().count,257);
  assert.equal(g.isLocked("last"),true);assert.equal(g.isLocked(ids[0]),true);
  assert.deepEqual(plain(g.begin()),{revision:4,after:null});
  g.receive(page(4,9,[],null,"unchanged"));assert.equal(g.advance(8),false);assert.equal(g.advance(9),true);
  assert.equal(g.status().count,257);assert.equal(g.status().head,9);
  g.begin();g.receive(page(5,10,ids,ids.at(-1)));assert.equal(g.status().ready,false);
  assert.equal(g.isLocked("last"),true,"old complete view, never partial replacement");
  assert.deepEqual(plain(g.receive(page(6,11,[],null,"restart"))),{kind:"restart"});
  assert.equal(g.status().pending,false);assert.equal(g.status().ready,false);
  assert.deepEqual(plain(g.begin()),{revision:null,after:null});
  g.receive(page(6,12,["new"]));assert.equal(g.advance(12),true);
  assert.equal(g.isLocked("last"),false);assert.equal(g.isLocked("new"),true);
  g.reset();assert.equal(g.status().ready,false);assert.equal(g.status().count,0);assert.equal(g.isLocked("new"),false);
  assert.deepEqual(plain(g.begin()),{revision:null,after:null});
  g.receive(page(6,12));assert.equal(g.advance(12),true);assert.equal(g.status().count,0);
}
for(const bad of [page(-1,0),page(1,2.1),page(1,0,["bad\n"]),page(1,0,["same","same"]),
  page(1,0,["a"],"a"),page(1,0,ids,"other"),page(1,0,ids.concat("extra")),
  page(1,0,[],null,"restart"),page(1,0,[],null,"unchanged"),{...page(1,0),extra:1}]){
  const g=createInkGuardProjection();g.begin();assert.throws(()=>g.receive(bad));assert.equal(g.status().count,0);
}
for(const bad of [page(4,3,["new"]),page(5,5,["new"]),page(4,5,[ids[0]]),page(4,5)]){
  const g=createInkGuardProjection();g.begin();g.receive(page(4,4,ids,ids.at(-1)));assert.throws(()=>g.receive(bad));
  assert.equal(g.status().ready,false);assert.equal(g.status().count,0);
}
{
  const g=createInkGuardProjection();g.begin();g.receive(page(4,4,ids,ids.at(-1)));g.receive(page(5,5,[],null,"restart"));
  g.begin();assert.throws(()=>g.receive(page(4,5)),/regressed/);
}
{
  const g=createInkGuardProjection();g.begin();
  for(let i=0;i<39;i++){
    const keys=Array.from({length:256},(_,j)=>"key-"+(i*256+j));g.receive(page(1,0,keys,keys.at(-1)));
  }
  assert.throws(()=>g.receive(page(1,0,Array.from({length:17},(_,j)=>"end-"+j))),/capacity/);
  assert.equal(g.status().count,0);
  g.receive(page(1,0,Array.from({length:16},(_,j)=>"end-"+j)));assert.equal(g.advance(0),true);assert.equal(g.status().count,10000);
}
console.log("Guard projection: atomic pages, head barrier, revision restart, malformed frames, exact capacity and reset passed");

const {createInkGuardSync}=load("inkVNextGuards");
function harness(refreshMs=1000){
  const sent=[],timers=new Map(),failures=[];let serial=0,sequence=0,sendable=true,changes=0;
  const sync=createInkGuardSync({send:f=>sent.push(plain(f)),canSend:()=>sendable,sequence:()=>sequence,
    schedule:(fn,ms)=>{timers.set(++serial,{fn,ms});return serial},cancel:id=>timers.delete(id),
    refreshMs,onFailure:r=>failures.push(r),onChange:()=>changes++});
  const fire=ms=>{const entries=[...timers].filter(([,v])=>v.ms===ms);assert.equal(entries.length,1);
    const [id,t]=entries[0];timers.delete(id);t.fn()};
  const reply=(rev,head,locked=[],after=null,status="page")=>sync.receive(page(rev,head,locked,after,status,sent.at(-1).request_id));
  return {sync,sent,timers,failures,fire,reply,advance(n){sequence=n;sync.geometryAdvanced()},
    sendable(v){sendable=v},changes:()=>changes};
}
{
  const h=harness();h.sync.caughtUp();assert.equal(h.sent.length,1);assert.equal(h.sent[0].revision,null);
  for(let i=0;i<1000;i++)h.advance(i);
  assert.equal(h.sent.length,1,"geometry does not initiate a request per update");
  h.reply(3,1000,ids,ids.at(-1));assert.equal(h.sent.length,2);assert.equal(h.sent[1].revision,3);
  h.reply(3,1001,["tail"]);assert.equal(h.sync.status().ready,false);assert.equal(h.sent.length,2);
  h.advance(1001);assert.equal(h.sync.status().ready,true);assert.equal(h.sync.isLocked("tail"),true);
  assert.equal(h.timers.size,1);h.fire(1000);assert.equal(h.sent.length,3);assert.equal(h.sent[2].revision,3);
  h.reply(3,1001,[],null,"unchanged");assert.equal(h.sync.status().count,257);assert.equal(h.timers.size,1);
  h.fire(1000);h.reply(4,1001,ids,ids.at(-1));h.reply(5,1001,[],null,"restart");
  assert.equal(h.sync.status().ready,false);const n=h.sent.length;
  h.advance(1002);assert.equal(h.sent.length,n);h.fire(1000);assert.equal(h.sent.at(-1).revision,null);
  h.reply(5,1002,[]);assert.equal(h.sync.status().ready,true);assert.equal(h.sync.status().count,0);
  h.sync.reset();assert.equal(h.timers.size,0);assert.equal(h.sync.status().ready,false);
}
{
  const h=harness();h.sendable(false);h.sync.caughtUp();assert.equal(h.sent.length,0);
  h.fire(100);assert.equal(h.sent.length,0);h.sendable(true);h.fire(100);assert.equal(h.sent.length,1);
  // New geometry snapshot invalidates an outstanding metadata request. Do
  // not send a second request until the old correlation has been consumed.
  const old=h.sent[0].request_id;h.sync.suspend();h.sync.caughtUp();assert.equal(h.sent.length,1);
  h.reply(1,0,["old"]);assert.equal(h.sent.length,2);assert.notEqual(h.sent[1].request_id,old);
  assert.equal(h.sync.status().ready,false);assert.equal(h.sync.isLocked("old"),false);
  assert.throws(()=>h.sync.receive(page(1,0,[],null,"page",old)),/unexpected_guard_response/);
  h.reply(1,1,["new"]);assert.equal(h.sync.status().ready,false);
  h.fire(15000);assert.deepEqual(h.failures,["guard_refresh_timeout"]);
  h.sync.reset();assert.equal(h.timers.size,0);h.sync.caughtUp();assert.equal(h.sent.at(-1).revision,null);
  h.reply(2,0,[]);assert.equal(h.sync.status().ready,true);h.sync.reset();
}
for(const v of [0,499,60001,NaN])assert.throws(()=>harness(v),/invalid_guard_refresh_interval/);
console.log("Guard refresh: one flight, bounded interval/backpressure/deadline, resnapshot, reset and no per-point query passed");
