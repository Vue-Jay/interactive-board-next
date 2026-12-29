import assert from "node:assert/strict";import fs from "node:fs";import ts from "typescript";
const modules=Object.create(null),read=n=>fs.readFileSync(new URL("../src/"+n+".ts",import.meta.url),"utf8");
function load(n){const out={};modules["./"+n]=out;const code=ts.transpileModule(read(n),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.equal(code.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,n);new Function("exports","require",code.outputText)(out,k=>modules[k]??{});return out;}
const crop=load("imageCropGeometry"),edit=load("lektrusLiveEditorMerge"),model=load("boardModel"),history=load("lektrusPersonalBoardHistory"),merge=load("lektrusBoardThreeWayMerge"),auth=load("lektrusBoardObjectAuth");
const doc=items=>({version:1,title:"Image crop QA",view:{x:0,y:0,zoom:1},items});
const parse=items=>model.parseDocument(JSON.stringify(doc(items))).items;
const raw={id:"img",kind:"image",x:200,y:100,width:160,height:100,text:"",assetId:"asset",name:"test.png",mime:"image/png",imageSourceAspect:2,createdBy:"alice",imageCrop:{x:.2,y:.2,width:.4,height:.5}};
const item=i=>parse([i])[0],cropped=(base,c)=>item({...base,...crop.placeImageCrop(base,c)});
const fields=["x","y","width","height","rotation"];
function assertPose(actual,expected,description){for(const k of fields)assert.ok(Math.abs((actual[k]??0)-(expected[k]??0))<1e-6*Math.max(1,Math.abs(expected[k]??0)),description+" "+k+" "+JSON.stringify([actual[k],expected[k]]));assert.deepEqual(actual.imageCrop,expected.imageCrop,description+" crop");assert.equal(actual.assetId,expected.assetId,description+" source");}
function merged(base,local,peer){const d=merge.mergeBoardDocumentEdits(doc([base]),doc([local]),doc([peer]));parse(d.items);const [got]=d.items;const projection=merge.projectCommittedBoardItems(merge.prepareCommittedBoardProjection(2,[base],[peer]),[local]);assertPose(projection[0],got,"read projection/durable merge same frame");return got;}
function aspect(i){const c=i.imageCrop??{width:1,height:1};assert.ok(Math.abs(i.width/i.height-i.imageSourceAspect*c.width/c.height)<1e-7,"image stretched: "+JSON.stringify(i));}
const base=item(raw),a=cropped(base,{x:.6,y:.2,width:.4,height:.5}),b=cropped(base,{x:.2,y:.2,width:.8,height:.5});
for(const [local,peer] of [[a,b],[b,a]]){const got=merged(base,local,peer);assertPose(got,local,"competing crops coherent winner");aspect(got);}
console.log("Original malformed x=.6+w=.8 crop race: both orders parse and choose valid whole local crop/frame; no stretch.");
const full=item({...raw,x:0,y:0,width:400,height:200,imageCrop:undefined}),horizontal=cropped(full,{x:.5,y:0,width:.5,height:1}),vertical=cropped(full,{x:0,y:.5,width:1,height:.5});
for(const [local,peer] of [[horizontal,vertical],[vertical,horizontal]]){const got=merged(full,local,peer);assertPose(got,local,"legacy first crop whole frame");aspect(got);}
const restore=cropped(base,{x:0,y:0,width:1,height:1});
assertPose(merged(base,restore,a),restore,"restore full vs competing crop");
console.log("Legacy no crop, first horizontal/vertical crossing and full restore: original asset retained, exact frame aspect.");
for(const transform of [
 i=>({...i,x:i.x+76,y:i.y-22}),
 i=>({...i,width:i.width*1.6,height:i.height*1.6,x:i.x-35,y:i.y+9}),
 i=>({...i,rotation:37,x:i.x+25,y:i.y-13}),
 i=>({...i,rotation:83,width:i.width*1.7,height:i.height*1.7,x:i.x+40,y:i.y-60}),
]){
 for(const source of [base,full,item({...base,rotation:28})]){
  const local=cropped(source,{x:.1,y:.3,width:.4,height:.5}),peer=item(transform(source));
  const expected=cropped(peer,local.imageCrop);
  for(const [l,p] of [[local,peer],[peer,local]]){const got=merged(source,l,p);assertPose(got,expected,"crop preserves independent move/resize/rotate");aspect(got);}
 }
}
console.log("24 bidirectional crop+independent move/resize/rotation combinations preserve actual reframe and source aspect.");
const aMoved=item({...a,x:a.x+37,y:a.y+12}),bResized=item({...b,width:b.width*1.4,height:b.height*1.4,x:b.x+10,y:b.y+20});
for(const [local,peer] of [[a,bResized],[bResized,a]]){
 const expected=cropped(bResized,local.imageCrop);const got=merged(base,local,peer);assertPose(got,expected,"conflicting crops + independent peer scale");aspect(got);
}
let got=merged(base,aMoved,bResized);let expectMove=cropped(bResized,aMoved.imageCrop);expectMove={...expectMove,x:expectMove.x+37,y:expectMove.y+12};assertPose(got,expectMove,"combine independent translation and crop-side resize");aspect(got);
// Pure translation and resize in the absence of crop changes retain ordinary merge.
const localMove={...full,x:80},peerMove={...full,y:46};got=merged(full,localMove,peerMove);assert.equal(got.x,80);assert.equal(got.y,46);assert.equal(got.imageCrop,undefined);
console.log("Both crop writers: independent image full-frame transform and translations preserved; ordinary move-only policy unchanged.");
// Crop cannot apply to a different source asset or a locked peer image. The
// existing role policy remains centralized in the durable caller/server.
const peerAsset=item({...base,assetId:"other",name:"other.png",width:220,height:200,imageCrop:{x:0,y:0,width:.5,height:.5}});
assertPose(merged(base,a,peerAsset),peerAsset,"old crop cannot attach to new source");
const locked=item({...base,locked:true});assertPose(merged(base,a,locked),locked,"peer lock wins crop");
const student=merge.mergeBoardDocumentEdits(doc([base]),doc([a]),doc([locked]),undefined,true,"alice").items[0];assertPose(student,locked,"student peer lock crop frame preserved");assert.equal(student.locked,true);
assert.equal(auth.canCropBoardImage(base,"another",true,false),false);assert.equal(auth.canCropBoardImage(base,"alice",true,false),true);assert.equal(auth.canCropBoardImage(locked,"alice",true,false),false);
console.log("Asset replacement/lock and pupil crop ownership remain protected.");
// Real personal Undo/Redo: pure crop inverse can preserve a later peer
// transform, but never changes another participant's newer crop or source.
for(const source of [base,full,item({...base,rotation:34})]){
 const local=cropped(source,{x:.3,y:.1,width:.4,height:.6});const operation=history.personalBoardEdit([source],[local]);assert.ok(operation);
 let result=history.applyPersonalBoardEdit([local],operation,"undo");assert.equal(result.conflicts,0);assertPose(result.items[0],source,"exact Undo");parse(result.items);
 result=history.applyPersonalBoardEdit(result.items,operation,"redo");assert.equal(result.conflicts,0);assertPose(result.items[0],local,"exact Redo");
 const moved=item({...local,x:local.x+54,y:local.y+8,width:local.width*1.4,height:local.height*1.4,rotation:72});
 result=history.applyPersonalBoardEdit([moved],operation,"undo");assert.equal(result.conflicts,0);const expected=cropped(moved,source.imageCrop??{x:0,y:0,width:1,height:1});assertPose(result.items[0],{...expected,imageCrop:source.imageCrop},"Undo preserve peer transform");parse(result.items);aspect(result.items[0]);
 result=history.applyPersonalBoardEdit(result.items,operation,"redo");assert.equal(result.conflicts,0);assertPose(result.items[0],moved,"Redo preserve peer transform");aspect(result.items[0]);
 const peerCrop=cropped(local,{x:.1,y:.1,width:.2,height:.3});
 for(const latest of [peerCrop,{...local,assetId:"later"},{...local,locked:true}]){result=history.applyPersonalBoardEdit([latest],operation,"undo");assert.equal(result.changed,false);assert.ok(result.conflicts>0);assert.deepEqual(result.items,[latest]);}
 const moveHistory=history.personalBoardEdit([source],[{...source,x:source.x+55}]);result=history.applyPersonalBoardEdit([peerCrop],moveHistory,"undo");assert.equal(result.changed,false);assert.deepEqual(result.items,[peerCrop]);
}
console.log("Personal crop Undo/Redo exact, peer move/scale/rotation retained, stale peer crop/source/lock and move-vs-crop inverse fail closed.");
// Generate varied valid paired crops and rotations over the same source.
// This is a deterministic contract, not a random flaky performance sweep.
let seed=7283;const rand=()=>((seed=Math.imul(seed,1664525)+1013904223)|0)>>>0;const norm=()=>rand()/0x100000000;
for(let i=0;i<60;i++){
 const rect=()=>{const x=norm()*.6,y=norm()*.6;return{x,y,width:.05+norm()*(.95-x),height:.05+norm()*(.95-y)}};
 const source=item({...full,rotation:Math.round(norm()*360)}),local=cropped(source,rect()),peer=cropped(source,rect());
 for(const [l,p] of [[local,peer],[peer,local]]){const out=merged(source,l,p);assert.ok(model.validImageCrop(out.imageCrop));aspect(out);assertPose(out,l,"varied crop winner coherent");}
}
console.log("120 additional deterministic valid rotated crop/race cases: parser, identical projection/durable frame, original source and aspect PASS.");
// Actual Legacy InlineImageCrop apply closure: preserve durable peer state
// when the editor made no change or was prepared against a different asset.
const app=fs.readFileSync(new URL('../src/BoardApp.tsx',import.meta.url),'utf8'),start=app.indexOf('                  onApply={async(crop,origin)=>{'),end=app.indexOf('                  }}/>}',start);assert.ok(start>0&&end>start);
const lambda=app.slice(start,end).replace(/^\s*onApply=\{/,'')+'}';
const code=ts.transpileModule('return ('+lambda+');',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});assert.equal(code.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
function wire(latest,options={}){
 const itemsRef={current:latest?[latest]:[]},commits=[],closes=[],notices=[];
 const args={item:base,itemsRef,canCropImage:()=>options.permission!==false,authorityEditor:options.authority,membershipCanSend:()=>options.membership!==false,boardResumePendingRef:{current:!!options.resume},placeImageCrop:crop.placeImageCrop,commit:next=>{commits.push(next);if(!options.decline)itemsRef.current=next;},setImageCropEditorId:v=>closes.push(v),setSelected:()=>{},setNotice:v=>notices.push(v)};
 const cb=new Function(...Object.keys(args),code.outputText)(...Object.values(args));return {cb,commits,closes,notices,itemsRef};
}
const origin={assetId:base.assetId,crop:{...base.imageCrop}};
let w=wire(b);await w.cb(base.imageCrop,origin);assert.equal(w.commits.length,0);assert.deepEqual(w.itemsRef.current,[b]);assert.deepEqual(w.closes,[null]);assert.equal(w.notices.length,0);
w=wire(peerAsset);await w.cb(a.imageCrop,origin);assert.equal(w.commits.length,0);assert.equal(w.itemsRef.current[0],peerAsset);assert.match(w.notices[0],/Исходное изображение заменено/);
for(const options of [{permission:false},{membership:false},{resume:true},{decline:true}]){
 w=wire(b,options);await w.cb(a.imageCrop,origin);assert.equal(w.itemsRef.current[0],b);assert.ok(!w.notices.some(n=>n.includes('Обрезка изменена')));
 if(options.permission!==false)assert.equal(w.closes.length,0);
}
w=wire(b);await w.cb(a.imageCrop,origin);assert.equal(w.commits.length,1);assertPose(w.itemsRef.current[0],cropped(b,a.imageCrop),"actual edited crop on current peer geometry");assert.equal(w.closes[0],null);
// The vNext callback keeps its old behavior; this is a Legacy-only guard.
w=wire(b,{authority:{}});await w.cb(base.imageCrop,origin);assert.equal(w.commits.length,1);assert.deepEqual(w.itemsRef.current[0].imageCrop,base.imageCrop);
assert.match(app,/const origin=useRef<CropOrigin>\(\{assetId:item.assetId,crop:\{\.\.\.original\}\}\)/);
assert.match(app,/onApply\(crop,origin.current\)/);
assert.equal(ts.createSourceFile('BoardApp.tsx',app,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX).parseDiagnostics.length,0);
console.log('Actual UI callback: untouched peer crop, replacement source, permission/membership/resume/declined commit preserved; intentional crop applies current pose. Native path unchanged.');
