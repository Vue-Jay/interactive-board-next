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
assert.equal(session.canStartGesture("draw"),false);
assert.equal(session.canStartGesture("move"),false);
assert.throws(()=>session.startDraw(style,[0,0]),/busy/);
session.start();await tick();const ws=sockets[0];ws.open();
ws.message({type:"ready",protocol:"lektrus-ink-v1"});
ws.message({type:"snapshot_begin",sequence:0,stroke_count:0});
ws.message({type:"snapshot_end",sequence:0});ws.message({type:"caught_up",sequence:0});
await tick();assert.equal(session.status().recovered,false);
assert.throws(()=>session.startDraw(style,[0,0]),/busy/);
function commit(batch,acknowledge=true){
  const operations=JSON.parse(batch.wire).operations;
  const records=operations.map(op=>{
    const s=session.get(op.stroke_id);
    const effect=op.type==="begin"?{...op,author:"teacher"}:
      op.type==="translate"?{type:"transform_stroke",stroke_id:op.stroke_id,generation:op.generation,translation:[op.dx,op.dy],rotation:0}:op;
    return {sequence:++seq,effect};
  });
  ws.message({type:"operations",head:seq,through:seq,batches:[records]});
  const ack={type:"ack",request_id:batch.requestId,receipts:operations.map((op,i)=>({op_id:op.op_id,sequence:records[i].sequence,duplicate:false}))};
  if(acknowledge)ws.message(ack);
  return ack;
}
commit(old);await tick();assert.equal(session.status().recovered,true);
assert.equal(session.status().history.undo,0);
await assert.rejects(session.readBlockedRecovery(),/ink_recovery_requires_blocked_session/);
assert.equal(session.canStartGesture("draw"),true);
assert.equal(session.canStartGesture("move"),true);
assert.equal(session.canStartGesture("cut"),true);
const {normalizeInkPreferences,withInkSetting,inkStrokeStyle}=load("inkPreferences");
const prefs=withInkSetting(normalizeInkPreferences(null),"pen",{color:"#d13223",size:22});
const a=session.startDraw(inkStrokeStyle(prefs,"pen"),[0,0]);session.appendDraw([[1,1]]);
const nextPrefs=withInkSetting(prefs,"pen",{color:"#1755a4",size:.5});
assert.equal(inkStrokeStyle(nextPrefs,"pen").weight,.5);
assert.equal(inkStrokeStyle(nextPrefs,"marker").weight,22);
assert.equal(session.get(a).color,"#d13223");
assert.equal(session.get(a).weight,22);
assert.ok(session.get(a));assert.throws(()=>session.beginMove([a]),/busy/);
assert.equal(session.canStartGesture("draw"),false);
assert.equal(session.canStartGesture("move"),false);
await session.finishDraw();await tick();
const draw=queue[0];
const beginStyle=JSON.parse(draw.wire).operations.find(op=>op.type==="begin");
assert.equal(beginStyle.color,"#d13223");assert.equal(beginStyle.weight,22);
assert.throws(()=>session.beginMove([a]),/busy/);
await assert.rejects(session.close(),/unfinished_gesture/);
assert.equal(session.canStartGesture("draw"),true,"freehand remains pipelined");
assert.equal(session.canStartGesture("move"),false);
assert.equal(session.canStartGesture("cut"),false);
const delayedAck=commit(draw,false);await tick();
assert.equal(session.status().writable,true);
assert.equal(session.get(a).finished,true);
assert.equal(session.canStartGesture("move"),false,"durable echo alone is not retirement");
assert.equal(session.canStartGesture("cut"),false);
assert.throws(()=>session.beginMove([a]),/busy/);
ws.message(delayedAck);await tick();
assert.equal(session.canStartGesture("move"),true);
assert.equal(session.canStartGesture("cut"),true);
assert.ok(session.canUndo());assert.equal(session.status().history.undo,1);
session.beginMove([a]);session.updateMove(10,20);session.finishMove();await tick();
assert.equal(session.get(a).translation[0],10);
assert.throws(()=>session.startDraw(style,[3,3]),/busy/);
assert.equal(session.canStartGesture("draw"),false);
assert.equal(session.canStartGesture("move"),false);
commit(queue[0]);await tick();
assert.equal(session.canStartGesture("draw"),true);
assert.equal(session.canStartGesture("move"),true);
assert.equal(session.status().history.undo,2);
assert.equal(session.status().move,false);
const b=session.startDraw(style,[4,4]);await session.finishDraw();await tick();
const rejected=queue[0];
ws.message({type:"rejected",request_id:rejected.requestId,reason:"forbidden"});await tick();
assert.equal(session.status().state,"blocked");
assert.equal(session.canStartGesture("draw"),false);
assert.equal(session.canStartGesture("cut"),false);
assert.equal(session.get(a),undefined);assert.equal(session.get(b),undefined);
assert.equal(session.getIds().length,0);assert.equal(queue.length,1);
const exported=await session.readBlockedRecovery();
assert.equal(exported.blockedReason,"forbidden");
const exportedDraw=exported.draw.find(e=>e.stroke.id===b);
assert.ok(exportedDraw);
assert.equal("tail" in exportedDraw.stroke,false);
assert.deepEqual(JSON.parse(JSON.stringify(exportedDraw.points)),[[4,4]]);
assert.equal(queue[0].wire,rejected.wire,"export must not mutate or retire the queue");
const saved=await session.close();
await assert.rejects(session.readBlockedRecovery(),/ink_recovery_requires_blocked_session/);
assert.ok(saved.draw.some(e=>e.stroke.id===b));
assert.equal(session.status().state,"closed");
assert.equal(queue.length,1);
console.log("Ink vNext composed session: catch-up and recovery gate, draw/move history, admission, permission denial and durable close");


// Opt-in lock admission and explicit recovery of an immutable blocked FIFO.
queue.length=0;timers.clear();
const guardedOptions={author:"teacher",url:"wss://example.test/ink",token:async()=>"token",socket:()=>new FakeSocket(),
  schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:i=>timers.delete(i),newId:()=>"g"+(++id),
  canDraw:()=>true,canEdit:()=>true,guardMetadata:{refreshMs:1000}};
function guardRequest(socket){return socket.sent.map(x=>JSON.parse(x)).filter(x=>x.type==="guard_page").at(-1)}
function lockReply(socket,revision,head,locked_ids,status="page"){
  const req=guardRequest(socket);assert.ok(req);
  socket.message({type:"guard_page",request_id:req.request_id,revision,head,locked_ids,next_after:null,status});
}
function fireTimer(ms){
  const entry=[...timers].find(([,v])=>v.ms===ms);assert.ok(entry,"missing timer "+ms);
  timers.delete(entry[0]);entry[1].fn();
}
async function openGuarded(){
  const s=createInkSession(guardedOptions,outbox);s.start();await tick();
  const socket=sockets.at(-1);socket.open();socket.message({type:"ready",protocol:"lektrus-ink-v1"});
  socket.message({type:"snapshot_begin",sequence:4,stroke_count:2});
  socket.message({type:"snapshot_part",sequence:4,records:[
    {id:"locked",offset:0,points:[[0,0],[1,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:2,finished:true,translation:[0,0],rotation:0}},
    {id:"free",offset:0,points:[[100,100],[101,100]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:2,finished:true,translation:[0,0],rotation:0}},
  ]});
  socket.message({type:"snapshot_end",sequence:4});socket.message({type:"caught_up",sequence:4});
  await tick();assert.equal(s.status().writable,false);
  assert.equal(socket.sent.filter(x=>JSON.parse(x).type==="submit").length,0);
  return {s,socket};
}
let {s:gs,socket:gws}=await openGuarded();
assert.throws(()=>gs.startDraw(style,[0,0]),/busy/);
lockReply(gws,1,4,["locked"]);await tick();assert.ok(gs.status().writable);
assert.equal(gs.isLockedInk("locked"),true);
assert.throws(()=>gs.beginMove(["free","locked"]),/target_unavailable/);
gs.beginErase([0,0],2);gs.finishErase();await tick();
assert.ok(gs.get("locked"));assert.equal(queue.length,0,"locked ink is skipped by local eraser");
gs.beginMove(["free"]);gs.updateMove(10,20);gs.finishMove();await tick();
assert.equal(queue.length,1);const blockedBatch=queue[0];
assert.ok(gws.sent.includes(blockedBatch.wire));
fireTimer(1000);lockReply(gws,2,4,["free","locked"]);await tick();
assert.equal(gs.status().state,"blocked");assert.equal(gs.status().blockedReason,"protected_object");
assert.equal(gs.getIds().length,0);assert.equal(queue[0].wire,blockedBatch.wire);
const conflict=await gs.close();
assert.equal(conflict.move.operations[0].stroke_id,"free");assert.equal(conflict.moveIntent.target[0],10);
assert.equal(timers.size,0);

({s:gs,socket:gws}=await openGuarded());
lockReply(gws,2,4,["free","locked"]);await tick();
assert.equal(gs.status().state,"blocked");assert.equal(gs.status().blockedReason,"protected_object");
assert.equal(gws.sent.filter(x=>JSON.parse(x).type==="submit").length,0);
assert.equal(queue[0].wire,blockedBatch.wire);await gs.close();

({s:gs,socket:gws}=await openGuarded());
lockReply(gws,3,4,["locked"]);await tick();
assert.equal(gws.sent.at(-1),blockedBatch.wire,"explicit reopen after unlock retries exact immutable batch");
const retryOp=JSON.parse(blockedBatch.wire).operations[0];
gws.message({type:"operations",head:5,through:5,batches:[[{sequence:5,effect:{
  type:"transform_stroke",stroke_id:"free",generation:retryOp.generation,translation:[10,20],rotation:0}}]]});
gws.message({type:"ack",request_id:blockedBatch.requestId,receipts:[{op_id:retryOp.op_id,sequence:5,duplicate:false}]});
await tick();assert.equal(queue.length,0);assert.ok(gs.status().writable);assert.equal(gs.get("free").translation[0],10);

// A temporary lock on a completed local draw disables history, not deletes it.
const drawn=gs.startDraw(style,[4,4]);await gs.finishDraw();await tick();
const drawBatch=queue[0];const drawOps=JSON.parse(drawBatch.wire).operations;
const drawRecords=drawOps.map((op,i)=>({sequence:6+i,effect:op.type==="begin"?{...op,author:"teacher"}:op}));
const head=drawRecords.at(-1).sequence;
gws.message({type:"operations",head,through:head,batches:[drawRecords]});
gws.message({type:"ack",request_id:drawBatch.requestId,receipts:drawOps.map((op,i)=>({op_id:op.op_id,sequence:6+i,duplicate:false}))});
await tick();assert.ok(gs.canUndo());assert.equal(gs.status().history.undo,1);
fireTimer(1000);lockReply(gws,4,head,["locked",drawn]);await tick();
assert.equal(gs.canUndo(),false);assert.equal(gs.discardHistoryConflict("undo"),false);
assert.equal(gs.status().history.undo,1);assert.equal(gs.status().state,"online");
fireTimer(1000);lockReply(gws,5,head,["locked"]);await tick();assert.ok(gs.canUndo());
await gs.close();assert.equal(timers.size,0);

// No in-flight move is needed to discover a lock on an active selection.
({s:gs,socket:gws}=await openGuarded());lockReply(gws,5,4,["locked"]);await tick();
gs.beginMove(["free"]);gs.updateMove(2,3);
fireTimer(1000);lockReply(gws,6,4,["free","locked"]);await tick();
assert.equal(gs.status().state,"blocked");assert.equal(queue.length,0);
const unsent=await gs.close();assert.equal(unsent.moveIntent.target[0],2);assert.equal(unsent.moveIntent.target[1],3);
assert.equal(timers.size,0);
console.log("Ink vNext guarded session: admission, active move conflict, immutable explicit reopen and history unlock verified");


// An unfinished stroke can become protected after its first committed packet.
// Keep the unsent samples, cancel the cadence timer, do not manufacture a finish.
({s:gs,socket:gws}=await openGuarded());lockReply(gws,6,4,["locked"]);await tick();
const drawing=gs.startDraw(style,[3,3]);fireTimer(8);await tick();
const firstDraw=queue[0],firstOp=JSON.parse(firstDraw.wire).operations[0];
assert.equal(firstOp.type,"begin");
gws.message({type:"operations",head:5,through:5,batches:[[{sequence:5,effect:{...firstOp,author:"teacher"}}]]});
gws.message({type:"ack",request_id:firstDraw.requestId,receipts:[{op_id:firstOp.op_id,sequence:5,duplicate:false}]});
await tick();assert.equal(queue.length,0);
gs.appendDraw([[4,4],[5,5]]);const sentBeforeLock=gws.sent.length;
fireTimer(1000);lockReply(gws,7,5,["locked",drawing]);await tick();
assert.equal(gs.status().state,"blocked");assert.equal(queue.length,0);
assert.equal(gws.sent.length,sentBeforeLock+1,"only the metadata refresh, no append or synthetic finish");
assert.equal(timers.size,0);
const blockedSamples=await gs.readBlockedRecovery();
assert.deepEqual(JSON.parse(JSON.stringify(blockedSamples.draw[0].points)),[[3,3],[4,4],[5,5]]);
assert.equal(blockedSamples.draw[0].queued,1);
assert.equal(queue.length,0);
const samples=await gs.close();
assert.equal(samples.draw[0].stroke.id,drawing);assert.equal(samples.draw[0].points.length,3);
assert.equal(samples.draw[0].queued,1);

// A lock on the source of an outstanding cut must preserve that exact cut
// and unsent trajectory. There is no implicit commit/rollback on the client.
({s:gs,socket:gws}=await openGuarded());lockReply(gws,7,4,["locked"]);await tick();
gs.beginErase([100,100],3);await tick();assert.equal(queue.length,1);
const pendingCut=queue[0];gs.updateErase([104,100]);
const displayedBeforeBlock=[...gs.getIds()];let blockedHint;
const stopHint=gs.subscribeChanges((keys,snapshot)=>{if(snapshot&&gs.status().state==="blocked")blockedHint=new Set(keys)});
fireTimer(1000);lockReply(gws,8,4,["free","locked"]);await tick();
assert.equal(gs.status().state,"blocked");assert.equal(queue[0].wire,pendingCut.wire);
assert.ok(blockedHint&&displayedBeforeBlock.every(id=>blockedHint.has(id)),"snapshot invalidates displayed IDs");stopHint();
const exportedCut=await gs.readBlockedRecovery();
assert.ok(exportedCut.erase.flight);assert.equal(exportedCut.erase.pending.length,1);
assert.equal(queue[0].wire,pendingCut.wire);
const erased=await gs.close();assert.ok(erased.erase.flight);
assert.equal(erased.erase.pending.length,1);assert.equal(erased.erase.invalid,true);
assert.equal(timers.size,0);
console.log("Ink vNext guarded active drawing and erasing: retained samples/trajectory and stopped further writes");


// A very long immutable point chain must not enter the JSON export.
const {flattenRecoveryDraw}=load("inkVNextRecoveryExport");
let tail=null;const longPoints=[];
for(let i=0;i<50000;i++){const point=[i,i%2];longPoints.push(point);tail={previous:tail,points:[point]}}
const longExport=flattenRecoveryDraw([{stroke:{id:"long",count:longPoints.length,tail},points:longPoints,queued:49999,hidden:true}]);
const roundTrip=JSON.parse(JSON.stringify(longExport));
assert.equal(roundTrip[0].points.length,50000);
assert.equal(roundTrip[0].queued,49999);
assert.equal(roundTrip[0].hidden,true);
assert.equal("tail" in roundTrip[0].stroke,false);
assert.deepEqual(roundTrip[0].points.at(-1),[49999,1]);
console.log("Ink vNext recovery export: blocked-only, original samples, immutable FIFO and bounded-depth long stroke");


// Explicit negotiated ordinary movement is owned by the existing session and FIFO.
{
  queue.length=0;timers.clear();
  const board="00000000-0000-0000-0000-000000000001";
  const s=createInkSession({author:"teacher",url:"ws://localhost/ink",token:async()=>"token",pilotEpoch:1,expectedBoard:board,
    objectMotion:true,objectBounds:id=>({width:100,height:40,locked:id==="locked"}),
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:i=>timers.delete(i),
    newId:()=>"ordinary"+(++id),canDraw:()=>true,canEdit:()=>true},outbox);
  s.start();await tick();const socket=sockets.at(-1);socket.open();
  socket.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:1,board_id:board,object_motion:true});
  socket.message({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:2});
  socket.message({type:"object_pose_part",sequence:1,records:[{id:"note",generation:1,x:10,y:20},{id:"locked",generation:1,x:0,y:0}]});
  socket.message({type:"snapshot_end",sequence:1});socket.message({type:"caught_up",sequence:1});
  await tick();assert.equal(s.canStartGesture("objectMove"),true);
  assert.throws(()=>s.beginObjectMove(["locked"]),/target_unavailable/);
  const {beginBoardAppAuthorityMove}=load("boardAppAuthorityMove");
  const {rebuildBoardConnector}=load("boardConnectorProjection");
  const note={id:"note",kind:"text",x:10,y:20,width:100,height:40,text:"",createdBy:"teacher"};
  const locked={...note,id:"locked",x:0,y:0,locked:true};
  const image={...note,id:"image",kind:"image"};
  for(const [items,ids,permit] of [
    [[note],["note"],()=>false],[[{...note,x:11}],["note"],()=>true],
    [[note],["note","note"],()=>true],[[note,locked],["note","locked"],()=>true],
    [[{...note,groupId:"g"}],["note"],()=>true],[[note,image],["note","image"],()=>true],
  ])assert.throws(()=>beginBoardAppAuthorityMove(s,items,ids,permit),/boardapp_authority_move/);
  assert.equal(queue.length,0);assert.equal(s.status().pointer,null);
  const oldConnector={id:"link",kind:"connector",x:0,y:0,width:40,height:30,text:"label",createdBy:"student",
    connectorStyle:"double",connectorRouting:"elbow",arrowHeadStyle:"diamond",arrowHeadSize:17,
    connectorStartBinding:{itemId:"note",nx:1,ny:.5},connectorEndBinding:{itemId:"image",nx:0,ny:.5},groupId:"g",notes:"keep"};
  const rebuilt=rebuildBoardConnector(oldConnector,{x:10,y:15},{x:120,y:45},oldConnector.connectorStartBinding,undefined);
  assert.equal(rebuilt.createdBy,"student");assert.equal(rebuilt.arrowHeadStyle,"diamond");assert.equal(rebuilt.arrowHeadSize,17);
  assert.equal(rebuilt.groupId,"g");assert.equal(rebuilt.notes,"keep");assert.equal(rebuilt.connectorRouting,"elbow");
  assert.equal(rebuilt.connectorEndBinding,undefined);assert.equal(oldConnector.connectorEndBinding.itemId,"image");
  assert.deepEqual([rebuilt.x+rebuilt.connectorEnd.x,rebuilt.y+rebuilt.connectorEnd.y],[120,45]);
  // Expanded native ordinary kinds must be admitted by the actual BoardApp
  // adapter, not merely by server pose validation.
  for(const kind of ["table","frame","connector"]){
    const item={...note,kind};
    let began=0,finished=0;
    const fake={status:()=>({writable:true}),canStartGesture:()=>true,
      getConfirmedObjectPose:()=>({id:"note",generation:1,x:10,y:20,body:{kind}}),
      beginObjectMove:()=>{began++},updateObjectMove:()=>{},finishObjectMove:()=>{finished++}};
    const m=beginBoardAppAuthorityMove(fake,[item],["note"],()=>true);
    m.update(1,1);m.finish();assert.equal(began,1);assert.equal(finished,1);
    assert.throws(()=>beginBoardAppAuthorityMove({...fake,getConfirmedObjectPose:()=>({id:"note",generation:1,x:10,y:20})},[item],["note"],()=>true),/boardapp_authority_move_target/);
  }
  const ordinaryMove=beginBoardAppAuthorityMove(s,[note],["note"],()=>true);
  ordinaryMove.update(10,20);
  assert.equal(s.mixedObjectMove().getProjected("note").x,20);
  assert.equal(s.status().pointer,"objectMove");assert.equal(s.canStartGesture("draw"),false);
  fireTimer(40);await tick();assert.equal(queue.length,1);
  const batch=queue[0],op=JSON.parse(batch.wire).operations[0];
  assert.equal(op.type,"object_translate");assert.equal(op.generation,1);
  socket.message({type:"operations",head:2,through:2,batches:[[{sequence:2,effect:{
    type:"object_pose",id:"note",generation:2,x:20,y:40,own_op_id:op.op_id}}]]});
  assert.equal(s.status().pointer,"objectMove");assert.equal(queue.length,1);
  ordinaryMove.finish();ordinaryMove.finish();
  assert.throws(()=>ordinaryMove.update(5,5),/boardapp_authority_move_finished/);
  socket.message({type:"ack",request_id:batch.requestId,receipts:[{op_id:op.op_id,sequence:2,duplicate:false}]});
  await tick();assert.equal(queue.length,0);assert.equal(s.status().move,false);
  assert.equal(s.mixedObjectMove().getProjected("note"),undefined);
  assert.equal(s.canStartGesture("draw"),true);assert.equal(s.canUndo(),true);
  assert.equal(s.status().history.undo,1);
  let head=2;
  for(const direction of ["undo","redo"]){
    await s[direction]();await tick();assert.equal(queue.length,1);
    const command=queue[0],op=JSON.parse(command.wire).operations[0];
    assert.equal(op.type,"object_translate");assert.equal(op.generation,head);
    assert.deepEqual([op.x,op.y],direction==="undo"?[10,20]:[20,40]);
    head++;
    socket.message({type:"operations",head,through:head,batches:[[{sequence:head,effect:{
      type:"object_pose",id:"note",generation:op.generation+1,x:op.x,y:op.y,own_op_id:op.op_id}}]]});
    assert.equal(s.status().history.pending,true);assert.equal(s.canStartGesture("draw"),false);
    socket.message({type:"ack",request_id:command.requestId,receipts:[{op_id:op.op_id,sequence:head,duplicate:false}]});
    await tick();assert.equal(queue.length,0);assert.equal(s.status().history.pending,false);
  }
  assert.equal(s.canUndo(),true);assert.equal(s.canRedo(),false);
  await s.close();assert.equal(timers.size,0);
  console.log("Negotiated object gesture and personal Undo/Redo use session admission, durable queue and applied watermark PASS");
}

// Keep a mixed selection atomic without a negotiated operation for
// both kinds. Two individually allowed gestures are not a group movement.
{
  queue.length=0;timers.clear();
  const board="00000000-0000-0000-0000-000000000001";
  const s=createInkSession({author:"teacher",url:"ws://localhost/ink",token:async()=>"token",pilotEpoch:1,expectedBoard:board,
    objectMotion:true,objectBounds:()=>({width:100,height:40,locked:false}),
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:i=>timers.delete(i),
    newId:()=>"mixed"+(++id),canDraw:()=>true,canEdit:()=>true},outbox);
  s.start();await tick();const socket=sockets.at(-1);socket.open();
  socket.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:1,board_id:board,object_motion:true});
  socket.message({type:"snapshot_begin",sequence:3,stroke_count:1,object_count:1});
  socket.message({type:"snapshot_part",sequence:3,records:[
    {id:"ink",offset:0,points:[[0,0],[10,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:2,finished:true,translation:[0,0],rotation:0}}
  ]});
  socket.message({type:"object_pose_part",sequence:3,records:[{id:"shape",generation:1,x:10,y:20}]});
  socket.message({type:"snapshot_end",sequence:3});socket.message({type:"caught_up",sequence:3});
  await tick();
  assert.equal(s.canStartGesture("move"),true);
  assert.equal(s.canStartGesture("objectMove"),true);
  const stroke=s.getConfirmedInk("ink"),pose=s.getConfirmedObjectPose("shape");
  assert.ok(stroke?.finished);assert.equal(pose?.generation,1);
  const {beginBoardAppAuthorityMove}=load("boardAppAuthorityMove");
  const {projectAuthorityStroke}=load("boardAppAuthorityProjection");
  const {canBindInkEdit}=load("inkVNextOutbox");
  const items=[projectAuthorityStroke(stroke),{id:"shape",kind:"shape",x:10,y:20,width:100,height:40,text:""}];
  for(const ids of [["ink","shape"],["shape","ink"]]){
    assert.throws(()=>beginBoardAppAuthorityMove(s,items,ids,()=>true),/boardapp_authority_move_unavailable/);
    await tick();
    assert.equal(s.getConfirmedInk("ink"),stroke);
    assert.equal(s.getConfirmedObjectPose("shape"),pose);
    assert.equal(s.status().pointer,null);assert.equal(s.status().history.undo,0);
    assert.equal(queue.length,0);
  }
  const a={type:"translate",stroke_id:"ink",op_id:"move-ink",generation:1,dx:36,dy:72};
  const b={type:"object_translate",object_id:"shape",op_id:"move-shape",generation:1,x:46,y:92};
  assert.equal(canBindInkEdit([a],true),true);
  assert.equal(canBindInkEdit([b],true),true);
  assert.equal(canBindInkEdit([a,b],true),false);
  assert.equal(canBindInkEdit([b,a],true),false);
  await s.close();
  console.log("Without negotiation the mixed selection sends no partial movement and leaves history intact");
}

// BoardApp's selected IDs, local projections and one personal history entry
// all use the same composed session when the server offers mixed movement.
{
  queue.length=0;timers.clear();
  const board="00000000-0000-0000-0000-000000000001";
  const interrupted=[];
  const storage={...outbox,async enqueueEdit(ops){
    const row=await outbox.enqueue(ops.map((op,i)=>({...op,op_id:"d2_"+(i===0?"Y":"Z").repeat(110)})));
    return Object.assign(row,{intentIds:ops.map(o=>o.op_id)});
  }};
  const s=createInkSession({author:"teacher",url:"ws://localhost/ink",token:async()=>"token",pilotEpoch:1,expectedBoard:board,
    objectMotion:true,objectBounds:()=>({width:100,height:40,locked:false}),
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:i=>timers.delete(i),
    newId:()=>"mixUI"+(++id),canDraw:()=>true,canEdit:()=>true,onError:error=>interrupted.push(error)},storage);
  s.start();await tick();const socket=sockets.at(-1);socket.open();
  socket.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:1,board_id:board,object_motion:true,
    edit_receipts:2,object_receipts:2,mixed_translation:true});
  socket.message({type:"snapshot_begin",sequence:3,stroke_count:1,object_count:1});
  socket.message({type:"snapshot_part",sequence:3,records:[
    {id:"ink",offset:0,points:[[0,0],[10,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:2,finished:true,translation:[0,0],rotation:0}}
  ]});
  socket.message({type:"object_pose_part",sequence:3,records:[{id:"shape",generation:1,x:10,y:20}]});
  socket.message({type:"snapshot_end",sequence:3});socket.message({type:"caught_up",sequence:3});
  await tick();assert.equal(s.canStartGesture("mixedMove"),true);
  const {beginBoardAppAuthorityMove}=load("boardAppAuthorityMove");
  const {projectAuthorityStroke}=load("boardAppAuthorityProjection");
  const items=[projectAuthorityStroke(s.getConfirmedInk("ink")),{id:"shape",kind:"shape",x:10,y:20,width:100,height:40,text:""}];
  assert.throws(()=>beginBoardAppAuthorityMove(s,items,["ink","shape"],it=>it.id!=="shape"),/boardapp_authority_move_target/);
  const drag=beginBoardAppAuthorityMove(s,items,["ink","shape"],()=>true);
  assert.equal(s.canStartGesture("draw"),false);
  drag.update(36,72);
  assert.equal(s.get("ink").translation[0],36);
  assert.equal(s.mixedObjectMove().getProjected("shape").y,92);
  assert.equal(s.getConfirmedInk("ink").translation[0],0);
  assert.equal(s.getConfirmedObjectPose("shape").y,20);
  fireTimer(40);await tick();
  assert.equal(queue.length,1);
  let head=3;
  const settle=async(inkX,inkY,shapeX,shapeY)=>{
    const row=queue[0],ops=JSON.parse(row.wire).operations;
    assert.deepEqual(ops.map(op=>op.type),["translate","object_translate"]);
    socket.message({type:"operations",head:head+2,through:head+2,batches:[[
      {sequence:head+1,effect:{type:"transform_stroke",stroke_id:"ink",generation:ops[0].generation,translation:[inkX,inkY],rotation:0,own_op_id:ops[0].op_id}},
      {sequence:head+2,effect:{type:"object_pose",id:"shape",generation:ops[1].generation+1,x:shapeX,y:shapeY,own_op_id:ops[1].op_id}}
    ]]});await tick();assert.equal(queue.length,1);
    socket.message({type:"ack",request_id:row.requestId,receipts:ops.map((op,i)=>({op_id:op.op_id,sequence:head+i+1,duplicate:false}))});
    head+=2;await tick();assert.equal(queue.length,0);
  };
  await settle(36,72,46,92);
  assert.equal(s.status().pointer,"mixedMove");assert.equal(s.status().history.undo,0);
  drag.finish();drag.finish();
  assert.equal(s.status().history.undo,1);
  assert.equal(s.canStartGesture("draw"),true);
  await s.undo();await tick();await settle(0,0,10,20);
  assert.equal(s.status().history.undo,0);
  await s.redo();await tick();await settle(36,72,46,92);
  assert.equal(s.status().history.undo,1);
  assert.equal(s.getConfirmedObjectPose("shape").x,46);
  const movedItems=[projectAuthorityStroke(s.getConfirmedInk("ink")),{...items[1],x:46,y:92}];
  const pendingGesture=beginBoardAppAuthorityMove(s,movedItems,["ink","shape"],()=>true);
  pendingGesture.update(5,5);
  assert.equal(queue.length,0);
  socket.message({type:"operations",head:head+1,through:head+1,batches:[[
    {sequence:head+1,effect:{type:"object_pose",id:"shape",generation:s.getConfirmedObjectPose("shape").generation+1,x:92,y:124}}
  ]]});
  await tick();
  assert.equal(queue.length,0);
  assert.equal(s.get("ink").translation[0],36);
  assert.equal(s.mixedObjectMove().getProjected("shape"),undefined);
  assert.equal(s.status().state,"online");assert.equal(s.status().writable,true);
  assert.equal(interrupted.at(-1)?.constructor.name,"MixedTranslationInterruption");
  pendingGesture.update(10,10);pendingGesture.finish();
  assert.equal(queue.length,0);
  assert.equal(s.canStartGesture("draw"),true);
  assert.equal(s.canUndo(),false,"Never undo the foreign figure move");
  assert.equal(interrupted.at(-1)?.hasCommittedStep,false);
  head++;
  const refreshed=[projectAuthorityStroke(s.getConfirmedInk("ink")),{...items[1],x:92,y:124}];
  const next=beginBoardAppAuthorityMove(s,refreshed,["ink","shape"],()=>true);
  next.update(20,25);fireTimer(40);await tick();
  await settle(56,97,112,149);
  assert.equal(s.status().pointer,"mixedMove");
  assert.equal(queue.length,0);
  socket.message({type:"operations",head:head+1,through:head+1,batches:[[
    {sequence:head+1,effect:{type:"object_pose",id:"shape",generation:s.getConfirmedObjectPose("shape").generation+1,x:111,y:135}}
  ]]});await tick();head++;
  assert.equal(interrupted.at(-1)?.hasCommittedStep,true);
  assert.equal(s.getConfirmedInk("ink").translation[0],56);
  assert.equal(s.getConfirmedObjectPose("shape").x,111);
  assert.equal(s.status().history.undo,1,"Do not invent an undo for the overwritten group");
  assert.equal(s.canUndo(),false);
  next.finish();
  assert.equal(s.canStartGesture("draw"),true);
  assert.equal(s.status().state,"online");assert.equal(queue.length,0);
  s.beginMove(["ink"]);s.updateMove(8,8);
  assert.equal(queue.length,0);
  socket.message({type:"operations",head:head+1,through:head+1,batches:[[
    {sequence:head+1,effect:{type:"transform_stroke",stroke_id:"ink",generation:s.getConfirmedInk("ink").generation,
      translation:[90,130],rotation:0}}
  ]]});await tick();head++;
  assert.equal(interrupted.at(-1)?.constructor.name,"BoardMotionInterruption");
  assert.equal(interrupted.at(-1)?.hasCommittedStep,false);
  s.updateMove(10,10);s.finishMove();
  assert.equal(s.get("ink").translation[0],90);
  assert.equal(s.status().state,"online");assert.equal(s.canStartGesture("draw"),true);
  assert.equal(queue.length,0);
  await s.close();
  assert.equal(timers.size,0);
  console.log("Composed session: negotiated BoardApp mixed movement, local ink and pose projection, one exact undo/redo PASS");
}

// A new JS session can recover exact durable bytes, not a pre-reload
// geometric witness. A terminal refusal retires the row with a notice;
// it must not regenerate an eraser gesture from a newer snapshot.
{
  timers.clear();
  const board="37c33247-0c44-4bb7-ac51-2c8a47a823d1",notices=[];
  const persisted={...makeInkBatch("test","reopened-cut",[
    {type:"cut_sweep",op_id:"d2_"+"a".repeat(110),stroke_id:"original",generation:1,
      offset:2,x:10,y:2,end_x:10,end_y:2,radius:4,children:["local-left","local-right"]}
  ]),key:++key,intentIds:["old-cut"]};
  const rows=[persisted],retained=[];
  const recovered=createInkSession({
    author:"teacher",expectedBoard:board,pilotEpoch:1,url:"wss://example.test/ink",token:async()=>"token",
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:i=>timers.delete(i),
    newId:()=>"reload"+(++id),canDraw:()=>true,canEdit:()=>true,onError:e=>notices.push(e.message),
  },{
    ...outbox,async enqueueEdit(){throw Error("never synthesize an edit on reload")},
    async first(){return rows[0]},async peek(n){return rows.slice(0,n)},
    async remove(){throw Error("a refusal is not an ACK")},
    async settleRejectedSweep(proof){assert.equal(proof.batch,rows.shift());retained.push(proof.batch.wire)},
  });
  const welcome={
    type:"ready",protocol:"lektrus-ink-v1",board_id:board,pilot_epoch:1,edit_receipts:2,terminal_sweep_rejection:true,
  };
  recovered.start();await tick();
  let ws=sockets.at(-1);ws.open();ws.message(welcome);
  const stroke={generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:2,
    finished:true,translation:[0,0],rotation:0};
  ws.message({type:"snapshot_begin",sequence:8,stroke_count:2});
  ws.message({type:"snapshot_part",sequence:8,records:[
    {id:"remote-descendant",offset:0,points:[[15,0],[30,0]],stroke},
    {id:"new-neighbor",offset:0,points:[[15,3],[30,3]],stroke},
  ]});
  ws.message({type:"snapshot_end",sequence:8});ws.message({type:"caught_up",sequence:8});
  await tick();
  assert.equal(recovered.status().writable,false);
  assert.ok(ws.sent.includes(persisted.wire));
  ws.message({type:"rejected",request_id:persisted.requestId,
    reason:"missing_or_stale_stroke",terminal_sweep:true,observed_head:8});
  await tick();assert.deepEqual(rows,[persisted]);assert.deepEqual(retained,[]);
  fireTimer(250);await tick();ws=sockets.at(-1);ws.open();ws.message(welcome);
  ws.message({type:"caught_up",sequence:8});await tick();
  assert.deepEqual(retained,[persisted.wire]);assert.equal(rows.length,0);
  assert.ok(!ws.sent.some(raw=>JSON.parse(raw).type==="submit"));
  assert.deepEqual(JSON.parse(JSON.stringify(recovered.getIds())),["remote-descendant","new-neighbor"]);
  assert.equal(recovered.canUndo(),false);assert.equal(recovered.canStartGesture("draw"),true);
  assert.equal(notices.length,1);assert.match(notices[0],/не сохранилась.*повторить/);
  await recovered.close();
  assert.equal(timers.size,0);
  console.log("Reload after an unsolved sweep: no guessed rebase, no fabricated history, local notice and editing available PASS");
}

{
  const {waitForCredentialPen}=load("boardPendingCredentialPen");
  let time=0,frameId=0,frames=new Map(),seen=[],notices=[],active=true;
  const faked={connectionEpoch:6,credentialRecoveryEpoch:7,state:"offline",writable:false};
  const clock={now:()=>time,frame(f){frames.set(++frameId,f);return frameId},cancel:i=>frames.delete(i)};
  const step=(ms=16)=>{
    time+=ms;
    const queue=[...frames.values()];frames.clear();
    for(const f of queue)f();
  };
  const writer={
    status:()=>faked,canStartGesture:()=>faked.writable,
    startDraw:(s,p)=>seen.push(["begin",s,p]),
    appendDraw:points=>seen.push(["append",JSON.stringify(points)]),
    async finishDraw(){seen.push(["finish"])}
  };
  const start=()=>waitForCredentialPen(writer,style,[3,7],msg=>notices.push(msg),()=>active,clock);
  const admit=()=>Object.assign(faked,{connectionEpoch:7,writable:true,state:"online"});
  const pending=start();assert.ok(pending);
  pending.append([[4,8],[5,9]]);pending.release();step();
  assert.deepEqual(seen,[]);admit();step();
  assert.deepEqual(seen,[["begin",style,[3,7]],["append","[[4,8],[5,9]]"],["finish"]]);
  step();assert.equal(seen.length,3);
  const reset=()=>{
    Object.assign(faked,{connectionEpoch:6,writable:false,state:"offline",credentialRecoveryEpoch:7});
    seen=[];notices=[];active=true;
  };
  reset();start().release();step(1900);admit();step();assert.equal(seen.length,0);assert.match(notices[0],/не сохранён/);
  reset();start().release();faked.credentialRecoveryEpoch=null;step();admit();step();assert.equal(seen.length,0);
  reset();start().release();active=false;admit();step();assert.equal(seen.length,0);
  reset();start().cancel();admit();step();assert.equal(seen.length,0);
  reset();start().append(Array.from({length:128},()=>[7,8]));admit();step();assert.equal(seen.length,0);
  reset();const stillHeld=start();stillHeld.append([[4,8]]);admit();step();
  assert.deepEqual(seen,[["begin",style,[3,7]],["append","[[4,8]]"]]);
  reset();faked.credentialRecoveryEpoch=null;assert.equal(start(),null);
  console.log("Credential pen: after fresh scope only, exact points; timeout, nonrenewal, navigation and cancel never write PASS");
}
