import {readArchivedInkSource} from "./archived-ink-source.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const modules=new Map();
function load(name){
  if(modules.has(name))return modules.get(name);
  const output={};modules.set(name,output);
  vm.runInNewContext(ts.transpileModule(readArchivedInkSource(name),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports:output, require:path=>load(path.slice(2)),TextEncoder});
  return output;
}
const exports=load("inkVNextLocal");
const {createLocalInkProjection}=exports;
const style={id:"stroke",kind:"pen",color:"#123456",weight:3};
async function settle(){for(let i=0;i<12;i++)await Promise.resolve()}
function harness({hold=false,pressure=false,ackMs=200,drawInterval,retirementMs,confirmed}={}){
  let time=0,id=0,timerId=0,release;
  const queue=[],timers=new Map(),flights=[];
  const inFlightCount=()=>flights.filter(f=>f.sent<=time&&f.ack>time).length;
  const clock={now:()=>time,set:(fn,ms)=>{timers.set(++timerId,{fn,at:time+ms});return timerId},clear:id=>timers.delete(id)};
  const store={get:confirmed??(()=>undefined),getIds:()=>[],subscribeChanges:()=>()=>{}};
  const local=createLocalInkProjection({store,author:"teacher",clock,newId:()=>"op"+(++id),
    drawInterval,retirementMs,inFlightCount:pressure?inFlightCount:undefined,enqueue:async ops=>{
    const batch={wire:JSON.stringify({operations:ops})};
    queue.push({time,ops:JSON.parse(batch.wire).operations});
    // Simulate the unchanged four-batch FIFO window with a fixed retirement
    // delay. This is a deterministic pressure model, not a network benchmark.
    const sent=Math.max(time,flights.at(-4)?.ack??0);
    flights.push({sent,ack:sent+ackMs});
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
  return {local,queue,timers,flights,advance,release:()=>release()};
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
assert.deepEqual(dense.queue.map(b=>b.time),[8,33,58,83,108,133,158]);
await dense.local.finish(style.id);await dense.advance(220);
assert.equal(dense.queue.length,8);exact(dense,points);dense.local.dispose();
// A slow durable enqueue must not lose points sampled during the transaction,
// create a second writer, or delay explicit finish to another timer.
const held=harness({hold:true});held.local.start(style,[0,0]);await held.advance(8);
await held.advance(10);held.local.append(style.id,[[1,1]]);
await held.advance(20);held.local.append(style.id,[[2,2]]);
await held.advance(22);const finished=held.local.finish(style.id);
assert.equal(held.queue.length,1);assert.equal(held.timers.size,0);held.release();await finished;
assert.deepEqual(held.queue.map(b=>b.time),[8,22]);
await held.advance(100);assert.equal(held.queue.length,2);exact(held,[[0,0],[1,1],[2,2]]);held.local.dispose();
const disposed=harness();disposed.local.start(style,[0,0]);disposed.local.dispose();await disposed.advance(100);
assert.equal(disposed.queue.length,0);assert.equal(disposed.timers.size,0);
console.log("Ink vNext draw cadence: sparse 8 ms, dense coalescing, immediate finish and in-flight sample recovery verified");


// Under sustained input and delayed retirement, bounded coalescing keeps the
// existing FIFO from accumulating a tail. Every sampled point is preserved.
async function delayed(pressure){
  const h=harness({pressure,ackMs:200}),points=[[0,0]];
  h.local.start(style,points[0]);await h.advance(8);
  assert.equal(h.queue[0].time,8,"first point retains quick cadence");
  for(let i=1;i<=324;i++){
    await h.advance(i*48);points.push([i,i%2]);h.local.append(style.id,[points.at(-1)]);
    assert.equal(h.local.get(style.id).count,points.length,"local paint does not wait");
  }
  const released=324*48;
  await h.local.finish(style.id);await h.advance(released+100);
  assert.equal(h.queue.at(-1).time,released,"finish persists immediately");
  assert.equal(h.timers.size,0);
  exact(h,points);h.local.dispose();
  return {batches:h.queue.length,finishSendLag:h.flights.at(-1).sent-released};
}
const baseline=await delayed(false),adaptive=await delayed(true);
assert.ok(adaptive.batches<baseline.batches*.8,JSON.stringify({baseline,adaptive}));
assert.ok(adaptive.finishSendLag<baseline.finishSendLag,JSON.stringify({baseline,adaptive}));

// A pressure window is bounded and subsequent samples do not move its
// deadline. Once the network drains, isolated points use the 8ms path again.
const recovering=harness({pressure:true});
recovering.local.start(style,[0,0]);await recovering.advance(8);
await recovering.advance(48);recovering.local.append(style.id,[[1,1]]);
await recovering.advance(56);assert.equal(recovering.queue.length,2);
await recovering.advance(96);recovering.local.append(style.id,[[2,2]]);
await recovering.advance(120);recovering.local.append(style.id,[[3,3]]);
await recovering.advance(159);assert.equal(recovering.queue.length,2);
await recovering.advance(160);assert.equal(recovering.queue.length,3);
assert.deepEqual(recovering.queue.at(-1).ops[0].points,[[2,2],[3,3]]);
await recovering.advance(400);recovering.local.append(style.id,[[4,4]]);
await recovering.advance(408);assert.equal(recovering.queue.at(-1).time,408);
await recovering.local.finish(style.id);exact(recovering,[[0,0],[1,1],[2,2],[3,3],[4,4]]);
recovering.local.dispose();

// A release in the middle of a pressure window bypasses the timer.
const quickFinish=harness({pressure:true});
quickFinish.local.start(style,[0,0]);await quickFinish.advance(8);
await quickFinish.advance(48);quickFinish.local.append(style.id,[[1,1]]);
await quickFinish.advance(56);await quickFinish.advance(96);
quickFinish.local.append(style.id,[[2,2]]);
await quickFinish.advance(97);await quickFinish.local.finish(style.id);
assert.equal(quickFinish.queue.at(-1).time,97);assert.equal(quickFinish.timers.size,0);
exact(quickFinish,[[0,0],[1,1],[2,2]]);quickFinish.local.dispose();
console.log("Ink vNext pressure cadence: delayed FIFO model",JSON.stringify({baseline,adaptive}));

// At 90 ms retirement with three usable slots, 2 flights need 30 ms
// dispatch spacing, not a 64 ms hold starting at the latest sample.
const paced=harness({pressure:true,ackMs:90,drawInterval:()=>30});
paced.local.start(style,[0,0]);await paced.advance(8);
for(let i=1;i<=5;i++){
  await paced.advance(16*i);paced.local.append(style.id,[[i,i]]);
}
await paced.advance(93);
assert.deepEqual(paced.queue.map(b=>b.time),[8,33,63,93]);
await paced.local.finish(style.id);
exact(paced,Array.from({length:6},(_,i)=>[i,i]));paced.local.dispose();

// A multi-stroke paste validates all members before publishing, and seals
// the accepted points in one FIFO batch including long stroke continuations.
const pasted=harness();
const lines=[{style,points:[[3,5]]},{style:{...style,id:"high",kind:"marker"},points:Array.from({length:202},(_,i)=>[i,4])}];
assert.throws(()=>pasted.local.insert([...lines,{style:{...style,id:"bad"},points:[[NaN,0]]}]));
assert.equal(pasted.local.pendingCount(),0);assert.equal(pasted.queue.length,0);
await pasted.local.insert(lines);
assert.equal(pasted.queue.length,1);
assert.deepEqual(pasted.queue[0].ops.map(op=>op.type),["begin","finish","begin","append","finish"]);
assert.deepEqual(pasted.queue[0].ops.flatMap(op=>op.points??[]),lines.flatMap(line=>line.points));
assert.equal(pasted.timers.size,0);
pasted.local.dispose();

// Both slots were busy at the third sample. A confirmed prefix changes
// the estimate before the fallback timer fires. A later slower estimate
// cannot delay this sample. The fake transport releases after the callback.
for(const scenario of ["release","still-full","finish","dispose","blocked"]){
  let interval;
  const h=harness({pressure:true,drawInterval:()=>interval});
  h.local.start(style,[0,0]);await h.advance(8);
  await h.advance(32);h.local.append(style.id,[[1,1]]);await h.advance(40);
  await h.advance(64);h.local.append(style.id,[[2,2]]);
  assert.equal([...h.timers.values()][0].at,128);
  const retire=()=>h.local.appliedBatch({wire:JSON.stringify({operations:h.queue[1].ops})});
  await h.advance(70);retire();
  if(scenario!=="still-full")interval=40;
  if(scenario==="dispose")h.local.dispose();
  if(scenario==="blocked")h.local.onBlocked();
  if(scenario==="finish")await h.local.finish(style.id);
  await settle();
  if(scenario==="release"){
    assert.equal([...h.timers.values()][0].at,80);
    interval=62;retire();await settle();
    assert.equal([...h.timers.values()][0].at,80);
  }
  await h.advance(170);
  const expected={release:[8,40,80],"still-full":[8,40,128],finish:[8,40,70],blocked:[8,40],dispose:[8,40]};
  assert.deepEqual(h.queue.map(b=>b.time),expected[scenario]);
  assert.equal(h.timers.size,0);
  h.local.dispose();
}
console.log("Ink vNext pending samples: earlier dispatch on retirement, full-window, teardown and finish fences PASS");

// Around 192 ms RTT the measured spacing crosses 64 ms. This must not
// switch back to a fresh 64 ms wait on top of elapsed dispatch time.
const delayedLink=harness({pressure:true,drawInterval:()=>65});
delayedLink.local.start(style,[0,0]);await delayedLink.advance(8);
await delayedLink.advance(32);delayedLink.local.append(style.id,[[1,1]]);await delayedLink.advance(40);
await delayedLink.advance(64);delayedLink.local.append(style.id,[[2,2]]);
await delayedLink.advance(105);
assert.deepEqual(delayedLink.queue.map(b=>b.time),[8,40,105]);
await delayedLink.local.finish(style.id);
exact(delayedLink,[[0,0],[1,1],[2,2]]);delayedLink.local.dispose();

// A cold writer must not stack tiny transactions behind a slow begin.
// Each point is still painted immediately. A different stroke's retirement
// cannot release this one. Test the fallback, the real receipt and pen-up.
for(const scenario of ["cold","slow","receipt","finish","fast"]){
  let measured=scenario==="slow"?360:scenario==="fast"?60:undefined;
  let echoed;
  const h=harness({pressure:true,ackMs:360,retirementMs:()=>measured,
    drawInterval:()=>measured===undefined?undefined:Math.ceil(measured/3),confirmed:()=>echoed});
  const points=[[0,0]];
  h.local.start(style,points[0]);await h.advance(8);
  const begin=h.local.get(style.id);
  assert.equal(h.queue[0].time,8);
  for(let i=1;i<=6;i++){
    await h.advance(i*32);points.push([i,0]);h.local.append(style.id,[points.at(-1)]);
    assert.equal(h.local.get(style.id).count,points.length);
    if(i===2&&scenario==="slow"){
      h.local.appliedBatch({wire:JSON.stringify({operations:[{type:"finish",stroke_id:"previous"}]})});
      await settle();
    }
    if(i===2&&scenario==="receipt"){
      measured=56;echoed=begin;
      h.local.appliedBatch({wire:JSON.stringify({operations:h.queue[0].ops})});
      await settle();
    }
  }
  if(scenario==="receipt")assert.equal(h.queue[1].time,64);
  else if(scenario==="fast")assert.equal(h.queue[1].time,40);
  else{
    assert.equal(h.queue.length,1);
    if(scenario!=="finish"){
      await h.advance(264);
      assert.equal(h.queue.length,2);
      assert.deepEqual(h.queue[1].ops[0].points,points.slice(1));
    }
  }
  await h.local.finish(style.id);
  if(scenario==="finish")assert.equal(h.queue[1].time,192);
  assert.equal(h.timers.size,0);
  exact(h,points);h.local.dispose();
}
console.log("Ink vNext cold and slow writers coalesce until receipt, bounded timeout or finish PASS");

// Pace a measured link from the first outstanding packet. A sudden stall
// must leave the fourth transport slot free for all final points and finish.
for(const ackMs of [150,360]){
  let echoed;
  const h=harness({pressure:true,ackMs,retirementMs:()=>150,drawInterval:()=>50,confirmed:()=>echoed});
  const samples=[[0,0]];
  h.local.start(style,samples[0]);
  const begin=h.local.get(style.id);
  for(let i=1;i<=12;i++){
    await h.advance(i*16);samples.push([i,i]);h.local.append(style.id,[samples.at(-1)]);
    assert.equal(h.local.get(style.id).count,samples.length);
  }
  // With no simulated callbacks, receipt retirement is explicitly driven
  // below. Neither case should enqueue another packet on a still-full link.
  assert.deepEqual(h.queue.map(b=>b.time),[8,58,108]);
  if(ackMs===150){
    echoed=begin;
    h.local.appliedBatch({wire:JSON.stringify({operations:h.queue[0].ops})});
    await settle();await h.advance(192);
    assert.equal(h.queue.at(-1).time,192);
  }
  await h.advance(195);await h.local.finish(style.id);
  assert.equal(h.flights.at(-1).sent,195);
  assert.equal(h.timers.size,0);exact(h,samples);h.local.dispose();
}
console.log("Ink vNext measured pacing and reserved pen-up slot PASS");
