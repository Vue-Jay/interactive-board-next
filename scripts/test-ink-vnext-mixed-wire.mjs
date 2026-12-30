import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../tests/fixtures/archive-vnext/inkVNextMixedWire.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
const {createInkMixedOrderSync,decodeMixedOrderFrame}=exports;
let sequence=0,nonce=0,canSend=true;
const sent=[],frames=[],failures=[],timers=new Map();
const sync=createInkMixedOrderSync({sequence:()=>sequence,canSend:()=>canSend,send:frame=>sent.push(frame),
  onFrame:frame=>frames.push(frame),onFailure:reason=>failures.push(reason),
  schedule:(fn,ms)=>{timers.set(++nonce,{fn,ms});return nonce},cancel:id=>timers.delete(id)});
const query=()=>sent.at(-1),order=(head,revision=1)=>({inkSequence:head,revision,legacyVersion:1,entries:[{id:"note",layer:"legacy"}]});
const reply=(q,head,revision=1)=>sync.receive({type:"mixed_order",request_id:q.request_id,status:"ready",order:order(head,revision)});
sync.request();assert.equal(sent.length,0);sync.caughtUp();assert.equal(sent.length,1);
const first=query();reply(first,3);assert.equal(frames.length,0,"future order staged");
sequence=1;sync.geometryAdvanced(false);assert.equal(frames.length,0);
sequence=3;sync.geometryAdvanced(true);assert.equal(frames.at(-1).inkSequence,3);
const second=query();assert.notEqual(first.request_id,second.request_id);
sequence=4;sync.geometryAdvanced(true);sequence=5;sync.geometryAdvanced(false);
reply(second,3);assert.equal(frames.filter(Boolean).length,1,"old membership response ignored");
const third=query();assert.notEqual(third.request_id,second.request_id);
reply(third,4);assert.equal(frames.at(-1).inkSequence,4,"lagging geometry-only head accepted");
const before=sent.length;for(let i=0;i<100;i++){sequence++;sync.geometryAdvanced(false)}
assert.equal(sent.length,before,"no point requests");
sync.request();const old=query();sync.request();assert.equal(query(),old);
sync.suspend();assert.equal(frames.at(-1),null);sequence+=10;sync.caughtUp();assert.equal(query(),old,"old in-flight correlation retained through resnapshot");
reply(old,sequence);const fresh=query();assert.notEqual(fresh.request_id,old.request_id);assert.equal(frames.at(-1),null);
reply(fresh,sequence,2);assert.equal(frames.at(-1).revision,2);
sync.request();const explicit=query();sync.request();reply(explicit,sequence,2);assert.notEqual(query(),explicit,"explicit refresh preserved");
const unavailable=()=>sync.receive({type:"mixed_order",request_id:query().request_id,status:"unavailable",order:null});
const fire=ms=>{
  const task=[...timers].find(([,v])=>v.ms===ms);assert.ok(task,"timer "+ms);
  timers.delete(task[0]);task[1].fn();
};
unavailable();assert.equal(frames.at(-1),null);
let sentBefore=sent.length;
for(let i=0;i<100;i++){sequence++;sync.geometryAdvanced(false)}
assert.equal(sent.length,sentBefore,"point traffic cannot bypass unavailable backoff");
fire(250);assert.equal(sent.length,sentBefore+1);reply(query(),sequence,2);
assert.equal(frames.at(-1).revision,2,"quiet board recovers without membership change");
sync.request();unavailable();
for(const delay of [250,500,1000]){
  sentBefore=sent.length;
  sync.geometryAdvanced(true);assert.equal(sent.length,sentBefore,"membership must respect backoff");
  fire(delay);assert.equal(sent.length,sentBefore+1);unavailable();
}
assert.equal(timers.size,0,"permanent unavailable stops automatic retries");
assert.equal(frames.at(-1),null,"exhaustion stays closed");
sentBefore=sent.length;sync.geometryAdvanced(false);assert.equal(sent.length,sentBefore);
sync.request();unavailable();sync.suspend();assert.equal(timers.size,0,"suspension cancels unavailable retry");
sync.caughtUp();reply(query(),sequence,2);
sync.request();unavailable();sync.reset();assert.equal(timers.size,0,"reset cancels unavailable retry");
sync.caughtUp();reply(query(),sequence,2);
canSend=false;sync.request();const waiting=[...timers].find(([,v])=>v.ms===50);assert.ok(waiting);canSend=true;
timers.delete(waiting[0]);waiting[1].fn();const delayed=query();assert.equal(delayed.type,"mixed_order");reply(delayed,sequence);
assert.throws(()=>sync.receive({type:"mixed_order",request_id:delayed.request_id,status:"ready",order:order(sequence)}),/response_mismatch/);
const decoded=decodeMixedOrderFrame(order(1));assert.ok(Object.isFrozen(decoded)&&Object.isFrozen(decoded.entries)&&Object.isFrozen(decoded.entries[0]));
for(const bad of [{...order(1),revision:0},{...order(1),inkSequence:1.5},{...order(1),legacyVersion:0},
  {...order(1),entries:[{id:"note",layer:"ink"},{id:"note",layer:"legacy"}]},
  {...order(1),entries:[{id:"bad/id",layer:"ink"}]},{...order(1),entries:[{id:"p",layer:"invalid"}]},
  {...order(1),entries:new Array(10001).fill({id:"p",layer:"ink"})}])assert.throws(()=>decodeMixedOrderFrame(bad),/mixed_wire_/);
sync.request();const deadline=[...timers].find(([,v])=>v.ms===15000);assert.ok(deadline);timers.delete(deadline[0]);deadline[1].fn();
assert.equal(failures.at(-1),"mixed_order_timeout");sync.reset();assert.equal(timers.size,0);assert.equal(frames.at(-1),null);
console.log("Mixed wire: order staging, stale membership rejection, snapshot correlation, explicit refresh, backpressure, bounds, timeout verified");

// A committed begin extends exactly one accepted revision per transaction.
// Old servers, gaps, non-draw operations and mismatched versions must pull.
for(const reason of ["old","gap","version","cut","declined"]){
  let head=1;
  const requests=[],accepted=[];
  const stream=createInkMixedOrderSync({sequence:()=>head,canSend:()=>true,send:p=>requests.push(p),
    schedule:()=>1,cancel:()=>{},onFailure:assert.fail,onFrame:f=>{
      if(reason==="declined"&&head===6)return false;
      accepted.push(f);return true;
    }});
  stream.caughtUp();
  stream.receive({type:"mixed_order",request_id:requests[0].request_id,status:"ready",order:order(1)});
  const begin=(stroke_id,orderTail)=>({effect:{type:"begin",stroke_id,orderTail}});
  head=5;
  stream.geometryAdvanced(true,{type:"operations",through:head,batches:[
    [begin("a",[2,1]),begin("b",[2,1])],[{effect:{type:"append"}},begin("c",[3,1])]]});
  assert.equal(requests.length,1);
  assert.equal(accepted.at(-1).revision,3);
  assert.equal(accepted.at(-1).entries.map(e=>e.id).join(","),"note,a,b,c");
  head=6;
  stream.geometryAdvanced(true,{type:"operations",through:head,batches:[[
    reason==="cut"?{effect:{type:"replace_fragments"}}:
    begin("d",reason==="old"?undefined:reason==="gap"?[5,1]:reason==="version"?[4,2]:[4,1])]]});
  assert.equal(requests.length,2,reason);
  assert.equal(accepted.at(-1).revision,3);
}

// A partial and a whole cut can share a transaction. Preserve the source
// position and fetch a full order if a later cut has no valid proof.
{
  let head=1;
  const requests=[],frames=[];
  const stream=createInkMixedOrderSync({sequence:()=>head,canSend:()=>true,send:p=>requests.push(p),
    schedule:()=>1,cancel:()=>{},onFailure:assert.fail,onFrame:f=>{frames.push(f);return true}});
  stream.caughtUp();
  stream.receive({type:"mixed_order",request_id:requests[0].request_id,status:"ready",
    order:{...order(1),entries:[{id:"p",layer:"ink"},...order(1).entries,{id:"s",layer:"ink"}]}});
  const cut=(stroke_id,ids,version)=>({effect:{type:"replace_fragments",stroke_id,
    children:ids.map(id=>({id})),orderReplace:[version,1]}});
  head=3;
  stream.geometryAdvanced(true,{type:"operations",through:head,batches:[[cut("p",["a","b"],2),cut("s",[],2)]]});
  assert.equal(requests.length,1);
  assert.equal(frames.at(-1).entries.map(e=>e.id).join(","),"a,b,note");
  head=6;
  stream.geometryAdvanced(true,{type:"operations",through:head,batches:[[cut("b",["c","d"],3),
    cut("c",["e","f"],3),cut("d",[],3)]]});
  assert.equal(requests.length,1);
  assert.equal(frames.at(-1).entries.map(e=>e.id).join(","),"a,e,f,note");
  head=7;
  stream.geometryAdvanced(true,{type:"operations",through:head,batches:[[cut("e",["d"],5)]]});
  assert.equal(requests.length,2);
  assert.equal(frames.at(-1).revision,3);
}
