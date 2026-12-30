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
    {exports,require:path=>load(path.slice(2)),TextEncoder,AbortController});
  return exports;
}
const {createInkTransport}=load("inkVNextTransport"),{makeInkBatch}=load("inkVNextOutbox");
const queue=[],sockets=[],timers=new Map();
let key=0,timer=0,removed=0;
const outbox={
  async enqueue(ops){const b={...makeInkBatch("test","req"+(++key),ops),key};queue.push(b);return b},
  async first(){return queue[0]},
  async peek(limit){return queue.slice(0,limit)},
  async remove(b){assert.equal(b,queue[0]);queue.shift();removed++}
};
class FakeSocket{
  readyState=0;bufferedAmount=0;sent=[];
  constructor(){sockets.push(this)}
  send(raw){this.sent.push(raw)}
  close(){this.readyState=3}
  open(){this.readyState=1;this.onopen?.()}
  message(frame){this.onmessage?.({data:JSON.stringify(frame)})}
  disconnect(){this.onclose?.({code:1006})}
}
const h=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
const tick=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
const ready=ws=>ws.message({type:"ready",protocol:"lektrus-ink-v1"});
const caught=(ws,n)=>ws.message({type:"caught_up",sequence:n});
const snapshot=(ws,n)=>{ws.message({type:"snapshot_begin",sequence:n,stroke_count:0});ws.message({type:"snapshot_end",sequence:n})};
const op={type:"begin",op_id:"op1",stroke_id:"a",generation:1,kind:"pen",color:"#123456",weight:3,points:[[0,0]]};
const batch=await h.enqueue([op]);
op.points[0][0]=999; // persisted bytes cannot change with the caller
assert.equal(JSON.parse(batch.wire).operations[0].points[0][0],0);
h.start();await tick();let ws=sockets[0];ws.open();ready(ws);await tick();
assert.equal(ws.sent.length,1,"do not submit before initial catch-up");
snapshot(ws,0);await tick();assert.equal(ws.sent.length,1);
caught(ws,0);await tick();assert.equal(ws.sent[1],batch.wire);
ws.disconnect();await tick();
assert.equal(queue.length,1);assert.equal(removed,0);
const retry=[...timers].find(([,v])=>v.ms===250);assert.ok(retry);
timers.delete(retry[0]);retry[1].fn();await tick();ws=sockets[1];ws.open();
assert.equal(JSON.parse(ws.sent[0]).after,0);
ready(ws);caught(ws,0);await tick();assert.equal(ws.sent[1],batch.wire);
ws.message({type:"ack",request_id:batch.requestId,receipts:[{op_id:"op1",sequence:1,duplicate:true}]});
await tick();assert.equal(queue.length,1,"ACK alone does not retire before visible prefix");
ws.message({type:"operations",head:1,through:1,batches:[[{sequence:1,effect:{...JSON.parse(batch.wire).operations[0],author:"teacher",own_op_id:"op1"}}]]});
await tick();assert.equal(queue.length,0);assert.equal(removed,1);
assert.ok(h.store.get("a"));
const second=await h.enqueue([{type:"finish",op_id:"op2",stroke_id:"a",generation:1,offset:1}]);await tick();
ws.message({type:"rejected",request_id:second.requestId,reason:"forbidden"});await tick();
assert.equal(h.getState(),"blocked");assert.equal(queue.length,1);assert.equal(removed,1);
h.close();assert.equal(h.getState(),"closed");
// A restarted transport must read the persisted FIFO, not depend on prior
// in-memory ACK or connection state. A malformed receipt never retires it.
const restarted=createInkTransport({url:"wss://example.test/ink",token:async()=>"new-token",outbox,socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
restarted.start();await tick();const fresh=sockets.at(-1);fresh.open();ready(fresh);
assert.equal(JSON.parse(fresh.sent[0]).after,null);
fresh.message({type:"snapshot_begin",sequence:1,stroke_count:1});
fresh.message({type:"snapshot_part",sequence:1,records:[{id:"a",offset:0,points:[[0,0]],
  stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:1,finished:false,translation:[0,0],rotation:0}}]});
fresh.message({type:"snapshot_end",sequence:1});caught(fresh,1);await tick();
assert.equal(fresh.sent[1],second.wire);
fresh.message({type:"operations",head:2,through:2,batches:[[{sequence:2,effect:{
  type:"finish",stroke_id:"a",generation:1,offset:1,own_op_id:"op2"}}]]});
await tick();assert.equal(queue.length,1,"echo alone is not a durable receipt");
fresh.message({type:"ack",request_id:second.requestId,receipts:[{op_id:"wrong-id",sequence:2,duplicate:false}]});
await tick();assert.equal(queue.length,1);assert.equal(restarted.getState(),"offline");
restarted.close();
assert.throws(()=>makeInkBatch("s","r",[op,op]),/invalid_operation_id/);
console.log("Ink vNext transport: catch-up gate, immutable retry, ACK/projection retirement, rejection preservation verified");

/* Four outstanding FIFO batches, no ACK wait between sends. */
queue.length=0;timers.clear();
const pipe=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
const planned=[];
for(let i=0;i<6;i++)planned.push(await pipe.enqueue([{type:"begin",op_id:"p"+i,stroke_id:"p"+i,generation:1,kind:"pen",color:"#123456",weight:3,points:[[i,0]]}]));
pipe.start();await tick();
let ps=sockets.at(-1);ps.open();ready(ps);snapshot(ps,0);caught(ps,0);await tick();
assert.equal(pipe.getInFlightCount(),4);
assert.deepEqual(ps.sent.slice(1),planned.slice(0,4).map(b=>b.wire));
const ack=(ws,b,n)=>ws.message({type:"ack",request_id:b.requestId,receipts:[{op_id:JSON.parse(b.wire).operations[0].op_id,sequence:n,duplicate:false}]});
ack(ps,planned[0],1);ack(ps,planned[1],2);await tick();
assert.equal(queue.length,6,"ACK without applied projection retains prefix");
const apply=(ws,start,batches)=>ws.message({type:"operations",head:start+batches.length-1,through:start+batches.length-1,batches:batches.map((b,i)=>[{sequence:start+i,effect:{...JSON.parse(b.wire).operations[0],author:"teacher"}}])});
apply(ps,1,planned.slice(0,2));await tick();
assert.deepEqual(queue,planned.slice(2));
assert.deepEqual(ps.sent.slice(1),planned.map(b=>b.wire));
assert.equal(pipe.getInFlightCount(),4);
ps.disconnect();await tick();
const again=[...timers].find(([,v])=>v.ms===250);assert.ok(again);
timers.delete(again[0]);again[1].fn();await tick();
ps=sockets.at(-1);ps.open();ready(ps);caught(ps,2);await tick();
assert.deepEqual(ps.sent.slice(1),planned.slice(2).map(b=>b.wire));
ps.message({type:"rejected",request_id:planned[2].requestId,reason:"forbidden"});await tick();
assert.equal(pipe.getState(),"blocked");
assert.deepEqual(queue,planned.slice(2),"rejected prefix and dependent suffix retained");
pipe.close();
console.log("Ink vNext bounded pipeline: four in flight, ordered retirement, exact replay and rejection barrier verified");


// A later receipt cannot fill a missing head, even with full snapshot coverage.
// Exercise the actual transport with an injected socket and in-memory FIFO.
for(const reordered of [true,false]){
  queue.length=0;timers.clear();
  const retired=[];
  const transport=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",
    outbox:{...outbox,async remove(b,n){retired.push([b.requestId,n]);await outbox.remove(b)}},
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},
    cancel:id=>timers.delete(id)});
  const head=await transport.enqueue([{...op,op_id:"first"}]);
  const tail=await transport.enqueue([{...op,op_id:"second"}]);
  transport.start();await tick();
  const s=sockets.at(-1);s.open();ready(s);snapshot(s,9);caught(s,9);await tick();
  if(!reordered){ack(s,head,1);await tick()}
  ack(s,reordered?tail:head,2);await tick();
  assert.equal(transport.getState(),"offline");
  assert.deepEqual(retired,reordered?[]:[[head.requestId,1]]);
  assert.deepEqual(queue,reordered?[head,tail]:[tail]);
  transport.close();
}

// C3 negative GC witness, paired with the disposable PostgreSQL test.
 // A current snapshot cursor cannot prove local ACK retirement. The actual
 // rejection from the unfenced receipt deletion must preserve both FIFO rows.
{
  queue.length=0;timers.clear();
  const states=[],removedBefore=removed;
  const create=()=>createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},
    cancel:id=>timers.delete(id),onState:(state,reason)=>states.push([state,reason])});
  const oldDraw=[{...op,op_id:"old-begin",stroke_id:"retired-source",points:[[0,0]]},
    {type:"finish",op_id:"old-finish",stroke_id:"retired-source",generation:1,offset:1}];
  const pendingDraw=[{...op,op_id:"offline-begin",stroke_id:"offline-new",points:[[17,23]]},
    {type:"finish",op_id:"offline-finish",stroke_id:"offline-new",generation:1,offset:1}];
  const first=create();
  const oldBatch=await first.enqueue(oldDraw),newBatch=await first.enqueue(pendingDraw);
  const bytes=[oldBatch.wire,newBatch.wire];
  first.start();await tick();let s=sockets.at(-1);s.open();ready(s);snapshot(s,4);caught(s,4);await tick();
  assert.equal(first.store.getSequence(),4);
  assert.deepEqual(s.sent.slice(1),bytes);
  assert.equal(removed,removedBefore,"snapshot coverage alone does not retire either batch");
  s.message({type:"rejected",request_id:oldBatch.requestId,reason:"stroke_identity_conflict"});await tick();
  assert.equal(first.getState(),"blocked");
  assert.deepEqual(states.at(-1),["blocked","stroke_identity_conflict"]);
  assert.deepEqual(queue.map(b=>b.wire),bytes,"rejected head and valid offline suffix remain intact");
  assert.equal(removed,removedBefore);
  first.close();
  const reopened=create();
  reopened.start();await tick();s=sockets.at(-1);s.open();ready(s);snapshot(s,4);caught(s,4);await tick();
  assert.deepEqual(s.sent.slice(1),bytes,"fresh transport does not silently skip or relabel either batch");
  assert.equal(removed,removedBefore);
  reopened.close();queue.length=0;timers.clear();
  console.log("C3 negative GC witness: current snapshot and stale-head rejection preserve exact queued suffix");
}

// Peer traffic must not repeatedly open IndexedDB read transactions when
// this writer has no new work, or an outstanding head cannot retire.
queue.length=0;timers.clear();
let peeks=0;
const countedOutbox={...outbox,async peek(limit){peeks++;return outbox.peek(limit)}};
const quiet=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox:countedOutbox,
  socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
quiet.start();await tick();const qs=sockets.at(-1);qs.open();ready(qs);snapshot(qs,0);caught(qs,0);await tick();
const initialPeeks=peeks;
assert.equal(initialPeeks,1);
let sequence=0;
async function peerBegin(){
  const n=++sequence;
  qs.message({type:"operations",head:n,through:n,batches:[[{sequence:n,effect:{
    type:"begin",stroke_id:"peer"+n,generation:1,author:"student",kind:"pen",color:"#123456",weight:3,points:[[n,0]]}}]]});
  await tick();
}
for(let i=0;i<100;i++)await peerBegin();
assert.equal(peeks,initialPeeks,"passive peer traffic must not read the durable outbox");
const own=await quiet.enqueue([{type:"begin",op_id:"quiet-own",stroke_id:"quiet-own",generation:1,
  kind:"pen",color:"#123456",weight:3,points:[[0,0]]}]);
await tick();
assert.equal(qs.sent.at(-1),own.wire);
const afterEnqueue=peeks;
for(let i=0;i<100;i++)await peerBegin();
assert.equal(peeks,afterEnqueue,"unacknowledged head cannot retire on unrelated geometry");
ack(qs,own,sequence+1);await tick();
assert.equal(queue.length,1);
assert.equal(peeks,afterEnqueue,"ACK before echo must not read or delete");
apply(qs,++sequence,[own]);await tick();
assert.equal(queue.length,0);
assert.ok(quiet.store.get("quiet-own"));
const afterRetire=peeks;
for(let i=0;i<100;i++)await peerBegin();
assert.equal(peeks,afterRetire);
const next=await quiet.enqueue([{type:"finish",op_id:"quiet-finish",stroke_id:"quiet-own",generation:1,offset:1}]);
await tick();
const finishPeeks=peeks;
qs.message({type:"operations",head:++sequence,through:sequence,batches:[[{sequence,effect:{
  type:"finish",stroke_id:"quiet-own",generation:1,offset:1}}]]});
await tick();assert.equal(queue.length,1);assert.equal(peeks,finishPeeks);
ack(qs,next,sequence);await tick();
assert.equal(queue.length,0);
assert.ok(quiet.store.get("quiet-own").finished);
quiet.close();
console.log("Ink vNext transport: passive peer updates avoid outbox scans; ACK/echo in both orders still retire");


// Opt-in metadata uses the same socket, but independent correlation/deadline.
queue.length=0;timers.clear();
const guarded=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
  guardMetadata:{refreshMs:1000}});
guarded.start();await tick();let gs=sockets.at(-1);gs.open();ready(gs);snapshot(gs,0);
assert.equal(gs.sent.length,1,"metadata waits for geometry catch-up");caught(gs,0);await tick();
const firstGuard=JSON.parse(gs.sent[1]);assert.equal(firstGuard.type,"guard_page");
assert.equal(firstGuard.revision,null);assert.equal(guarded.getGuardState().ready,false);
const guardReply=(ws,request,revision,head,locked_ids,status="page")=>ws.message({
  type:"guard_page",request_id:request.request_id,revision,head,locked_ids,next_after:null,status});
guardReply(gs,firstGuard,1,1,["locked"]);
assert.equal(guarded.getGuardState().ready,false);assert.equal(guarded.isLockedInk("locked"),false);
gs.message({type:"operations",head:1,through:1,batches:[[{sequence:1,effect:{
  type:"begin",stroke_id:"locked",generation:1,author:"student",kind:"pen",color:"#123456",weight:3,points:[[0,0]]}}]]});
assert.equal(guarded.getGuardState().ready,true);assert.equal(guarded.isLockedInk("locked"),true);
const refresh=[...timers].find(([,v])=>v.ms===1000);assert.ok(refresh);timers.delete(refresh[0]);refresh[1].fn();
const secondGuard=JSON.parse(gs.sent.at(-1));assert.equal(secondGuard.revision,1);
gs.disconnect();await tick();assert.equal(guarded.getGuardState().ready,false);assert.equal(guarded.isLockedInk("locked"),false);
const reconnectGuard=[...timers].find(([,v])=>v.ms===250);assert.ok(reconnectGuard);timers.delete(reconnectGuard[0]);reconnectGuard[1].fn();
await tick();gs=sockets.at(-1);gs.open();ready(gs);caught(gs,1);await tick();
const freshGuard=JSON.parse(gs.sent[1]);assert.equal(freshGuard.revision,null);
assert.notEqual(freshGuard.request_id,secondGuard.request_id);
guardReply(gs,freshGuard,2,1,[]);assert.equal(guarded.getGuardState().ready,true);
assert.equal(guarded.getGuardState().count,0);
guarded.close();assert.equal(timers.size,0);assert.equal(guarded.getGuardState().ready,false);
console.log("Ink vNext transport: opt-in guard frames, geometry barrier and reconnect correlation verified");


// Explicit server overload/checkpoint rejections cannot loop forever merely
// because each new connection successfully catches up. Preserve every byte.
queue.length=0;timers.clear();
const outcomes=[];
const limited=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
  onState:(state,reason)=>outcomes.push([state,reason]),windowSize:1});
const kept=[];
for(let i=0;i<2;i++)kept.push(await limited.enqueue([{type:"begin",op_id:"budget-"+i,
  stroke_id:"budget-"+i,generation:1,kind:"pen",color:"#123456",weight:3,points:[[i,0]]}]));
const retained=kept.map(b=>b.wire),removedBefore=removed;
limited.start();await tick();
let ls=sockets.at(-1);ls.open();ready(ls);snapshot(ls,0);caught(ls,0);await tick();
function rejectLimited(reason,batch=kept[0]){
  ls.message({type:"rejected",request_id:batch.requestId,reason});
}
async function reconnectLimited(delay,n){
  const found=[...timers].find(([,v])=>v.ms===delay);assert.ok(found,"expected backoff "+delay);
  timers.delete(found[0]);found[1].fn();await tick();
  ls=sockets.at(-1);ls.open();ready(ls);caught(ls,n);await tick();
}
for(const [i,delay] of [500,1000,2000,4000,8000].entries()){
  assert.deepEqual(ls.sent.slice(1),[retained[0]]);
  rejectLimited(i%2?"checkpoint_required":"room_busy");await tick();
  assert.equal(limited.getState(),"offline");
  assert.deepEqual(queue.map(b=>b.wire),retained);
  await reconnectLimited(delay,0);
}
rejectLimited("checkpoint_required");await tick();
assert.equal(limited.getState(),"blocked");
assert.deepEqual(outcomes.at(-1),["blocked","retry_exhausted_checkpoint_required"]);
assert.deepEqual(queue.map(b=>b.wire),retained);
assert.equal(removed,removedBefore);assert.equal(timers.size,0);
const beforeRetry=sockets.length;
limited.start();await tick();assert.equal(sockets.length,beforeRetry);
limited.retry();await tick();ls=sockets.at(-1);ls.open();ready(ls);caught(ls,0);await tick();
assert.deepEqual(ls.sent.slice(1),[retained[0]]);
rejectLimited("room_busy");await tick();await reconnectLimited(500,0);
// ACK plus applied geometry retires the head; next rejection gets a fresh
// budget. Ordinary network interruptions retain the existing retry behavior.
ack(ls,kept[0],1);await tick();assert.equal(queue.length,2);
apply(ls,1,[kept[0]]);await tick();assert.equal(queue.length,1);
assert.equal(ls.sent.at(-1),retained[1]);
rejectLimited("checkpoint_required",kept[1]);await tick();await reconnectLimited(500,1);
ls.disconnect();await tick();await reconnectLimited(250,1);
assert.deepEqual(ls.sent.slice(1),[retained[1]]);
rejectLimited("room_busy",kept[1]);await tick();await reconnectLimited(1000,1);
assert.deepEqual(queue.map(b=>b.wire),[retained[1]]);
limited.close();assert.equal(timers.size,0);
console.log("Ink vNext transport: bounded mixed rejection retries, immutable FIFO, explicit retry and durable progress reset passed");


// Optional mixed metadata is correlated independently and waits for geometry.
// Existing ink-only connections never send these queries.
queue.length=0;timers.clear();
const mixedFrames=[];
const mixedClient=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
  mixedOrder:{onFrame:frame=>mixedFrames.push(frame)}});
mixedClient.start();await tick();let ms=sockets.at(-1);ms.open();ready(ms);snapshot(ms,0);
assert.equal(ms.sent.length,1);caught(ms,0);await tick();
const mixedQuery=()=>JSON.parse(ms.sent.at(-1));
const orderReply=(query,revision,inkSequence,entries,status="ready")=>ms.message({type:"mixed_order",request_id:query.request_id,
  status,order:status==="ready"?{revision,inkSequence,legacyVersion:1,entries}:null});
const firstMixed=mixedQuery();
assert.equal(firstMixed.type,"mixed_order");
orderReply(firstMixed,1,1,[{id:"note",layer:"legacy"},{id:"stroke",layer:"ink"}]);
assert.equal(mixedFrames.filter(Boolean).length,0,"future order must not outrun geometry");
ms.message({type:"operations",head:1,through:1,batches:[[{sequence:1,effect:{type:"begin",stroke_id:"stroke",generation:1,
  author:"student",kind:"pen",color:"#123456",weight:3,points:[[0,0]]}}]]});
assert.equal(mixedFrames.filter(Boolean).length,1);
const secondMixed=mixedQuery();assert.notEqual(secondMixed.request_id,firstMixed.request_id);
orderReply(secondMixed,1,1,[{id:"note",layer:"legacy"},{id:"stroke",layer:"ink"}]);
const beforeAppendQueries=ms.sent.length;
for(let i=0;i<100;i++)ms.message({type:"operations",head:i+2,through:i+2,batches:[[{sequence:i+2,effect:{
  type:"append",stroke_id:"stroke",generation:1,offset:i+1,points:[[i+1,0]]}}]]});
assert.equal(ms.sent.length,beforeAppendQueries,"geometry-only traffic does not request order");
mixedClient.refreshMixedOrder();const refreshMixed=mixedQuery();
mixedClient.refreshMixedOrder();assert.equal(mixedQuery().request_id,refreshMixed.request_id,"single request in flight");
orderReply(refreshMixed,1,101,[{id:"note",layer:"legacy"},{id:"stroke",layer:"ink"}]);
assert.notEqual(mixedQuery().request_id,refreshMixed.request_id,"explicit refresh during flight is preserved");
orderReply(mixedQuery(),1,101,[],"unavailable");assert.equal(mixedFrames.at(-1),null);
ms.disconnect();await tick();assert.equal(mixedFrames.at(-1),null);
const reconnectMixed=[...timers].find(([,v])=>v.ms===250);assert.ok(reconnectMixed);
timers.delete(reconnectMixed[0]);reconnectMixed[1].fn();await tick();ms=sockets.at(-1);ms.open();ready(ms);caught(ms,101);
const afterReconnect=mixedQuery();assert.notEqual(afterReconnect.request_id,firstMixed.request_id);
orderReply(afterReconnect,1,101,[{id:"note",layer:"legacy"},{id:"stroke",layer:"ink"}]);
assert.equal(mixedFrames.at(-1).inkSequence,101);
mixedClient.close();assert.equal(timers.size,0);
console.log("Ink vNext mixed order transport: explicit pull, future geometry fence, coalescing, no append traffic, reconnect verified");

await import("./test-ink-vnext-mixed-wire.mjs");


// A pilot may not start draining a durable outbox merely because the ink
// socket caught up. Require its mixed frame to be accepted by the renderer.
queue.length=0;timers.clear();
let renderAccept=false,admissions=0;
const admittedClient=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
  mixedOrder:{requireAcceptedFrame:true,onFrame:frame=>!!frame&&renderAccept,onAdmissionChange:()=>admissions++}});
const admittedBatch=await admittedClient.enqueue([{type:"begin",op_id:"admitted-begin",stroke_id:"admitted",generation:1,kind:"pen",color:"#123456",weight:3,points:[[0,0]]}]);
admittedClient.start();await tick();let as=sockets.at(-1);as.open();ready(as);snapshot(as,0);caught(as,0);await tick();
const getQuery=()=>JSON.parse(as.sent.at(-1));
const respond=(status="ready")=>as.message({type:"mixed_order",request_id:getQuery().request_id,status,
  order:status==="ready"?{revision:1,inkSequence:0,legacyVersion:1,entries:[]}:null});
assert.equal(admittedClient.isMixedAdmitted(),false);assert.equal(getQuery().type,"mixed_order");
respond();await tick();assert.equal(admittedClient.getInFlightCount(),0,"renderer refusal gates durable writes");
admittedClient.refreshMixedOrder();respond("unavailable");await tick();
assert.equal(admittedClient.getInFlightCount(),0);assert.equal(queue.length,1);
renderAccept=true;admittedClient.refreshMixedOrder();respond();await tick();
assert.equal(admittedClient.isMixedAdmitted(),true);assert.equal(as.sent.at(-1),admittedBatch.wire);
assert.equal(admissions,1);
as.disconnect();await tick();assert.equal(admittedClient.isMixedAdmitted(),false);assert.equal(admissions,2);
assert.equal(queue.length,1,"reset does not drop durable row");
const admissionRetry=[...timers].find(([,v])=>v.ms===250);assert.ok(admissionRetry);
timers.delete(admissionRetry[0]);admissionRetry[1].fn();await tick();as=sockets.at(-1);as.open();ready(as);caught(as,0);await tick();
assert.equal(getQuery().type,"mixed_order");assert.equal(admittedClient.getInFlightCount(),0);
respond();await tick();assert.equal(as.sent.at(-1),admittedBatch.wire);
admittedClient.close();assert.equal(admittedClient.isMixedAdmitted(),false);assert.equal(timers.size,0);
console.log("Ink vNext mixed pilot: renderer admission gates durable recovery and resets on reconnect");


// A fixed admission epoch must survive reconnect; a new ready epoch is not
// permission to transmit an older durable FIFO.
queue.length=0;timers.clear();
const epochStates=[];
const epochClient=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,pilotEpoch:7,
  socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
  onState:(state,reason)=>epochStates.push({state,reason})});
const epochBatch=await epochClient.enqueue([{...op,op_id:"epoch-op"}]);
epochClient.start();await tick();let es=sockets.at(-1);es.open();
assert.equal(JSON.parse(es.sent[0]).pilot_epoch,7);
es.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:7});
snapshot(es,0);caught(es,0);await tick();assert.equal(es.sent[1],epochBatch.wire);
es.disconnect();await tick();
const epochRetry=[...timers].find(([,v])=>v.ms===250);assert.ok(epochRetry);
timers.delete(epochRetry[0]);epochRetry[1].fn();await tick();es=sockets.at(-1);es.open();
assert.equal(JSON.parse(es.sent[0]).pilot_epoch,7);
es.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:8});
await tick();assert.equal(epochClient.getState(),"blocked");
assert.equal(epochStates.at(-1).reason,"pilot_epoch_mismatch");
assert.equal(es.sent.length,1);assert.equal(queue[0],epochBatch);
epochClient.close();assert.equal(timers.size,0);
for(const value of [0,-1,1.5,NaN,Number.MAX_SAFE_INTEGER+1,null]){
  assert.throws(()=>createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,pilotEpoch:value}),/invalid_pilot_epoch/);
}
const scope=load("inkVNextOutbox").inkOutboxScope;
assert.equal(scope("a","b","c"),'["a","b","c"]');
assert.equal(scope("a","b","c",1),'["a","b","c",1]');
assert.notEqual(scope("a","b","c",1),scope("a","b","c",2));
console.log("Ink vNext fixed epoch negotiation and durable scope regression passed");


// No outbox at all: observer still receives catch-up and live geometry,
// but no persisted work can be read or sent, even through enqueue().
{
  const observerTimers=new Map();let serial=0;
  const observer=createInkTransport({url:"wss://example.test/ink",token:async()=>"observer-token",
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{observerTimers.set(++serial,{fn,ms});return serial},
    cancel:id=>observerTimers.delete(id)});
  await assert.rejects(observer.enqueue([op]),/transport_read_only/);
  observer.start();await tick();let s=sockets.at(-1);s.open();ready(s);snapshot(s,0);caught(s,0);await tick();
  assert.equal(observer.getState(),"online");assert.equal(observer.getInFlightCount(),0);
  assert.equal(s.sent.length,1);
  s.message({type:"operations",head:1,through:1,batches:[[{sequence:1,effect:{
    type:"begin",stroke_id:"observed",generation:1,kind:"pen",color:"#123456",weight:3,points:[[3,4]],author:"teacher"}}]]});
  assert.ok(observer.store.get("observed"));
  s.disconnect();await tick();
  const task=[...observerTimers].find(([,v])=>v.ms===250);assert.ok(task);
  observerTimers.delete(task[0]);task[1].fn();await tick();s=sockets.at(-1);s.open();
  assert.equal(JSON.parse(s.sent[0]).after,1);ready(s);caught(s,1);await tick();
  await assert.rejects(observer.enqueue([op]),/transport_read_only/);
  assert.equal(s.sent.length,1);assert.equal(observer.getInFlightCount(),0);
  s.onclose?.({code:4403});assert.equal(observer.getState(),"blocked");
  observer.close();assert.equal(observerTimers.size,0);
  console.log("Receive-only transport: catch-up, live operations, resume, no submit or queue, revocation PASS");
}


// Separate boards can have identical epochs, stroke IDs and operation IDs.
// Never send a retained queue to a ready frame from the wrong document.
{
  const a="00000000-0000-0000-0000-000000000001",b="00000000-0000-0000-0000-000000000002";
  const {checkedInkBoard,matchesInkBoard,inkPilotMountKey}=load("inkPilotBoardScope");
  assert.equal(checkedInkBoard(a),a);
  assert.equal(checkedInkBoard(undefined),undefined);
  for(const v of [null,1,false,"","board",a+"\n"])assert.throws(()=>checkedInkBoard(v),/invalid_ink_board_scope/);
  assert.equal(matchesInkBoard(a,a),true);
  assert.equal(matchesInkBoard(a,b),false);
  assert.equal(matchesInkBoard(a,undefined),false);
  assert.equal(matchesInkBoard(undefined,b),true);
  const base={board:a,author:"account",writer:"writer",pilotEpoch:1,legacyVersion:2,url:"ws://localhost/ink"};
  for(const [k,v] of Object.entries({board:b,author:"other",writer:"other",pilotEpoch:2,legacyVersion:3,url:"ws://127.0.0.1/ink"}))
    assert.notEqual(inkPilotMountKey(base),inkPilotMountKey({...base,[k]:v}));
  assert.equal(inkPilotMountKey(base),inkPilotMountKey({...base}));
  assert.notEqual(scope("a",a,"c",1),scope("a",b,"c",1));
  queue.length=0;timers.clear();
  const states=[];
  const scoped=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox,pilotEpoch:7,expectedBoard:a,
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
    onState:(state,reason)=>states.push({state,reason})});
  const retained=await scoped.enqueue([{...op,op_id:"board-op"}]);
  scoped.start();await tick();let s=sockets.at(-1);s.open();
  assert.equal(JSON.parse(s.sent[0]).board_id,a);
  s.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:7,board_id:a});
  snapshot(s,0);caught(s,0);await tick();assert.equal(s.sent[1],retained.wire);
  s.disconnect();await tick();
  const task=[...timers].find(([,v])=>v.ms===250);assert.ok(task);
  timers.delete(task[0]);task[1].fn();await tick();s=sockets.at(-1);s.open();
  assert.equal(JSON.parse(s.sent[0]).board_id,a);
  s.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:7,board_id:b});
  snapshot(s,0);caught(s,0);await tick();
  assert.equal(scoped.getState(),"blocked");
  assert.equal(states.at(-1).reason,"pilot_board_mismatch");
  assert.equal(s.sent.length,1);assert.equal(queue[0],retained);
  scoped.close();assert.equal(timers.size,0);
  for(const board_id of [undefined,b]){
    const observer=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",pilotEpoch:7,expectedBoard:a,
      socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
    observer.start();await tick();const o=sockets.at(-1);o.open();
    o.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:7,board_id});
    snapshot(o,0);caught(o,0);await tick();
    assert.equal(observer.getState(),"blocked");
    assert.equal(observer.store.hasSnapshot(),false);assert.equal(o.sent.length,1);
    observer.close();
  }
  assert.equal(queue[0],retained);queue.length=0;
  console.log("Board-scoped hello: reconnect, retained FIFO, missing/wrong observer scope and mount identity PASS");
}

await import("./test-ink-pilot-camera.mjs");


// Only explicit connection admission delays socket creation; the same token
// must enter the gate and hello. Disconnect revokes before retry and denial
// leaves the durable FIFO untouched.
{
  queue.length=0;timers.clear();
  let resolveGate,signal,revocations=0,attempt=0;
  const before=sockets.length;
  const gated=createInkTransport({url:"ws://localhost/ink",token:async()=>"fresh-"+(++attempt),outbox,
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
    connectionAdmission:{prepare(token,s){assert.equal(token,"fresh-"+attempt);signal=s;return new Promise(resolve=>{resolveGate=resolve})},
      revoke(){revocations++}}});
  const retained=await gated.enqueue([{...op,op_id:"gated-op"}]);
  gated.start();await tick();assert.equal(sockets.length,before);
  assert.ok([...timers.values()].some(t=>t.ms===120000));resolveGate();await tick();
  const first=sockets.at(-1);first.open();assert.equal(JSON.parse(first.sent[0]).token,"fresh-1");
  ready(first);snapshot(first,0);caught(first,0);await tick();assert.equal(first.sent[1],retained.wire);
  first.disconnect();assert.equal(signal.aborted,true);assert.equal(revocations,1);
  const retry=[...timers].find(([,t])=>t.ms===250);assert.ok(retry);
  timers.delete(retry[0]);retry[1].fn();await tick();assert.equal(sockets.length,before+1);
  const stale=resolveGate,staleSignal=signal;
  const deadline=[...timers].find(([,t])=>t.ms===120000);assert.ok(deadline);
  timers.delete(deadline[0]);deadline[1].fn();await tick();
  assert.equal(gated.getState(),"blocked");assert.equal(staleSignal.aborted,true);
  stale();await tick();assert.equal(sockets.length,before+1);assert.equal(queue[0],retained);
  gated.close();assert.equal(timers.size,0);
  const {InkAdmissionUnavailable}=load("inkVNextTransport");
  let reads=0;
  const reconnecting=createInkTransport({url:"ws://localhost/ink",token:async()=>"grant-"+(++reads),outbox,
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
    connectionAdmission:{prepare:async token=>{
      if(token==="grant-1")throw new InkAdmissionUnavailable();
      assert.equal(token,"grant-2");
    },revoke(){}}});
  reconnecting.start();await tick();
  assert.equal(reconnecting.getState(),"offline");assert.equal(sockets.length,before+1);
  const retryAdmission=[...timers].find(([,t])=>t.ms===250);assert.ok(retryAdmission);
  timers.delete(retryAdmission[0]);retryAdmission[1].fn();await tick();
  const admitted=sockets.at(-1);admitted.open();assert.equal(JSON.parse(admitted.sent[0]).token,"grant-2");
  ready(admitted);snapshot(admitted,0);caught(admitted,0);await tick();
  assert.equal(admitted.sent[1],retained.wire);reconnecting.close();
  assert.equal(timers.size,0);
  const denied=createInkTransport({url:"ws://localhost/ink",token:async()=>"denied",outbox,socket:()=>new FakeSocket(),
    schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
    connectionAdmission:{prepare:async()=>{throw Error("denied")},revoke(){}}});
  denied.start();await tick();assert.equal(denied.getState(),"blocked");assert.equal(sockets.length,before+2);
  assert.equal(queue[0],retained);denied.close();queue.length=0;
  console.log("Connection admission: same token, no early socket, revoke, timeout and retained FIFO PASS");
}


{
  queue.length=0;timers.clear();
  const board="00000000-0000-0000-0000-000000000001";
  const config={url:"ws://localhost/ink",token:async()=>"token",pilotEpoch:1,expectedBoard:board,objectMotion:true,
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)};
  assert.throws(()=>createInkTransport({...config,expectedBoard:undefined}),/scope_required/);
  const h=createInkTransport(config);
  const negotiated=s=>s.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:1,board_id:board,object_motion:true});
  const poseSnapshot=(s,n,generation,x)=>{
    s.message({type:"snapshot_begin",sequence:n,stroke_count:0,object_count:1});
    s.message({type:"object_pose_part",sequence:n,records:[{id:"note",generation,x,y:20}]});
    s.message({type:"snapshot_end",sequence:n});caught(s,n);
  };
  h.start();await tick();let s=sockets.at(-1);s.open();
  assert.equal(JSON.parse(s.sent[0]).object_motion,true);
  negotiated(s);poseSnapshot(s,1,1,10);
  assert.equal(h.getState(),"online");
  s.message({type:"operations",head:2,through:2,batches:[[{sequence:2,effect:{type:"object_pose",id:"note",generation:2,x:30,y:20}}]]});
  assert.equal(h.store.getObjectPose("note").x,30);
  s.disconnect();await tick();
  const retry=[...timers].find(([,v])=>v.ms===250);assert.ok(retry);
  timers.delete(retry[0]);retry[1].fn();await tick();s=sockets.at(-1);s.open();
  assert.equal(JSON.parse(s.sent[0]).after,2);
  negotiated(s);poseSnapshot(s,4,3,90);
  assert.equal(h.store.getObjectPose("note").x,90);assert.equal(h.getState(),"online");
  h.close();
  const incompatible=createInkTransport(config);incompatible.start();await tick();
  s=sockets.at(-1);s.open();s.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:1,board_id:board});
  assert.equal(incompatible.getState(),"blocked");assert.equal(incompatible.store.hasSnapshot(),false);
  incompatible.close();
  console.log("Object motion negotiation, reconnect cursor and replacement snapshot PASS");
}


// Application credential renewal uses the existing transport/FIFO, not
// a second socket while the old one is active. Controlled clock and lease.
{
  queue.length=0;timers.clear();
  let time=1000000,leaseValue={token:"lease-a",expiresAt:1120000};
  const admitted=[],states=[],applied=[];
  const h=createInkTransport({url:"wss://example.test/ink",token:async()=>{throw Error("legacy provider not expected")},
    credentialLease:{now:()=>time,read:async()=>leaseValue,replaced:token=>!!leaseValue&&leaseValue.token!==token},
    outbox,socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id),
    connectionAdmission:{prepare:async token=>{admitted.push(token)},revoke:()=>{}},
    onState:(state,reason)=>states.push([state,reason]),onAppliedBatch:b=>applied.push(b)});
  const fire=async ms=>{
    const item=[...timers].find(([,v])=>v.ms===ms);
    assert.ok(item,"expected timer "+ms);timers.delete(item[0]);item[1].fn();await tick();
  };
  h.start();await tick();let ws=sockets.at(-1);ws.open();ready(ws);snapshot(ws,0);caught(ws,0);await tick();
  assert.equal(JSON.parse(ws.sent[0]).token,"lease-a");
  const batch=await h.enqueue([{type:"begin",op_id:"renew-op",stroke_id:"renew-stroke",generation:1,kind:"pen",color:"#123456",weight:3,points:[[3,4]]}]);
  await tick();assert.equal(ws.sent[1],batch.wire);
  // A real scheduled rotation waits for retirement but not indefinitely.
  time=1065000;await fire(65000);assert.equal(ws.readyState,1);
  assert.equal(queue.length,1);assert.equal(h.getInFlightCount(),1);
  time=1100000;leaseValue={token:"lease-b",expiresAt:2000000};await fire(250);
  assert.equal(ws.readyState,3);assert.equal(h.getState(),"offline");assert.equal(queue.length,1);
  await fire(250);const second=sockets.at(-1);assert.notEqual(second,ws);
  second.open();ready(second);caught(second,0);await tick();
  assert.equal(JSON.parse(second.sent[0]).token,"lease-b");assert.equal(JSON.parse(second.sent[0]).after,0);
  assert.equal(second.sent[1],batch.wire);
  ack(second,batch,1);await tick();assert.equal(queue.length,1);
  apply(second,1,[batch]);await tick();assert.equal(queue.length,0);assert.deepEqual(applied,[batch]);
  // Another tab rotates the session; server rejects the old bearer.
  leaseValue={token:"lease-c",expiresAt:2100000};
  second.onclose({code:4403});await tick();assert.equal(h.getState(),"offline");
  await fire(250);const third=sockets.at(-1);third.open();ready(third);caught(third,1);await tick();
  assert.deepEqual(admitted,["lease-a","lease-b","lease-c"]);
  assert.equal(JSON.parse(third.sent[0]).token,"lease-c");
  third.onclose({code:4403});await tick();
  assert.equal(h.getState(),"blocked","same-token role denial must not be retried");
  assert.equal(timers.size,0);h.close();
  assert.ok(states.some(([state,reason])=>state==="offline"&&reason==="credential_rotation"));
  console.log("Application credential renewal: bounded drain, exact FIFO replay, cross-tab rotation and fail-closed role denial PASS");
}
{
  queue.length=0;timers.clear();
  let time=1000000,leaseValue={token:"short",expiresAt:1120000};
  const h=createInkTransport({url:"wss://example.test/ink",token:async()=>"unused",
    credentialLease:{now:()=>time,read:async()=>leaseValue,replaced:()=>false},
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
  h.start();await tick();const ws=sockets.at(-1);ws.open();ready(ws);snapshot(ws,0);caught(ws,0);await tick();
  time=1120001;leaseValue=null;
  ws.onclose({code:4403});await tick();assert.equal(h.getState(),"offline");
  const retry=[...timers].find(([,v])=>v.ms===250);assert.ok(retry);
  timers.delete(retry[0]);retry[1].fn();await tick();
  assert.equal(h.getState(),"blocked","expired session without refresh is not admitted");assert.equal(timers.size,0);
  h.close();
  console.log("Application credential renewal: expired receive-only session without replacement fails closed PASS");
}


// Advisory reports: no ACK-only claim, no per-operation report, lost response
// replays at heartbeat, a negative result never blocks edits, reconnect reads
// durable metadata again, and an older server receives no new frame.
{
  queue.length=0;timers.clear();
  let proof=null;
  const reporting={...outbox,async retiredPrefix(){return proof},async remove(b,n){
    await outbox.remove(b);proof={requestId:b.requestId,receiptThrough:n};
  }};
  const h=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox:reporting,
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
  const b=await h.enqueue([{...op,points:[[0,0]]}]);
  const reports=s=>s.sent.map(JSON.parse).filter(f=>f.type==="queue_retire");
  async function beat(s){
    const t=[...timers].find(([,v])=>v.ms===10000);assert.ok(t);
    timers.delete(t[0]);t[1].fn();await tick();s.message({type:"pong"});
  }
  const cap=s=>s.message({type:"ready",protocol:"lektrus-ink-v1",queue_retirement_observation:true});
  h.start();await tick();let s=sockets.at(-1);s.open();cap(s);snapshot(s,0);caught(s,0);await tick();
  ack(s,b,1);await tick();await beat(s);assert.equal(reports(s).length,0);
  apply(s,1,[b]);await tick();assert.equal(queue.length,0);assert.equal(reports(s).length,0);
  await beat(s);assert.deepEqual(reports(s),[{type:"queue_retire",request_id:b.requestId,receipt_through:1}]);
  await beat(s);assert.equal(reports(s).length,2); // response lost
  s.message({type:"queue_retirement_observed",request_id:b.requestId,confirmed:false,receipt_through:null});
  await beat(s);assert.equal(reports(s).length,2);assert.equal(h.getState(),"online");
  s.disconnect();await tick();const retry=[...timers].find(([,v])=>v.ms===250);assert.ok(retry);
  timers.delete(retry[0]);retry[1].fn();await tick();s=sockets.at(-1);s.open();cap(s);caught(s,1);await tick();
  assert.equal(reports(s).length,1);
  // A positive proof with more eligible work must not settle the report.
  s.message({type:"queue_retirement_observed",request_id:b.requestId,confirmed:true,receipt_through:1,more_packable:true});
  await tick();assert.equal(reports(s).length,1,"no immediate continuation loop");
  await beat(s);assert.equal(reports(s).length,2);
  assert.deepEqual(reports(s)[1],reports(s)[0],"continue with exact durable claim");
  // A wrong watermark cannot settle the pending continuation.
  s.message({type:"queue_retirement_observed",request_id:b.requestId,confirmed:true,receipt_through:2});
  await beat(s);assert.equal(reports(s).length,3);
  s.message({type:"queue_retirement_observed",request_id:b.requestId,confirmed:true,receipt_through:1});
  await beat(s);assert.equal(reports(s).length,3,"last completed window settles the report");
  h.close();assert.equal(timers.size,0);
  const old=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox:reporting,
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
  old.start();await tick();s=sockets.at(-1);s.open();ready(s);snapshot(s,1);caught(s,1);await tick();await beat(s);
  assert.equal(reports(s).length,0);old.close();
  console.log("C3 transport: post-retirement heartbeat, lost response retry, negative proof, reconnect and legacy capability PASS");
}


// A read from an obsolete socket generation cannot send to its replacement.
{
  const {createQueueConfirmation}=load("inkVNextQueueConfirmation");
  let release,sequence=2;const sent=[];
  const h=createQueueConfirmation({read:()=>new Promise(r=>release=r),canSend:()=>true,
    sequence:()=>sequence,send:p=>sent.push(p)});
  const proof={requestId:"old",receiptThrough:2};
  h.enable();const old=h.poll();const resolveOld=release;h.reset();h.enable();
  const current=h.poll();const resolveCurrent=release;
  resolveOld(proof);await old;assert.equal(sent.length,0);
  resolveCurrent(proof);await current;assert.equal(sent.length,1);
  // A separate deferred read retains the old resolver across reset.
  let finish;const p=createQueueConfirmation({read:()=>new Promise(r=>finish=r),canSend:()=>true,
    sequence:()=>sequence,send:x=>sent.push(x)});
  p.enable();const stale=p.poll();p.reset();p.enable();finish(proof);await stale;
  assert.equal(sent.length,1);
  const ahead=p.poll();sequence=1;finish(proof);await ahead;assert.equal(sent.length,1);
}


// A confirmed D2 prefix can be ahead of the checkpoint. No repeated stream
// lock every heartbeat, and a new durable prefix bypasses the old backoff.
{
  const {createQueueConfirmation}=load("inkVNextQueueConfirmation");
  let claim={requestId:"q1",receiptThrough:2},ready=true,sequence=2;
  const sent=[],h=createQueueConfirmation({read:async()=>claim,canSend:()=>ready,
    sequence:()=>sequence,send:p=>sent.push(p)});
  const reply=(fields={})=>h.receive({request_id:claim.requestId,confirmed:true,
    receipt_through:claim.receiptThrough,...fields});
  h.enable();await h.poll();reply({awaiting_checkpoint:true});
  for(let i=0;i<5;i++)await h.poll();
  assert.equal(sent.length,1);await h.poll();assert.equal(sent.length,2);
  assert.deepEqual(sent[0],sent[1]);
  reply({awaiting_checkpoint:true});
  claim={requestId:"q2",receiptThrough:3};sequence=3;await h.poll();
  assert.equal(sent.length,3,"fresh durable prefix ignores prior checkpoint delay");
  reply({more_packable:true});await h.poll();assert.equal(sent.length,4);
  reply();await h.poll();assert.equal(sent.length,4);
  h.reset();h.enable();await h.poll();assert.equal(sent.length,5);
  reply({awaiting_checkpoint:true});
  ready=false;for(let i=0;i<10;i++)await h.poll();assert.equal(sent.length,5);
  ready=true;for(let i=0;i<5;i++)await h.poll();assert.equal(sent.length,5);
  await h.poll();assert.equal(sent.length,6);
  console.log("C3 confirmation: deferred checkpoint, bounded idle retry, fresh claim, reconnect PASS");
}


// Bound edit negotiation and ACK identity: local intent IDs never authorize
// retirement. A compatible old server receives original IDs for new edits.
{
  queue.length=0;timers.clear();
  const board="a0000000-0000-4000-8000-000000000001";
  const intent={type:"erase",op_id:"local-erase",stroke_id:"a",generation:1};
  const wireId="d2_"+"A".repeat(110);
  let bound=0,applied=0;
  const editBox={...outbox,async enqueueEdit(ops){
    bound++;
    const b={...makeInkBatch("test","req"+(++key),ops.map(op=>({...op,op_id:wireId}))),
      key,intentIds:ops.map(op=>op.op_id)};
    queue.push(b);return b;
  }};
  function transport(){
    return createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox:editBox,
      expectedBoard:board,socket:()=>new FakeSocket(),onAppliedBatch:()=>applied++,
      schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
  }
  async function connect(h,capability){
    h.start();await tick();const s=sockets.at(-1);s.open();
    s.message({type:"ready",protocol:"lektrus-ink-v1",board_id:board,...capability});
    snapshot(s,0);caught(s,0);await tick();return s;
  }
  const old=transport();
  await connect(old,{draw_receipts:2});
  const plain=await old.enqueue([intent]);await tick();
  assert.equal(bound,0);
  assert.equal(JSON.parse(plain.wire).operations[0].op_id,intent.op_id);
  old.close();queue.length=0;
  const newer=transport();
  const s=await connect(newer,{draw_receipts:2,edit_receipts:2});
  const b=await newer.enqueue([intent]);await tick();
  assert.equal(bound,1);assert.equal(JSON.parse(b.wire).operations[0].op_id,wireId);
  assert.ok(s.sent.includes(b.wire));
  s.message({type:"ack",request_id:b.requestId,
    receipts:[{op_id:intent.op_id,sequence:1,duplicate:false}]});
  await tick();
  assert.equal(queue.length,1,"local ID is not a wire ACK");
  assert.equal(applied,0);
  assert.equal(newer.getState(),"offline");
  newer.close();queue.length=0;
  console.log("C3 edit transport: negotiated mapping, old server fallback, local-ID ACK rejected PASS");
}

// Existing object-motion servers may advertise D2 for ink only.
{
  const {canBindInkEdit,matchesQueuedInkIntent}=load("inkVNextOutbox");
  const board="a0000000-0000-4000-8000-000000000001";
  const move={type:"object_translate",object_id:"note",op_id:"local-move",generation:1,x:50,y:80};
  const write={...move,type:"object_set",op_id:"local-set",body:{text:"test"}};
  assert.equal(canBindInkEdit([move,write],true),false);
  assert.equal(canBindInkEdit([move],false),false);
  const layer={type:"layout",op_id:"order",revision:0,layout:{order:["note"],hidden:[],groups:[]}};
  assert.equal(canBindInkEdit([write,layer],true),false);
  assert.equal(canBindInkEdit([write,layer],true,true),true);
  for(const ops of [[layer],[move,layer],[layer,write],[write,layer,layer]])
    assert.equal(canBindInkEdit(ops,true,true),false);
  const batch={intentIds:["local-set","order"],wire:JSON.stringify({operations:[write,layer].map((op,i)=>
    ({...op,op_id:"d2_"+String(i).repeat(110)}))})};
  assert.ok(matchesQueuedInkIntent(batch,[write,layer]));
  assert.equal(matchesQueuedInkIntent(batch,[write,{...layer,revision:1}]),false);
  for(const [negotiated,layers] of [[false,false],[true,false],[true,true]]){
    queue.length=0;timers.clear();
    const seen=[];
    const box={...outbox,async enqueueEdit(ops){
      const mapped=await outbox.enqueue(ops.map((op,i)=>({...op,op_id:"d2_"+String(i).repeat(110)})));
      return Object.assign(mapped,{intentIds:ops.map(op=>op.op_id)});
    }};
    const handle=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox:box,
      expectedBoard:board,pilotEpoch:1,objectMotion:true,socket:()=>new FakeSocket(),
      cursorExchange:()=>{},onPhysical:sample=>seen.push(sample),
      schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
    handle.start();await tick();const socket=sockets.at(-1);socket.open();
    socket.message({type:"ready",protocol:"lektrus-ink-v1",board_id:board,pilot_epoch:1,
      object_motion:true,edit_receipts:2,cursor_exchange:true,...(negotiated?{object_receipts:2}:{}),
      ...(layers?{layered_receipts:2,physical_previews:true}:{})});
    socket.message({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:0});
    socket.message({type:"snapshot_end",sequence:1});caught(socket,1);await tick();
    const sample={id:"model",generation:1,kind:"body",part:"block",position:[50,60]};
    assert.equal(socket.sent.some(s=>JSON.parse(s).type==="watch_physics"),layers);
    const count=socket.sent.length;
    socket.bufferedAmount=32768;handle.sendPhysical(sample);
    socket.bufferedAmount=0;handle.sendPhysical({...sample,position:[1e9,10]});
    assert.equal(socket.sent.length,count);
    handle.sendPhysical(sample);
    assert.equal(socket.sent.length,count+Number(layers));
    assert.equal(queue.length,0);
    socket.message({type:"physical_previews",samples:[{...sample,kind:"bad"},sample]});
    assert.equal(seen.filter(Boolean).length,Number(layers));
    for(const entry of [move,write]){
      const row=await handle.enqueue([entry]);await tick();
      assert.equal(!!row.intentIds,negotiated);
      assert.ok(matchesQueuedInkIntent(row,[entry]));
      if(negotiated)assert.equal(matchesQueuedInkIntent(row,[{...entry,x:999}]),false);
      assert.ok(socket.sent.includes(row.wire));
    }
    const combined=await handle.enqueue([write,layer]);await tick();
    assert.equal(!!combined.intentIds,layers);
    assert.ok(matchesQueuedInkIntent(combined,[write,layer]));
    handle.close();queue.length=0;
  }
  console.log("Object receipts require explicit capability and exact intent correlation PASS");
}

// Let multiple ACKs arrive before the corresponding projection. An outbox
// with atomic removal should need just one strict commit for this prefix.
{
  queue.length=0;timers.clear();
  const commits=[],seen=[];
  let release;
  const storage={...outbox,async removePrefix(entries){
    commits.push(entries.map(e=>e.receiptThrough));
    await new Promise(resolve=>{release=resolve});
    for(const entry of entries)await outbox.remove(entry.batch);
  }};
  const handle=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",outbox:storage,
    socket:()=>new FakeSocket(),onAppliedBatch:(batch,n)=>seen.push(n),
    schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
  const rows=[];
  for(let i=1;i<=3;i++)rows.push(await handle.enqueue([{...op,op_id:"group"+i,stroke_id:"group"+i}]));
  handle.start();await tick();
  const socket=sockets.at(-1);socket.open();ready(socket);snapshot(socket,0);caught(socket,0);await tick();
  ack(socket,rows[0],1);ack(socket,rows[1],2);await tick();
  assert.equal(commits.length,0);
  apply(socket,1,rows);await tick();
  assert.equal(JSON.stringify(commits),"[[1,2]]");
  assert.equal(seen.length,0);assert.equal(queue.length,3);
  socket.disconnect();release();await tick();
  assert.deepEqual(seen,[1,2]);assert.deepEqual(queue,[rows[2]]);
  handle.close();queue.length=0;
  console.log("Contiguous ACKs share one durable retirement, unacknowledged suffix survives reconnect PASS");
}

// Invisible preference is negotiated before admission, updated without reconnect,
// and reused on a reconnect. The ordinary protocol stays unchanged.
{
 timers.clear();let visible=false;
 const presence=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",presenceVisibility:()=>visible,
  socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:id=>timers.delete(id)});
 presence.start();await tick();const s=sockets.at(-1);s.open();assert.equal(JSON.parse(s.sent[0]).presence_visible,false);
 visible=true;presence.setPresenceVisible();assert.equal(s.sent.length,1);
 ready(s);assert.deepEqual(JSON.parse(s.sent[1]),{type:"presence_visibility",visible:true});
 snapshot(s,0);caught(s,0);visible=false;presence.setPresenceVisible();
 assert.deepEqual(JSON.parse(s.sent.at(-1)),{type:"presence_visibility",visible:false});assert.equal(presence.getState(),"online");
 presence.setPresenceVisible();assert.equal(s.sent.filter(x=>JSON.parse(x).type==="presence_visibility").length,2);
 s.disconnect();await tick();const retry=[...timers].find(([,v])=>v.ms===250);assert.ok(retry);timers.delete(retry[0]);retry[1].fn();await tick();
 const next=sockets.at(-1);next.open();assert.equal(JSON.parse(next.sent[0]).presence_visible,false);presence.close();
}

// Optional cursor exchange uses the same socket, never the durable outbox.
{
  const rows=[],focus=[];const jobs=new Map();let id=0;
  const cursor=createInkTransport({url:"wss://example.test/ink",token:async()=>"token",socket:()=>new FakeSocket(),cursorExchange:batch=>rows.push(batch),onFocus:command=>focus.push(command),schedule:(fn,ms)=>{jobs.set(++id,{fn,ms});return id},cancel:i=>jobs.delete(i)});
  const poll=()=>{const job=[...jobs].find(([,v])=>v.ms===300);assert.ok(job);jobs.delete(job[0]);job[1].fn()};
  cursor.start();await tick();const ws=sockets.at(-1);ws.open();assert.equal(JSON.parse(ws.sent[0]).cursor_exchange,true);assert.equal(cursor.canFocus(),false);ws.message({type:"ready",protocol:"lektrus-ink-v1",cursor_exchange:true,focus_view:true});snapshot(ws,0);caught(ws,0);await tick();
  cursor.setCursor(1,2);cursor.setCursor(3,4);poll();assert.deepEqual(JSON.parse(ws.sent.at(-1)),{type:"cursor_exchange",position:[3,4]});
  const count=ws.sent.length;poll();assert.equal(ws.sent.length,count,"one outstanding cursor query");
  ws.message({type:"cursor_exchange",cursors:[{user_id:"peer",name:"Peer",role:"editor",x:4,y:5}]});assert.equal(rows.at(-1)[0].userId,"peer");
  ws.bufferedAmount=32768;poll();assert.equal(ws.sent.length,count,"yield to ink backpressure");ws.bufferedAmount=0;poll();assert.equal(JSON.parse(ws.sent.at(-1)).position,null);
  const target="00000000-0000-4000-8000-000000000001";
  assert.equal(cursor.canFocus(),true);assert.equal(cursor.sendFocus([target],50,60,2),true);
  assert.deepEqual(JSON.parse(ws.sent.at(-1)),{type:"focus_view",targets:[target],center:[50,60],zoom:2});
  assert.equal(cursor.sendFocus([target],50,60,100),false);
  ws.message({type:"cursor_exchange",cursors:[],focus:{sender_name:"Teacher",center:[50,60],zoom:2}});
  assert.equal(focus.length,1);assert.equal(focus[0].centerX,50);assert.equal(focus[0].zoom,2);
  cursor.close();assert.equal(jobs.size,0);assert.equal(rows.at(-1).length,0);assert.equal(cursor.canFocus(),false);
}
