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
const {createConfirmedInkStore,rawInkPoints,worldInkPoint}=load("inkVNextStore");
const clone=x=>JSON.parse(JSON.stringify(x));
const store=createConfirmedInkStore();
const begin=(id,points=[[0,0]])=>({type:"begin",stroke_id:id,generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,points});
const page=(start,...effects)=>({type:"operations",head:start+effects.length-1,through:start+effects.length-1,
  batches:[effects.map((effect,i)=>({sequence:start+i,effect}))]});
store.apply({type:"snapshot_begin",sequence:0,stroke_count:0});
store.apply({type:"snapshot_end",sequence:0});
store.apply(page(1,begin("a"),begin("b")));
const original=store.get("a"),unrelated=store.get("b"),ids=store.getIds();
let a=0,b=0,membership=0;
store.subscribe("a",()=>a++);
store.subscribe("b",()=>b++);
store.subscribeMembership(()=>membership++);
let seq=3;
for(let i=0;i<100;i++){
  const prior=store.get("a");
  store.apply(page(seq++,{type:"append",stroke_id:"a",generation:1,offset:i+1,points:[[i+1,1]]}));
  assert.equal(store.get("a").tail.previous,prior.tail);
  assert.equal(store.get("b"),unrelated);
  assert.equal(store.getIds(),ids);
}
assert.equal(original.count,1);
assert.equal(a,100);assert.equal(b,0);assert.equal(membership,0);
assert.equal(rawInkPoints(store.get("a")).length,101);
store.apply(page(seq++,{type:"finish",stroke_id:"a",generation:1,offset:101}));
store.apply(page(seq++,{type:"finish",stroke_id:"b",generation:1,offset:1}));
const before=store.get("a");
const move={type:"translate",stroke_id:"a",generation:1,dx:10,dy:20};
assert.throws(()=>store.apply(page(seq,move,{type:"translate",stroke_id:"b",generation:2,dx:1,dy:1})),/stale_generation/);
assert.equal(store.get("a"),before);assert.equal(store.getSequence(),seq-1);
let sawGroup=false;
store.subscribe("a",()=>{sawGroup=store.get("b").generation===2});
store.apply(page(seq,move,{type:"rotate",stroke_id:"b",generation:1,x:0,y:0,millidegrees:90000}));
seq+=2;
assert.ok(sawGroup);assert.equal(store.get("a").tail,before.tail);
assert.deepEqual(clone(worldInkPoint(store.get("a"),[0,0])),[10,20]);
const cut={type:"replace_fragments",stroke_id:"a",children:[
  {id:"left",generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,points:[[0,0],[1,1]],finished:true}
]};
store.apply(page(seq++,cut));
assert.equal(store.get("a"),undefined);assert.ok(store.get("left"));assert.equal(membership,1);
const oldIds=store.getIds();
store.apply({type:"snapshot_begin",sequence:seq,stroke_count:1});
store.apply({type:"snapshot_part",sequence:seq,records:[{id:"recovered",offset:0,points:[[1,2]],
  stroke:{generation:2,author:"student",kind:"marker",color:"#000000",weight:2,count:2,finished:true,translation:[0,0],rotation:0}}]});
assert.equal(store.getIds(),oldIds);assert.equal(store.get("recovered"),undefined);
assert.throws(()=>store.apply({type:"snapshot_end",sequence:seq}),/snapshot_point_gap/);
assert.equal(store.getIds(),oldIds);
store.apply({type:"snapshot_begin",sequence:seq,stroke_count:1});
store.apply({type:"snapshot_part",sequence:seq,records:[{id:"recovered",offset:0,points:[[1,2],[3,4]],
  stroke:{generation:2,author:"student",kind:"marker",color:"#000000",weight:2,count:2,finished:true,translation:[0,0],rotation:0}}]});
assert.ok(store.apply({type:"snapshot_end",sequence:seq}).snapshotInstalled);
assert.deepEqual(clone(store.getIds()),["recovered"]);
assert.equal(store.getPointCount(),2);
assert.throws(()=>store.apply(page(seq+2,{type:"noop"})),/sequence_gap/);
assert.deepEqual(clone(store.apply(page(seq+1,{type:"noop",own_op_id:"own"})).ownOperations),["own"]);
assert.throws(()=>store.apply({type:"snapshot_begin",sequence:0,stroke_count:0}),/snapshot_regressed/);
// Large board: unchanged object/map membership references are preserved.
const big=createConfirmedInkStore();
big.apply({type:"snapshot_begin",sequence:0,stroke_count:10000});
for(let i=0;i<10000;i+=100){
  big.apply({type:"snapshot_part",sequence:0,records:Array.from({length:100},(_,j)=>({id:"s"+(i+j),offset:0,points:[[0,0]],
    stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,count:1,finished:false,translation:[0,0],rotation:0}}))});
}
big.apply({type:"snapshot_end",sequence:0});
const bigIds=big.getIds(),last=big.get("s9999");
let updates=0;big.subscribe("s9999",()=>updates++);
for(let i=0;i<200;i++)big.apply(page(i+1,{type:"append",stroke_id:"s0",generation:1,offset:i+1,points:[[i,1]]}));
assert.equal(big.getIds(),bigIds);assert.equal(big.get("s9999"),last);assert.equal(updates,0);
console.log("Ink vNext keyed store: atomic pages, snapshot staging, immutable append and 10k unrelated strokes verified");

 // Absolute transforms and incremental undo are atomic and leave other
 // strokes (and their immutable geometry) untouched.
const restoredStore=createConfirmedInkStore();
restoredStore.apply({type:"snapshot_begin",sequence:0,stroke_count:0});
restoredStore.apply({type:"snapshot_end",sequence:0});
restoredStore.apply(page(1,begin("source",[[0,0],[10,0]]),begin("unrelated")));
restoredStore.apply(page(3,{type:"finish",stroke_id:"source",generation:1,offset:2}));
const prefix=restoredStore.get("source").tail;
const other=restoredStore.get("unrelated");
restoredStore.apply(page(4,{type:"transform_stroke",stroke_id:"source",generation:1,translation:[1.234567890123,3],rotation:12345}));
assert.equal(restoredStore.get("source").tail,prefix);
assert.deepEqual(clone(restoredStore.get("source").translation),[1.234567890123,3]);
restoredStore.apply(page(5,{type:"replace_fragments",stroke_id:"source",children:[
  {id:"child",generation:1,author:"teacher",kind:"pen",color:"#123456",weight:3,finished:true,points:[[1,3],[2,4]]}]}));
const restoreEffect={type:"restore_stroke",stroke_id:"source",removed:["child"],
  stroke:{id:"source",generation:3,author:"teacher",kind:"pen",color:"#123456",weight:3,finished:true,
    points:[[0,0],[10,0]],translation:[1.234567890123,3],rotation:12345}};
const child=restoredStore.get("child");
assert.throws(()=>restoredStore.apply(page(6,{...restoreEffect,removed:["child","missing"]})),/invalid_restore_child/);
assert.equal(restoredStore.get("child"),child);
assert.equal(restoredStore.getSequence(),5);
let atomic=false;
restoredStore.subscribe("child",()=>{atomic=!!restoredStore.get("source")&&!restoredStore.get("child")});
restoredStore.apply(page(6,restoreEffect));
assert.ok(atomic);
assert.equal(restoredStore.get("source").generation,3);
assert.equal(restoredStore.get("source").rotation,12345);
assert.deepEqual(clone(rawInkPoints(restoredStore.get("source"))),[[0,0],[10,0]]);
assert.equal(restoredStore.get("unrelated"),other);
assert.equal(restoredStore.getPointCount(),3);
assert.throws(()=>restoredStore.apply(page(7,{type:"erase",stroke_id:"source",generation:2})),/stale_generation/);
console.log("Ink vNext incremental restore and absolute transform: atomic replacement, exact metadata, stale generation rejected");


// A finished imported stroke may be unowned, but a new draw may not.
const unowned=createConfirmedInkStore();
unowned.apply({type:"snapshot_begin",sequence:1,stroke_count:1});
const imported={generation:1,author:null,kind:"pen",color:"#123456",weight:3,
  count:2,finished:true,translation:[0,0],rotation:0};
unowned.apply({type:"snapshot_part",sequence:1,records:[{id:"old",offset:0,
  points:[[-10,0],[10,0]],stroke:imported}]});
unowned.apply({type:"snapshot_end",sequence:1});
assert.equal(unowned.get("old").author,null);
assert.throws(()=>unowned.apply(page(2,{...begin("bad"),author:null})),/invalid_id/);
const fragment={id:"fragment",generation:1,author:null,kind:"pen",color:"#123456",weight:3,
  finished:true,points:[[-10,0],[-4,0]]};
assert.throws(()=>unowned.apply(page(2,{type:"replace_fragments",stroke_id:"old",
  children:[{...fragment,author:"teacher"}]})),/fragment_conflict/);
assert.equal(unowned.get("old").author,null);
unowned.apply(page(2,{type:"replace_fragments",stroke_id:"old",children:[fragment]}));
assert.equal(unowned.get("fragment").author,null);
unowned.apply(page(3,{type:"restore_stroke",stroke_id:"old",removed:["fragment"],
  stroke:{...imported,id:"old",generation:2,points:[[-10,0],[10,0]]}}));
assert.equal(unowned.get("old").author,null);
assert.deepEqual(clone(rawInkPoints(unowned.get("old"))),[[-10,0],[10,0]]);
unowned.apply(page(4,{type:"erase",stroke_id:"old",generation:2}));
unowned.apply(page(5,begin("new")));
assert.equal(unowned.get("new").author,"teacher");
unowned.apply({type:"snapshot_begin",sequence:5,stroke_count:1});
assert.throws(()=>unowned.apply({type:"snapshot_part",sequence:5,records:[{id:"bad",offset:0,
  points:[[0,0]],stroke:{...imported,count:1,finished:false}}]}),/invalid_id/);
assert.equal(unowned.get("new").author,"teacher");
console.log("Ink vNext unowned legacy stroke: null provenance, atomic cut/restore and strict new author passed");


// Ordinary poses share the same sequence and transactional page as ink, but
// never change ink membership or enter ink hit-test/undo subscriptions.
{
  const motion=createConfirmedInkStore(undefined,true);
  const a={id:"note",generation:1,x:10,y:20},b={id:"shape",generation:1,x:40,y:50};
  const effect=(p,generation,x,y)=>({type:"object_pose",id:p.id,generation,x,y});
  motion.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:2});
  motion.apply({type:"object_pose_part",sequence:1,records:[a,b]});
  assert.equal(motion.getObjectPose("note"),undefined);
  motion.apply({type:"snapshot_end",sequence:1});
  assert.deepEqual(clone(motion.getObjectPose("note")),a);
  const stable=motion.getObjectPose("shape"),inkIds=motion.getIds(),poseIds=motion.getObjectPoseIds();
  let called=0,members=0,observedAtomic=false;
  const off=motion.subscribeObjectPoses((keys,snapshot)=>{
    called++;
    if(!snapshot)observedAtomic=keys.has("note")&&motion.getSequence()===3&&!!motion.get("p");
  });
  motion.subscribeMembership(()=>members++);
  const first=effect(a,2,100,200);
  assert.throws(()=>motion.apply(page(2,first,effect(b,3,200,100))),/stale_object_pose/);
  assert.equal(motion.getObjectPose("note").generation,1);
  assert.equal(motion.getSequence(),1);assert.equal(called,0);
  assert.throws(()=>motion.apply(page(2,first,begin("shape"))),/ink_capacity/);
  assert.equal(motion.getObjectPose("note").generation,1);
  motion.apply(page(2,first,begin("p")));
  assert.equal(motion.getObjectPose("note").x,100);
  assert.equal(motion.getObjectPose("shape"),stable);assert.equal(motion.getObjectPoseIds(),poseIds);
  assert.notEqual(motion.getIds(),inkIds);assert.equal(called,1);assert.equal(members,1);assert.equal(observedAtomic,true);
  off();
  const afterInk=motion.getIds(),p=motion.get("p");
  const applied=motion.apply(page(4,{...effect(a,3,110,220),own_op_id:"move"}));
  assert.deepEqual(clone(applied.ownOperations),["move"]);
  assert.equal(motion.get("p"),p);assert.equal(motion.getIds(),afterInk);assert.equal(members,1);
  assert.throws(()=>motion.apply(page(5,effect(a,3,99,99))),/stale_object_pose/);
  assert.throws(()=>motion.apply(page(5,effect({id:"missing"},2,99,99))),/stale_object_pose/);
  assert.throws(()=>motion.apply(page(5,{...effect(a,4,99,99),author:"fake"})),/invalid_object_pose_fields/);
  assert.equal(motion.getSequence(),4);
  // A truncated or contradictory replacement snapshot is never installed.
  motion.apply({type:"snapshot_begin",sequence:5,stroke_count:0,object_count:2});
  motion.apply({type:"object_pose_part",sequence:5,records:[{...a,generation:4,x:200}]});
  assert.throws(()=>motion.apply({type:"snapshot_end",sequence:5}),/incomplete_object_snapshot/);
  assert.equal(motion.getSequence(),4);assert.equal(motion.getObjectPose("note").x,110);
  motion.apply({type:"snapshot_begin",sequence:5,stroke_count:0,object_count:2});
  assert.throws(()=>motion.apply({type:"object_pose_part",sequence:5,records:[a,b]}),/object_pose_regressed/);
  motion.apply({type:"snapshot_begin",sequence:6,stroke_count:0,object_count:2});
  motion.apply({type:"object_pose_part",sequence:6,records:[{...a,generation:4,x:200,y:300},b]});
  assert.equal(motion.getObjectPose("note").x,110);
  motion.apply({type:"snapshot_end",sequence:6});
  assert.equal(motion.getObjectPose("note").x,200);assert.equal(motion.getSequence(),6);
  const old=createConfirmedInkStore();
  assert.throws(()=>old.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:2}),/capability_mismatch/);
  old.apply({type:"snapshot_begin",sequence:1,stroke_count:0});old.apply({type:"snapshot_end",sequence:1});
  assert.throws(()=>old.apply(page(2,first)),/invalid_object_pose_fields/);
  console.log("Object poses: atomic common sequence, sparse identity, snapshot recovery and legacy negotiation PASS");
}


 // The ordinary editor and the vNext read projection resolve the same
 // bound connector. These are synthetic store frames, not a live copy.
const {createBoardAppAuthorityProjection}=load("boardAppAuthorityProjection");
const {connectorItemFromPoints,syncBoundConnectors}=load("boardConnectorProjection");
const authorityStore=createConfirmedInkStore(()=>{},true);
const note={id:"note",kind:"text",x:10,y:20,width:100,height:40,text:"note",createdBy:"teacher"};
const picture={id:"picture",kind:"image",x:200,y:30,width:80,height:60,text:"",assetId:"photo",createdBy:"teacher",imageCrop:{x:.1,y:0,width:.8,height:1}};
const ruler={id:"ruler",kind:"instrument",x:5,y:7,width:120,height:60,text:"",instrumentType:"triangle",instrumentScale:1.2};
const link={...connectorItemFromPoints({x:110,y:40},{x:200,y:60},"arrow","#123456",3,"link","straight",{itemId:"note",nx:1,ny:.5},{itemId:"picture",nx:0,ny:.5}),createdBy:"teacher",locked:true};
const originalInk={id:"old",kind:"pen",x:0,y:0,width:20,height:10,text:"",points:[{x:0,y:0},{x:10,y:0}]};
const source=[note,ruler,originalInk,link,picture];
const authorityProjection=createBoardAppAuthorityProjection(1,source,["old"],authorityStore);
const authorityFrame=(seq,revision,inkId="old")=>({revision,inkSequence:seq,legacyVersion:1,entries:[
  {id:"note",layer:"legacy"},{id:"ruler",layer:"legacy"},{id:inkId,layer:"ink"},{id:"link",layer:"legacy"},{id:"picture",layer:"legacy"}]});
assert.throws(()=>authorityProjection.install(authorityFrame(1,1)),/boardapp_authority_fence/);
authorityStore.apply({type:"snapshot_begin",sequence:1,stroke_count:1,object_count:2});
authorityStore.apply({type:"snapshot_part",sequence:1,records:[{id:"old",offset:0,points:[[3,5],[13,5]],stroke:{generation:1,author:null,kind:"pen",color:"#123456",weight:2,count:2,finished:true,translation:[0,0],rotation:0}}]});
authorityStore.apply({type:"object_pose_part",sequence:1,records:[{id:"note",generation:1,x:10,y:20},{id:"picture",generation:1,x:200,y:30}]});
authorityStore.apply({type:"snapshot_end",sequence:1});
let authorityItems=authorityProjection.install(authorityFrame(1,1));
assert.deepEqual(clone(authorityItems.map(item=>item.id)),["note","ruler","old","link","picture"]);
assert.equal(authorityItems[1],ruler);
assert.equal(authorityItems[2].createdBy,undefined);
assert.equal(authorityItems[2].x+authorityItems[2].points[0].x,3);
assert.equal(authorityItems[3],link);
assert.equal(authorityItems[4],picture);
authorityStore.apply({type:"snapshot_begin",sequence:2,stroke_count:1,object_count:2});
authorityStore.apply({type:"snapshot_part",sequence:2,records:[{id:"old",offset:0,points:[[3,5],[13,5]],stroke:{generation:1,author:null,kind:"pen",color:"#123456",weight:2,count:2,finished:true,translation:[0,0],rotation:0}}]});
authorityStore.apply({type:"object_pose_part",sequence:2,records:[{id:"note",generation:1,x:10,y:20},{id:"picture",generation:2,x:250,y:45}]});
authorityStore.apply({type:"snapshot_end",sequence:2});
assert.throws(()=>authorityProjection.install(authorityFrame(1,1)),/boardapp_authority_fence/);
assert.throws(()=>authorityProjection.install(authorityFrame(2,2,"absent")),/mixed_order_identity/);
authorityItems=authorityProjection.install(authorityFrame(2,2));
const projectedLink=authorityItems[3];
assert.equal(projectedLink.x+projectedLink.connectorStart.x,110);
assert.equal(projectedLink.y+projectedLink.connectorStart.y,40);
assert.equal(projectedLink.x+projectedLink.connectorEnd.x,250);
assert.equal(projectedLink.y+projectedLink.connectorEnd.y,75);
assert.equal(projectedLink.createdBy,"teacher");
assert.equal(projectedLink.locked,true);
assert.equal(projectedLink.connectorEndBinding.itemId,"picture");
assert.equal(authorityItems[4].imageCrop,picture.imageCrop);
assert.equal(picture.x,200);
assert.equal(link.x+link.connectorEnd.x,200);
assert.equal(authorityProjection.install(authorityFrame(2,2)),authorityItems);
assert.deepEqual(clone(syncBoundConnectors([note,ruler,originalInk,link,{...picture,x:250,y:45}])[3]),clone(projectedLink));
assert.throws(()=>createBoardAppAuthorityProjection(1,source,["ruler","old"],authorityStore),/boardapp_import_identity/);
assert.throws(()=>createBoardAppAuthorityProjection(1,source,[],authorityStore),/boardapp_unowned_ink/);
console.log("BoardApp authority projection: exact frame, ordinary instrument/connector geometry, bound image motion, immutable source");

{
  const fresh=createConfirmedInkStore(undefined,true,true);
  const frozen=createConfirmedInkStore(undefined,true);
  for(const s of [fresh,frozen]){
    s.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:0});
    s.apply({type:"snapshot_end",sequence:1});
  }
  const body={kind:"text",text:"note",createdBy:"student",width:240,height:100,color:"#202124"};
  const insert={type:"object_pose",id:"lesson",x:1,y:2,generation:1,body};
  assert.throws(()=>frozen.apply(page(2,insert)),/invalid_native_body/);
  assert.throws(()=>fresh.apply(page(2,insert,begin("lesson"))),/ink_capacity/);
  assert.equal(fresh.getObjectPoseIds().length,0);
  assert.equal(fresh.getSequence(),1);
  fresh.apply(page(2,insert));
  const keys=fresh.getObjectPoseIds();
  assert.deepEqual(clone(keys),["lesson"]);
  fresh.apply(page(3,{type:"object_pose",id:"lesson",x:7,y:8,generation:2}));
  assert.equal(fresh.getObjectPose("lesson").body.text,"note");
  assert.equal(fresh.getObjectPoseIds(),keys);
  assert.throws(()=>fresh.apply(page(4,{...insert,generation:3,body:{...body,createdBy:"other"}})),/stale_object_pose/);
  fresh.apply({type:"snapshot_begin",sequence:4,stroke_count:0,object_count:0});
  assert.throws(()=>fresh.apply({type:"snapshot_end",sequence:4}),/incomplete_object_snapshot/);
  assert.equal(fresh.getObjectPose("lesson").x,7);
  console.log("Native object insertion, frozen scope, atomic ink collision, ownership and snapshot continuity PASS");
}

{
  const s=createConfirmedInkStore(undefined,true,true);
  s.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:0});s.apply({type:"snapshot_end",sequence:1});
  const body={kind:"table",createdBy:"teacher",text:"",width:220,height:150,tableRows:2,tableCols:2,tableCells:["A","B","1","2"],fontSize:13};
  const insert={type:"object_pose",id:"grid",x:1,y:2,generation:1,body};
  assert.throws(()=>s.apply(page(2,{...insert,body:{...body,tableCells:["A"]}})),/invalid_native_table/);
  s.apply(page(2,insert));assert.ok(Object.isFrozen(s.getObjectPose("grid").body.tableCells));
  s.apply(page(3,{...insert,generation:2,body:{...body,tableCells:["A","B","3","4"]}}));
  assert.deepEqual(clone(s.getObjectPose("grid").body.tableCells),["A","B","3","4"]);
  s.apply(page(4,{type:"object_pose",id:"grid",generation:3,x:7,y:8}));
  assert.equal(s.getObjectPose("grid").body.tableCells[2],"3");
  console.log("Native table: typed cell counts, immutable payload, edit and move PASS");
}

{
  const s=createConfirmedInkStore(undefined,true,true);
  s.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:0});s.apply({type:"snapshot_end",sequence:1});
  const body={kind:"frame",createdBy:"teacher",text:"Slide",width:640,height:420,color:"#8b8f9a",presentationOrder:0};
  const insert={type:"object_pose",id:"slide",x:1,y:2,generation:1,body};
  assert.throws(()=>s.apply(page(2,{...insert,body:{...body,presentationOrder:-1}})),/invalid_native_frame/);
  s.apply(page(2,insert));s.apply(page(3,{...insert,generation:2,body:{...body,notes:"Lesson notes"}}));
  s.apply(page(4,{type:"object_pose",id:"slide",generation:3,x:7,y:8}));
  assert.equal(s.getObjectPose("slide").body.notes,"Lesson notes");
  console.log("Native frame: typed presentation metadata, edit and move PASS");
}

{
  const s=createConfirmedInkStore(undefined,true,true);
  s.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:0});s.apply({type:"snapshot_end",sequence:1});
  const body={kind:"connector",createdBy:"student",text:"",width:144,height:44,color:"#5355c9",weight:3,connectorStyle:"double",connectorRouting:"elbow",arrowHeadStyle:"triangle",arrowHeadSize:8,connectorStart:{x:12,y:12},connectorEnd:{x:132,y:32}};
  const insert={type:"object_pose",id:"line",x:1,y:2,generation:1,body};
  assert.throws(()=>s.apply(page(2,{...insert,body:{...body,connectorEnd:{x:145,y:32}}})),/invalid_native_connector_endpoint/);
  assert.throws(()=>s.apply(page(2,{...insert,body:{...body,connectorStartBinding:{itemId:"line",nx:0,ny:0}}})),/invalid_native_connector_binding/);
  for(const weight of [0,33])assert.throws(()=>s.apply(page(2,{...insert,body:{...body,weight}})),/invalid_native_connector/);
  insert.body={...body,weight:24};
  s.apply(page(2,insert));assert.ok(Object.isFrozen(s.getObjectPose("line").body.connectorStart));
  s.apply(page(3,{...insert,generation:2,body:{...body,connectorEnd:{x:100,y:32}}}));
  s.apply(page(4,{type:"object_pose",id:"line",generation:3,x:7,y:8}));
  assert.equal(s.getObjectPose("line").body.connectorEnd.x,100);
  console.log("Native standalone connectors: immutable endpoints, bounded style and edit/move PASS");
}

{
  const {projectNativeConnectors,nativeConnectorEdit,connectorItemFromPoints}=load("boardConnectorProjection");
  const target={id:"target",kind:"text",x:100,y:100,width:100,height:40,text:"",createdBy:"teacher"};
  const binding={itemId:"target",nx:1,ny:.5};
  const raw={...connectorItemFromPoints({x:200,y:120},{x:400,y:150},"arrow","#5355c9",3,"link","straight",binding),createdBy:"student"};
  const moved={...target,x:130};
  const source=projectNativeConnectors([moved,raw]);
  const line=source[1];assert.equal(line.x+line.connectorStart.x,230);assert.equal(raw.x+raw.connectorStart.x,200);
  const styled=nativeConnectorEdit(raw,line,{...line,color:"#123456"},source);
  assert.equal(styled.x,raw.x);assert.deepEqual(clone(styled.connectorStart),clone(raw.connectorStart));
  const hidden=nativeConnectorEdit(raw,line,undefined,source);assert.deepEqual(clone(hidden),clone({...raw,hidden:true}));
  const detached=nativeConnectorEdit(raw,line,{...line,connectorStartBinding:undefined},source);
  assert.equal(detached.x+detached.connectorStart.x,230);assert.equal(detached.connectorStartBinding,undefined);
  const fallback=projectNativeConnectors([raw])[0];assert.equal(fallback.x+fallback.connectorStart.x,200);assert.equal(fallback.connectorStartBinding.itemId,"target");
  assert.equal(projectNativeConnectors([moved,fallback])[1].x+projectNativeConnectors([moved,fallback])[1].connectorStart.x,230);
  assert.equal(nativeConnectorEdit(raw,{...line,text:"stale"},line,source),null);
  console.log("Native magnetic anchors: derived position, canonical style/hide/detach, hidden fallback and restore PASS");
}

{
  const {beginBoardAppAuthorityMove}=load("boardAppAuthorityMove");
  const {connectorItemFromPoints,projectNativeConnectors}=load("boardConnectorProjection");
  const left={id:"left",kind:"text",x:100,y:100,width:80,height:40,text:"A"};
  const right={id:"right",kind:"shape",x:300,y:100,width:80,height:40,text:"B"};
  const raw=connectorItemFromPoints({x:180,y:120},{x:300,y:120},"arrow","#123456",3,"link","straight",
    {itemId:"left",nx:1,ny:.5},{itemId:"right",nx:0,ny:.5});
  const movedLeft={...left,x:120};
  const items=projectNativeConnectors([movedLeft,right,raw]);
  const poses=new Map([[left.id,{...movedLeft,body:movedLeft}],[right.id,{...right,body:right}],[raw.id,{...raw,body:raw}]]);
  const calls=[];
  const session={status:()=>({writable:true}),canStartGesture:kind=>kind==="objectMove",
    getConfirmedObjectPose:id=>poses.get(id),beginObjectMove:ids=>calls.push(["begin",clone(ids)]),
    updateObjectMove:(dx,dy)=>calls.push(["update",dx,dy]),finishObjectMove:()=>calls.push(["finish"])};
  const move=beginBoardAppAuthorityMove(session,items,["left","link","right"],()=>true);
  move.update(25,10);move.finish();move.finish();
  assert.deepEqual(calls,[["begin",["left","right"]],["update",25,10],["finish"]]);
  const translated=projectNativeConnectors([{...movedLeft,x:145,y:110},{...right,x:325,y:110},raw])[2];
  assert.equal(translated.x+translated.connectorStart.x,225);
  assert.equal(translated.x+translated.connectorEnd.x,325);
  calls.length=0;
  for(const ids of [["link"],["left","link"],["right","link"]])
    assert.throws(()=>beginBoardAppAuthorityMove(session,items,ids,()=>true),/boardapp_authority_move_target/);
  const partial={...raw,connectorEndBinding:undefined};
  poses.set(raw.id,{...partial,body:partial});
  assert.throws(()=>beginBoardAppAuthorityMove(session,projectNativeConnectors([movedLeft,right,partial]),["left","right","link"],()=>true),/boardapp_authority_move_target/);
  poses.set(raw.id,{...raw,body:raw});
  assert.throws(()=>beginBoardAppAuthorityMove(session,items,["left","link","right"],item=>item.id!=="right"),/boardapp_authority_move_target/);
  assert.throws(()=>beginBoardAppAuthorityMove(session,items,["left","link","right"],item=>item.id!=="link"),/boardapp_authority_move_target/);
  assert.throws(()=>beginBoardAppAuthorityMove(session,items.map(item=>item.id==="right"?{...item,x:301}:item),["left","link","right"],()=>true),/boardapp_authority_move_target/);
  assert.deepEqual(calls,[]);
  console.log("Native selection with fully attached connector: only confirmed anchors move; partial, standalone, protected and stale selections rejected PASS");
}

{
  const {nudgeBoardAppAuthoritySelection}=load("boardAppAuthorityMove");
  const item={id:"teacher-image",kind:"image",createdBy:"teacher",x:20,y:30,width:80,height:60,text:""};
  const calls=[];
  const session={status:()=>({writable:true}),canStartGesture:()=>true,
    getConfirmedObjectPose:id=>id===item.id?{id,generation:2,x:item.x,y:item.y,body:item}:undefined,
    beginObjectMove:ids=>calls.push(["begin",clone(ids)]),
    updateObjectMove:(dx,dy)=>calls.push(["update",dx,dy]),finishObjectMove:()=>calls.push(["finish"]),
    setObjects:()=>{throw Error("body edits forbidden for this placement")}};
  nudgeBoardAppAuthoritySelection(session,[item],[item.id],()=>true,10,-1);
  assert.deepEqual(calls,[["begin",[item.id]],["update",10,-1],["finish"]]);
  calls.length=0;
  nudgeBoardAppAuthoritySelection(session,[item],[item.id],()=>true,0,0);
  assert.throws(()=>nudgeBoardAppAuthoritySelection(session,[item],[item.id],()=>true,Infinity,0));
  assert.throws(()=>nudgeBoardAppAuthoritySelection(session,[item],[item.id],()=>false,1,0));
  assert.throws(()=>nudgeBoardAppAuthoritySelection({...session,canStartGesture:()=>false},[item],[item.id],()=>true,1,0));
  assert.deepEqual(calls,[]);
  assert.throws(()=>nudgeBoardAppAuthoritySelection({...session,updateObjectMove:()=>{throw Error("bounds")}},
    [item],[item.id],()=>true,1,0),/bounds/);
  assert.deepEqual(calls,[["begin",[item.id]],["finish"]]);
  console.log("Native keyboard placement: same move adapter, no object body write, busy/protected rejection and finish on bounds error PASS");
}

{
  const {canResizeNativeBoardObject,finishNativeBoardResize}=load("boardAppAuthorityMove");
  const base={id:"shape",kind:"shape",createdBy:"student",x:20,y:30,width:80,height:60,text:"",color:"#123456"};
  const candidate={...base,x:10,width:90,color:"#ffffff"};
  const pose={id:base.id,generation:4,x:20,y:30,body:base};
  assert.equal(canResizeNativeBoardObject(base,true,"student"),true);
  assert.equal(canResizeNativeBoardObject(base,true,"other"),false);
  assert.equal(canResizeNativeBoardObject({...base,kind:"image"},true,"student"),false);
  assert.equal(canResizeNativeBoardObject({...base,kind:"image"},false,"teacher"),true);
  assert.equal(canResizeNativeBoardObject({...base,kind:"connector"},false,"teacher"),false);
  assert.deepEqual(clone(finishNativeBoardResize(base,base,candidate,4,pose,true,"student")),{...base,x:10,width:90});
  for(const latest of [{...base,locked:true},{...base,hidden:true},{...base,width:100},{...base,groupId:"group"}])
    assert.equal(finishNativeBoardResize(base,latest,candidate,4,pose,true,"student"),null);
  assert.equal(finishNativeBoardResize(base,base,candidate,3,pose,true,"student"),null);
  assert.equal(finishNativeBoardResize(base,base,{...candidate,width:0},4,pose,true,"student"),null);
  assert.equal(finishNativeBoardResize(base,base,base,4,pose,true,"student"),null);
  console.log("Native resize: preserve body, role and lock checks, stale generation and no-op rejected PASS");
}

{
  const {finishNativeBoardRotation}=load("boardAppAuthorityMove");
  const {nativeAnchorRotation,projectNativeConnectors,connectorItemFromPoints,syncBoundConnectors}=load("boardConnectorProjection");
  const base={id:"target",kind:"shape",createdBy:"student",x:100,y:100,width:80,height:40,text:""};
  const pose={id:base.id,generation:7,x:base.x,y:base.y,body:base};
  const rotated=finishNativeBoardRotation(base,base,-270,7,pose,true,"student");
  assert.deepEqual(clone(rotated),{...base,rotation:90});
  assert.equal(finishNativeBoardRotation(base,base,360,7,pose,true,"student"),null);
  assert.equal(finishNativeBoardRotation(base,base,90,6,pose,true,"student"),null);
  assert.equal(finishNativeBoardRotation(base,base,90,7,pose,true,"other"),null);
  assert.equal(finishNativeBoardRotation(base,base,NaN,7,pose,false,"teacher"),null);
  const point=nativeAnchorRotation({x:180,y:120},rotated);
  assert.ok(Math.abs(point.x-140)<1e-8&&Math.abs(point.y-160)<1e-8);
  const inverse=nativeAnchorRotation(point,rotated,true);
  assert.ok(Math.abs(inverse.x-180)<1e-8&&Math.abs(inverse.y-120)<1e-8);
  const raw=connectorItemFromPoints({x:180,y:120},{x:300,y:120},"arrow","#123456",3,"link","straight",{itemId:"target",nx:1,ny:.5});
  const projected=projectNativeConnectors([rotated,raw])[1];
  assert.ok(Math.abs(projected.x+projected.connectorStart.x-140)<1e-8&&Math.abs(projected.y+projected.connectorStart.y-160)<1e-8);
  const legacy=syncBoundConnectors([rotated,raw])[1];
  assert.equal(legacy.x+legacy.connectorStart.x,180);
  assert.equal(legacy.y+legacy.connectorStart.y,120);
  console.log("Native rotation: generation/role, normalized angle, rotated anchors and legacy projection unchanged PASS");
}

{
  const {captureNativeBoardGroup,finishNativeBoardGroup}=load("boardAppAuthorityMove");
  const a={id:"a",kind:"shape",createdBy:"student",x:10,y:20,width:80,height:60,text:""};
  const b={...a,id:"b",x:150,text:"B"};
  const poses=new Map([a,b].map(item=>[item.id,{id:item.id,x:item.x,y:item.y,generation:4,body:item}]));
  const session={canStartGesture:()=>true,getConfirmedObjectPose:id=>poses.get(id)};
  const generations=captureNativeBoardGroup(session,[a,b],true,"student");
  assert.equal(generations.size,2);
  const resized=[{...a,width:100,text:"ignored"},{...b,x:170,width:100}];
  assert.deepEqual(clone(finishNativeBoardGroup(session,[a,b],[a,b],resized,generations,"resize",true,"student")),
    [{...a,width:100},{...b,x:170,width:100}]);
  const rotated=[{...a,x:30,y:0,rotation:-90},{...b,x:30,y:140,rotation:-90}];
  assert.deepEqual(clone(finishNativeBoardGroup(session,[a,b],[a,b],rotated,generations,"rotate",true,"student")),
    [{...a,x:30,y:0,rotation:270},{...b,x:30,y:140,rotation:270}]);
  assert.equal(finishNativeBoardGroup(session,[a,b],[a,{...b,locked:true}],resized,generations,"resize",true,"student"),null);
  assert.equal(finishNativeBoardGroup(session,[a,b],[a,b],[resized[0],{...resized[1],width:0}],generations,"resize",true,"student"),null);
  assert.equal(captureNativeBoardGroup(session,[a,{...b,createdBy:"teacher"}],true,"student"),null);
  assert.equal(captureNativeBoardGroup(session,[a,{...b,kind:"connector"}],false,"teacher"),null);
  poses.set("b",{...poses.get("b"),generation:5});
  assert.equal(finishNativeBoardGroup(session,[a,b],[a,b],resized,generations,"resize",true,"student"),null);
  console.log("Native group geometry: atomic candidate, all generations and roles checked, no partial updates PASS");
}

{
  const {nativeBoardLockEdits}=load("boardAppAuthorityMove");
  const item={id:"target",kind:"shape",createdBy:"student",x:10,y:20,width:80,height:60,text:""};
  const pose={id:item.id,x:10,y:20,generation:4,body:{kind:"shape",createdBy:"student",width:80,height:60,text:""}};
  const session={canStartGesture:()=>true,getConfirmedObjectPose:id=>id===item.id?pose:undefined};
  assert.deepEqual(clone(nativeBoardLockEdits(session,[item],[item.id],true)),[{id:item.id,generation:4,x:10,y:20,body:{...pose.body,locked:true}}]);
  assert.equal(nativeBoardLockEdits(session,[item],[item.id,"missing"],true),null);
  assert.equal(nativeBoardLockEdits(session,[{...item,locked:true}],[item.id],false),null);
  assert.deepEqual(clone(nativeBoardLockEdits(session,[item],[item.id],false)),[]);
  console.log("Native lock: canonical body, atomic target validation and stale state protection PASS");
}

// A live append should not visit every object in a large lesson. Echoes
// may arrive before the mixed membership frame or after a local rejection.
{
  const {createAuthorityFrame}=load("authorityFrame");
  const frame=createAuthorityFrame(new Map());
  const poses=new Map(Array.from({length:5000},(_,i)=>["p"+i,{x:i,y:0,body:{kind:"shape",width:20,height:30}}]));
  poses.set("edge",{x:0,y:0,body:{kind:"connector",connectorStart:{x:0,y:0},connectorEnd:{x:100,y:100},
    connectorStartBinding:{itemId:"p0",nx:0.5,ny:0.5},weight:2}});
  let reads=0,local=original,echo=false;
  const view={pose:key=>{reads++;return poses.get(key)},stroke:key=>key==="a"?local:undefined,
    ids:()=>local?["a"]:[],confirmed:()=>echo?local:undefined,pending:()=>echo?undefined:local};
  const order={entries:Array.from(poses.keys(),id=>({id}))};
  const first=frame.paint(order,view);
  assert.equal(first.length,5002);
  reads=0;
  local=before;
  frame.change(new Set(["a"]),false);
  const updated=frame.paint(order,view);
  assert.equal(reads,1);
  assert.equal(updated[20],first[20]);
  assert.equal(updated[5000],first[5000]);
  assert.equal(updated.at(-1).points.length,101);
  assert.equal(first.at(-1).points.length,1);
  echo=true;
  frame.change(new Set(["a"]),false);
  assert.equal(frame.paint(order,view),updated);
  poses.set("p0",{...poses.get("p0"),x:35});
  frame.change(new Set(["p0"]),false);
  const moved=frame.paint(order,view);
  assert.equal(moved[5000].x+moved[5000].connectorStart.x,45);
  const accepted=frame.paint({entries:[{id:"a"},...order.entries]},view);
  assert.equal(accepted.length,5002);
  assert.equal(accepted[0],updated.at(-1));
  local=undefined;
  frame.change(new Set(),true);
  assert.equal(frame.paint(order,view).length,5001);
  echo=false;local=original;
  frame.change(new Set(["a"]),false);
  assert.equal(frame.paint(order,view).length,5002);
  local=undefined;
  frame.change(new Set(["a"]),false);
  assert.equal(frame.paint(order,view).length,5001);
}
await import("./test-ink-vnext-live.mjs");

{
  const {createConnectorDependencies,projectNativeConnectors,connectorItemFromPoints}=load("boardConnectorProjection");
  const index=createConnectorDependencies();
  const line=connectorItemFromPoints({x:90,y:20},{x:160,y:40},"line","#5355c9",3,"link","straight",{itemId:"anchor",nx:1,ny:.5});
  const anchor={kind:"pen",id:"anchor",x:10,y:15,width:80,height:10};
  index.update(new Set(["link","other"]),true,()=>line);
  assert.equal(index.touches(new Set(["unknown"])),false);
  assert.equal(index.touches(new Set(["anchor"])),true);
  const position=items=>{const edge=projectNativeConnectors(items).at(-1);return edge.x+edge.connectorStart.x};
  assert.equal(position([anchor,line]),90);
  assert.equal(position([{...anchor,x:30},line]),110);
  assert.equal(position([line]),90);
  index.update(new Set(["link"]),false,()=>undefined);
  assert.equal(index.touches(new Set(["anchor"])),true);
  index.update(new Set(["other"]),false,()=>({...line,hidden:true}));
  assert.equal(index.touches(new Set(["anchor"])),false);
  index.update(new Set(["link"]),true,()=>line);
  index.update(new Set(),true,()=>undefined);
  assert.equal(index.touches(new Set(["anchor"])),false);
  console.log("Imported ink anchor follows movement and retains its fallback through erasure and reconnect PASS");
}

{
  const s=createConfirmedInkStore(undefined,true,true);
  const ink={id:"paint",kind:"pen",weight:.01,color:"#224466",points:[{x:0,y:.3},{x:1.04,y:.7}]};
  const item={kind:"sticky",createdBy:"student",width:120,height:90,color:"#fff3a6",text:"",stickerInk:[ink]};
  const raw={id:"paper",x:10,y:20,generation:1,body:item};
  s.apply({type:"snapshot_begin",sequence:1,stroke_count:0,object_count:1});
  s.apply({type:"object_pose_part",sequence:1,records:[raw]});
  s.apply({type:"snapshot_end",sequence:1});
  assert.equal(s.getIds().length,0);
  assert.ok(Object.isFrozen(s.getObjectPose("paper").body.stickerInk[0].points[0]));
  const edit={type:"object_pose",...raw,generation:2};
  assert.throws(()=>s.apply(page(2,{...edit,body:{...item,stickerInk:[ink,ink]}})),/unsupported_legacy_metadata/);
  assert.equal(s.getSequence(),1);
  s.apply(page(2,{...edit,body:{...item,stickerInk:[]}}));
  assert.equal(s.getObjectPose("paper").body.stickerInk.length,0);
  s.apply(page(3,{...edit,generation:3}));
  assert.equal(s.getObjectPose("paper").body.stickerInk[0].id,"paint");
  console.log("Nested annotation, immutable snapshot, malformed update isolation, erase and restore PASS");
}

{
  const {captureAuthorityCopy}=load("boardAppAuthorityMove");
  let generation=1,locked=false,writable=true;
  const session={status:()=>({writable}),canStartGesture:()=>true,isLockedInk:()=>locked,
    getConfirmedInk:()=>({generation,finished:true}),getConfirmedObjectPose:()=>({generation,body:{}})};
  const note={id:"a",kind:"sticky",x:4,y:9},pen={id:"b",kind:"pen",x:2,y:5};
  const capture=(items,native=true)=>captureAuthorityCopy(session,items,items.map(x=>x.id),native,()=>true);
  const clone=items=>items.map(item=>({...item,id:"copy"}));
  const mixed=capture([note,pen]);
  mixed.preview(10,20);
  assert.deepEqual(clonePair(mixed.finish([note,pen],items=>items)),[[14,29],[12,25]]);
  function clonePair(items){return Array.from(items,i=>[i.x,i.y])}
  assert.throws(()=>capture([note,pen],false),/перенесённой/);
  assert.throws(()=>capture([note],false),/перенесённой/);
  assert.throws(()=>capture([{...note,locked:true}]),/Защищённые/);
  assert.equal(capture([note]).finish([note],clone).length,0);
  const gesture=capture([note]);
  gesture.preview(3,5);
  gesture.preview(8,10);
  assert.deepEqual({...gesture.finish([note],clone)[0]},{...note,id:"copy",x:12,y:19});
  assert.equal(gesture.finish([note],clone).length,0);
  const stale=capture([note]);
  stale.preview(1,1);generation++;
  assert.throws(()=>stale.finish([note],clone),/изменилось/);
  const missing=capture([note]);
  missing.preview(1,1);
  assert.throws(()=>missing.finish([],clone),/изменилось/);
  const protectedPen=capture([pen],false);
  protectedPen.preview(1,1);locked=true;
  assert.throws(()=>protectedPen.finish([pen],clone),/недоступен/);
  const revoked=capture([note]);
  revoked.preview(1,1);writable=false;
  assert.throws(()=>revoked.finish([note],clone),/Дождитесь/);
}

{
  const {createLayerProjection,readLayout,layoutFor}=load("inkVNextLayout");
  const project=createLayerProjection();
  const items=[{id:"a"},{id:"new"},{id:"b"}];
  const data={order:["b","deleted","a"],groups:[["b","pair"],["a","pair"]],hidden:["a"]};
  const layout=readLayout({revision:4,data},4);
  const projected=project(items,layout);
  assert.deepEqual(clone(layoutFor(projected)),{...data,order:["b","new","a"]});
  assert.equal(projected[1],items[1]);
  assert.equal(project(items,layout)[0],projected[0]);
  const reset=readLayout({revision:5,data:layoutFor(items)},5);
  assert.deepEqual(project(items,reset),items);
  assert.equal(project(items,reset),items);
  const moved=[{...items[0],x:17},...items.slice(1)];
  assert.equal(project(moved,reset),moved);
  const reversed=[...items].reverse();
  assert.deepEqual(Array.from(project(reversed,reset)),items);
  assert.equal(project(items,reset),items);
  assert.deepEqual(clone(layoutFor(project(moved,layout))),{...data,order:["b","new","a"]});
  assert.equal(project(moved,layout)[2].x,17);
  assert.throws(()=>readLayout({revision:5,data},4));
  assert.throws(()=>readLayout({revision:4,data:{...data,hidden:["a","a"]}},4));
}
for(const kind of ["pen","marker"]){
  const s=createConfirmedInkStore();
  s.apply({type:"snapshot_begin",sequence:0,stroke_count:0});
  s.apply({type:"snapshot_end",sequence:0});
  s.apply(page(1,{...begin(kind,[[0,0],[1,1]]),kind},{type:"finish",stroke_id:kind,generation:1,offset:2}));
  const reshape={type:"reshape",stroke_id:kind,generation:1,kind,color:"#abcdef",weight:6,
    translation:[10,4],rotation:90000,points:[[3,5],[6,9]]};
  assert.throws(()=>s.apply(page(3,{...reshape,points:[[1,2]]})),/invalid_reshape/);
  assert.equal(s.getSequence(),2);
  s.apply(page(3,reshape));
  assert.deepEqual(clone([...rawInkPoints(s.get(kind))]),reshape.points);
  assert.equal(s.get(kind).generation,2);
  assert.equal(s.get(kind).rotation,90000);
  assert.equal(s.get(kind).weight,6);
}
{
  const {createSubjectEdits,liveStudyEdit}=load("boardSubjectEdits");
  for(const kind of ["graph","checklist","quiz","flashcard","cover"]){
    const original={id:"task",kind,x:10,y:15,text:""};
    assert.ok(liveStudyEdit(original,{...original,text:"Новый текст"}));
    assert.equal(liveStudyEdit(undefined,original),false);
    assert.equal(liveStudyEdit(original,undefined),false);
    for(const patch of [{id:"other"},{x:11},{y:16},{rotation:90},{locked:true},{hidden:true},{groupId:"group"}])
      assert.equal(liveStudyEdit(original,{...original,...patch}),false);
  }
  for(const conflict of [false,true]){
    const edits=createSubjectEdits(),sent=[];
    let release;
    const session={
      setObjects:([edit])=>{sent.push(edit);return sent.length===1?new Promise(r=>{release=r}):Promise.resolve()},
      getConfirmedObjectPose:()=>({generation:conflict?3:2,body:{}}),
    };
    const source=[{id:"task",text:""}];
    const type=text=>edits.submit(session,{id:"task",text},{id:"task",generation:1,body:{text}},()=>{});
    const result=type("а");
    type("аб");type("абв");
    assert.equal(edits.pending("task"),result);
    assert.equal(edits.pending("other"),undefined);
    assert.equal(edits.busy(),true);
    assert.equal(edits.paint(source)[0].text,"абв");
    assert.equal(sent.length,1);
    release();
    if(conflict){
      await assert.rejects(result,/другим участником/);
      assert.equal(sent.length,1);
    }else{
      await result;
      assert.deepEqual(sent.map(e=>[e.generation,e.body.text]),[[1,"а"],[2,"абв"]]);
    }
    assert.equal(edits.busy(),false);
    assert.equal(edits.paint(source),source);
  }
}
console.log("Board layers, pen/marker reshaping and rapid worksheet edits PASS");
