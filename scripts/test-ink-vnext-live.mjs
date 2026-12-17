import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";

let now=0,id=0;
const frames=new Map();
const requestAnimationFrame=fn=>{frames.set(++id,fn);return id};
const cancelAnimationFrame=id=>frames.delete(id);
const tick=ms=>{
  now+=ms;
  for(const [key,fn] of [...frames]){
    frames.delete(key);fn();
  }
};
function load(name){
  const exports={};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/"+name+".ts",import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
    {exports,performance:{now:()=>now},requestAnimationFrame,cancelAnimationFrame});
  return exports;
}
const store=load("boardRemoteCursors").createRemoteCursorStore({now:()=>now,requestFrame:requestAnimationFrame,
  cancelFrame:cancelAnimationFrame,setTimer:()=>1,clearTimer:()=>{}});
const row={userId:"teacher",name:"Teacher",role:"owner",x:30,y:20,updatedAt:2};
store.followInk("teacher","first",50,50);
assert.equal(store.getCount(),0,"ink does not reveal invisible participants");
store.push(row);tick(16);
const position=()=>store.getSnapshot().get("teacher");
assert.equal(position().x,50);
store.followInk("teacher","next",65,56);
store.endInk("teacher","first");
store.push({...row,x:31,updatedAt:3});tick(16);
assert.equal(position().x,65,"stale hover cannot pull a live cursor backwards");
assert.equal(position().drawing,true);
store.endInk("teacher","next");
store.push({...row,x:84,updatedAt:4});tick(16);
assert.equal(position().x,84);
store.followInk("teacher","next",80,76);
store.retainOnline(new Set());
assert.equal(store.getCount(),0);
store.followInk("teacher","next",90,76);
assert.equal(store.getCount(),0);
store.reset();

const {waitForErase}=load("boardPendingErase");
for(const scenario of ["ack","click","cancel","changed","disconnect","reconnect","timeout","limit"]){
  const moves=[],results=[];
  let ready=false,writable=true,connectionEpoch=1,finished=0;
  const session={
    captureEraseFence:()=>buffer=>{
      assert.equal(buffer.radius,8);
      assert.deepEqual(Array.from(buffer.points),path);
      return scenario!=="changed";
    },finishErase:()=>finished++,
    status:()=>({writable,connectionEpoch,history:{pending:false}}),canStartGesture:()=>ready,
    beginErase:point=>moves.push(point),updateErase:point=>moves.push(point),
  };
  const path=[[1,1],[2,3],[4,2]];
  const held=waitForErase(session,path[0],8,"partial",reason=>results.push(reason));
  held.append(path.slice(1));tick(50);
  assert.deepEqual(moves,[]);
  if(scenario==="cancel")held.cancel();
  if(scenario==="click"||scenario==="changed"){held.release();held.append([[20,30]])}
  if(scenario==="reconnect")connectionEpoch++;
  if(scenario==="disconnect")writable=false;
  if(scenario==="limit")held.append(Array(256).fill([5,5]));
  ready=true;tick(scenario==="timeout"?1250:16);
  writable=true;tick(16);
  assert.deepEqual(moves,scenario==="ack"||scenario==="click"?path:[],scenario);
  assert.equal(results.length,scenario==="cancel"?0:1);
  assert.equal(finished,scenario==="click"?1:0);
  assert.equal(frames.size,0);
}
console.log("Live ink cursor alignment, privacy and version-checked eraser after ACK verified");

// Preserve exact z-order while the normal editor stays on the same
// immutable document during concurrent pen-down events.
const {splitLiveFrame,liveTailFor,isLiveSlot}=load("boardLiveInkFrame");
const base=Array.from({length:5000},(_,i)=>({id:String(i)}));
const a={id:"a"},b={id:"b"},finalA={id:"a"},finalB={id:"b"};
let doc=splitLiveFrame(base,null,new Set());
const oldTail=liveTailFor(doc);
let changes=0;
oldTail.subscribe(()=>changes++);
for(const extra of [[a],[a,b],[a,b]]){
  assert.equal(splitLiveFrame([...base,...extra],doc,new Set(["a","b"])),doc);
}
assert.equal(changes,2);
assert.deepEqual([...oldTail.getSnapshot()],["a","b"]);
doc=splitLiveFrame([...base,a,finalB],doc,new Set(["a"]));
assert.equal(doc.at(-2),a);assert.ok(isLiveSlot(a));assert.ok(!isLiveSlot(finalB));
assert.equal(liveTailFor(doc).getSnapshot().length,0);
assert.deepEqual([...oldTail.getSnapshot()],["a","b"],"old tail visible until same-commit swap");
doc=splitLiveFrame([...base,finalA,finalB],doc,new Set());
assert.ok(!isLiveSlot(doc.at(-2)));assert.equal(doc.at(-1),finalB);
assert.ok(isLiveSlot(splitLiveFrame([a],[],new Set(["a"]))[0]));

const {createInkPlayback,previewCuts}=load("boardLiveInkFrame");
const committed=[];
const player=createInkPlayback(p=>committed.push(p));
player.feed([[0,0]],0,false);assert.equal(player.sample(0),undefined);
player.feed([[10,0],[10,10]],44,true);
const firstTip=player.sample(44),secondTip=player.sample(60);
assert.ok(firstTip[0]>0&&firstTip[0]<10&&firstTip[1]===0);
assert.ok(secondTip[0]===10&&secondTip[1]>0&&secondTip[1]<10);
assert.equal(player.sample(76),undefined);assert.equal(player.busy(),false);
player.feed([[20,10]],86,true);assert.ok(player.sample(86)[0]>10);
player.feed([[30,10]],94,true);player.sample(94,true);
assert.deepEqual(committed,[[0,0],[10,0],[10,10],[20,10],[30,10]],"only true points committed, no cut corner");
player.feed([[40,10]],401,true);assert.equal(player.sample(401),undefined,"no replay after idle");
player.feed([[50,10]],440,true);player.reset();assert.equal(player.busy(),false);
// A pair of packets arriving after a slow interval must not make
// the second one jump to its end or leave any estimated points in ink.
const trace=[];
const burst=createInkPlayback(p=>trace.push(p));
burst.feed([[0,0]],0,false);burst.sample(0);
burst.feed([[5,0],[10,0]],130,true);
assert.ok(burst.sample(130)[0]<5);
burst.feed([[10,10]],132,true);
let tip=burst.sample(132);
assert.equal(tip[0],10);assert.ok(tip[1]>0&&tip[1]<10);
assert.ok(burst.sample(148)[1]>tip[1]);
assert.equal(burst.sample(150,true),undefined);
assert.deepEqual(trace,[[0,0],[5,0],[10,0],[10,10]]);
burst.feed([[20,10]],225,true);assert.ok(burst.sample(225));
assert.equal(burst.sample(279),undefined,"bounded playback");
burst.feed([[21,10]],290,false);assert.equal(burst.sample(290),undefined,"local pen");
burst.feed([[22,10]],306,true);assert.equal(burst.sample(306),undefined,"fast stream");
burst.feed([[30,10]],420,true);burst.reset();
burst.feed([[0,4]],425,true);assert.equal(burst.sample(425),undefined,"snapshot discards pacing");
assert.deepEqual(trace.at(-1),[0,4]);
const stack={entries:[{id:"p",layer:"ink"},{id:"photo",layer:"legacy"},{id:"s",layer:"ink"}]};
const cuts=new Map([["p",["l","r"]],["s",[]]]);
const preview=previewCuts(stack,cuts);
assert.equal(preview.entries.map(e=>e.id).join(","),"l,r,photo");
assert.equal(previewCuts(preview,cuts),preview);
assert.equal(stack.entries[0].id,"p");
