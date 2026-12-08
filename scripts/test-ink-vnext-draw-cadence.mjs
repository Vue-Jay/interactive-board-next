import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/inkVNextLocal.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
const {createLocalInkProjection}=exports;
const style={id:"stroke",kind:"pen",color:"#123456",weight:3};
async function settle(){for(let i=0;i<12;i++)await Promise.resolve()}
function harness({hold=false}={}){
  let time=0,id=0,timerId=0,release;
  const queue=[],timers=new Map();
  const clock={now:()=>time,set:(fn,ms)=>{timers.set(++timerId,{fn,at:time+ms});return timerId},clear:id=>timers.delete(id)};
  const store={get:()=>undefined,getIds:()=>[],subscribeChanges:()=>()=>{}};
  const local=createLocalInkProjection({store,author:"teacher",clock,newId:()=>"op"+(++id),enqueue:async ops=>{
    const batch={wire:JSON.stringify({operations:ops})};
    queue.push({time,ops:JSON.parse(batch.wire).operations});
    if(hold&&queue.length===1)await new Promise(resolve=>{release=resolve});
    return batch;
  }});
  async function advance(target){
    assert.ok(target>=time);
    while(timers.size){
      const [key,event]=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      if(event.at>target)break;
      time=event.at;timers.delete(key);event.fn();await settle();
    }
    time=target;await settle();
  }
  return {local,queue,timers,advance,release:()=>release()};
}
function exact(h,points){
  const ops=h.queue.flatMap(batch=>batch.ops);
  assert.equal(ops[0].type,"begin");
  assert.equal(ops.at(-1).type,"finish");
  assert.equal(new Set(ops.map(op=>op.op_id)).size,ops.length);
  assert.ok(ops.every(op=>op.stroke_id===style.id&&op.generation===1));
  let count=0;
  for(const op of ops){
    if(op.type!=="begin")assert.equal(op.offset,count);
    count+=op.points?.length??0;
  }
  assert.deepEqual(ops.flatMap(op=>op.points??[]),points);
  assert.equal(h.local.recovery()[0].queued,points.length);
}
// First and isolated points dispatch after 8 ms; subsequent points before
// that deadline join the batch without postponing it.
const sparse=harness();
sparse.local.start(style,[0,0]);await sparse.advance(7);assert.equal(sparse.queue.length,0);
await sparse.advance(8);assert.equal(sparse.queue.length,1);
await sparse.advance(100);sparse.local.append(style.id,[[1,1]]);
await sparse.advance(104);sparse.local.append(style.id,[[2,2]]);
await sparse.advance(108);assert.deepEqual(sparse.queue.map(b=>b.time),[8,108]);
assert.deepEqual(sparse.queue[1].ops[0].points,[[1,1],[2,2]]);
await sparse.advance(109);sparse.local.append(style.id,[[3,3]]);
await sparse.advance(110);await sparse.local.finish(style.id);
assert.deepEqual(sparse.queue.map(b=>b.time),[8,108,110]);
await sparse.advance(200);assert.equal(sparse.queue.length,3);assert.equal(sparse.timers.size,0);
exact(sparse,[[0,0],[1,1],[2,2],[3,3]]);sparse.local.dispose();
// Dense samples coalesce without a timer-driven batch per input event.
const dense=harness();dense.local.start(style,[0,0]);
const points=[[0,0]];
for(let i=1;i<=10;i++){
  await dense.advance(i*16);points.push([i,i]);dense.local.append(style.id,[[i,i]]);
}
assert.deepEqual(dense.queue.map(b=>b.time),[8,41,73,105,137]);
await dense.local.finish(style.id);await dense.advance(220);
assert.equal(dense.queue.length,6);exact(dense,points);dense.local.dispose();
// A slow durable enqueue must not lose points sampled during the transaction,
// create a second writer, or delay explicit finish to another timer.
const held=harness({hold:true});held.local.start(style,[0,0]);await held.advance(8);
await held.advance(10);held.local.append(style.id,[[1,1]]);
await held.advance(20);held.local.append(style.id,[[2,2]]);
await held.advance(22);const finished=held.local.finish(style.id);
assert.equal(held.queue.length,1);held.release();await finished;
assert.deepEqual(held.queue.map(b=>b.time),[8,22]);
await held.advance(100);assert.equal(held.queue.length,2);exact(held,[[0,0],[1,1],[2,2]]);held.local.dispose();
const disposed=harness();disposed.local.start(style,[0,0]);disposed.local.dispose();await disposed.advance(100);
assert.equal(disposed.queue.length,0);assert.equal(disposed.timers.size,0);
console.log("Ink vNext draw cadence: sparse 8 ms, dense coalescing, immediate finish and in-flight sample recovery verified");
