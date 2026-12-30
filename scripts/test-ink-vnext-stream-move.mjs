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
const {createConfirmedInkStore}=load("inkVNextStore");
const {createStreamingInkMove}=load("inkVNextStreamMove");
const {makeInkBatch}=load("inkVNextOutbox");
const page=(start,...effects)=>({type:"operations",head:start+effects.length-1,through:start+effects.length-1,batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]});
const store=createConfirmedInkStore(),peer=createConfirmedInkStore();
for(const view of [store,peer]){
  view.apply({type:"snapshot_begin",sequence:0,stroke_count:3});
  view.apply({type:"snapshot_part",sequence:0,records:["a","b","c"].map((id,i)=>({
    id,offset:0,points:[[i,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:1,finished:true,translation:[0,0],rotation:0}
  }))});
  view.apply({type:"snapshot_end",sequence:0});
}
let n=0,timer=0,now=0;const batches=[],timers=new Map(),errors=[];
const clock={now:()=>now,set:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},clear:id=>timers.delete(id)};
const tick=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
const fire=async()=>{const item=[...timers][0];assert.ok(item);timers.delete(item[0]);now+=item[1].ms;item[1].fn();await tick()};
const motion=createStreamingInkMove({confirmed:store,base:store,clock,canEdit:s=>s.id!=="c",newId:()=>"g"+(++n),
  enqueue:async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};batches.push(batch);return batch},
  onError:e=>errors.push(String(e))});
const a=store.get("a"),b=store.get("b"),c=store.get("c");
assert.throws(()=>motion.begin(["a","c"]),/target_unavailable/);
motion.begin(["a","b"]);
motion.update(10,20);motion.update(12,21);
assert.equal(motion.get("a").tail,a.tail);
assert.equal(motion.get("b").tail,b.tail);
assert.equal(motion.get("a").translation[0],12);
assert.equal(timers.size,1);
assert.equal([...timers.values()][0].ms,40,"initial coalescing interval");
await fire();
assert.equal(batches.length,1);
const effect=(batch,view)=>JSON.parse(batch.wire).operations.map(op=>{
  const s=view.get(op.stroke_id);
  return {type:"transform_stroke",stroke_id:op.stroke_id,generation:op.generation,
    translation:[s.translation[0]+op.dx,s.translation[1]+op.dy],rotation:s.rotation};
});
let seq=1;
function apply(batch){
  const effects=effect(batch,store),packet=page(seq,...effects);seq+=effects.length;
  store.apply(packet);peer.apply(packet);
}
motion.update(20,30);motion.update(30,40);
assert.equal(batches.length,1);assert.equal(timers.size,0);
apply(batches[0]);
assert.equal(peer.get("a").translation[0],12,"peer receives movement before release");
assert.equal(motion.get("a").translation[0],30,"local newest position not snapped backwards");
assert.equal(batches.length,1,"echo alone cannot advance durable group");
now+=150;
motion.appliedBatch(batches[0]);await tick();
assert.equal(timers.size,0,"slow retirement consumes throttle interval");
assert.equal(batches.length,2,"newest target sent immediately after slow ACK");
assert.ok(JSON.parse(batches[1].wire).operations.every(op=>op.generation===2&&op.dx===18&&op.dy===19));
motion.update(35,45);motion.finish();
apply(batches[1]);motion.appliedBatch(batches[1]);await tick();
assert.equal(batches.length,3,"release flushes newest unsent target after retirement");
apply(batches[2]);motion.appliedBatch(batches[2]);await tick();
assert.equal(motion.isBusy(),false);
assert.equal(store.get("a").translation[0],35);
assert.equal(peer.get("b").translation[1],45);
assert.equal(store.get("c"),c);
assert.equal(store.get("a").tail,a.tail);
// A foreign removal cancels the entire group and never resurrects it.
motion.begin(["a","b"]);motion.update(2,2);
const removal=page(seq++,{type:"erase",stroke_id:"a",generation:4});
store.apply(removal);peer.apply(removal);
assert.equal(motion.get("a"),undefined);
assert.equal(motion.get("b"),store.get("b"));
assert.equal(motion.isBusy(),false);assert.equal(timers.size,0);
assert.ok(errors.some(e=>e.includes("conflict")));
assert.equal(batches.length,3);
motion.begin(["b"]);motion.update(1,1);await fire();
assert.equal(batches.length,4);
motion.onBlocked("forbidden");
assert.equal(motion.get("b"),store.get("b"));
assert.ok(motion.recovery().operations.length===1);
motion.dispose();

// A quick ACK must wait only the remaining cadence, while idle ACKs must
// not create recurring timers. Fresh gesture retains its initial window.
const fast=createStreamingInkMove({confirmed:store,base:store,clock,canEdit:()=>true,newId:()=>"g"+(++n),
  enqueue:async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};batches.push(batch);return batch}});
fast.begin(["b"]);fast.update(1,2);await fire();
const quick=batches.at(-1),count=batches.length;
fast.update(2,3);now+=12;apply(quick);fast.appliedBatch(quick);await tick();
assert.equal(batches.length,count);
assert.equal([...timers.values()][0].ms,28,"quick ACK waits only remaining 28ms");
await fire();assert.equal(batches.length,count+1);
const idle=batches.at(-1);apply(idle);fast.appliedBatch(idle);await tick();
assert.equal(timers.size,0,"no extra timer with no unsent delta");
fast.update(3,4);assert.equal([...timers.values()][0].ms,40);
now+=10;fast.finish();await tick();
assert.equal(timers.size,0,"release bypasses remaining throttle");
assert.equal(batches.length,count+2);
apply(batches.at(-1));fast.appliedBatch(batches.at(-1));await tick();
assert.equal(fast.isBusy(),false);
fast.dispose();
console.log("Ink vNext streaming group: peer movement before release, coalescing, ACK gate, remaining cadence, final flush and conflict protection");


// On a delayed connection a second durable translate can follow the
// first. Confirmed pages may cover both before the first ACK retires.
for(const scenario of ["separate","combined","conflict","blocked","disconnected"]){
  const view=createConfirmedInkStore(),sent=[],done=[],failures=[];
  view.apply({type:"snapshot_begin",sequence:0,stroke_count:2});
  view.apply({type:"snapshot_part",sequence:0,records:["p","q"].map((id,i)=>({
    id,offset:0,points:[[i,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:1,finished:true,translation:[0,0],rotation:0}
  }))});
  view.apply({type:"snapshot_end",sequence:0});
  let latency=160;
  const drag=createStreamingInkMove({confirmed:view,base:view,clock,newId:()=>"m"+(++n),
    canEdit:()=>true,retirementMs:()=>latency,onError:e=>failures.push(String(e)),
    onCompleted:(before,after)=>done.push([before,after]),
    enqueue:async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};sent.push(batch);return batch}});
  drag.begin(["p","q"]);drag.update(10,0);await fire();
  drag.update(16,0);drag.update(20,0);
  assert.equal([...timers.values()][0].ms,80);
  if(scenario==="disconnected")latency=undefined;
  await fire();
  if(scenario==="disconnected"){
    assert.equal(sent.length,1);drag.dispose();continue;
  }
  assert.equal(sent.length,2);
  assert.ok(JSON.parse(sent[1].wire).operations.every(op=>op.generation===2&&op.dx===10));
  drag.update(23,0);drag.update(0,0);
  assert.equal(timers.size,0,"no third batch can outrun the oldest ACK");
  if(scenario==="blocked"){
    drag.onBlocked("forbidden");
    const saved=drag.recovery();
    assert.equal(saved.operations[0].generation,1);
    assert.equal(saved.following.operations[0].generation,2);
    assert.equal(drag.recoveryIntent().target[0],0);
    drag.dispose();continue;
  }
  const moved=(id,generation,x)=>({type:"transform_stroke",stroke_id:id,generation,translation:[x,0],rotation:0});
  const first=page(1,moved("p",1,10),moved("q",1,10));
  const second=page(3,moved("p",2,20),moved("q",2,20));
  if(scenario==="conflict"){
    view.apply(page(1,moved("p",1,10)));
    assert.match(failures[0],/stream_move_conflict/);
    assert.equal(drag.get("q"),view.get("q"));assert.equal(sent.length,2);
    drag.dispose();continue;
  }
  drag.finish();
  if(scenario==="combined")view.apply({...second,batches:[...first.batches,...second.batches]});
  else view.apply(first);
  assert.equal(drag.get("p").translation[0],0);
  drag.appliedBatch(sent[1]);assert.equal(drag.recovery().operations[0].generation,1);
  drag.appliedBatch(sent[0]);await tick();
  assert.equal(done.length,0);assert.equal(sent.length,2);
  if(scenario==="separate")view.apply(second);
  drag.appliedBatch(sent[1]);await tick();
  assert.equal(sent.length,3);
  assert.ok(JSON.parse(sent[2].wire).operations.every(op=>op.generation===3&&op.dx===-20));
  view.apply(page(5,moved("p",3,0),moved("q",3,0)));
  drag.appliedBatch(sent[2]);await tick();
  assert.equal(done.length,1);assert.equal(done[0][1].get("q"),view.get("q"));
  assert.equal(drag.isBusy(),false);assert.equal(timers.size,0);assert.deepEqual(failures,[]);
  drag.dispose();
}
console.log("Ink vNext delayed move: bounded successor, exact FIFO retirement, coalesced echoes and conflicts PASS");

// Ordinary-object streaming uses the same durable retirement contract.
{
  const {createStreamingObjectMove}=load("inkVNextObjectMove");
  const a=createConfirmedInkStore(undefined,true),b=createConfirmedInkStore(undefined,true);
  for(const view of [a,b]){
    view.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:3});
    view.apply({type:"object_pose_part",sequence:1,records:[
      {id:"note",generation:1,x:10,y:20},{id:"shape",generation:1,x:50,y:60},{id:"locked",generation:1,x:1,y:2}]});
    view.apply({type:"snapshot_end",sequence:1});
  }
  const sent=[],errors=[],completed=[],pending=new Map();let stamp=0,clockId=0,uid=0,cursor=2;
  const controller=createStreamingObjectMove({store:a,newId:()=>"object"+(++uid),
    clock:{now:()=>stamp,set(fn,ms){pending.set(++clockId,{fn,ms});return clockId},clear:id=>pending.delete(id)},
    canEdit:()=>true,bounds:id=>({width:100,height:40,locked:id==="locked"}),
    enqueue:async ops=>{const batch={...makeInkBatch("test","ordinary"+uid,ops),key:uid};sent.push(batch);return batch},
    onChange:()=>{},onError:e=>errors.push(String(e)),onCompleted:(before,after)=>completed.push([before,after])});
  const advance=async()=>{const item=[...pending][0];assert.ok(item);pending.delete(item[0]);stamp+=item[1].ms;item[1].fn();await tick()};
  function echo(batch){
    const ops=JSON.parse(batch.wire).operations;
    const packet=page(cursor,...ops.map(op=>({type:"object_pose",id:op.object_id,generation:op.generation+1,x:op.x,y:op.y})));
    cursor+=ops.length;a.apply(packet);b.apply(packet);
  }
  assert.throws(()=>controller.begin(["note","locked"]),/target_unavailable/);
  controller.begin(["note","shape"]);controller.update(10,20);controller.update(12,21);
  assert.equal(controller.getProjected("note").x,22);
  assert.equal(pending.size,1);await advance();assert.equal(sent.length,1);
  controller.update(30,40);echo(sent[0]);
  assert.equal(b.getObjectPose("note").x,22,"peer sees committed movement during held gesture");
  assert.equal(controller.getProjected("note").x,40,"latest local prediction is stable");
  assert.equal(sent.length,1,"echo alone is not retirement");
  stamp+=150;controller.appliedBatch(sent[0]);await tick();
  assert.equal(sent.length,2);
  assert.equal(JSON.parse(sent[1].wire).operations[0].generation,2);
  assert.equal(JSON.parse(sent[1].wire).operations[0].x,40);
  controller.update(35,45);controller.finish();
  echo(sent[1]);controller.appliedBatch(sent[1]);await tick();assert.equal(sent.length,3);
  echo(sent[2]);controller.appliedBatch(sent[2]);await tick();
  assert.equal(controller.isBusy(),false);assert.equal(controller.getProjected("note"),undefined);
  assert.equal(a.getObjectPose("note").x,45);assert.equal(b.getObjectPose("shape").y,105);
  assert.equal(completed.length,1);assert.equal(completed[0][0].get("note").x,10);assert.equal(completed[0][1].get("note").x,45);
  controller.begin(["note"]);controller.update(1,1);await advance();
  const retained=sent.at(-1),before=a.getObjectPose("note");
  const packet=page(cursor++,{type:"object_pose",id:"note",generation:before.generation+1,x:500,y:500});
  a.apply(packet);b.apply(packet);
  assert.ok(errors.some(e=>e.includes("conflict")));assert.equal(controller.isBusy(),false);
  assert.equal(controller.getProjected("note"),undefined);
  assert.equal(controller.recovery().operations[0].op_id,JSON.parse(retained.wire).operations[0].op_id);
  assert.equal(pending.size,0);assert.equal(a.getObjectPose("note").x,500);
  controller.dispose();
  console.log("Ordinary object streaming: group pre-release peer delivery, bounded coalescing, retirement and conflict retention PASS");
}

// Both halves of a mixed group must match the same expected position, even
// when the server coalesces two transactions or resumes with a fresh snapshot.
for(const scenario of ["objects","mixed","snapshot","snapshot-conflict","conflict","offline"]){
  const {createStreamingObjectMove}=load("inkVNextObjectMove");
  const mixed=scenario!=="objects";
  const store=createConfirmedInkStore(undefined,true,true);
  function snapshot(sequence,generation,x,y,text="Example"){
    store.apply({type:"snapshot_begin",sequence,stroke_count:Number(mixed),object_count:1+Number(!mixed)});
    if(mixed)store.apply({type:"snapshot_part",sequence,records:[{
      id:"line",offset:0,points:[[0,0],[1,1]],
      stroke:{generation,author:"teacher",kind:"pen",color:"#123456",weight:3,count:2,finished:true,
        translation:[x,y],rotation:0}
    }]});
    const body={kind:"text",createdBy:"teacher",text,width:30,height:30};
    const records=[{id:"note",generation,x:10+x,y:20+y,body}];
    if(!mixed)records.push({id:"shape",generation,x:30+x,y:40+y,body});
    store.apply({type:"object_pose_part",sequence,records});
    store.apply({type:"snapshot_end",sequence});
  }
  snapshot(1,1,0,0);
  let latency=160,sequence=1;
  const sent=[],errors=[],completed=[];
  const controller=createStreamingObjectMove({store,clock,newId:()=>"mixed"+(++n),
    canEdit:()=>true,canMoveInk:()=>true,bounds:()=>({width:30,height:30,locked:false}),
    retirementMs:()=>latency,onChange:()=>{},onError:error=>errors.push(String(error)),
    onCompleted:(before,after,ink)=>completed.push({before,after,ink}),
    enqueue:async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};sent.push(batch);return batch}});
  controller.begin(["note",mixed?"line":"shape"]);
  controller.update(5,3);
  await fire();
  controller.update(10,6);
  assert.equal([...timers.values()][0].ms,80);
  if(scenario==="offline")latency=undefined;
  await fire();
  if(scenario==="offline"){
    assert.equal(sent.length,1);
    controller.dispose();
    continue;
  }
  assert.equal(sent.length,2);
  assert.ok(JSON.parse(sent[1].wire).operations.every(op=>op.generation===2));
  controller.update(15,9);
  controller.finish();
  assert.equal(sent.length,2,"keep the latest target until there is room for it");

  function records(batch){
    return JSON.parse(batch.wire).operations.map(op=>({sequence:++sequence,effect:op.type==="object_translate"?
      {type:"object_pose",id:op.object_id,generation:op.generation+1,x:op.x,y:op.y}:op}));
  }
  const first=records(sent[0]),second=records(sent[1]);
  if(scenario==="conflict"||scenario==="snapshot-conflict"){
    if(scenario==="conflict")store.apply({type:"operations",head:2,through:2,batches:[[first[0]]]});
    else snapshot(sequence,3,10,6,"Edited elsewhere");
    assert.match(errors[0],/object_move_conflict/);
    assert.ok(controller.recovery().following.queued);
    assert.equal(controller.getProjectedInk("line"),undefined);
    assert.equal(sent.length,2);
    controller.dispose();
    continue;
  }
  if(scenario==="snapshot")snapshot(sequence,3,10,6);
  else store.apply({type:"operations",head:sequence,through:sequence,batches:[first,second]});
  controller.appliedBatch(sent[1]);
  assert.equal(sent.length,2,"an out-of-order callback cannot retire the first batch");
  controller.appliedBatch(sent[0]);await tick();
  assert.equal(sent.length,3,"release sends the final position after the oldest receipt");
  const final=records(sent[2]);
  store.apply({type:"operations",head:sequence,through:sequence,batches:[final]});
  controller.appliedBatch(sent[1]);await tick();
  assert.equal(completed.length,0);
  controller.appliedBatch(sent[2]);await tick();
  assert.deepEqual(errors,[],scenario);
  assert.equal(completed.length,1,scenario);
  assert.equal(store.getObjectPose("note").x,25);
  if(mixed){
    assert.equal(store.get("line").translation[0],15);
    assert.equal(completed[0].ink[0].before.translation[0],0);
  }else assert.equal(store.getObjectPose("shape").x,45);
  assert.equal(completed[0].after.get("note").generation,4);
  assert.equal(controller.isBusy(),false);
  controller.dispose();
}
console.log("Delayed object and mixed motion: bounded FIFO, exact group prefixes, snapshot recovery and final position PASS");
