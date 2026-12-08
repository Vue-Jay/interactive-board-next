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
const {createConfirmedInkStore,rawInkPoints}=load("inkVNextStore");
const {createLocalInkProjection}=load("inkVNextLocal");
const {createInkUnifiedHistory}=load("inkVNextUnifiedHistory");
const {makeInkBatch}=load("inkVNextOutbox");
const store=createConfirmedInkStore(),batches=[],errors=[],archives=new Map();
let n=0,seq=1,timer=0;
const uid=()=>"h"+(++n);
const enqueue=async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};batches.push(batch);return batch};
const history=createInkUnifiedHistory({store,author:"teacher",enqueue,newId:uid,canEdit:()=>true,onError:e=>errors.push(String(e))});
const local=createLocalInkProjection({store,author:"teacher",enqueue,newId:uid,clock:{set:()=>++timer,clear:()=>{}},
  onCompleted:history.recordDraw});
store.apply({type:"snapshot_begin",sequence:0,stroke_count:0});store.apply({type:"snapshot_end",sequence:0});
function page(...effects){
  store.apply({type:"operations",head:seq+effects.length-1,through:seq+effects.length-1,
    batches:[effects.map((effect,i)=>({sequence:seq+i,effect}))]});
  seq+=effects.length;
}
function apply(batch){
  for(const op of JSON.parse(batch.wire).operations){
    const s=store.get(op.stroke_id);
    if(op.type==="begin")page({...op,author:"teacher"});
    else if(op.type==="translate")page({type:"transform_stroke",stroke_id:s.id,generation:s.generation,
      translation:[s.translation[0]+op.dx,s.translation[1]+op.dy],rotation:s.rotation});
    else if(op.type==="erase"){archives.set(s.id,s);page(op)}
    else if(op.type==="restore"){
      const a=archives.get(op.stroke_id);archives.delete(a.id);
      page({type:"restore_stroke",stroke_id:a.id,removed:[],stroke:{...a,generation:op.generation,points:rawInkPoints(a)}});
    }else page(op);
  }
}
async function action(direction){
  await history[direction]();const batch=batches.at(-1);
  apply(batch);assert.ok(history.stats().pending);history.appliedBatch(batch);
  assert.equal(history.stats().pending,false);
}
local.start({id:"a",kind:"pen",color:"#123456",weight:3},[1,2]);
await local.finish("a");const draw=batches.at(-1);
apply(draw);assert.equal(history.stats().undo,0);
local.appliedBatch(draw);assert.equal(history.stats().undo,1);
const a=store.get("a");
page({type:"transform_stroke",stroke_id:"a",generation:1,translation:[10,20],rotation:0});
history.recordMove(new Map([["a",a]]),new Map([["a",store.get("a")]]));
assert.equal(history.stats().undo,2);
await action("undo");assert.equal(store.get("a").translation[0],0);
assert.ok(history.canUndo(),"move undo rebinds drawing revision");
await action("undo");assert.equal(store.get("a"),undefined);
await action("redo");assert.ok(history.canRedo());
await action("redo");assert.equal(store.get("a").translation[1],20);
assert.equal(store.get("a").generation,5);
await action("undo");
const source=store.get("a");
page({type:"replace_fragments",stroke_id:"a",children:[]});
history.recordCut([{operation:{type:"cut_sweep",op_id:"cut",stroke_id:"a",generation:source.generation,
  offset:1,x:1,y:2,end_x:1,end_y:2,radius:10,children:[]},source,children:[]}]);
assert.equal(history.stats().redo,0);
assert.ok(history.canUndo());
await history.undo();const cut=batches.at(-1);
const op=JSON.parse(cut.wire).operations[0];
assert.equal(op.type,"undo_cut");
page({type:"restore_stroke",stroke_id:"a",removed:[],stroke:{...source,generation:op.generation,points:rawInkPoints(source)}});
history.appliedBatch(cut);
assert.ok(history.canUndo(),"cut undo restores original drawing revision");
await action("undo");assert.equal(store.get("a"),undefined);
await action("redo");assert.ok(history.canRedo(),"draw redo retains cut root revision");
const before=store.get("a");
page({type:"transform_stroke",stroke_id:"a",generation:before.generation,translation:before.translation,rotation:0});
assert.equal(history.canUndo(),false);assert.equal(history.canRedo(),false);
assert.equal(errors.length,0);
history.dispose();local.dispose();
console.log("Ink vNext unified history: retired drawing, chronological moves and cuts, cross-tool revision rebinding, foreign conflict");
