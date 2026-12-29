import assert from "node:assert/strict";import fs from "node:fs";import ts from "typescript";
const modules=Object.create(null),read=n=>fs.readFileSync(new URL("../src/"+n+".ts",import.meta.url),"utf8");
function load(n){const out={};modules["./"+n]=out;const code=ts.transpileModule(read(n),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.equal(code.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,n);new Function("exports","require",code.outputText)(out,k=>modules[k]??{});return out;}
load("imageCropGeometry");load("lektrusLiveEditorMerge");const model=load("boardModel"),merge=load("lektrusBoardThreeWayMerge"),history=load("lektrusPersonalBoardHistory");load("lektrusBoardRolePreview");const auth=load("lektrusBoardObjectAuth"),pdf=load("boardPdfActions");
const p={id:"teacher-pdf",kind:"pdf",x:10,y:30,width:200,height:300,text:"",assetId:"old-pdf",name:"book.pdf",mime:"application/pdf",pdfPage:1,createdBy:"teacher"};
const own={id:"own-shape",kind:"shape",x:20,y:40,width:50,height:50,text:"",shapeType:"rectangle",createdBy:"student"};
const doc=items=>model.parseDocument(JSON.stringify({version:1,title:"PDF page race",view:{x:0,y:0,zoom:1},items}));
const base=doc([p,own]);const resolved=pdf.resolvePdfAction(base.items,base.items[0],true,5);assert.ok(resolved);
const local=doc([{...resolved,pdfPage:pdf.nextPdfPage(2,5)},{...own,x:120}]);assert.deepEqual(auth.blockedStudentObjectEdits(base.items,local.items,"student"),[]);
const get=d=>d.items[0],combine=(b,l,r,student=true)=>merge.mergeBoardDocumentEdits(b,l,r,undefined,student,"student");
const peer=doc([{...p,locked:true},own]);
let got=combine(base,local,peer);assert.equal(get(got).locked,true);assert.equal(get(got).pdfPage,1);assert.equal(got.items[1].x,120);assert.deepEqual(auth.blockedStudentObjectEdits(peer.items,got.items,"student"),[]);doc(got.items);
const teacher=combine(base,local,peer,false);assert.equal(get(teacher).pdfPage,1);assert.equal(teacher.items[1].x,120);
assert.equal(pdf.resolvePdfAction(peer.items,base.items[0],true,5),undefined);
assert.equal(merge.projectCommittedBoardItems(merge.prepareCommittedBoardProjection(2,base.items,peer.items),local.items)[0].pdfPage,1);
// Already locked baseline: no post-lock stale queue mutation can enter even
// through the "unchanged remote" shortcut.
const illegal=doc([{...p,pdfPage:2,locked:true},{...own,x:120}]);got=combine(peer,illegal,peer);assert.equal(get(got).pdfPage,1);assert.deepEqual(auth.blockedStudentObjectEdits(peer.items,got.items,"student"),[]);
console.log("Actual page/lock race now rebase-correct in durable + committed projection, both roles; legal independent figure move passes actual permission model.");
// Page belongs to the source file. Both merge orders preserve a genuinely
// chosen replacement's own page and metadata, not the old PDF page index.
const replacement=doc([{...p,assetId:"different-one-page-pdf",name:"replacement.pdf",pdfPage:undefined},own]);
for(const [l,r] of [[local,replacement],[replacement,local]]){
 got=combine(base,l,r,false);assert.equal(get(got).assetId,"different-one-page-pdf");assert.equal(get(got).name,"replacement.pdf");assert.equal(get(got).pdfPage,undefined);assert.equal(got.items[1].x,120);doc(got.items);
}
assert.equal(pdf.resolvePdfAction(replacement.items,base.items[0],true,5),undefined);
const oldPage3=doc([{...p,pdfPage:3},own]);const newSource=doc([{...p,assetId:"new",name:"new.pdf",pdfPage:3},own]),oldPage4=doc([{...p,pdfPage:4},own]);got=combine(oldPage3,newSource,oldPage4,false);assert.equal(get(got).assetId,"new");assert.equal(get(got).pdfPage,3);
const replacementType=doc([{...own,id:p.id},own]);got=combine(base,local,replacementType,false);assert.equal(get(got).kind,"shape");assert.equal(get(got).pdfPage,undefined);
console.log("Source replacement both orders, absent default page, replacement kind and metadata retain their own page; no stale index carries over.");
const available=doc([{...p,pdfPage:4,x:88},own]);got=combine(base,local,available);assert.equal(get(got).pdfPage,2);assert.equal(get(got).x,88);assert.equal(got.items[1].x,120);assert.deepEqual(auth.blockedStudentObjectEdits(available.items,got.items,"student"),[]);
got=combine(base,available,local);assert.equal(get(got).pdfPage,4);
const deleted=doc([own]);assert.equal(combine(base,local,deleted).items.some(i=>i.id===p.id),false);
console.log("Unlocked same-source LWW, independent pose, own shape, and no-resurrection unchanged.");
// Personal page inverse may still undo an independent figure while the
// stale protected PDF page is skipped. Unlocked same-source inverse works.
const action=history.personalBoardEdit(base.items,local.items);assert.ok(action);
for(const target of [{...local.items[0],locked:true},{...local.items[0],assetId:"replacement"}]){
 const live=[target,local.items[1]],undo=history.applyPersonalBoardEdit(live,action,"undo");assert.equal(undo.changed,true);assert.equal(undo.conflicts,1);assert.deepEqual(undo.items[0],target);assert.equal(undo.items[1].x,own.x);assert.deepEqual(auth.blockedStudentObjectEdits(live,undo.items,"student"),[]);
}
let both=history.applyPersonalBoardEdit([{...local.items[0],x:220},local.items[1]],action,"undo");assert.equal(both.conflicts,0);assert.equal(both.items[0].pdfPage,1);assert.equal(both.items[0].x,220);
const redo=history.applyPersonalBoardEdit(both.items,action,"redo");assert.equal(redo.conflicts,0);assert.equal(redo.items[0].pdfPage,2);assert.equal(redo.items[0].x,220);
const blockedRedo=history.applyPersonalBoardEdit([{...both.items[0],locked:true},both.items[1]],action,"redo");assert.equal(blockedRedo.conflicts,1);assert.equal(blockedRedo.items[0].pdfPage,1);assert.equal(blockedRedo.items[1].x,120);
const bundle=history.personalBoardEdit(base.items,[{...local.items[0],x:220},local.items[1]]);
const lockedBundle=[{...local.items[0],x:220,locked:true},local.items[1]];
const bundleInverse=history.applyPersonalBoardEdit(lockedBundle,bundle,"undo");assert.equal(bundleInverse.conflicts,1);assert.deepEqual(bundleInverse.items[0],lockedBundle[0]);assert.equal(bundleInverse.items[1].x,own.x);assert.deepEqual(auth.blockedStudentObjectEdits(lockedBundle,bundleInverse.items,"student"),[]);
console.log("Personal page Undo/Redo preserves later peer movement, refuses locked/replaced source, independent legal inverse survives permission check.");
