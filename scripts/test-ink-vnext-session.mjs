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
assert.equal(session.canStartGesture("cut"),true,"erase can collect input over a pending local stroke");
const delayedAck=commit(draw,false);await tick();
assert.equal(session.status().writable,true);
assert.equal(session.get(a).finished,true);
assert.equal(session.canStartGesture("move"),false,"durable echo alone is not retirement");
assert.equal(session.canStartGesture("cut"),true,"the authoritative stroke can now be cut");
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

{
  queue.length=0;timers.clear();
  const board="00000000-0000-0000-0000-000000000001";
  const s=createInkSession({author:"teacher",url:"ws://localhost/ink",token:async()=>"token",pilotEpoch:1,expectedBoard:board,
    objectMotion:true,nativeObjects:true,objectBounds:id=>id==="note"?{width:100,height:40,locked:false}:undefined,
    socket:()=>new FakeSocket(),schedule:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},cancel:i=>timers.delete(i),
    newId:()=>"mixed"+(++id),canDraw:()=>true,canEdit:()=>true},outbox);
  s.start();await tick();const socket=sockets.at(-1);socket.open();
  socket.message({type:"ready",protocol:"lektrus-ink-v1",pilot_epoch:1,board_id:board,object_motion:true});
  socket.message({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:0});
  socket.message({type:"snapshot_end",sequence:1});socket.message({type:"caught_up",sequence:1});
  await tick();
  const body={kind:"text",createdBy:"teacher",width:100,height:40,text:"Test",color:"#123456"};
  const note={id:"note",generation:0,x:10,y:20,body};
  const ink={...style,id:"line",generation:0,points:[[3,5],[8,9]]};
  let head=1,shift=[0,0];
  async function retire(kinds){
    await tick();assert.equal(queue.length,1);
    const batch=queue[0],ops=JSON.parse(batch.wire).operations;
    assert.deepEqual(ops.map(op=>op.type),kinds);
    const rows=ops.map(op=>{
      let effect={...op};
      if(op.object_id)effect={type:"object_pose",id:op.object_id,generation:op.generation+1,x:op.x,y:op.y,body:op.body};
      if(op.type==="begin")effect.author="teacher";
      if(op.type==="translate"){
        shift=[shift[0]+op.dx,shift[1]+op.dy];
        effect={type:"transform_stroke",generation:op.generation,stroke_id:"line",translation:shift,rotation:0};
      }
      if(op.type==="restore")effect={type:"restore_stroke",stroke_id:"line",removed:[],
        stroke:{...ink,generation:op.generation,author:"teacher",translation:shift,rotation:0,finished:true}};
      return {sequence:++head,effect:{...effect,own_op_id:op.op_id}};
    });
    socket.message({type:"operations",head,through:head,batches:[rows]});
    assert.equal(s.canStartGesture("objectMove"),false);
    socket.message({type:"ack",request_id:batch.requestId,receipts:ops.map((op,i)=>({op_id:op.op_id,sequence:rows[i].sequence,duplicate:false}))});
    await tick();assert.equal(s.status().state,"online");assert.ok(!queue.includes(batch));
  }
  await assert.rejects(s.setObjects([note],[{...ink,points:Array(6001).fill([0,0])}]),/выделение/);
  assert.equal(queue.length,0);
  const created=s.setObjects([note],[ink],["line","note"]);
  await retire(["begin","finish","object_set"]);await created;
  const {beginBoardAppAuthorityMove}=load("boardAppAuthorityMove");
  const mixed=beginBoardAppAuthorityMove(s,[{...note,...body},ink],["line","note"],()=>true);
  mixed.update(4,6);
  for(const [key,t] of timers)if(t.ms===40){timers.delete(key);t.fn();break}
  mixed.update(9,12);mixed.finish();
  assert.deepEqual([...s.get("line").translation],[9,12]);assert.equal(s.mixedObjectMove().getProjected("note").x,19);
  await retire(["translate","object_translate"]);await retire(["translate","object_translate"]);
  assert.equal(s.status().history.undo,2);
  const deleted=s.setObjects([{...s.getConfirmedObjectPose("note"),body:{...body,hidden:true}}],[{...ink,generation:3}]);
  await retire(["object_set","erase"]);await deleted;
  assert.equal(s.status().history.undo,3);assert.equal(s.get("line"),undefined);
  for(const [direction,command] of [["undo","restore"],["undo","translate"],["undo","erase"],["redo","restore"],["redo","translate"],["redo","erase"]]){
    assert.equal(direction==="undo"?s.canUndo():s.canRedo(),true);
    await s[direction]();await retire([command==="translate"?"object_translate":"object_set",command]);
    assert.equal(!!s.getConfirmedObjectPose("note").body.hidden,command==="erase");
    assert.equal(!!s.get("line"),command!=="erase");
  }
  await s.undo();await retire(["object_set","restore"]);
  const generation=s.get("line").generation;
  socket.message({type:"operations",head:++head,through:head,batches:[[{sequence:head,effect:
    {type:"transform_stroke",stroke_id:"line",generation,translation:[42,50],rotation:0}}]]});
  assert.equal(s.canUndo(),false);assert.equal(s.canRedo(),false);
  await s.close();
  console.log("Mixed selection copy, streaming move, delete, three undo/redo pairs and foreign edit isolation PASS");
}
