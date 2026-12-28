import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";

const read=(path)=>readFileSync(new URL("../src/"+path,import.meta.url),"utf8");
const budgetApi={};
new Function("exports",ts.transpileModule(read("inkCanvasBudget.ts"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText)(budgetApi);
const {inkCanvasBudget,MAX_INK_CANVAS_PIXELS,MAX_INK_CANVAS_AXIS,MAX_BOARD_INK_PIXELS,allocateInkLayerBudgets}=budgetApi;

const {reuseInkCanvasBacking}=budgetApi;
let canvasDimensionWrites=0;
const mockCanvas={_width:300,_height:150,
 get width(){return this._width},
 set width(value){canvasDimensionWrites++;this._width=value},
 get height(){return this._height},
 set height(value){canvasDimensionWrites++;this._height=value},
};
assert.equal(reuseInkCanvasBacking(mockCanvas,1800,1000),false);
assert.equal(canvasDimensionWrites,2,"Initial allocation sets both backing axes");
for(let i=0;i<100;i++)
 assert.equal(reuseInkCanvasBacking(mockCanvas,1800,1000),true,
  "Repeated tile redraws must preserve the same GPU backing");
assert.equal(canvasDimensionWrites,2,
 "Same-size 100 redraws: before = 200 forced dimension writes, after = 0");
assert.equal(reuseInkCanvasBacking(mockCanvas,1900,1000),false);
assert.equal(canvasDimensionWrites,3,"Resize only the axis that changed");

const oldAxisOnly=(w,h,zoom,dpr)=>{
 const ratio=Math.min(1.25,Math.max(1,dpr||1));
 const x=Math.max(1,Math.ceil(w*zoom*ratio));
 const y=Math.max(1,Math.ceil(h*zoom*ratio));
 const factor=Math.min(1,4096/Math.max(x,y));
 return {width:Math.max(1,Math.ceil(w*zoom*ratio*factor)),
  height:Math.max(1,Math.ceil(h*zoom*ratio*factor))};
};
const cases=[
 ["small",850,600,1,1],
 ["large-square",3200,3200,1,1.25],
 ["large-wide",4800,2400,1,1.25],
 ["large-high-zoom",1600,1000,8,1.25],
 ["narrow",48,6000,1,1.25],
];
for(const [name,w,h,z,dpr] of cases){
 const before=oldAxisOnly(w,h,z,dpr);
 const after=inkCanvasBudget(w,h,z,dpr);
 const oldPixels=before.width*before.height,newPixels=after.width*after.height;
 assert.ok(newPixels<=MAX_INK_CANVAS_PIXELS,
  "RGBA allocation exceeds canvas pixel budget: "+name);
 assert.ok(Math.max(after.width,after.height)<=MAX_INK_CANVAS_AXIS);
 assert.ok(newPixels<=oldPixels,
  "Capped raster must not require more pixels than axis-only implementation");
 assert.ok(Math.abs(after.scaleX*w-after.width)<1e-7);
 assert.ok(Math.abs(after.scaleY*h-after.height)<1e-7);
 assert.ok(after.width>0&&after.height>0);
 console.log(JSON.stringify({case:name,oldRGBABytes:oldPixels*4,newRGBABytes:newPixels*4,
  savingPercent:Number(((1-newPixels/oldPixels)*100).toFixed(1))}));
}
const standard=inkCanvasBudget(800,600,1,1);
assert.equal(standard.width,800,"Normal low-DPI board stays pixel-perfect");
assert.equal(standard.height,600);
const source=read("ViewerInkLayer.tsx");
assert.match(source,/const pixels = inkCanvasBudget\(cssWidth,cssHeight,zoom,dpr,maxPixels\)/);
assert.match(source,/cached\.maxPixels===maxPixels/);
assert.match(source,/a\.maxPixels===b\.maxPixels/);
assert.match(source,/canvas\.width = 0; canvas\.height = 0;/,
 "Offscreen raster layers must release their backing memory");
assert.match(source,/cacheRef\.current = null;/);
assert.match(source,/ctx\.setTransform\(pixels\.scaleX,\s*0,\s*0,\s*pixels\.scaleY,/);
assert.match(source,/const reusedBacking=reuseInkCanvasBacking\(canvas,pixels\.width,pixels\.height\)/);
assert.match(source,/if\(keepTile&&reusedBacking&&cached!\.pixelWidth===pixels\.width/);
assert.match(source,/ctx\.clip\(\);\s*ctx\.clearRect\(dirtyLeft,dirtyTop,dirtyRight-dirtyLeft,dirtyBottom-dirtyTop\);/,
 "Reused canvas backing must clear and clip the exact dirty region before repainting it");
assert.match(source,/queryInkStrokes\(spatialIndex,dirtyLeft,dirtyTop,dirtyRight,dirtyBottom\)/);

const app=read("BoardApp.tsx");
const selectionStart=app.indexOf("  const selectedInkKey=useMemo(() => ");
const layerStart=app.indexOf("  const inkLayers = useMemo(() => {",selectionStart);
const layerEnd=app.indexOf("  const renderEntries = useMemo(() => {",layerStart);
assert.ok(selectionStart>=0&&layerStart>selectionStart&&layerEnd>layerStart);
const layers=app.slice(selectionStart,layerEnd);
assert.match(layers,/const selectedInkKey=useMemo\(\(\) => selectedIds\.size>24 \? "" :/);
assert.match(layers,/const detailedInkIds=useMemo\(/);
assert.match(app,/const displayInkItems=visibleItems;/,
 "Raster ink uses only the actual document model");
assert.doesNotMatch(app,/inkMotionLedger|createInkMotionSender|publishInkMotion/);
assert.doesNotMatch(app,/<RemoteInkOverlay|remote-live-ink-layer/,"Never reintroduce the separate temporary ink layer");
assert.match(source,/a\.strokes\.every\(\(item,i\)=>item===b\.strokes\[i\]\)/,
 "The unchanged permanent canvas is retained while a new stroke grows");
assert.match(layers,/\}, \[displayInkItems, detailedInkIds\]\)/,
 "Non-ink selection must not re-create raster stroke arrays");
assert.doesNotMatch(layers,/\[(?:visibleItems|displayInkItems), selectedIds\]/);
assert.match(layers,/!detailedInkIds\.has\(item\.id\)/);
const byId=new Map([
 ["text",{id:"text",kind:"text",text:"Class"}],
 ["ink",{id:"ink",kind:"pen",points:[{x:0,y:0}]}],
]);
const selectedInkKey=(ids)=>ids.size>24?"":[...ids].filter(id=>{
 const item=byId.get(id);return item&&["pen","marker"].includes(item.kind)&&!!item.points?.length;
}).sort().join("\u0000");
const normal=selectedInkKey(new Set());
assert.equal(normal,selectedInkKey(new Set(["text"])),
 "Selecting ordinary objects does not modify raster grouping");
assert.notEqual(normal,selectedInkKey(new Set(["ink"])),
 "Selecting a stroke still moves it to the editable DOM layer");
assert.equal(normal,selectedInkKey(new Set(Array.from({length:25},(_,i)=>"ink-"+i))),
 "Large lasso selection retains fast batched ink rendering");
let oldRegroups=0,newRegroups=0,previousIds=new Set(),previousKey=selectedInkKey(previousIds);
for(let i=0;i<50;i++){
 const nextIds=i%2===0?new Set(["text"]):new Set();
 if(nextIds!==previousIds)oldRegroups++;
 const key=selectedInkKey(nextIds);
 if(key!==previousKey)newRegroups++;
 previousIds=nextIds;previousKey=key;
}
assert.equal(oldRegroups,50);
assert.equal(newRegroups,0);
console.log("Canvas grouping: 50 plain-object selection changes, 50->0 forced raster regroupings; selection of actual ink unchanged.");

const spatialApi={};
new Function("exports",ts.transpileModule(read("inkSpatialIndex.ts"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText)(spatialApi);
const dirtyApi={};
new Function("exports","require",ts.transpileModule(read("inkDirtyBounds.ts"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText)(dirtyApi,name=>{assert.equal(name,"./inkSpatialIndex");return spatialApi;});
const {changedInkBounds}=dirtyApi;
for(const kind of ["pen","marker"]){
 const points=Array.from({length:1001},(_,x)=>({x,y:0}));
 const original={id:"growing",kind,x:0,y:0,width:1004,height:4,weight:4,color:"#008080",points};
 const extended={...original,width:1006,points:[...points,{x:1002,y:2}]};
 const dirty=changedInkBounds(original,extended,1);
 assert.ok(dirty.left>=995&&dirty.right>=1004,"Repaint only the changed tail and preceding round join");
 assert.ok(dirty.right-dirty.left<20,"A 1000px unchanged prefix must not be cleared");
 const translated={...extended,x:-3,points:extended.points.map(p=>({x:p.x+3,y:p.y}))};
 assert.deepEqual(changedInkBounds(original,translated,1),dirty,"Bounding-box translation must not invalidate unchanged world geometry");
 assert.equal(changedInkBounds(extended,translated,1),null);
 const shortened={...original,width:503,points:points.slice(0,501)};
 assert.ok(changedInkBounds(original,shortened,1).right>=1000,"Removed tail must be cleared");
 const recolored={...original,color:"#ff0000"};
 assert.ok(changedInkBounds(original,recolored,1).left<0,"Style changes repaint the entire stroke");
 assert.ok(changedInkBounds(original,undefined,1).right>=1000,"Deleted stroke clears all of its previous pixels");
}
console.log("Permanent raster: changed world-coordinate tail only; marker joins, translated bounds and deletion verified.");

// Execute the actual motion sender with a rejected final acknowledgement.
{
 const motion={};
 new Function("exports",ts.transpileModule(read("boardInkMotion.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(motion);
 let failures=2,enabled=true;
 const attempts=[],delivered=[];
 const sender=motion.createInkMotionSender("test",packet=>{
  if(packet.type==="ink_motion_ack"){
   attempts.push(packet);
   if(failures>0){failures--;return false;}
  }
  delivered.push(packet);return true;
 },()=>enabled,()=>1);
 const stroke={id:"ink",kind:"pen",text:"",x:0,y:0,width:10,height:10,points:[{x:0,y:0},{x:10,y:10}]};
 const first=[stroke];
 sender.publish([],first,"gesture",{x:10,y:10});
 sender.ack(first,2);
 const second=[{...stroke,width:20,points:[...stroke.points,{x:20,y:10}]}];
 sender.publish(first,second,"gesture",{x:20,y:10});
 sender.ack(second,3);
 await new Promise(resolve=>setTimeout(resolve,450));
 assert.equal(attempts.length,3);
 const acknowledgements=delivered.filter(p=>p.type==="ink_motion_ack");
 assert.deepEqual(acknowledgements.map(p=>[p.seq,p.version]),[[2,3]],
  "A rejected watermark retries the newest durable acknowledgement without further input");
 sender.ack(second,3);
 assert.equal(attempts.length,3,"Never repeat an accepted watermark");
 failures=5;
 const third=[{...second[0],width:30,points:[...second[0].points,{x:30,y:10}]}];
 sender.publish(second,third,"gesture",{x:30,y:10});
 sender.ack(third,4);
 const beforeReset=attempts.length;
 sender.reset();enabled=false;
 await new Promise(resolve=>setTimeout(resolve,250));
 assert.equal(attempts.length,beforeReset,"Connection reset cancels old watermark retry");
}
const instrument=read("GeometryInstruments.tsx");
assert.match(instrument,/if\(g\.mode==="move"\)\{[\s\S]*?onUpdate\(item\.id,\{x:next\.x,y:next\.y\}\)/,
 "Instrument translation must not overwrite a concurrent remote angle");

// A late short drawing frame must never shrink an already saved longer stroke,
// even if its motion watermark was lost. Eraser gestures are not prefixes.
{
 const motion={};
 new Function("exports",ts.transpileModule(read("boardInkMotion.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(motion);
 const short={id:"stroke",kind:"pen",text:"",createdBy:"peer",x:10,y:10,width:20,height:10,color:"#000",weight:3,points:[{x:0,y:0},{x:20,y:10}]};
 const long={...short,x:0,width:50,points:[{x:10,y:0},{x:30,y:10},{x:50,y:5}]};
 const newer={...long,width:60,points:[...long.points,{x:60,y:5}]};
 const frame=(seq,base,stroke,gesture="stroke")=>({type:"ink_motion",client_id:"peer-tab",user_id:"peer",name:"Peer",role:"editor",sent_at:0,gesture,base_version:base,seq,x:0,y:0,changes:[{id:"stroke",index:0,seq,value:stroke}]});
 const ledger=motion.createInkMotionLedger();
 ledger.reconcile([],1);
 ledger.receive(frame(1,1,short));
 assert.equal(ledger.project([])[0].points.length,2);
 ledger.reconcile([long],2,"peer");
 assert.deepEqual(ledger.project([long]),[long],"Longer saved drawing supersedes an older pending prefix without an ACK");
 ledger.receive(frame(2,1,short));
 assert.deepEqual(ledger.project([long]),[long],"Delayed motion cannot visibly shorten saved ink");
 ledger.receive(frame(3,2,newer));
 assert.equal(ledger.project([long])[0].points.length,4,"New drawing samples still render immediately");
 const eraser=motion.createInkMotionLedger();
 eraser.reconcile([long],2,"peer");
 eraser.receive(frame(4,1,short,"erase:gesture"));
 assert.equal(eraser.project([long])[0].points.length,2,"A competing eraser is not mistaken for an old drawing prefix");
}

// Quiet-edge repair carries a full state and the original change watermark.
{
 const motion={};
 new Function("exports",ts.transpileModule(read("boardInkMotion.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(motion);
 const packets=[];
 const sender=motion.createInkMotionSender("quiet-test",p=>{packets.push(p);return true;},()=>true,()=>1);
 const stroke={id:"quiet-stroke",kind:"pen",text:"",createdBy:"peer",x:0,y:0,width:20,height:10,points:[{x:0,y:0},{x:20,y:10}]};
 const first=[stroke];sender.publish([],first,stroke.id,{x:20,y:10});
 await new Promise(resolve=>setTimeout(resolve,160));
 const frames=packets.filter(p=>p.type==="ink_motion");
 assert.equal(frames.length,2,"Lost last sample must get one quiet-edge retry");
 assert.ok(frames[1].seq>frames[0].seq);
 assert.deepEqual(frames[1].changes,frames[0].changes,"Replay preserves original change watermark");
 const ledger=motion.createInkMotionLedger();ledger.reconcile([],1);
 const identity={user_id:"peer",name:"Peer",role:"editor",sent_at:0};
 ledger.receive({...frames[1],...identity});
 assert.equal(ledger.project([])[0].id,stroke.id,"Receiver recovers a lost last frame before durable revision");
 sender.ack(first,2);
 ledger.reconcile([stroke],2,"peer");
 const ack=packets.find(p=>p.type==="ink_motion_ack");
 assert.equal(ack.seq,frames[0].changes[0].seq);
 ledger.receive({...ack,...identity});
 assert.deepEqual(ledger.project([stroke]),[stroke]);
 sender.reset();
}


// A backpressured final preview must recover without another pointer event.
{
 const motion={};
 new Function("exports",ts.transpileModule(read("boardInkMotion.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(motion);
 const stroke={id:"backpressure-stroke",kind:"pen",text:"",x:0,y:0,width:20,height:10,
  color:"#000",weight:3,points:[{x:0,y:0},{x:20,y:10}]};
 const items=[stroke],attempts=[],delivered=[];
 let failures=2,version=1;
 const sender=motion.createInkMotionSender("backpressure-test",packet=>{
  if(packet.type==="ink_motion"){
   attempts.push(packet);
   if(failures-->0)return false;
  }
  delivered.push(packet);return true;
 },()=>true,()=>version);
 sender.publish([],items,stroke.id,{x:20,y:10});
 version=2;
 await new Promise(resolve=>setTimeout(resolve,300));
 assert.equal(attempts.length,3,"Rejected quiet-edge motion retries without further input");
 assert.equal(delivered.length,1);
 assert.deepEqual(delivered[0].changes[0].value.points,stroke.points);
 assert.deepEqual(attempts.map(p=>p.base_version),[1,1,1],"Retries must not acquire a newer authoritative base");
 sender.reset();
 failures=0;attempts.length=0;delivered.length=0;
 sender.publish([],items,stroke.id,{x:20,y:10});
 sender.ack(items,3);
 await new Promise(resolve=>setTimeout(resolve,160));
 assert.equal(attempts.length,2,"A local durable ACK must not cancel the sole repair of an already transmitted frame");
 assert.deepEqual(attempts[1].changes,attempts[0].changes,"Quiet repair preserves the old watermark after local ACK");
 assert.equal(attempts[1].base_version,attempts[0].base_version);
 sender.reset();
 // A durable acknowledgement while the outgoing preview is blocked
 // cancels the obsolete queued preview rather than replaying it later.
 failures=10;attempts.length=0;delivered.length=0;
 sender.publish([],items,stroke.id,{x:20,y:10});
 sender.ack(items,2);
 await new Promise(resolve=>setTimeout(resolve,250));
 assert.equal(attempts.length,1,"Durable save cancels queued preview retry");
 assert.equal(delivered.filter(p=>p.type==="ink_motion_ack").length,1);
 sender.reset();
 // Reset cancels outstanding retry timers.
 failures=10;attempts.length=0;
 sender.publish([],items,stroke.id,{x:20,y:10});
 sender.reset();
 await new Promise(resolve=>setTimeout(resolve,200));
 assert.equal(attempts.length,1,"Reset cancels backpressure retries");
}

// A filled sheet previously exceeded the server's 256-mark limit.
{
 const motion={};
 new Function("exports",ts.transpileModule(read("boardInkMotion.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(motion);
 const packets=[];
 const sender=motion.createInkMotionSender("filled-sheet",p=>{packets.push(p);return true;},()=>true,()=>1,()=>true);
 const marks=Array.from({length:300},(_,i)=>({id:"old-"+i,kind:"pen",color:"#112233",weight:.01,points:[{x:.1,y:.2}]}));
 const before={id:"sheet",kind:"sticky",text:"",x:0,y:0,width:100,height:100,stickerInk:marks};
 const added={...marks[0],id:"new-mark"};
 sender.publish([before],[{...before,stickerInk:[...marks,added]}],added.id,{x:10,y:20});
 assert.equal(packets[0].changes[0].value.stroke_id,added.id);
 assert.deepEqual(packets[0].changes[0].value.stickerInk,[added]);
 sender.reset();
}

// Coalesced eraser motion uses independent keys on a sheet with 300 marks.
{
 const motion={};
 new Function("exports",ts.transpileModule(read("boardInkMotion.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(motion);
 const packets=[];
 const sender=motion.createInkMotionSender("sheet-eraser",p=>{packets.push(p);return true;},()=>true,()=>1,()=>true,()=>true);
 const marks=Array.from({length:300},(_,i)=>({id:"old-"+i,kind:"pen",color:"#112233",weight:.01,points:[{x:.1,y:.2}]}));
 const before={id:"sheet",kind:"sticky",text:"",x:0,y:0,width:100,height:100,stickerInk:marks};
 const fragment={...marks[0],id:"fragment"};
 sender.publish([before],[{...before,stickerInk:[...marks.slice(2),fragment]}],"erase:sheet",{x:10,y:20});
 assert.deepEqual(packets[0].changes.map(c=>[c.value.stroke_id,c.value.stickerInk.length]),[["old-0",0],["old-1",0],["fragment",1]]);
 sender.reset();
}

// Deterministic clock: a dropped tail must not poison an entire stroke.
// Long compact chains recover in at most four frames; short strokes never
// require a previous frame. Quiet repair retries even without pointer input.
{
 const api={};let now=1000,nextTimer=0;const timers=new Map();
 const FakeDate=class extends Date{static now(){return now;}};
 const tick=ms=>{const target=now+ms;while(true){
  const next=[...timers.entries()].sort((a,b)=>a[1].due-b[1].due)[0];
  if(!next||next[1].due>target)break;
  now=next[1].due;timers.delete(next[0]);next[1].fn();
 }now=target;};
 new Function("exports","Date","setTimeout","clearTimeout",ts.transpileModule(read("boardInkMotion.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(api,FakeDate,(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,due:now+ms});return id;},id=>timers.delete(id));
 const packets=[];let refuse=0;
 const sender=api.createInkMotionSender("tail-repair",p=>{packets.push(p);return refuse-->0?false:true;},()=>true,()=>1);
 const stroke=n=>({id:"long",kind:"pen",text:"",createdBy:"peer",x:0,y:0,width:n,height:10,color:"#000",weight:2,points:Array.from({length:n},(_,x)=>({x,y:1}))});
 let before=[];
 for(let n=300;n<306;n++){const after=[stroke(n)];sender.publish(before,after,"long",{x:n,y:1});tick(34);before=after;}
 assert.deepEqual(packets.slice(0,5).map(p=>p.changes[0].value.kind),["pen","tail","tail","tail","pen"]);
 const ledger=api.createInkMotionLedger();ledger.reconcile([],1);
 const identity={user_id:"peer",name:"Peer",role:"editor",sent_at:0};
 for(const index of [0,2,3])ledger.receive({...packets[index],...identity});
 assert.equal(ledger.project([])[0].points.length,300,"Lost base retains last visible geometry");
 ledger.receive({...packets[4],...identity});
 assert.equal(ledger.project([])[0].points.length,304,"Independent full frame repairs lost tail");
 sender.reset();packets.length=0;before=[];
 for(let n=90;n<94;n++){const after=[stroke(n)];sender.publish(before,after,"long",{x:n,y:1});tick(34);before=after;}
 assert.ok(packets.every(p=>p.changes[0].value.kind==="pen"),"Short strokes are self-contained");
 refuse=2;
 tick(400);
 assert.equal(packets.length,7,"Refused quiet repair retries the latest full frame");
 const repaired=packets.at(-1),original=packets[3];
 assert.deepEqual(repaired.changes,original.changes);assert.equal(repaired.base_version,original.base_version);
 sender.reset();
}

// Local commit success is not peer delivery. Drop the first motion and
// revision notice, deliver ACK first, then the bounded full repair.
{
 const api={};new Function("exports",ts.transpileModule(read("boardInkMotion.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(api);
 const packets=[];
 const sender=api.createInkMotionSender("ack-repair",p=>{packets.push(p);return true;},()=>true,()=>1);
 const stroke={id:"lost",kind:"pen",text:"",createdBy:"peer",x:0,y:0,width:20,height:10,color:"#000",weight:2,points:[{x:0,y:0},{x:20,y:10}]};
 const items=[stroke],identity={user_id:"peer",name:"Peer",role:"editor",sent_at:0};
 const ledger=api.createInkMotionLedger();ledger.reconcile([],1);
 sender.publish([],items,"lost",{x:20,y:10});sender.ack(items,2);
 ledger.receive({...packets.find(p=>p.type==="ink_motion_ack"),...identity});
 await new Promise(resolve=>setTimeout(resolve,160));
 const frames=packets.filter(p=>p.type==="ink_motion");
 assert.equal(frames.length,2);
 ledger.receive({...frames[1],...identity});
 assert.equal(ledger.project([])[0].id,"lost","Missed revision must not hide a successful stroke until polling");
 ledger.reconcile(items,2,"peer");
 assert.deepEqual(ledger.project(items),items);
 sender.reset();
}


// Compare the real incremental index against the full build and a direct
// viewport oracle. No timing threshold: count actual unchanged geometry reads.
{
 const api={};
 new Function("exports",ts.transpileModule(read("inkSpatialIndex.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(api);
 const {indexInkStrokes,updateInkSpatialIndex,queryInkStrokes}=api;
 let reads=0;
 const stroke=(id,x,y,w=30)=>({id,kind:"pen",x,y,width:w,height:10,weight:2,points:[{x:0,y:0},{x:w,y:10}]});
 const original=Array.from({length:4551},(_,i)=>new Proxy(stroke("dense-"+i,(i*137)%10000,(i*67)%8000),{
  get(target,key,receiver){if(["x","y","width","height","weight","points","hidden"].includes(key))reads++;return Reflect.get(target,key,receiver);}
 }));
 let previous=original,index=indexInkStrokes(previous);
 const initial=index,initialSpan=initial.spans.find(span=>span.item===original[0]);
 reads=0;
 for(let step=0;step<60;step++){
  const live=stroke("peer-live",step*8,step,step%3===0?3000:30);
  const after=[...original,live];
  const next=updateInkSpatialIndex(index,previous,after);
  assert.equal(next.spans.find(span=>span.item===original[0]),initialSpan,"Unchanged intervals retain exact references");
  assert.equal(next.spans.length+next.longSpans.length,4552);
  assert.equal(queryInkStrokes(next,-10,-10,11000,9000).at(-1),live,"Live stroke stays at last z-order slot");
  previous=after;index=next;
 }
 assert.equal(reads,0,"Sixty peer revisions must not reread any of 4551 unchanged geometries");
 assert.equal(initial.spans.length+initial.longSpans.length,4551,"Original committed index cannot be mutated");
 assert.equal(updateInkSpatialIndex(index,previous,previous),index);
 assert.equal(updateInkSpatialIndex(index,previous,[...previous]),index);
 let rng=8128;
 const rand=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/2**32;};
 let current=original.slice(0,180),currentIndex=indexInkStrokes(current);
 for(let round=0;round<300;round++){
  const after=current.slice();
  switch(round%6){
   case 0:after.push(stroke("added-"+round,rand()*2000,rand()*1500,round%2?40:4000));break;
   case 1:if(after.length){const i=Math.floor(rand()*after.length);after[i]={...after[i],x:rand()*2000,hidden:round%3===0};}break;
   case 2:if(after.length)after.splice(Math.floor(rand()*after.length),1);break;
   case 3:if(after.length>1){const i=Math.floor(rand()*after.length),j=Math.floor(rand()*after.length);[after[i],after[j]]=[after[j],after[i]];}break;
   case 4:after.reverse();break;
   case 5:after.splice(Math.floor(rand()*(after.length+1)),0,stroke("fragment-"+round,rand()*2000,rand()*1500));break;
  }
  const incremental=updateInkSpatialIndex(currentIndex,current,after),full=indexInkStrokes(after);
  assert.deepEqual(incremental,full);
  for(let k=0;k<4;k++){
   const x=rand()*10000,y=rand()*8000,right=x+600,bottom=y+400;
   const oracle=after.filter(item=>!item.hidden&&item.points?.length&&item.x-(item.weight??3)/2<=right&&
    item.x+item.width+(item.weight??3)/2>=x&&item.y-(item.weight??3)/2<=bottom&&item.y+item.height+(item.weight??3)/2>=y);
   assert.deepEqual(queryInkStrokes(incremental,x,y,right,bottom),oracle);
  }
  current=after;currentIndex=incremental;
 }
 assert.match(source,/updateInkSpatialIndex\(cached.index,cached.strokes,strokes\)/);
 console.log("Ink index: 4551 unchanged spans reused across 60 peer revisions, 300 mixed mutations and 1200 viewport comparisons match full build and direct oracle");
}


// A 1000px horizontal stroke rotated through 90° reaches a region far
// outside its stored horizontal rectangle. All three culling boundaries
// and deletion invalidation must use the visible world geometry.
{
 const {inkRasterBounds,inkRunBounds,indexInkStrokes,queryInkStrokes,updateInkSpatialIndex}=spatialApi;
 const {inkRunDirtyBounds}=dirtyApi;
 const pen={id:"rotated",kind:"pen",text:"",x:0,y:0,width:1000,height:10,
  weight:4,color:"#123456",points:[{x:0,y:5},{x:1000,y:5}],rotation:90};
 const extent=inkRasterBounds(pen);
 assert.ok(extent.left<500&&extent.right>500&&extent.top< -490&&extent.bottom>500);
 assert.deepEqual(queryInkStrokes(indexInkStrokes([pen]),480,-490,520,-400),[pen]);
 const run=inkRunBounds([pen]);assert.ok(run.y< -490&&run.y+run.height>500);
 assert.ok(inkRunDirtyBounds([pen],[],1).top< -490);
 const horizontal={...pen,rotation:0};
 const masked={...horizontal,inkMasks:[[100,5,120,5,2]]};
 for(const [prev,next] of [[horizontal,masked],[masked,horizontal]]){
  const dirty=inkRunDirtyBounds([prev],[next],1);
  assert.ok(dirty&&dirty.left<=98&&dirty.right>=122&&dirty.top<=3&&dirty.bottom>=7,
    "Mask-only changes must invalidate the affected pixels in both directions");
 }
 assert.deepEqual(queryInkStrokes(updateInkSpatialIndex(indexInkStrokes([horizontal]),[horizontal],[pen]),480,-490,520,-400),[pen]);
 const turn=inkRunDirtyBounds([horizontal],[pen],1);
 assert.ok(turn.left<0&&turn.right>1000&&turn.top< -490&&turn.bottom>500);
 // Exact rotated corners are inside the conservative bounds at arbitrary angles.
 for(const rotation of [-179,-135,-90,-23,0,45,91,180,359]){
  const item={...pen,rotation},bounds=inkRasterBounds(item);
  const a=rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  for(const x of [0,item.width])for(const y of [0,item.height]){
   const dx=x-item.width/2,dy=y-item.height/2;
   const wx=item.x+item.width/2+dx*c-dy*s,wy=item.y+item.height/2+dx*s+dy*c;
   assert.ok(wx>=bounds.left&&wx<=bounds.right&&wy>=bounds.top&&wy<=bounds.bottom);
  }
 }
 const stroke=i=>({id:"unchanged-"+i,kind:"marker",x:i*3,y:100,width:30,height:10,weight:3,points:[{x:0,y:0},{x:30,y:10}]});
 let idReads=0;
 const dense=Array.from({length:4551},(_,i)=>new Proxy(stroke(i),{
  get(target,key,receiver){if(key==="id")idReads++;return Reflect.get(target,key,receiver);}
 }));
 const newer={...pen,id:"new"};
 assert.equal(inkRunDirtyBounds(dense,[...dense],1),null);
 assert.deepEqual(inkRunDirtyBounds(dense,[...dense,newer],1),changedInkBounds(undefined,newer,1));
 assert.equal(idReads,0,"Normal append/repaint must not build ID maps for unchanged strokes");
 const pair=[stroke(1),stroke(2),pen];
 assert.equal(inkRunDirtyBounds(pair,[pair[1],pair[0],pen],1),"full");
 assert.deepEqual(inkRunDirtyBounds(pair,[pair[0],pen],1),changedInkBounds(pair[1],undefined,1));
 assert.deepEqual(inkRunDirtyBounds(pair,[pair[0],newer,pair[1],pen],1),changedInkBounds(undefined,newer,1));
 assert.match(layers,/inkRunBounds\(run\)/);
 assert.match(app,/inkRasterBounds\(layer.item\)/);
 assert.doesNotMatch(source,/item.x \+ item.width \+ pad < left/);
 console.log("Rotated raster: run and viewport extents, incremental updates, erase/rotation invalidation, layer order, zero unchanged ID reads verified");
}


// The board-wide quota applies to actual integer allocations, not just
// the number of canvases. Low-pressure boards keep the original quality.
{
 const extent={width:4000,height:3000},viewport={width:1920,height:1080};
 assert.deepEqual(allocateInkLayerBudgets([extent],viewport,1,1.25),[MAX_INK_CANVAS_PIXELS]);
 assert.deepEqual(allocateInkLayerBudgets(Array(4).fill(extent),viewport,1,1.25),Array(4).fill(MAX_INK_CANVAS_PIXELS));
 const full=Array(20).fill(extent),caps=allocateInkLayerBudgets(full,viewport,1,1.25);
 const total=caps.reduce((sum,cap)=>sum+cap,0);
 assert.ok(total<=MAX_BOARD_INK_PIXELS);
 assert.ok(caps.every(cap=>cap>0&&cap<=MAX_INK_CANVAS_PIXELS));
 const actual=caps.reduce((sum,cap)=>{
  const tile=inkCanvasBudget(2560,1720,1,1.25,cap);
  assert.ok(tile.width*tile.height<=cap);
  return sum+tile.width*tile.height;
 },0);
 assert.ok(actual<=MAX_BOARD_INK_PIXELS);
 const sparse=Array.from({length:200},()=>({width:8,height:8}));
 const mixed=allocateInkLayerBudgets([extent,...sparse],viewport,1,1.25);
 assert.ok(mixed[0]>mixed[1]*10,"Tiny runs must not take the same quota as full-screen layers");
 assert.ok(mixed.reduce((a,b)=>a+b,0)<=MAX_BOARD_INK_PIXELS);
 for(const cap of [1,2,7,30,4096,10000,MAX_INK_CANVAS_PIXELS]){
  for(const [w,h] of [[1e7,.01],[.01,1e7],[4000,4000],[800,600]]){
   const tile=inkCanvasBudget(w,h,1,1.25,cap);
   assert.ok(tile.width*tile.height<=cap,"Integer minimum dimensions must honor even a tiny cap");
  }
 }
 let peak=0;
 const transition={_w:1,_h:4096,get width(){return this._w},get height(){return this._h},
  set width(w){this._w=w;peak=Math.max(peak,this._w*this._h)},
  set height(h){this._h=h;peak=Math.max(peak,this._w*this._h)}};
 reuseInkCanvasBacking(transition,4096,1);
 assert.ok(peak<=4096,"Resize must not allocate a huge intermediate tile");
 assert.match(app,/maxPixels=\{rasterBudgets\.get\(entry\.key\)\}/);
 console.log(JSON.stringify({inkLayers:20,oldNominalBytes:20*MAX_INK_CANVAS_PIXELS*4,newNominalBytes:actual*4,quotaBytes:MAX_BOARD_INK_PIXELS*4}));
}


// Minimap bounds keep the previous rotated-rectangle result while avoiding
// an intermediate array for projected sticker bounds and trig for zero angle.
{
 const api={};
 new Function("exports",ts.transpileModule(read("boardMinimap.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(api);
 const plain={x:10,y:20,width:30,height:40},rotated={x:0,y:0,width:100,height:20,rotation:90};
 const projection=item=>item===plain?{x:-200,y:-100,width:240,height:160,rotation:0}:item;
 const items=[plain,rotated];
 assert.deepEqual(api.minimapContentBounds(items,projection),api.minimapContentBounds(items.map(projection)));
 assert.deepEqual(api.minimapContentBounds([plain]),plain);
 const box=api.minimapContentBounds([rotated]);
 assert.ok(Math.abs(box.x-40)<1e-8&&Math.abs(box.y+40)<1e-8);
 assert.equal(api.minimapContentBounds([]),null);
}
