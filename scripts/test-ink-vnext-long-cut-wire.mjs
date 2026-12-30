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
const {createConfirmedInkStore,rawInkPoints}=load("inkVNextStore");
const {authorityGestureNotice,isAuthorityGestureNotice}=load("authorityProjectionGate");
const clone=x=>JSON.parse(JSON.stringify(x));
const py=spawnSync("python",["-c",`
import ast,json
from ink_fragment_wire import compact_fragments
from ink_operations import InkReplay,parse_ink_operation,style_payload,world_points
# Execute the actual journal encoder with its pure dependencies. No database
# is required for this serialization contract; PostgreSQL coverage is separate.
module=ast.parse(open("ink_journal.py").read())
encoder=next(n for n in module.body if isinstance(n,ast.FunctionDef) and n.name=="_fragment_effect")
ns={"compact_fragments":compact_fragments,"style_payload":style_payload,"MAX_PUBLIC_EFFECT_BYTES":12*1024,
    "indexed_author":lambda a:a,"_encode":lambda d:json.dumps(d,separators=(",",":"),sort_keys=True)}
exec(compile(ast.Module(body=[encoder],type_ignores=[]),"ink_journal.py","exec"),ns)
r=InkReplay()
def apply(op):r.apply_confirmed(r.sequence+1,"teacher",parse_ink_operation(op))
points=[[i/4, i%3/20] for i in range(6000)]
apply({"type":"begin","op_id":"begin","stroke_id":"a","generation":1,"kind":"pen","color":"#123456","weight":20,"points":points[:200]})
for i in range(200,len(points),200):apply({"type":"append","op_id":f"append{i}","stroke_id":"a","generation":1,"offset":i,"points":points[i:i+200]})
apply({"type":"finish","op_id":"finish","stroke_id":"a","generation":1,"offset":len(points)})
apply({"type":"translate","op_id":"move","stroke_id":"a","generation":1,"dx":10,"dy":20})
initial=r.snapshot()
before=r.get("a")
apply({"type":"cut_sweep","area":True,"op_id":"edge","stroke_id":"a","generation":2,"offset":len(points),
       "x":40,"y":28,"end_x":60,"end_y":28,"radius":4,"children":["b"]})
after=r.get("b")
effect=json.loads(ns["_fragment_effect"]("a","teacher",before.style,[("b",after.raw_points())],{"b":after.style},
    world_points(before.raw_points(),before.translation,0)))
assert effect["type"]=="replace_fragments" and effect["children"][0]["pointRuns"]==[{"start":0,"end":len(points)}]
assert len(json.dumps(effect))<1000
second_before=r.get("b")
apply({"type":"cut_sweep","area":True,"op_id":"cross","stroke_id":"b","generation":1,"offset":len(points),
       "x":750,"y":-10,"end_x":750,"end_y":50,"radius":22,"children":["l","r"]})
fragments=[(k,r.get(k).raw_points()) for k in ("l","r")]
styles={k:r.get(k).style for k,_ in fragments}
effect2=json.loads(ns["_fragment_effect"]("b","teacher",second_before.style,fragments,styles,
    world_points(second_before.raw_points(),second_before.translation,0)))
assert effect2["type"]=="replace_fragments"
assert len(json.dumps(effect2))<2000
print(json.dumps({"initial":initial,"effects":[effect,effect2],"final":r.snapshot()}))
`],{cwd:new URL("../server/",import.meta.url),encoding:"utf8",maxBuffer:10_000_000});
assert.equal(py.status,0,py.stderr);
const {initial,effects,final}=JSON.parse(py.stdout);
function install(store,snap){
  store.apply({type:"snapshot_begin",sequence:snap.sequence,stroke_count:snap.strokes.length});
  for(const {id,points,bounds,...s} of snap.strokes){
    for(let i=0;i<points.length;i+=200)
      store.apply({type:"snapshot_part",sequence:snap.sequence,records:[{id,offset:i,points:points.slice(i,i+200),
        ...(i===0?{stroke:{translation:[0,0],rotation:0,...s,count:points.length}}:{})}]});
  }
  store.apply({type:"snapshot_end",sequence:snap.sequence});
}
const a=createConfirmedInkStore(),peer=createConfirmedInkStore();
for(const store of [a,peer]){
  install(store,initial);
  const seq=initial.sequence;
  store.apply({type:"operations",head:seq+2,through:seq+2,batches:[effects.map((effect,i)=>({sequence:seq+i+1,effect}))]});
  assert.equal(store.getSequence(),final.sequence);
  for(const expected of final.strokes){
    const live=store.get(expected.id);
    assert.deepEqual(clone(rawInkPoints(live)),expected.points);
    assert.deepEqual(clone(live.masks??[]),expected.masks??[]);
  }
}
// The compact representation must not invalidate committed stacking order
// or trigger an extra pull/guard suspension during the same atomic batch.
const {createInkMixedOrderSync}=load("inkVNextMixedWire");
let sequence=initial.sequence,lastOrder=null;
const requests=[],failures=[];
const mixed=createInkMixedOrderSync({sequence:()=>sequence,canSend:()=>true,send:x=>requests.push(x),
  schedule:()=>1,cancel:()=>{},onFrame:frame=>{lastOrder=frame;return frame!==null},onFailure:e=>failures.push(e)});
mixed.caughtUp();
mixed.receive({type:"mixed_order",request_id:requests[0].request_id,status:"ready",
  order:{revision:1,inkSequence:sequence,legacyVersion:1,entries:[{id:"a",layer:"ink"}]}});
const ordered=effects.map((effect,i)=>({sequence:initial.sequence+i+1,effect:{...effect,orderReplace:[2,1]}}));
sequence=final.sequence;
mixed.geometryAdvanced(true,{type:"operations",head:sequence,through:sequence,batches:[ordered]});
assert.deepEqual(clone(lastOrder.entries),[{id:"l",layer:"ink"},{id:"r",layer:"ink"}]);
assert.equal(requests.length,1);assert.deepEqual(failures,[]);
const invalid=createConfirmedInkStore();install(invalid,initial);
const corrupt=clone(effects[0]);corrupt.children[0].pointRuns=[{start:0,end:6001}];
assert.throws(()=>invalid.apply({type:"operations",head:initial.sequence+1,through:initial.sequence+1,batches:[[{sequence:initial.sequence+1,effect:corrupt}]]}),/invalid_integer/);
assert.equal(invalid.getSequence(),initial.sequence);assert.ok(invalid.get("a"));
assert.equal(authorityGestureNotice({state:"online",writable:true},true),"");
assert.equal(authorityGestureNotice({state:"online",writable:false},false),"Синхронизируем последние изменения…");
assert.equal(authorityGestureNotice({state:"blocked",writable:false},false),"Работа доски остановлена. Проверьте состояние синхронизации.");
assert.ok(isAuthorityGestureNotice(authorityGestureNotice({state:"connecting",writable:false},false)));
console.log("6000-point translated edge cut + dependent full cut: compact exact effects, two stores, invalid span atomicity, same stacking order without pull, accurate notices PASS");
