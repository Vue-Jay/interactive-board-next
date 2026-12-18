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
const {createStreamingInkErase,EraserLimit,EraserInterruption}=load("inkVNextStreamErase");
const {clipInkSweep,hitsInkSweep}=load("inkVNextClipping");
const {makeInkBatch}=load("inkVNextOutbox");
const fixtures=JSON.parse(readFileSync(new URL("../tests/fixtures/ink-vnext-clipping.json",import.meta.url),"utf8"));
const clone=x=>JSON.parse(JSON.stringify(x));
for(const c of fixtures)assert.deepEqual(clone(clipInkSweep(c.points,c.start,c.end,c.radius)),c.expected);
const store=createConfirmedInkStore(),peer=createConfirmedInkStore();
for(const view of [store,peer]){
  view.apply({type:"snapshot_begin",sequence:0,stroke_count:2});
  view.apply({type:"snapshot_part",sequence:0,records:[
    {id:"a",offset:0,points:[[-20,0],[20,0]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,count:2,finished:true,translation:[0,0],rotation:0}},
    {id:"b",offset:0,points:[[100,100]],stroke:{generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,count:1,finished:true,translation:[0,0],rotation:0}}
  ]});
  view.apply({type:"snapshot_end",sequence:0});
}
let n=0,seq=1;const batches=[],errors=[];
const tick=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
const eraser=createStreamingInkErase({confirmed:store,base:store,canEdit:()=>true,newId:()=>"cut"+(++n),
  enqueue:async ops=>{const batch={...makeInkBatch("test","req"+n,ops),key:n};batches.push(batch);return batch},
  onError:e=>errors.push(String(e))});
const b=store.get("b");
eraser.begin([0,-10],2);
eraser.update([0,10]);
await tick();
assert.equal(batches.length,1);
assert.equal(eraser.get("a"),undefined);
const first=JSON.parse(batches[0].wire).operations[0];
assert.equal(first.children.length,2);
assert.deepEqual(clone(eraser.get(first.children[0]).tail.points),[[-20,0],[-3,0]]);
assert.equal(store.get("a").id,"a");
assert.equal(eraser.get("b"),b);
eraser.update([10,10]);eraser.update([10,-10]);eraser.finish();
assert.equal(batches.length,1);
function apply(batch){
  const ops=JSON.parse(batch.wire).operations;
  const effects=ops.map(op=>{
    const s=store.get(op.stroke_id);
    const runs=clipInkSweep(s.tail.points,[op.x,op.y],[op.end_x,op.end_y],op.radius+s.weight/2);
    return {type:"replace_fragments",stroke_id:op.stroke_id,children:op.children.map((id,i)=>({
      id,generation:1,author:s.author,kind:s.kind,color:s.color,weight:s.weight,finished:true,points:runs[i]
    }))};
  });
  const packet={type:"operations",head:seq+effects.length-1,through:seq+effects.length-1,batches:[effects.map((effect,i)=>({sequence:seq+i,effect}))]};
  seq+=effects.length;
  store.apply(packet);peer.apply(packet);
}
apply(batches[0]);
assert.equal(peer.get("a"),undefined);
assert.equal(eraser.get(first.children[0]),store.get(first.children[0]));
assert.equal(batches.length,1,"echo alone is not durable retirement");
eraser.appliedBatch(batches[0]);await tick();
assert.equal(batches.length,2);
const second=JSON.parse(batches[1].wire).operations[0];
assert.equal(second.stroke_id,first.children[1]);
assert.deepEqual([second.x,second.y,second.end_x,second.end_y],[10,10,10,-10]);
apply(batches[1]);eraser.appliedBatch(batches[1]);await tick();
assert.equal(eraser.isBusy(),false);
assert.equal(store.get("b"),b);
assert.equal(peer.get(first.children[1]),undefined);
assert.equal(errors.length,0);
// A remote edit to an in-flight source invalidates predictions atomically.
eraser.begin([-10,0],2);await tick();
assert.equal(batches.length,3);
const third=JSON.parse(batches[2].wire).operations[0];
store.apply({type:"operations",head:seq,through:seq,batches:[[{sequence:seq++,effect:{type:"erase",stroke_id:third.stroke_id,generation:1}}]]});
assert.equal(eraser.get(third.stroke_id),undefined);
for(const id of third.children)assert.equal(eraser.get(id),undefined);
eraser.onBlocked("missing_or_stale_stroke");
assert.ok(eraser.recovery().flight);
assert.equal(eraser.recovery().invalid,true);
eraser.dispose();
console.log("Ink vNext swept eraser: shared clipping vectors, stable fragments, preserved bends, ACK gating and conflict protection");


// Whole-hit strict tangency cases mirror the server tests. Unlike legacy
// clipping, the new predicate avoids normalized-direction rounding at endpoints.
assert.equal(hitsInkSweep([[10,-29],[4,-16],[-19,0],[-28,-20],[-27,-28],[-20,5]],[-20,10],[-20,10],5),false);
assert.equal(hitsInkSweep([[-15,-6],[-3,-13],[5,-7],[30,-29]],[11,1],[11,1],10),false);
for(const base of [0,1e7,-1e7])for(const eps of [-1e-6,0,1e-6]){
  assert.equal(hitsInkSweep([[base-10,base+5+eps],[base+10,base+5+eps]],[base,base],[base,base],5),eps<0);
}
assert.equal(hitsInkSweep([[-100,0],[100,0]],[0,-100],[0,100],.1),true);
const zigzag=Array.from({length:100},(_,i)=>[(i%2?-1:1)*10,i/100]);
assert.throws(()=>clipInkSweep(zigzag,[0,-1],[0,2],1),/cut_fragment_capacity/);
assert.equal(hitsInkSweep(zigzag,[0,-1],[0,2],1),true);

// A burst while the first cut is in flight must not lock all future tools.
const limitedErrors=[],completed=[];
let heldBatch;
const limited=createStreamingInkErase({confirmed:store,base:store,canEdit:()=>true,newId:()=>"limit"+(++n),
  enqueue:async ops=>(heldBatch={...makeInkBatch("test","limit"+n,ops),key:n}),
  onError:e=>limitedErrors.push(String(e)),onCompleted:steps=>completed.push(steps)});
const sameScene=limited.captureFence();
assert.equal(sameScene(),true);
limited.begin([100,100],2);await tick();
assert.ok(heldBatch);
for(let i=1;i<=100;i++)limited.update([100+i,100]);
assert.deepEqual(clone(limited.recovery().pending),[{start:[100,100],end:[200,100],radius:2}]);
limited.update([100,100]);
assert.equal(limited.recovery().pending.length,2,"a reversal must not collapse");
const predictedScene=limited.captureFence();
assert.equal(predictedScene(),false,"another cut is still retiring");
for(let i=1;i<=280;i++)limited.update([100+i,100+i%2]);
assert.ok(limited.recovery().limited);assert.equal(limited.isInvalid(),false);
assert.equal(limitedErrors.length,1);limited.finish();
store.apply({type:"operations",head:seq,through:seq,batches:[[{sequence:seq++,
  effect:{type:"replace_fragments",stroke_id:"b",children:[]}}]]});
limited.appliedBatch(heldBatch);await tick();
assert.equal(limited.isBusy(),false);
assert.equal(predictedScene(),true,"an identical echo can retire a queued click");
assert.equal(sameScene(),false,"a different editable scene cannot receive a stale click");
assert.equal(sameScene({points:[[0,0],[20,5]],radius:2}),true,"distant deletion must not cancel a pending erase");
assert.equal(sameScene({points:[[90,100],[110,100]],radius:2}),false,"deleted target inside sweep");
assert.equal(completed.length,1);assert.equal(completed[0].length,1);
limited.dispose();

// Two users finish different lines before their pending erasers start.
// Check both sides of edits against the complete path, caps and transforms.
{
  const scene=new Map();
  const view={get:key=>scene.get(key),getIds:()=>[...scene.keys()],subscribeChanges:()=>()=>{}};
  let allowed=true;
  const pending=createStreamingInkErase({confirmed:store,base:view,canEdit:()=>allowed,enqueue:async()=>assert.fail()});
  const path={points:[[0,0],[0,20],[10,20]],radius:2};
  const empty=pending.captureFence();
  const far={...b,translation:[0,0]};
  scene.set("b",far);
  assert.equal(empty(path),true,"peer finished a line elsewhere");
  const after=pending.captureFence();
  const near={...b,translation:[-87,-80]};
  scene.set("b",near);
  assert.equal(after(path),false,"move into the last cap including half the stroke width");
  assert.equal(empty(path),false,"a new editable stroke in range must not be erased");
  const touching=pending.captureFence();
  scene.set("b",far);
  assert.equal(touching(path),false,"move out of the sweep");
  scene.set("b",{...b,rotation:180000,translation:[100,110]});
  assert.equal(empty(path),false,"rotation into the path");
  const locked=pending.captureFence();
  allowed=false;assert.equal(locked(path),false,"lost edit permission");
  const unlocked=pending.captureFence();
  allowed=true;assert.equal(unlocked(path),false,"newly editable target");
  scene.set("b",{...b,count:2,tail:{previous:null,points:[[-30,10],[30,10]]}});
  assert.equal(empty(path),false,"crossing segment with both endpoints far away");
  pending.dispose();
}

// A selected deletion must not include other strokes at the same position.
const targets=store.getIds().slice(0,2);
assert.equal(targets.length,2);
const selected=createStreamingInkErase({confirmed:store,base:store,canEdit:s=>s.id!==targets[1],
  newId:()=>"chosen"+(++n),enqueue:async ops=>(heldBatch={...makeInkBatch("test","chosen"+n,ops),key:n})});
assert.throws(()=>selected.removeSelection(targets));
assert.equal(selected.isBusy(),false);
selected.removeSelection([targets[0]]);await tick();
const removed=JSON.parse(heldBatch.wire).operations;
assert.deepEqual(removed.map(op=>op.stroke_id),[targets[0]]);
assert.equal(removed[0].type,"cut_whole");
assert.equal(selected.get(targets[0]),undefined);
assert.equal(selected.get(targets[1]),store.get(targets[1]));
selected.dispose();

// The first cut is in flight while the eraser turns twice and crosses two
// independent strokes. Neither turn may be rounded off or replayed twice.
function scene(paths){
  const view=createConfirmedInkStore();
  view.apply({type:"snapshot_begin",sequence:0,stroke_count:paths.length});
  for(let i=0;i<paths.length;i+=100)view.apply({type:"snapshot_part",sequence:0,
    records:paths.slice(i,i+100).map((points,j)=>({id:"s"+(i+j),offset:0,points,stroke:{
      generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,
      count:points.length,finished:true,translation:[0,0],rotation:0}}))});
  view.apply({type:"snapshot_end",sequence:0});
  return view;
}
function probe(view){
  const sent=[],errors=[],history=[];
  const tool=createStreamingInkErase({confirmed:view,base:view,canEdit:()=>true,newId:()=>"probe"+(++n),
    enqueue:async ops=>{const batch={...makeInkBatch("test","probe"+n,ops),key:n};sent.push(batch);return batch},
    onError:e=>errors.push(e),onCompleted:steps=>history.push(steps)});
  function retire(batch){
    let sequence=view.getSequence();
    const effects=JSON.parse(batch.wire).operations.map(op=>{
      const s=view.get(op.stroke_id);
      const runs=op.type==="cut_whole"?[]:clipInkSweep(s.tail.points,[op.x,op.y],[op.end_x,op.end_y],op.radius+s.weight/2);
      assert.equal(runs.length,op.children.length);
      return {sequence:++sequence,effect:{type:"replace_fragments",stroke_id:op.stroke_id,
        children:op.children.map((id,i)=>({id,generation:1,author:s.author,kind:s.kind,
          color:s.color,weight:s.weight,finished:true,points:runs[i]}))}};
    });
    view.apply({type:"operations",head:sequence,through:sequence,batches:[effects]});
    tool.appliedBatch(batch);
  }
  return {tool,sent,errors,history,retire};
}
for(const mode of ["partial","stroke"]){
  const view=scene([[[0,0]],[[20,-10],[20,10]],[[30,20],[50,20]],[[20,20]]]);
  const {tool,sent,errors,history,retire}=probe(view);
  tool.begin([0,0],1,mode);await tick();
  tool.update([40,0]);tool.update([40,40]);tool.update([0,40]);tool.finish();
  assert.equal(sent.length,1);
  retire(sent[0]);await tick();
  assert.equal(sent.length,2);
  assert.deepEqual(JSON.parse(sent[1].wire).operations.map(op=>op.stroke_id),["s1","s2"]);
  retire(sent[1]);await tick();
  assert.equal(tool.isBusy(),false);
  assert.equal(view.getIds().length,mode==="stroke"?1:5);
  assert.ok(view.get("s3"),"a diagonal shortcut would erase the corner");
  assert.equal(history.length,1);
  assert.equal(history[0].length,3);
  assert.deepEqual(errors,[]);
  tool.dispose();
}
// A curved stroke crossing the same source twice must cut the newly
// confirmed child. Never submit two edits against one old generation.
{
  const view=scene([[[0,0]],[[20,-20],[20,60]]]);
  const {tool,sent,retire,history,errors}=probe(view);
  tool.begin([0,0],1);await tick();
  tool.update([40,0]);tool.update([40,40]);tool.update([0,40]);tool.finish();
  retire(sent[0]);await tick();
  const first=JSON.parse(sent[1].wire).operations;
  assert.equal(first.length,1);
  retire(sent[1]);await tick();
  assert.equal(JSON.parse(sent[2].wire).operations[0].stroke_id,first[0].children[1]);
  retire(sent[2]);await tick();
  assert.equal(view.getIds().length,3);
  assert.equal(history[0].length,3);
  assert.deepEqual(errors,[]);tool.dispose();
}
for(const paths of [[zigzag],Array.from({length:257},()=>[[0,0]]),Array.from({length:33},()=>[[0,0]])]){
  const view=scene([...paths,[[400,400]]]);
  const {tool,sent,errors,retire}=probe(view);
  tool.begin([0,0],1);tool.finish();await tick();
  assert.equal(sent.length,0);
  assert.equal(errors.length,1);
  assert.ok(errors[0] instanceof EraserLimit);
  assert.equal(errors[0].message,paths.length===1?"cut_fragment_capacity":
    paths.length===257?"erase_candidate_capacity":"erase_batch_capacity");
  assert.equal(tool.isInvalid(),false);
  assert.equal(tool.isBusy(),false);
  assert.equal(tool.isBlocked(),false);
  tool.begin([400,400],1);tool.finish();await tick();
  retire(sent[0]);await tick();
  assert.equal(view.getIds().length,paths.length);
  assert.equal(tool.isBusy(),false);tool.dispose();
}
console.log("Ink vNext eraser: batched independent turns, dependent child barrier and recovery from dense regions PASS");

// Rebuild the losing sweep from the winner's committed fragments, not from
// the spatial index: an independent new line in that same area must survive.
{
  const {planRebasedInkSweep}=load("inkVNextRebaseCut");
  const s=createConfirmedInkStore();
  const attrs={generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,finished:true};
  const b=(id,y)=>({...attrs,stroke_id:id,type:"begin",points:[[-60,y],[60,y]]});
  const end=id=>({type:"finish",stroke_id:id,generation:1,offset:2});
  const applyAt=(seq,...fx)=>s.apply({type:"operations",head:seq+fx.length-1,through:seq+fx.length-1,
    batches:[fx.map((effect,i)=>({sequence:seq+i,effect}))]});
  s.apply({type:"snapshot_begin",sequence:0,stroke_count:0});s.apply({type:"snapshot_end",sequence:0});
  applyAt(1,b("origin",0),end("origin"));
  const w=s.watchCutLineage([s.get("origin")]);assert.ok(w);
  applyAt(3,{type:"replace_fragments",stroke_id:"origin",children:[
    {...attrs,id:"left",points:[[-60,0],[-26,0]]},{...attrs,id:"right",points:[[-14,0],[60,0]]}]},b("nearby",1),end("nearby"));
  const stale={type:"cut_sweep",op_id:"old-intent",stroke_id:"origin",generation:1,offset:2,
    x:20,y:-10,end_x:20,end_y:10,radius:5,children:["old-a","old-b"]};
  let id=0;
  const ctx={leaves:w.leaves,read:s.get,idInUse:()=>false,canEdit:()=>true,newId:()=>"fresh-"+(++id)};
  const plan=planRebasedInkSweep([stale],ctx);assert.ok(plan);
  assert.deepEqual(clone(plan.map(x=>x.operation.stroke_id)),["right"]);
  assert.deepEqual(clone(plan[0].runs),[[[-14,0],[14,0]],[[26,0],[60,0]]]);
  assert.notEqual(plan[0].operation.op_id,stale.op_id);assert.ok(s.get("nearby"));
  assert.equal(stale.stroke_id,"origin");assert.deepEqual(stale.children,["old-a","old-b"]);
  assert.equal(planRebasedInkSweep([stale],{...ctx,canEdit:x=>x.id!=="right"}),null);
  assert.equal(planRebasedInkSweep([stale],{...ctx,newId:()=>"old-a"}),null);
  assert.equal(planRebasedInkSweep([{...stale,type:"cut_whole"}],ctx),null);
  assert.equal(planRebasedInkSweep([{...stale,x:90,end_x:90}],ctx).length,0);
  w.close();assert.equal(planRebasedInkSweep([stale],ctx),null);
}
console.log("Rebased eraser intent: lineage-only targeting, fresh IDs, unchanged wire, no-op and permission fences PASS");

for(const withUnsent of [false,true]){
  const s=createConfirmedInkStore(),queued=[],history2=[],notices=[];
  const attrs={generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,finished:true};
  const row=(id,points)=>({...attrs,id,points});
  const feed=(start,...f)=>s.apply({type:"operations",head:start+f.length-1,through:start+f.length-1,
    batches:[f.map((effect,i)=>({sequence:start+i,effect}))]});
  s.apply({type:"snapshot_begin",sequence:0,stroke_count:1});
  s.apply({type:"snapshot_part",sequence:0,records:[{id:"parent",offset:0,points:[[-60,0],[60,0]],
    stroke:{...attrs,count:2,translation:[0,0],rotation:0}}]});
  s.apply({type:"snapshot_end",sequence:0});let key=0;
  const tool=createStreamingInkErase({confirmed:s,base:s,canEdit:()=>true,newId:()=>"live-"+(++key),
    enqueue:async ops=>{const b={...makeInkBatch("scope","live-request-"+key,ops),key};queued.push(b);return b},
    canSettleRejectedSweep:()=>true,onCompleted:x=>history2.push(x),onError:e=>notices.push(e.message)});
  tool.begin([20,0],5);await tick();
  if(withUnsent)tool.update([20,30]);
  tool.finish();
  assert.equal(queued.length,1);const original=queued[0],wire=original.wire;
  feed(1,{type:"replace_fragments",stroke_id:"parent",children:[row("left",[[-60,0],[-26,0]]),row("right",[[-14,0],[60,0]])]},
    {...attrs,type:"begin",stroke_id:"neighbor",points:[[11,1],[29,1]]},
    {type:"finish",stroke_id:"neighbor",generation:1,offset:2});
  assert.equal(tool.isInvalid(),false);assert.equal(queued.length,1,"confirmed peer split alone is not refusal");
  assert.ok(tool.get("right"));assert.equal(tool.getCutPreview("parent"),undefined);
  assert.ok(tool.rejectedSweep(original));await tick();assert.equal(queued.length,2);
  assert.equal(original.wire,wire);const retry=JSON.parse(queued[1].wire).operations[0];
  assert.equal(retry.stroke_id,"right");assert.ok(tool.get("neighbor"));
  feed(4,{type:"replace_fragments",stroke_id:"right",children:[row(retry.children[0],[[-14,0],[14,0]]),row(retry.children[1],[[26,0],[60,0]])]});
  tool.appliedBatch(queued[1]);await tick();assert.equal(tool.isBusy(),false);
  assert.equal(history2.length,1);assert.deepEqual(clone(history2[0].map(x=>x.source.id)),["right"]);
  assert.ok(s.get("neighbor"));
  if(withUnsent)assert.deepEqual(notices,["Штрих изменился во время стирания. Оставшуюся часть движения можно повторить."]);
  else assert.deepEqual(notices,[]);
  tool.dispose();
}
console.log("Active eraser continues after explicit rejection; only acknowledged rebased operation enters history PASS");

for(const splitPages of [false,true]){
  const s=createConfirmedInkStore(),out=[],undo=[],messages=[];let serial=0;
  const style={generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,finished:true};
  const part=(id,points)=>({id,...style,points});
  s.apply({type:"snapshot_begin",sequence:0,stroke_count:1});
  s.apply({type:"snapshot_part",sequence:0,records:[{id:"race",offset:0,points:[[-60,0],[60,0]],
    stroke:{...style,count:2,translation:[0,0],rotation:0}}]});
  s.apply({type:"snapshot_end",sequence:0});
  const tool=createStreamingInkErase({confirmed:s,base:s,canEdit:()=>true,newId:()=>"ack-"+(++serial),
    enqueue:async ops=>{const b={...makeInkBatch("scope","ack-request-"+serial,ops),key:serial};out.push(b);return b},
    canSettleRejectedSweep:()=>true,onCompleted:x=>undo.push(x),onError:e=>messages.push(e)});
  tool.begin([0,0],4);await tick();tool.finish();const own=JSON.parse(out[0].wire).operations[0];
  const [left,right]=own.children;
  const ownEcho=[{sequence:1,effect:{type:"replace_fragments",stroke_id:"race",own_op_id:own.op_id,
    children:[part(left,[[-60,0],[-5,0]]),part(right,[[5,0],[60,0]])]}}];
  const laterPeer=[{sequence:2,effect:{type:"replace_fragments",stroke_id:right,
    children:[part("peer-out",[[25,0],[60,0]])]}}];
  if(splitPages){
    s.apply({type:"operations",head:2,through:1,batches:[ownEcho]});
    assert.ok(tool.get(right),"own echo is visible before a separate peer page arrives");
    s.apply({type:"operations",head:2,through:2,batches:[laterPeer]});
  }else s.apply({type:"operations",head:2,through:2,batches:[ownEcho,laterPeer]});
  tool.appliedBatch(out[0]);await tick();
  assert.equal(undo.length,0,"superseded child must not become an unsafe undo target");
  assert.equal(tool.isBusy(),false);assert.equal(tool.isInvalid(),false);
  assert.ok(tool.get("peer-out")&&!tool.get(right));assert.equal(messages.length,1);
  assert.ok(messages[0] instanceof EraserInterruption,"ordinary notice, not a blocking edit conflict");
  tool.begin([45,0],3);await tick();assert.equal(out.length,2,"independent next gesture can start");tool.dispose();
}
console.log("Positive ACK overtaken by a peer cut does not block the next gesture or fabricate undo PASS");

{
  const s=createConfirmedInkStore(),out=[],undo=[];let serial=0;
  const style={generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,finished:true};
  const part=(id,points)=>({id,...style,points});
  s.apply({type:"snapshot_begin",sequence:0,stroke_count:2});
  s.apply({type:"snapshot_part",sequence:0,records:["affected","independent"].map((id,i)=>({
    id,offset:0,points:[[-60,i*4],[60,i*4]],stroke:{...style,count:2,translation:[0,0],rotation:0}
  }))});
  s.apply({type:"snapshot_end",sequence:0});
  const tool=createStreamingInkErase({confirmed:s,base:s,canEdit:()=>true,newId:()=>"trees-"+(++serial),
    enqueue:async ops=>{const b={...makeInkBatch("scope","trees-request-"+serial,ops),key:serial};out.push(b);return b},
    onCompleted:x=>undo.push(x)});
  tool.begin([0,2],5);await tick();
  const ops=JSON.parse(out[0].wire).operations;
  assert.equal(ops.length,2);
  s.apply({type:"operations",head:2,through:2,batches:[ops.map((op,i)=>{
    const y=op.stroke_id==="affected"?0:4;
    return {sequence:i+1,effect:{type:"replace_fragments",stroke_id:op.stroke_id,own_op_id:op.op_id,
      children:[part(op.children[0],[[-60,y],[-5,y]]),part(op.children[1],[[5,y],[60,y]])]}};
  })]});
  tool.appliedBatch(out[0]);await tick();
  const changed=ops.find(op=>op.stroke_id==="affected").children[1];
  s.apply({type:"operations",head:3,through:3,batches:[[
    {sequence:3,effect:{type:"replace_fragments",stroke_id:changed,children:[part("peer-child",[[30,0],[60,0]])]}}
  ]]});
  tool.finish();await tick();
  assert.equal(undo.length,1);
  assert.deepEqual(clone(undo[0].map(x=>x.source.id)),["independent"]);
  assert.ok(s.get("peer-child"));assert.equal(tool.isBusy(),false);tool.dispose();
}
console.log("Undo from a multi-root gesture preserves independent roots without reviving peer edits PASS");

{
  const s=createConfirmedInkStore(),out=[],undo=[],issues=[];let serial=0;
  const style={generation:1,author:"teacher",kind:"pen",color:"#123456",weight:2,finished:true};
  const child=(id,points)=>({id,...style,points});
  const baseline=[["plain",0],["split",4]];
  s.apply({type:"snapshot_begin",sequence:0,stroke_count:2});
  s.apply({type:"snapshot_part",sequence:0,records:baseline.map(([id,y])=>({
    id,offset:0,points:[[-60,y],[60,y]],stroke:{...style,count:2,translation:[0,0],rotation:0}
  }))});
  s.apply({type:"snapshot_end",sequence:0});
  const tool=createStreamingInkErase({confirmed:s,base:s,canEdit:()=>true,newId:()=>"multi-"+(++serial),
    enqueue:async ops=>{const b={...makeInkBatch("scope","multi-request-"+serial,ops),key:serial};out.push(b);return b},
    canSettleRejectedSweep:()=>true,onCompleted:x=>undo.push(x),onError:e=>issues.push(e.message)});
  tool.begin([15,2],5);await tick();tool.finish();
  assert.equal(out.length,1);
  const original=JSON.parse(out[0].wire).operations;
  assert.equal(original.length,2);
  assert.deepEqual(original.map(x=>x.stroke_id).sort(),["plain","split"]);
  s.apply({type:"operations",head:1,through:1,batches:[[{sequence:1,effect:{
    type:"replace_fragments",stroke_id:"split",children:[
      child("peer-left",[[-60,4],[-25,4]]),child("peer-right",[[-15,4],[60,4]])]
  }}]]});
  assert.ok(tool.get("plain")&&tool.get("peer-right"),"a refused prediction must be withdrawn for every target");
  assert.equal(out.length,1);assert.equal(tool.isInvalid(),false);
  assert.ok(tool.rejectedSweep(out[0]));await tick();
  assert.equal(out.length,2);
  const retry=JSON.parse(out[1].wire).operations;
  assert.deepEqual(retry.map(x=>x.stroke_id).sort(),["peer-right","plain"]);
  assert.ok(retry.every(x=>!original.some(y=>x.op_id===y.op_id)));
  s.apply({type:"operations",head:3,through:3,batches:[retry.map((op,i)=>{
    const y=op.stroke_id==="plain"?0:4;
    return {sequence:i+2,effect:{type:"replace_fragments",stroke_id:op.stroke_id,own_op_id:op.op_id,
      children:[child(op.children[0],[[op.stroke_id==="plain"?-60:-15,y],[9,y]]),
                child(op.children[1],[[21,y],[60,y]])]}};
  })]});
  tool.appliedBatch(out[1]);await tick();
  assert.ok(s.get("peer-left"));
  assert.equal(tool.isBusy(),false);
  assert.equal(undo.length,1);
  assert.deepEqual(clone(undo[0].map(x=>x.source.id).sort()),["peer-right","plain"]);
  assert.deepEqual(issues,[]);tool.dispose();
}
console.log("An atomic multi-sweep follows confirmed descendants and keeps independent targets PASS");
