import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const modules=new Map();
function load(name){
  if(modules.has(name))return modules.get(name);
  const exports={};modules.set(name,exports);
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/"+name+".ts",import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports,require:path=>load(path.slice(2)),TextEncoder});
  return exports;
}
const {createInkTransport}=load("inkVNextTransport"),{makeInkBatch}=load("inkVNextOutbox");
const queue=[],sockets=[],timers=new Map();
let key=0,timer=0,removed=0;
const outbox={
  async enqueue(ops){const b={...makeInkBatch("test","req"+(++key),ops),key};queue.push(b);return b},
  async first(){return queue[0]},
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
