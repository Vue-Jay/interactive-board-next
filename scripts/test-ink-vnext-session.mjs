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
const {createInkSession}=load("inkVNextSession"),{makeInkBatch}=load("inkVNextOutbox");
const queue=[],sockets=[],timers=new Map();
let key=0,timer=0,id=0,seq=0;
const outbox={
  async enqueue(ops){const b={...makeInkBatch("test","req"+(++key),ops),key};queue.push(b);return b},
  async first(){return queue[0]},
  async peek(n){return queue.slice(0,n)},
  async remove(b){assert.equal(b,queue[0]);queue.shift()}
};
class FakeSocket{
  readyState=0;bufferedAmount=0;sent=[];
  constructor(){sockets.push(this)}
  send(raw){this.sent.push(raw)}
  close(){this.readyState=3}
  open(){this.readyState=1;this.onopen?.()}
  message(frame){this.onmessage?.({data:JSON.stringify(frame)})}
}
const old=await outbox.enqueue([{type:"begin",op_id:"old",stroke_id:"old",generation:1,kind:"pen",color:"#123456",weight:3,points:[[100,100]]}]);
const session=createInkSession({author:"teacher",url:"wss://example.test/ink",token:async()=>"token",socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:i=>timers.delete(i),newId:()=>"s"+(++id),
  canDraw:()=>true,canEdit:()=>true},outbox);
const style={kind:"pen",color:"#123456",weight:3};
const tick=async()=>{for(let i=0;i<80;i++)await Promise.resolve()};
assert.throws(()=>session.startDraw(style,[0,0]),/busy/);
session.start();await tick();const ws=sockets[0];ws.open();
ws.message({type:"ready",protocol:"lektrus-ink-v1"});
ws.message({type:"snapshot_begin",sequence:0,stroke_count:0});
ws.message({type:"snapshot_end",sequence:0});ws.message({type:"caught_up",sequence:0});
await tick();assert.equal(session.status().recovered,false);
assert.throws(()=>session.startDraw(style,[0,0]),/busy/);
function commit(batch){
  const operations=JSON.parse(batch.wire).operations;
  const records=operations.map(op=>{
    const s=session.get(op.stroke_id);
    const effect=op.type==="begin"?{...op,author:"teacher"}:
      op.type==="translate"?{type:"transform_stroke",stroke_id:op.stroke_id,generation:op.generation,translation:[op.dx,op.dy],rotation:0}:op;
    return {sequence:++seq,effect};
  });
  ws.message({type:"operations",head:seq,through:seq,batches:[records]});
  ws.message({type:"ack",request_id:batch.requestId,receipts:operations.map((op,i)=>({op_id:op.op_id,sequence:records[i].sequence,duplicate:false}))});
}
commit(old);await tick();assert.equal(session.status().recovered,true);
assert.equal(session.status().history.undo,0);
const a=session.startDraw(style,[0,0]);session.appendDraw([[1,1]]);
assert.ok(session.get(a));assert.throws(()=>session.beginMove([a]),/busy/);
await session.finishDraw();await tick();
const draw=queue[0];
assert.throws(()=>session.beginMove([a]),/busy/);
await assert.rejects(session.close(),/unfinished_gesture/);
commit(draw);await tick();
assert.ok(session.canUndo());assert.equal(session.status().history.undo,1);
session.beginMove([a]);session.updateMove(10,20);session.finishMove();await tick();
assert.equal(session.get(a).translation[0],10);
assert.throws(()=>session.startDraw(style,[3,3]),/busy/);
commit(queue[0]);await tick();
assert.equal(session.status().history.undo,2);
assert.equal(session.status().move,false);
const b=session.startDraw(style,[4,4]);await session.finishDraw();await tick();
const rejected=queue[0];
ws.message({type:"rejected",request_id:rejected.requestId,reason:"forbidden"});await tick();
assert.equal(session.status().state,"blocked");
assert.equal(session.get(a),undefined);assert.equal(session.get(b),undefined);
assert.equal(session.getIds().length,0);assert.equal(queue.length,1);
const saved=await session.close();
assert.ok(saved.draw.some(e=>e.stroke.id===b));
assert.equal(session.status().state,"closed");
assert.equal(queue.length,1);
console.log("Ink vNext composed session: catch-up and recovery gate, draw/move history, admission, permission denial and durable close");
