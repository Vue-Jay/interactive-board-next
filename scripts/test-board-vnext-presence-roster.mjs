import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const src = ["boardPresenceRoster", "boardVisiblePoll", "boardDiscussionRows"].map(name=>readFileSync(
  new URL("../src/"+name+".ts", import.meta.url), "utf8")).join("\n").replace(/^export /gm,"");
const compiled = ts.transpileModule(src, {compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
}}).outputText.replace(/^export\s*\{\s*\};?\s*$/gm, "");
const {reconcileBoardPresence, stillCurrentBoardPresence, startVisibleBoardPoll, reconcileBoardDiscussionRows} = new Function(
  compiled+"\nreturn {reconcileBoardPresence,stillCurrentBoardPresence,startVisibleBoardPoll,reconcileBoardDiscussionRows};")();
const user = {userId:"u1",name:"Пользователь",role:"editor",participantRole:"student",onlineAt:"17",color:"#008811"};
const second = {...user,userId:"u2"};
const previous = [user,second];
assert.equal(reconcileBoardPresence(previous,[{...user},{...second}]),previous);
for (const [k,v] of Object.entries({userId:"u3",name:"Новое имя",role:"viewer",participantRole:"observer",
    onlineAt:"20",color:"#112233"})) {
  const update=[{...user,[k]:v},{...second}];
  assert.equal(reconcileBoardPresence(previous,update),update,k);
}
for (const update of [[second,user],[second],[],[user,second,{...user,userId:"u3"}]]) {
  assert.equal(reconcileBoardPresence(previous,update),update);
}
const empty=[];
assert.equal(reconcileBoardPresence(empty,[]),empty);
const online={state:"online",connectionEpoch:4};
assert.equal(stillCurrentBoardPresence(online,{...online}),true);
assert.equal(stillCurrentBoardPresence(online,{...online,connectionEpoch:5}),false);
assert.equal(stillCurrentBoardPresence(online,{...online,state:"blocked"}),false);
assert.equal(stillCurrentBoardPresence({...online,state:"connecting"},online),false);
console.log("Board presence roster: no invalidation on stable polls; visible fields, order, removal and socket epoch changes preserved");

const page=new EventTarget();
page.hidden=false;
let nextId=0;
const scheduled=new Map();
const clock={
  setTimeout(fn, delay){assert.equal(delay,3000); const id=++nextId;scheduled.set(id,fn);return id;},
  clearTimeout(id){scheduled.delete(id);},
};
const calls=[];
const stop=startVisibleBoardPoll(page,(signal,isCurrent)=>new Promise(resolve=>calls.push({signal,isCurrent,resolve})),3000,clock);
const tick=async()=>{for(let i=0;i<8;i++)await Promise.resolve()};
await tick();
assert.equal(calls.length,1);
assert.ok(calls[0].isCurrent());
page.hidden=true;page.dispatchEvent(new Event("visibilitychange"));
assert.ok(calls[0].signal.aborted);assert.ok(!calls[0].isCurrent());
await tick();assert.equal(scheduled.size,0);
page.hidden=false;page.dispatchEvent(new Event("visibilitychange"));
await tick();assert.equal(calls.length,2);
assert.ok(calls[1].isCurrent());assert.ok(!calls[0].isCurrent());
calls[0].resolve();await tick();assert.equal(scheduled.size,0);
calls[1].resolve();await tick();assert.equal(scheduled.size,1);
const [timer,run]=scheduled.entries().next().value;
scheduled.delete(timer);run();await tick();assert.equal(calls.length,3);
stop();assert.ok(calls[2].signal.aborted);assert.ok(!calls[2].isCurrent());
calls[2].resolve();await tick();assert.equal(scheduled.size,0);
page.hidden=true;page.dispatchEvent(new Event("visibilitychange"));
page.hidden=false;page.dispatchEvent(new Event("visibilitychange"));
await tick();assert.equal(calls.length,3);
console.log("Board presence roster: abort hidden reads, resume immediately once, ignore previous response, stop cleanly");

const lead={id:"first-comment",board_id:"board",author_id:"author",author_name:"Имя",
  parent_id:null,body:"Исходный текст",resolved:false,created_at:"1",updated_at:"2"};
const secondComment={...lead,id:"second-comment",parent_id:lead.id};
const priorChat=[lead,secondComment];
assert.equal(reconcileBoardDiscussionRows(priorChat,[{...lead},{...secondComment}]),priorChat);
for(const [field,value] of Object.entries({id:"changed",board_id:"other",author_id:"other",author_name:"Другое имя",
  parent_id:"third",body:"Изменено",resolved:true,created_at:"3",updated_at:"3"})){
  const changed=[{...lead,[field]:value},secondComment];
  assert.equal(reconcileBoardDiscussionRows(priorChat,changed),changed,field);
}
for(const changed of [[secondComment,lead],[secondComment],[...priorChat,{...lead,id:"third"}]]){
  assert.equal(reconcileBoardDiscussionRows(priorChat,changed),changed);
}
console.log("Board discussion: stable snapshots keep editor state; field changes, removal, insertion and order remain visible");
