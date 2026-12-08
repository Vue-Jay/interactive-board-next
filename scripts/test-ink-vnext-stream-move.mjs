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
let n=0,timer=0;const batches=[],timers=new Map(),errors=[];
const clock={set:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},clear:id=>timers.delete(id)};
const tick=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
const fire=async()=>{const item=[...timers][0];assert.ok(item);timers.delete(item[0]);item[1].fn();await tick()};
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
motion.appliedBatch(batches[0]);
await fire();
assert.equal(batches.length,2);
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
store.apply(page(seq++,{type:"erase",stroke_id:"a",generation:4}));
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
console.log("Ink vNext streaming group: peer movement before release, coalescing, ACK gate, final flush and conflict protection");
