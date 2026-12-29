import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import ts from "typescript";
const read=name=>readFileSync(new URL("../src/"+name,import.meta.url),"utf8");
const code=ts.transpileModule(read("boardWorkSync.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
let now=1000,nextTimer=0;
const timers=new Map(),channels=[],exports={};
const setTimeout=(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id};
const clearTimeout=id=>timers.delete(id);
const DateMock={now:()=>now};
const selfhost={
 isSelfhostBackendEnabled:()=>true,
 selfhostSubscribeBoard(_board,_document,status,event){
   const value={status,event,sent:[],blocked:false,closed:false};
   channels.push(value);
   return Object.assign(()=>{value.closed=true;},{sendEvent(packet){
     if(value.blocked)return false;
     value.sent.push(packet);return true;
   }});
 }
};
vm.runInNewContext(code,{exports,require:name=>name==="./selfhostApi"?selfhost:{isRemoteBackendEnabled:()=>false},
 Date:DateMock,Math,performance:{now:()=>now},setTimeout,clearTimeout,JSON,Map,Set});
const fence={epoch:0,blocked:false},received=[],states=[];
const make=(captured=fence.epoch)=>{
 const c=exports.connectBoardWorkChannel("board",{userId:"me",name:"Me",role:"editor"},
   value=>states.push(value),()=>{},true,value=>received.push(value),()=>{},()=>7,
   ()=>!fence.blocked&&fence.epoch===captured);
 const transport=channels.at(-1);transport.status("online");return {c,transport};
};
const ops=value=>[{path:["tableCells"],kind:"set",value:[value]}];
const pose=x=>[{id:"table",x,y:0,width:20,height:30,rotation:0,origin:"0,0,20,30,0"}];
const edits=t=>t.sent.filter(p=>p.type==="editor_mutation");
const transforms=t=>t.sent.filter(p=>p.type==="object_transform");
const runAll=()=>{const scheduled=[...timers.values()];for(const task of scheduled){now+=Math.max(1,task.ms);task.fn()}};
const old=make();
old.c.publishEdit("table",ops("before cutoff"));
old.c.publishTransform(pose(1));
assert.equal(edits(old.transport).length,1);assert.equal(transforms(old.transport).length,1);
old.c.publishEdit("table",ops("queued stale row"));
old.c.publishTransform(pose(2));
assert.equal(edits(old.transport).length,1);assert.equal(transforms(old.transport).length,1);
assert.equal(timers.size,2,"both throttled packets are pending");
// Downgrade and regrant before a scheduled timer executes or React replaces
// the channel. The server revision may still be the same.
fence.epoch++;fence.blocked=true;fence.epoch++;fence.blocked=false;
runAll();
assert.equal(edits(old.transport).length,1);assert.equal(transforms(old.transport).length,1);
assert.equal(timers.size,0,"old epoch flush discards both queues");
old.c.publishEdit("table",ops("old closure after regrant"));
old.c.publishTransform(pose(3),true);
assert.equal(edits(old.transport).length,1);assert.equal(transforms(old.transport).length,1);
// Reading peer events and ordinary work/presence state remain available.
old.transport.event({type:"editor_mutation",id:"peer:1",user_id:"peer",client_id:"peer",item_id:"table",ops:ops("peer value"),base_version:7});
old.transport.event({type:"work_state",user_id:"peer",name:"Peer",role:"editor",selected_ids:["table"],editing_id:"table"});
assert.equal(received.length,1);assert.equal(states.length,1);
old.c.publish([],null);runAll();
assert.ok(old.transport.sent.some(p=>p.type==="work_state"));
old.c.close();
console.log("Rapid downgrade/regrant before queued edit and transform timer: both dropped; stale channel cannot enqueue, receive/work state available PASS");

// Newly authorized channel, then an ordinary reconnect with no epoch change.
// Current previews work; old disconnected hints keep their previous drop policy.
const fresh=make();
fresh.c.publishEdit("table",ops("fresh"));fresh.c.publishTransform(pose(4));
assert.equal(edits(fresh.transport).length,1);assert.equal(transforms(fresh.transport).length,1);
fresh.c.publishEdit("table",ops("disconnected"));fresh.c.publishTransform(pose(5));
assert.equal(timers.size,2);
fresh.transport.status("offline");assert.equal(timers.size,0);
fresh.transport.status("online");now+=100;
fresh.c.publishEdit("table",ops("after reconnect"));fresh.c.publishTransform(pose(6));
assert.equal(edits(fresh.transport).length,2);assert.equal(transforms(fresh.transport).length,2);
assert.equal(edits(fresh.transport).at(-1).ops[0].value[0],"after reconnect");
assert.equal(transforms(fresh.transport).at(-1).items[0].x,6);
console.log("Fresh epoch and ordinary reconnect without role change: new previews flow; disconnected queue unchanged PASS");

// A backpressured transport schedules a retry. The old retry must not be
// reauthorized just because the new membership is allowed again.
fresh.transport.blocked=true;now+=100;
fresh.c.publishEdit("table",ops("backpressured"));fresh.c.publishTransform(pose(7));
assert.equal(timers.size,2);
fence.epoch++;fence.blocked=true;fence.epoch++;fence.blocked=false;
fresh.transport.blocked=false;
runAll();
assert.equal(edits(fresh.transport).length,2);assert.equal(transforms(fresh.transport).length,2);
assert.equal(timers.size,0);
fresh.c.close();
console.log("Backpressure retry delayed across regrant: stale hints never emitted PASS");

const app=read("BoardApp.tsx"),begin=app.indexOf("const channel = connectBoardWorkChannel(");
assert.ok(begin>=0);
const end=app.indexOf("if(!adminHidden) workChannel.current?.publish",begin);
const wiring=app.slice(begin,end);
assert.match(wiring,/\(\)=>remoteVersion\.current\?\?0,\s*membershipCanSend,\s*\)/);
assert.match(wiring,/boardRealtimeAwake,membershipRenderEpoch\]\)/);
console.log("App wiring: captured preview epoch and channel replacement on permission generation PASS");
