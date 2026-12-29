import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const modules=Object.create(null);
function load(name,require=()=>({})){
 const result=ts.transpileModule(read("src/"+name+".ts"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
 assert.equal(result.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,name);
 const exports={};new Function("exports","require",result.outputText)(exports,require);
 return modules["./"+name]=exports;
}
load("imageCropGeometry");
const merge=load("lektrusLiveEditorMerge"),model=load("boardModel"),history=load("lektrusPersonalBoardHistory",key=>modules[key]);
const live=load("boardLiveObjectEdits",key=>modules[key]);
const boardMerge=load("lektrusBoardThreeWayMerge",key=>key==="./lektrusChemistryBenchModel"?{mergeLabBench:()=>{throw Error("unexpected chemistry merge")}}:modules[key]);
const {mergeEditedValue,mergeTableGrid,tableGridConflict,collectTableGridConflicts,archiveTableConflictDrafts,readTableConflictDrafts,identifyTableGrid,readTableGrid,sameTableGrid,applyEditorOps}=merge;
const grid=(rows,cols,cells,rowIds,colIds)=>({tableRows:rows,tableCols:cols,tableCells:cells,...(rowIds&&colIds?{tableRowIds:rowIds,tableColIds:colIds}:{})});
const item=(g,other={})=>({id:"table",kind:"table",x:10,y:20,width:300,height:180,text:"",...g,...other});
const doc=items=>({version:1,title:"Таблица",view:{x:0,y:0,zoom:1},items});
const old=grid(2,2,["A1","B1","A2","B2"]),base=identifyTableGrid(old),rr=base.tableRowIds,cc=base.tableColIds;
const edit=grid(2,2,["A1","B1","A2","B2 edited"],rr,cc);
const insertCol=grid(2,3,["","A1","B1","","A2","B2"],rr,["newCol",...cc]);
const insertRow=grid(3,2,["A1","B1","","","A2","B2"],[rr[0],"newRow",rr[1]],cc);
const cases=[
 ["peer col insert + stale cell edit",old,edit,insertCol,grid(2,3,["","A1","B1","","A2","B2 edited"],rr,["newCol",...cc])],
 ["local col insert + peer cell edit",old,insertCol,edit,grid(2,3,["","A1","B1","","A2","B2 edited"],rr,["newCol",...cc])],
 ["peer row insert + stale cell edit",base,edit,insertRow,grid(3,2,["A1","B1","","","A2","B2 edited"],[rr[0],"newRow",rr[1]],cc)],
 ["local row insert + peer cell edit",old,insertRow,edit,grid(3,2,["A1","B1","","","A2","B2 edited"],[rr[0],"newRow",rr[1]],cc)],
 ["peer delete first row + retained cell edit",base,edit,grid(1,2,["A2","B2"],[rr[1]],cc),grid(1,2,["A2","B2 edited"],[rr[1]],cc)],
 ["local delete first col + peer edit",base,grid(2,1,["B1","B2"],rr,[cc[1]]),edit,grid(2,1,["B1","B2 edited"],rr,[cc[1]])],
 ["orthogonal row + col insert",base,insertRow,insertCol,grid(3,3,["","A1","B1","","","","","A2","B2"],[rr[0],"newRow",rr[1]],["newCol",...cc])],
 ["ordinary independent edits",base,edit,grid(2,2,["remote","B1","A2","B2"],rr,cc),grid(2,2,["remote","B1","A2","B2 edited"],rr,cc)],
 ["same dimensions delete+insert, original B2 preserved",base,edit,grid(2,2,["","","A2","B2"],["replacement",rr[1]],cc),grid(2,2,["","","A2","B2 edited"],["replacement",rr[1]],cc)],
 ["equal blank rows cannot misroute an edit",grid(2,1,["",""],rr,[cc[0]]),grid(2,1,["","mine"],rr,[cc[0]]),grid(3,1,["","",""],["new",...rr],[cc[0]]),grid(3,1,["","","mine"],["new",...rr],[cc[0]])],
 ["inserted nonempty row + independent retained cell edit",base,grid(3,2,["new A","new B",...base.tableCells],["new",...rr],cc),edit,grid(3,2,["new A","new B","A1","B1","A2","B2 edited"],["new",...rr],cc)],
 ["orthogonal row/col delete",base,grid(1,2,["A2","B2"],[rr[1]],cc),grid(2,1,["B1","B2"],rr,[cc[1]]),grid(1,1,["B2"],[rr[1]],[cc[1]])],
];
for(const [name,b,l,r,want] of cases){
 const got=mergeTableGrid(b,l,r);assert.equal(got.conflict,undefined,name);assert.deepEqual(got.grid,want,name);
 assert.equal(got.grid.tableCells.length,got.grid.tableRows*got.grid.tableCols,name);
 assert.deepEqual(mergeEditedValue(item(b),item(l,{x:91}),item(r,{y:61})),item(want,{x:91,y:61}),name);
 const inverse=mergeTableGrid(b,r,l);assert.deepEqual(inverse.grid,want,name+" symmetrical");
 assert.equal(collectTableGridConflicts([item(b)],[item(l)],[item(r)]).length,0,name);
 const merged=boardMerge.mergeBoardDocumentEdits(doc([item(b)]),doc([item(l,{x:91})]),doc([item(r,{y:61})]));
 const persisted=model.parseDocument(JSON.stringify(merged)).items[0];
 assert.deepEqual(readTableGrid(persisted),want,name+" persisted parser");
 assert.equal(persisted.x,91);assert.equal(persisted.y,61);
}
const conflicts=[
 ["peer removed edited row",base,edit,grid(1,2,["A1","B1"],[rr[0]],cc),"deleted-cell"],
 ["local deleted peer-edited col",base,grid(2,1,["A1","A2"],rr,[cc[0]]),edit,"deleted-cell"],
 ["same dimensions replace edited target",base,edit,grid(2,2,["A1","B1","",""],[rr[0],"replacement"],cc),"deleted-cell"],
 ["same cell concurrently edited",base,edit,grid(2,2,["A1","B1","A2","peer B2"],rr,cc),"cell-conflict"],
 ["different same-axis insertions",base,insertRow,grid(3,2,["","",...base.tableCells],["other",...rr],cc),"ambiguous-structure"],
 ["orthogonal deletion would lose new text",base,grid(3,2,["new text","",...base.tableCells],["new",...rr],cc),grid(2,1,["B1","B2"],rr,[cc[1]]),"deleted-cell"],
 ["old client structural change without IDs",base,edit,grid(2,3,["","A1","B1","","A2","B2"]),"ambiguous-structure"],
 ["old client same-size replacement without IDs",base,edit,grid(2,2,["A1","B1","",""]),"ambiguous-structure"],
 ["old client drops known identity with identical content",base,edit,old,"ambiguous-structure"],
 ["two historical ambiguous same-sized drafts",old,grid(2,2,["A1","B1","A2","mine"]),grid(2,2,["peer","B1","A2","B2"]),"ambiguous-structure"],
];
for(const [name,b,l,r,reason] of conflicts){
 const got=mergeTableGrid(b,l,r);assert.equal(got.conflict,reason,name);assert.deepEqual(got.grid,r,name);
 assert.equal(tableGridConflict(item(b),item(l),item(r))?.reason,reason,name);
 assert.deepEqual(mergeEditedValue(item(b),item(l,{x:91}),item(r,{y:61})),item(r,{x:91,y:61}),name);
 const drafts=collectTableGridConflicts([item(b)],[item(l)],[item(r)]);
 assert.equal(drafts.length,1);assert.deepEqual(drafts[0].local,l);assert.deepEqual(drafts[0].remote,r);
}
const deleted=collectTableGridConflicts([item(base)],[item(edit)],[]);assert.equal(deleted[0].reason,"deleted-table");
const locked=collectTableGridConflicts([item(base)],[item(edit)],[item(base,{locked:true})]);assert.equal(locked[0].reason,"locked-table");
assert.deepEqual(readTableGrid(mergeEditedValue(item(base),item(edit),item(base,{locked:true}))),base);
const data=new Map(),storage={get length(){return data.size},key:i=>[...data.keys()][i]??null,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
let seq=0,makeId=()=>String(++seq);
assert.ok(archiveTableConflictDrafts("account-one.board",deleted,storage,makeId));assert.ok(archiveTableConflictDrafts("account-one.board",deleted,storage,makeId));
assert.ok(archiveTableConflictDrafts("account-one.board",locked,storage,makeId));
assert.equal(readTableConflictDrafts("account-one.board",storage).length,2);assert.deepEqual(readTableConflictDrafts("account-two.board",storage),[]);
assert.equal(archiveTableConflictDrafts("broken",deleted,{...storage,setItem:()=>{throw Error("quota")}},makeId),false);
assert.deepEqual(readTableConflictDrafts("account-one.board",storage)[0].local,edit);
// Concurrent archive calls never write one aggregate list over the other.
assert.ok([...data.keys()].every(k=>k.startsWith("account-one.board.table-grid-conflicts.v1.")));assert.equal(data.size,2);
// The parser rejects incomplete/duplicate/wrong-length address arrays.
for(const malformed of [{...base,tableRowIds:["same","same"]},{...base,tableColIds:["one"]},{...base,tableRowIds:undefined},{...base,tableRowIds:["bad%","valid"]}]){
 assert.equal(readTableGrid(malformed),null);assert.throws(()=>model.parseDocument(JSON.stringify(doc([item(malformed)]))));
}
assert.deepEqual(readTableGrid(model.parseDocument(JSON.stringify(doc([item(base)]))).items[0]),base);
assert.deepEqual(readTableGrid(model.parseDocument(JSON.stringify(doc([item(old)]))).items[0]),old);
// The next full-grid preview must replace an unrelated earlier preview,
// never splice a new row/col dimension into the previous cell vector.
for(const fn of [live.boardObjectLiveOps,live.boardDraftLiveOps]){
 const ops=JSON.parse(JSON.stringify(fn(item(base),item(insertRow))));
 assert.equal(ops.filter(op=>merge.tableGridFields.includes(op.path[0])).length,5);
 assert.deepEqual(readTableGrid(applyEditorOps(item(insertCol),ops)),insertRow);
}
const preview=live.boardModalDraftOps(item(base),item(insertRow),item(base),[...merge.tableGridFields],[...merge.tableGridFields]);
assert.deepEqual(readTableGrid(applyEditorOps(item(insertRow),preview)),base);
const firstEdit=live.boardDraftLiveOps(item(old),item(insertCol));
const rollback=live.boardModalDraftOps(item(old),item(insertCol),item(old),["tableRows","tableCols","tableCells"],["tableCells"]);
assert.deepEqual(readTableGrid(applyEditorOps(applyEditorOps(item(old),firstEdit),rollback)),old);
// Undo must never independently undo a count while retaining peer cells.
const editHistory=history.personalBoardEdit([item(base)],[item(insertCol)]);
const peerMerged=mergeTableGrid(base,insertCol,edit).grid;
const skipped=history.applyPersonalBoardEdit([item(peerMerged)],editHistory,"undo");
assert.equal(skipped.conflicts,1);assert.deepEqual(readTableGrid(skipped.items[0]),peerMerged);
const undone=history.applyPersonalBoardEdit([item(insertCol)],editHistory,"undo");
assert.equal(undone.conflicts,0);assert.deepEqual(readTableGrid(undone.items[0]),base);
const redone=history.applyPersonalBoardEdit(undone.items,editHistory,"redo");
assert.equal(redone.conflicts,0);assert.deepEqual(readTableGrid(redone.items[0]),insertCol);
// Guard placement: archive before durable baseline advances and before
// local recovery is replaced, and keep the modal open on unsafe Save.
const app=read("src/App.tsx"),ui=read("src/BoardApp.tsx");
assert.match(app,/if\(!archiveTableConflictDrafts\(key,tableConflicts\)\)\{[\s\S]*?preserveLocalDraft=true;[\s\S]*?parsed=server;[\s\S]*?else parsed=mergeBoardDocumentEdits/);
assert.match(ui,/if\(conflicts\.length\)\{\s*const saved=rememberTableConflicts\(conflicts\);[\s\S]*?pendingRemote\.current=row;[\s\S]*?return false;[\s\S]*?const merged=mergeBoardDocumentEdits/);
assert.match(ui,/if\(conflict\|\|!latest\|\|latest\.kind!=="table"\|\|latest\.locked\)\{[\s\S]*?setTableModalConflict\([\s\S]*?return;[\s\S]*?commit\(itemsRef/);
// Membership and table recovery are independent fences. The former owns
// any capture from a revoked generation and must run before ordinary merge.
assert.match(app,/type PreparedBoard = \{[^}]*permissionRecoveryHold\?:boolean;tableRecoveryDrafts\?:TableConflictDraft\[\]/);
assert.match(ui,/initialPrepared\?: \{[^}]*permissionRecoveryHold\?:boolean;tableRecoveryDrafts\?:TableConflictDraft\[\]/);
assert.match(app,/localCacheFailed,preserveLocalDraft,permissionRecoveryHold,tableRecoveryDrafts/);
const opening=app.slice(app.indexOf("let permissionHold:string|null"),app.indexOf("const dirty=!sameAsServer(parsed)"));
assert.ok(opening.indexOf("readPermissionDraftHold(key)")<opening.indexOf("pending=readBoardDraft(savedRaw"));
assert.ok(opening.indexOf("sealPermissionDraft(key,permissionHold")<opening.indexOf("if(!permissionRecoveryHold&&pending"));
assert.ok(opening.indexOf("if(!permissionRecoveryHold&&pending")<opening.indexOf("archiveTableConflictDrafts(key,tableConflicts)"));
assert.match(ui,/const openTableEditor = \(item: Item\) => \{\s*if\(!canEdit\|\|!membershipCanSend\(\)\)return/);
assert.match(ui,/const saveTableEditor = \(\) => \{[\s\S]*?if\(!membershipCanSend\(\)\)return;\s*if\(!canEditTable\)/);
assert.match(ui,/if\(!membershipCanSend\(\)\|\|modalEditorBase.current!==origin\)return;setTableDraft/);
assert.match(ui,/disabled=\{!canEdit\|\|!membershipCanSend\(\)\} onClick=\{\(\)=>\{if\(!membershipCanSend\(\)\)return;const pending=pendingRemote.current/);
const modal=ui.slice(ui.indexOf("const lastModalLiveDraft"),ui.indexOf("// An educational task is a draft"));
assert.match(modal,/if\(!canEdit\|\|!membershipCanSend\(\)\)\{\s*lastModalLiveDraft.current=null/);
assert.match(modal,/if\(document.hidden\|\|!boardMounted.current\|\|!membershipCanSend\(\)\)return/);
const receiver=ui.slice(ui.indexOf("receiveRemote.current = row =>"),ui.indexOf("if(!membershipRecovering||!selfhostMode"));
assert.ok(receiver.indexOf("if(membershipWrite.current.reconciling)")<receiver.indexOf("rememberTableConflicts(conflicts)"));
assert.match(ui,/pendingRemote.current = null;\s*if\(forceFull\)setTableRecoveryBlocked\(false\)/);
console.log("Permission precedence: startup hold before table rebase, old-epoch modal/clipboard/preview/retry guards, force-full table UI retire PASS.");
console.log("Table grid: "+cases.length+" safe bidirectional merges, "+conflicts.length+" explicit conflicts, locked/deleted, parser identities, scoped archive/quota, atomic preview, Undo/Redo, UI/CAS guard placement PASS.");
