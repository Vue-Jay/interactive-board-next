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


// Ordinary translation uses the same chronological history as ink, while
// generation tokens prevent undo of another writer's later action.
{
  const v=createConfirmedInkStore(undefined,true),peer=createConfirmedInkStore(undefined,true);
  const items=[{id:"note",generation:1,x:10,y:20},{id:"shape",generation:1,x:30,y:40},{id:"other",generation:1,x:50,y:60}];
  for(const view of [v,peer]){
    view.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:3});
    view.apply({type:"object_pose_part",sequence:1,records:items});
    view.apply({type:"snapshot_end",sequence:1});
  }
  let cursor=2,uid=0,edit=true,locked=false;
  const queued=[],issues=[];
  const h=createInkUnifiedHistory({store:v,author:"teacher",newId:()=>"ordinary"+(++uid),
    enqueue:async ops=>{const b={...makeInkBatch("test","ordinaryReq"+uid,ops),key:uid};queued.push(b);return b},
    canEdit:()=>true,canEditObject:()=>edit,objectBounds:id=>({width:100,height:40,locked:locked&&id==="shape"}),
    onError:e=>issues.push(String(e))});
  const packet=(...effects)=>{
    const start=cursor;cursor+=effects.length;
    const frame={type:"operations",head:cursor-1,through:cursor-1,batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]};
    v.apply(frame);peer.apply(frame);
  };
  const pose=(id,x,y)=>({type:"object_pose",id,generation:v.getObjectPose(id).generation+1,x,y});
  const capture=ids=>new Map(ids.map(id=>[id,v.getObjectPose(id)]));
  const gesture=(ids,steps)=>{
    const before=capture(ids);
    for(const step of steps)packet(...step.map(([id,x,y])=>pose(id,x,y)));
    h.recordObjectMove(before,capture(ids));
  };
  const effect=op=>op.type==="object_translate"?{type:"object_pose",id:op.object_id,generation:op.generation+1,x:op.x,y:op.y}:op;
  const action=async direction=>{
    await h[direction]();const batch=queued.at(-1),ops=JSON.parse(batch.wire).operations;
    packet(...ops.map(effect));
    assert.equal(h.stats().pending,true,"public effect alone does not retire personal history");
    h.appliedBatch(batch);assert.equal(h.stats().pending,false);
    return ops;
  };
  packet({type:"begin",stroke_id:"p",generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,points:[[0,0]]},
    {type:"finish",stroke_id:"p",generation:1,offset:1});
  h.recordDraw(v.get("p"));
  gesture(["note","shape"],[
    [["note",20,30],["shape",40,50]],[["note",25,35],["shape",45,55]],[["note",30,40],["shape",50,60]]]);
  assert.equal(h.stats().undo,2,"three packets are one personal gesture");
  packet(pose("other",500,600)); // foreign edit, no history entry
  edit=false;assert.equal(h.canUndo(),false);assert.equal(h.discardConflict("undo"),false);
  edit=true;locked=true;assert.equal(h.canUndo(),false);assert.equal(h.discardConflict("undo"),false);
  locked=false;
  const beforeUndo=queued.length;
  const inverse=await action("undo");
  assert.equal(queued.length,beforeUndo+1);assert.equal(inverse.length,2);
  assert.equal(inverse[0].generation,4);
  assert.equal(peer.getObjectPose("note").x,10);assert.equal(peer.getObjectPose("shape").y,40);
  assert.equal(peer.getObjectPose("other").x,500);assert.ok(v.get("p"));
  // Older draw is now top of the same stack, then redo restores chronological order.
  const erase=await action("undo");assert.equal(erase[0].type,"erase");assert.equal(v.get("p"),undefined);
  await h.redo();const restore=queued.at(-1),op=JSON.parse(restore.wire).operations[0];
  assert.equal(op.type,"restore");
  packet({type:"restore_stroke",stroke_id:"p",removed:[],stroke:{id:"p",generation:op.generation,author:"teacher",
    kind:"pen",color:"#123456",weight:3,finished:true,points:[[0,0]],translation:[0,0],rotation:0}});
  h.appliedBatch(restore);
  await action("redo");assert.equal(peer.getObjectPose("note").x,30);assert.equal(peer.getObjectPose("shape").x,50);
  // Successive own gestures on the same target: older logical token is rebound
  // on exact retirement, including an out-and-back gesture with no net change.
  gesture(["note"],[[["note",80,90]]]);
  gesture(["note"],[[["note",81,91]],[["note",80,90]]]);
  assert.equal(h.stats().undo,3);
  await action("undo");assert.equal(v.getObjectPose("note").x,30);assert.ok(h.canUndo());
  await action("undo");assert.equal(v.getObjectPose("note").x,10);
  await action("redo");assert.equal(v.getObjectPose("note").x,30);
  // A new own gesture invalidates redo for all tools.
  gesture(["shape"],[[["shape",60,70]]]);assert.equal(h.stats().redo,0);
  // Snapshot at same authoritative generation is safe for ordinary poses.
  const snap=[...v.getObjectPoseIds()].map(id=>v.getObjectPose(id)),head=v.getSequence();
  v.apply({type:"snapshot_begin",sequence:head,stroke_count:1,object_count:3});
  const pen=v.get("p");
  v.apply({type:"snapshot_part",sequence:head,records:[{id:"p",offset:0,points:rawInkPoints(pen),
    stroke:{...pen,translation:pen.translation,rotation:pen.rotation}}]});
  v.apply({type:"object_pose_part",sequence:head,records:snap});
  v.apply({type:"snapshot_end",sequence:head});assert.ok(h.canUndo());
  await action("undo");assert.equal(v.getObjectPose("shape").x,50);
  // Foreign ABA motion is still a different generation even at same x/y.
  packet(pose("shape",70,80));packet(pose("shape",50,60));
  assert.equal(h.canRedo(),false);assert.equal(h.canUndo(),false);
  assert.equal(h.discardConflict("redo"),true);
  assert.equal(h.discardConflict("undo"),true);
  assert.equal(issues.length,0);
  h.dispose();
  console.log("Ordinary personal history: common chronological stack, atomic group, exact retirement, repeat/no-op/snapshot and foreign ABA PASS");
}

// A foreign edit following our own undo effect but before ACK retirement
// must never inherit the old logical token or permit stale redo.
{
  const v=createConfirmedInkStore(undefined,true),queued=[],errors=[];
  v.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:1});
  v.apply({type:"object_pose_part",sequence:1,records:[{id:"note",generation:1,x:10,y:20}]});
  v.apply({type:"snapshot_end",sequence:1});
  let cursor=2;
  const set=(generation,x,y)=>{
    const n=cursor++;v.apply({type:"operations",head:n,through:n,batches:[[{sequence:n,effect:{type:"object_pose",id:"note",generation,x,y}}]]});
  };
  const h=createInkUnifiedHistory({store:v,author:"student",newId:()=>"undoId",canEdit:()=>true,canEditObject:()=>true,
    objectBounds:()=>({width:100,height:40,locked:false}),enqueue:async ops=>{
      const b={...makeInkBatch("test","conflictReq",ops),key:1};queued.push(b);return b},onError:e=>errors.push(String(e))});
  const before=v.getObjectPose("note");set(2,30,40);h.recordObjectMove(new Map([["note",before]]),new Map([["note",v.getObjectPose("note")]]));
  await h.undo();set(3,10,20);set(4,200,300);h.appliedBatch(queued[0]);
  assert.equal(h.stats().blocked,true);assert.equal(h.canRedo(),false);assert.equal(h.canUndo(),false);
  assert.equal(v.getObjectPose("note").x,200);assert.ok(h.recovery().operations.length===1);
  assert.ok(errors.some(e=>e.includes("object_history_applied_conflict")));h.dispose();
  console.log("Ordinary personal history: later foreign generation never receives our logical token PASS");
}

// A mixed entry shares tokens with older pure moves; undo/redo never
// treats confirmed changes on one member as permission to alter the other.
{
  const {readMixedTranslationTarget}=load("inkVNextMixedTranslation");
  const v=createConfirmedInkStore(undefined,true),queued=[],issues=[];
  let head=3,id=0,capability=true,permitted=true;
  v.apply({type:"snapshot_begin",sequence:head,stroke_count:1,object_count:1});
  v.apply({type:"snapshot_part",sequence:head,records:[
    {id:"ink",offset:0,points:[[0,0],[10,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:2,finished:true,translation:[0,0],rotation:0}}
  ]});
  v.apply({type:"object_pose_part",sequence:head,records:[{id:"shape",generation:1,x:10,y:20}]});
  v.apply({type:"snapshot_end",sequence:head});
  const h=createInkUnifiedHistory({store:v,author:"teacher",newId:()=>"mixhist"+(++id),
    canEdit:()=>permitted,canEditObject:()=>true,canTranslateMixed:()=>capability,
    objectBounds:()=>({width:100,height:40,locked:false}),enqueue:async ops=>{
      const b={...makeInkBatch("test","m"+(++id),ops),key:id};queued.push(b);return b
    },onError:e=>issues.push(String(e))});
  const inkPos=(translation)=>({type:"transform_stroke",stroke_id:"ink",generation:v.get("ink").generation,translation,rotation:0});
  const pose=(x,y)=>({type:"object_pose",id:"shape",generation:v.getObjectPose("shape").generation+1,x,y});
  function put(...effects){
    const from=head+1;head+=effects.length;
    v.apply({type:"operations",head,through:head,batches:[effects.map((effect,i)=>({sequence:from+i,effect}))]});
  }
  function apply(batch){
    put(...JSON.parse(batch.wire).operations.map(op=>{
      if(op.type==="object_translate")return pose(op.x,op.y);
      const s=v.get(op.stroke_id);
      return inkPos([s.translation[0]+op.dx,s.translation[1]+op.dy]);
    }));
  }
  function pair(){
    return new Map([["ink",readMixedTranslationTarget(v,"ink","ink")],["shape",readMixedTranslationTarget(v,"shape","object")]]);
  }
  function xy(){return [v.get("ink").translation[0],v.getObjectPose("shape").x]}
  async function action(direction,kinds){
    await h[direction]();const batch=queued.at(-1);
    assert.deepEqual(JSON.parse(batch.wire).operations.map(op=>op.type),kinds);
    apply(batch);assert.ok(h.stats().pending);h.appliedBatch(batch);
    assert.equal(h.stats().pending,false);
  }
  const i=v.get("ink");put(inkPos([8,12]));
  h.recordMove(new Map([["ink",i]]),new Map([["ink",v.get("ink")]]));
  const o=v.getObjectPose("shape");put(pose(15,26));
  h.recordObjectMove(new Map([["shape",o]]),new Map([["shape",v.getObjectPose("shape")]]));
  const p=pair();put(inkPos([44,84]),pose(51,98));
  h.recordMixedMove(p,pair());
  assert.equal(h.stats().undo,3);
  assert.deepEqual(xy(),[44,51]);
  capability=false;
  await assert.rejects(h.undo(),/unified_history_undo_conflict/);
  capability=true;permitted=false;
  await assert.rejects(h.undo(),/unified_history_undo_conflict/);
  permitted=true;assert.equal(queued.length,0);
  await action("undo",["translate","object_translate"]);assert.deepEqual(xy(),[8,15]);
  await action("undo",["object_translate"]);assert.deepEqual(xy(),[8,10]);
  await action("undo",["translate"]);assert.deepEqual(xy(),[0,10]);
  await action("redo",["translate"]);assert.deepEqual(xy(),[8,10]);
  await action("redo",["object_translate"]);assert.deepEqual(xy(),[8,15]);
  await action("redo",["translate","object_translate"]);assert.deepEqual(xy(),[44,51]);
  await h.undo();
  const last=queued.at(-1);apply(last);
  put(pose(100,150));
  h.appliedBatch(last);
  assert.equal(h.stats().blocked,true);
  assert.equal(h.canRedo(),false);
  assert.equal(h.canUndo(),false);
  assert.deepEqual(xy(),[8,100]);
  assert.ok(issues.at(-1).includes("mixed_history_applied_conflict"));
  assert.equal(h.recovery().operations.length,2);
  h.dispose();
  console.log("Mixed personal history: one entry, shared pure-move tokens, capability and role checks, exact retirement, no foreign overwrite PASS");
}
