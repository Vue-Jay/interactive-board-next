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
const {createConfirmedInkStore}=load("inkVNextStore");
const {createStreamingInkErase,EraserLimit}=load("inkVNextStreamErase");
const {clipInkSweep,hitsInkSweep}=load("inkVNextClipping");
const {makeInkBatch}=load("inkVNextOutbox");
const fixtures=JSON.parse(readFileSync(new URL("../tests/fixtures/ink-vnext-clipping.json",import.meta.url),"utf8"));
const clone=x=>JSON.parse(JSON.stringify(x));
for(const c of fixtures)assert.deepEqual(clone(clipInkSweep(c.points,c.start,c.end,c.radius)),c.expected);
// Use the just-predicted child as the next input, not a fresh independent
// copy of server points. This catches roundoff drift inside one atomic cut.
const chain=fixtures.filter(c=>c.chain==="decimal_dependent_boundary").sort((a,b)=>a.step-b.step);
assert.ok(chain.length>=2);
let chained=chain[0].points;
for(const c of chain){
  assert.deepEqual(clone(chained),c.points);
  const runs=clipInkSweep(chained,c.start,c.end,c.radius);
  assert.deepEqual(clone(runs),c.expected);
  if(runs===null)break;
  chained=runs[c.follow];
}
const {applyAuthorityFrame,authorityWelcomeReady}=load("authorityProjectionGate");
let shown=["visible-stroke"];
assert.equal(applyAuthorityFrame(null,"connecting",items=>{shown=items}),false);
assert.deepEqual(shown,["visible-stroke"]);
const idle={state:"online",recovered:true,pointer:null,pendingDraw:0,move:false,erase:false,inFlight:0};
assert.equal(authorityWelcomeReady(null,idle),false);
assert.equal(authorityWelcomeReady([],{...idle,erase:true}),false);
assert.equal(authorityWelcomeReady([],{...idle,inFlight:1}),false);
assert.equal(authorityWelcomeReady([],{...idle,state:"connecting"}),false);
assert.equal(authorityWelcomeReady([],idle),true);
assert.equal(applyAuthorityFrame([],"online",items=>{shown=items}),true);
assert.deepEqual(shown,[]);
shown=["old-frame"];
applyAuthorityFrame(null,"blocked",items=>{shown=items});assert.equal(shown.length,0);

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
limited.begin([100,100],2);await tick();
assert.ok(heldBatch);
const motion=Array.from({length:350},(_,i)=>[100+(i%2),100+(i%3)]);
limited.updateMany(motion);
assert.ok(limited.recovery().pending.length>256);
assert.equal(limited.isInvalid(),false);
assert.deepEqual(limitedErrors,[]);limited.finish();
store.apply({type:"operations",head:seq,through:seq,batches:[[{sequence:seq++,
  effect:{type:"replace_fragments",stroke_id:"b",children:[]}}]]});
limited.appliedBatch(heldBatch);await tick();
assert.equal(limited.isBusy(),false);
assert.equal(completed.length,1);assert.equal(completed[0].length,1);
limited.dispose();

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
    const current=new Map(view.getIds().map(id=>[id,view.get(id)]));
    const effects=JSON.parse(batch.wire).operations.map(op=>{
      const s=current.get(op.stroke_id);
      const runs=op.type==="cut_whole"?[]:clipInkSweep(s.tail.points,[op.x,op.y],[op.end_x,op.end_y],op.radius+s.weight/2);
      assert.equal(runs.length,op.children.length);
      current.delete(op.stroke_id);
      const children=op.children.map((id,i)=>({id,generation:1,author:s.author,kind:s.kind,
        color:s.color,weight:s.weight,finished:true,points:runs[i]}));
      for(const child of children)current.set(child.id,{...child,tail:{points:child.points}});
      return {sequence:++sequence,effect:{type:"replace_fragments",stroke_id:op.stroke_id,children}};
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
  assert.equal(first.length,2);
  assert.equal(first[1].stroke_id,first[0].children[1]);
  retire(sent[1]);await tick();
  assert.equal(sent.length,2);
  assert.equal(view.getIds().length,3);
  assert.equal(history[0].length,3);
  assert.deepEqual(errors,[]);tool.dispose();
}
for(const paths of [[zigzag],Array.from({length:257},()=>[[0,0]]),Array.from({length:33},()=>[[0,0]])]){
  const view=scene([...paths,[[400,400]]]);
  const {tool,sent,errors,history,retire}=probe(view);
  tool.begin([0,0],1);tool.finish();await tick();
  for(let i=0;i<sent.length;i++){retire(sent[i]);await tick()}
  if(paths.length===1){
    assert.equal(sent.length,0);
    assert.equal(errors.length,1);
    assert.ok(errors[0] instanceof EraserLimit);
    assert.equal(errors[0].message,"cut_fragment_capacity");
  }else{
    assert.equal(errors.length,0);
    assert.equal(history.flat().length,paths.length);
  }
  assert.equal(tool.isBusy(),false);
  tool.begin([400,400],1);tool.finish();await tick();
  retire(sent.at(-1));await tick();
  assert.equal(view.getIds().length,paths.length===1?1:0);
  assert.equal(tool.isBusy(),false);tool.dispose();
}
{
  const view=scene([[[-50,0],[50,0]],[[500,500]]]);
  const {tool,sent,retire,history,errors}=probe(view);
  tool.begin([-20,0],1);tool.finish();
  assert.equal(tool.canBegin(),true);
  tool.begin([20,0],1);
  assert.equal(tool.getCutPreview("s0").length,3,"the second gesture previews while its predecessor is still saving");
  tool.finish();
  retire(sent[0]);await tick();
  assert.equal(sent.length,2);
  retire(sent[1]);await tick();
  assert.equal(history.length,2);
  assert.equal(view.getIds().length,4);
  assert.deepEqual(errors,[]);
  tool.dispose();
}
console.log("Ink vNext eraser: dependent cuts in one packet, prolonged input, successive gestures and dense regions PASS");

