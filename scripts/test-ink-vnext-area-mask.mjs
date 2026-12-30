import {readArchivedInkSource} from "./archived-ink-source.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
import {spawnSync} from "node:child_process";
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
const {createStreamingInkErase}=load("inkVNextStreamErase");
const {makeInkBatch}=load("inkVNextOutbox");
const clone=x=>JSON.parse(JSON.stringify(x));
const initial={sequence:2,strokes:[{id:"a",generation:1,author:"teacher",kind:"pen",color:"#123456",weight:20,points:[[0,0],[100,0]],finished:true,bounds:[0,0,100,0]}],tombstones:{},archive:{},cut_children:{}};
function install(store,snap){
  store.apply({type:"snapshot_begin",sequence:snap.sequence,stroke_count:snap.strokes.length});
  store.apply({type:"snapshot_part",sequence:snap.sequence,records:snap.strokes.map(({id,points,bounds,...s})=>({id,offset:0,points,stroke:{translation:[0,0],rotation:0,...s,count:points.length}}))});
  store.apply({type:"snapshot_end",sequence:snap.sequence});
}
const a=createConfirmedInkStore(),b=createConfirmedInkStore();
install(a,initial);install(b,initial);
let serial=0;const batches=[],errors=[];
const erase=createStreamingInkErase({confirmed:a,base:a,areaErase:true,canEdit:()=>true,newId:()=>"mask"+(++serial),
  enqueue:async ops=>{const batch={...makeInkBatch("test","req"+serial,ops),key:serial};batches.push(batch);return batch},
  onError:e=>errors.push(String(e))});
erase.begin([30,8],4);erase.update([60,8]);erase.finish();
for(let i=0;i<30;i++)await Promise.resolve();
assert.equal(batches.length,1);
let snap=initial;
let operations=[];
function replay(batch) {
  const ops=JSON.parse(batch.wire).operations;
  const py=spawnSync("python",["-c",`
import json,sys
from ink_operations import InkReplay,parse_ink_operation
data=json.load(sys.stdin)
r=InkReplay.from_snapshot(data["snapshot"])
effects=[]
for command in data["ops"]:
 r.apply_confirmed(r.sequence+1,"teacher",parse_ink_operation(command))
 snapshot=r.snapshot()
 by_id={s["id"]:s for s in snapshot["strokes"]}
 effects.append({"sequence":r.sequence,"effect":{"type":"replace_fragments","stroke_id":command["stroke_id"],"children":[by_id[k] for k in command["children"]]}})
print(json.dumps({"snapshot":r.snapshot(),"effects":effects}))
`],{cwd:new URL("../server/",import.meta.url),input:JSON.stringify({snapshot:snap,ops}),encoding:"utf8"});
  assert.equal(py.status,0,py.stderr);
  const result=JSON.parse(py.stdout);snap=result.snapshot;
  for(const store of [a,b])store.apply({type:"operations",head:snap.sequence,through:snap.sequence,batches:[result.effects]});
  erase.appliedBatch(batch);operations.push(...ops);
}
for(let cursor=0;cursor<batches.length;cursor++){
  const batch=batches[cursor];const ops=JSON.parse(batch.wire).operations;
  assert.ok(ops.every(op=>op.area===true&&op.children.length===1));
  assert.ok(erase.getIds().every(id=>JSON.stringify(erase.get(id).tail.points)===JSON.stringify(initial.strokes[0].points)));
  replay(batch);
  for(let i=0;i<30;i++)await Promise.resolve();
}
assert.deepEqual(errors,[]);
assert.equal(erase.isBusy(),false);
assert.ok(snap.strokes[0].masks.length>=1);
assert.deepEqual(snap.strokes[0].points,initial.strokes[0].points);
const final=snap.strokes[0];assert.deepEqual(clone(b.get(final.id).masks),final.masks);
const reloaded=createConfirmedInkStore();install(reloaded,snap);assert.deepEqual(clone(reloaded.get(final.id).masks),final.masks);
console.log("Partial-width cut: same point chain, optimistic exact mask, Python replay, peer and reload PASS");
const extra=spawnSync("python",["-c",`
import json,sys
from ink_operations import InkReplay,parse_ink_operation
d=json.load(sys.stdin); r=InkReplay.from_snapshot(d["snap"])
def apply(command):r.apply_confirmed(r.sequence+1,"teacher",parse_ink_operation(command))
children=[op["stroke_id"] for op in d["ops"] if op["stroke_id"]!="a"]
apply({"type":"undo_cut_tree","op_id":"undo","stroke_id":"a","generation":2,"erased_generation":1,"descendants":children})
assert r.get("a").style.masks==() and r.get("a").raw_points()==[(0,0),(100,0)]
apply({"type":"cut_sweep","area":True,"op_id":"redo","stroke_id":"a","generation":2,"offset":2,"x":30,"y":8,"end_x":60,"end_y":8,"radius":4,"children":["redo-child"]})
assert r.get("redo-child").style.masks==((30,8,60,8,4),)
apply({"type":"translate","op_id":"move","stroke_id":"redo-child","generation":1,"dx":10,"dy":20})
apply({"type":"cut_sweep","area":True,"op_id":"second-cut","stroke_id":"redo-child","generation":2,"offset":2,"x":70,"y":28,"end_x":80,"end_y":28,"radius":4,"children":["moving-mask"]})
assert r.get("moving-mask").style.masks==((40,28,80,28,4),)
r=InkReplay.from_snapshot(r.snapshot())
assert r.get("moving-mask").style.masks==((40,28,80,28,4),)
# A completely covered stroke remains deletable with no phantom fragment.
apply({"type":"cut_sweep","area":True,"op_id":"wide-cut","stroke_id":"moving-mask","generation":1,"offset":2,"x":10,"y":20,"end_x":110,"end_y":20,"radius":20,"children":[]})
assert r.get("moving-mask") is None
print("Undo, redo, move, second cut, reload and fully covered stroke PASS")
`],{cwd:new URL("../server/",import.meta.url),input:JSON.stringify({snap,ops:operations}),encoding:"utf8"});
assert.equal(extra.status,0,extra.stderr);console.log(extra.stdout.trim());
