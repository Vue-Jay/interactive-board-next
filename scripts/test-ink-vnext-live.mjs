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
for(const scenario of ["ack","release","disconnect","reconnect","timeout","limit"]){
  const moves=[],results=[];
  let ready=false,writable=true,connectionEpoch=1;
  const session={
    status:()=>({writable,connectionEpoch,history:{pending:false}}),canStartGesture:()=>ready,
    beginErase:point=>moves.push(point),updateErase:point=>moves.push(point),
  };
  const path=[[1,1],[2,3],[4,2]];
  const held=waitForErase(session,path[0],8,"partial",reason=>results.push(reason));
  held.append(path.slice(1));tick(50);
  assert.deepEqual(moves,[]);
  if(scenario==="release")held.cancel();
  if(scenario==="reconnect")connectionEpoch++;
  if(scenario==="disconnect")writable=false;
  if(scenario==="limit")held.append(Array(256).fill([5,5]));
  ready=true;tick(scenario==="timeout"?1250:16);
  writable=true;tick(16);
  assert.deepEqual(moves,scenario==="ack"?path:[],scenario);
  assert.equal(results.length,scenario==="release"?0:1);
  assert.equal(frames.size,0);
}
console.log("Live ink cursor alignment, privacy and held-only eraser after ACK verified");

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
