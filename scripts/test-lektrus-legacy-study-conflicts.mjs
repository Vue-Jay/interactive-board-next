import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const modules=Object.create(null);
function load(name){
 const result=ts.transpileModule(read("src/"+name+".ts"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
 assert.equal(result.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,name);
 const exports={};new Function("exports","require",result.outputText)(exports,key=>modules[key]??{});
 return modules["./"+name]=exports;
}
load("imageCropGeometry");
const merge=load("lektrusLiveEditorMerge"),model=load("boardModel"),history=load("lektrusPersonalBoardHistory"),
 docMerge=load("lektrusBoardThreeWayMerge");
const {collectStudyEditorConflicts,studyEditorConflict,mergeLegacyStudyFields,checklistAddresses,legacyStudyActionMatches,readStudyConflictDrafts,archiveStudyConflictDrafts}=merge;
const item=(kind,props)=>({id:"object",kind,x:30,y:30,width:320,height:200,text:"Study",...props});
const doc=item=>({version:1,title:"Concurrent study QA",view:{x:0,y:0,zoom:1},items:[item]});
const canonical=i=>model.parseDocument(JSON.stringify(doc(i))).items[0];
function run(name,base,local,peer){
 [base,local,peer].forEach(canonical);
 const result=docMerge.mergeBoardDocumentEdits(doc(base),doc({...local,x:99}),doc({...peer,y:88})).items[0];
 canonical(result);
 assert.equal(result.x,99,name+" independent local move);");assert.equal(result.y,88,name+" independent peer move");
 return {item:result,...collectStudyEditorConflicts([base],[local],[peer])};
}
const c=item("checklist",{checklistItems:["A","B","C"],checklistDone:[false,false,false]});
const ids=checklistAddresses(c.checklistItems);
const marked={...c,checklistDone:[false,true,false]};
const cut={...c,checklistItems:["B","C"],checklistDone:[false,false],checklistEntryIds:[ids[1],ids[2]]};
let got=run("C1: pupil toggles old B while teacher deletes A",c,marked,cut);
assert.deepEqual(got.item.checklistItems,["B","C"]);assert.deepEqual(got.item.checklistDone,[true,false]);assert.equal(got.staleResponses,0);
assert.deepEqual(got.item.checklistEntryIds,[ids[1],ids[2]]);
got=run("C3 reverse author-first/response-first order",c,cut,marked);
assert.deepEqual(got.item.checklistDone,[true,false]);
got=run("C2: old A replaced by another exercise text",c,{...c,checklistDone:[true,false,false]},
 {...c,checklistItems:["X","B","C"],checklistEntryIds:["new",ids[1],ids[2]]});
assert.deepEqual(got.item.checklistDone,[false,false,false]);assert.equal(got.staleResponses,1);
got=run("C2 same ID changed prompt cannot inherit answer",c,{...c,checklistDone:[true,false,false]},
 {...c,checklistItems:["X","B","C"],checklistEntryIds:ids});
assert.equal(got.item.checklistDone[0],false);assert.equal(got.staleResponses,1);
got=run("Historical no-ID structural change must never guess",c,marked,{...c,checklistItems:["B","C"],checklistDone:[false,false]});
assert.deepEqual(got.item.checklistDone,[false,false]);assert.equal(got.staleResponses,1);
got=run("Duplicate prompt labels, stable address survives",item("checklist",{checklistItems:["same","same"],checklistDone:[false,false],checklistEntryIds:["first","second"]}),
 item("checklist",{checklistItems:["same","same"],checklistDone:[false,true],checklistEntryIds:["first","second"]}),
 item("checklist",{checklistItems:["same"],checklistDone:[false],checklistEntryIds:["second"]}));
assert.deepEqual(got.item.checklistDone,[true]);
got=run("C4 concurrent author-author delete/edit",c,cut,{...c,checklistItems:["A","B","C corrected"],checklistEntryIds:[ids[0],ids[1],"newC"]});
assert.equal(got.conflicts.length,1);assert.deepEqual(got.item.checklistItems,["A","B","C corrected"]);assert.deepEqual(got.conflicts[0].local.checklistItems,["B","C"]);
got=run("Independent same-source marks",c,{...c,checklistDone:[true,false,false]},marked);
assert.deepEqual(got.item.checklistDone,[true,true,false]);
got=run("Pure metadata adoption not source replacement",c,marked,{...c,checklistEntryIds:ids});
assert.deepEqual(got.item.checklistDone,[false,true,false]);assert.deepEqual(got.item.checklistEntryIds,ids);
const q=item("quiz",{text:"Old question",quizOptions:["A","B","C"],quizCorrect:1,quizRevealed:false});
got=run("Q1 old selection C after teacher removes A",q,{...q,quizSelected:2},{...q,quizOptions:["B","C"],quizCorrect:0});
assert.equal(got.item.quizSelected,undefined);assert.equal(got.staleResponses,1);assert.deepEqual(got.item.quizOptions,["B","C"]);
got=run("Q2 answer from previous question",q,{...q,quizSelected:1},{...q,text:"Different question",quizOptions:["X","Y","Z"],quizCorrect:0});
assert.equal(got.item.quizSelected,undefined);assert.equal(got.staleResponses,1);
got=run("Teacher changes question while pupil selected previous",q,{...q,text:"New Q",quizOptions:["X","Y"],quizCorrect:0},{...q,quizSelected:2,quizRevealed:true});
assert.equal(got.item.quizSelected,undefined);assert.equal(got.item.quizRevealed,false);
const q2={...q,quizSelected:0};
got=run("Q3 selection/reveal atomic",q2,{...q2,quizSelected:1,quizRevealed:false},{...q2,quizRevealed:true});
assert.equal(got.item.quizSelected,1);assert.equal(got.item.quizRevealed,false);
got=run("Q3 reverse stale reveal cannot reveal different selection",q2,{...q2,quizRevealed:true},{...q2,quizSelected:1,quizRevealed:false});
assert.equal(got.item.quizSelected,1);assert.equal(got.item.quizRevealed,false);
got=run("Q4 different concurrent definitions: correct index vs deleted option",q,{...q,quizCorrect:2},{...q,quizOptions:["A","B"],quizCorrect:1});
assert.equal(got.item.quizCorrect,1);assert.equal(got.conflicts.length,1);assert.equal(got.conflicts[0].local.quizCorrect,2);
got=run("Question replacement already has valid new answer",q,{...q,text:"New Q",quizOptions:["X","Y"],quizCorrect:0},{...q,text:"New Q",quizOptions:["X","Y"],quizCorrect:0,quizSelected:1});
assert.equal(got.item.quizSelected,1);
got=run("Explanation-only update keeps same question progress",q2,{...q2,quizExplanation:"Clarification"},{...q2,quizSelected:1});
assert.equal(got.item.quizSelected,1);assert.equal(got.item.quizExplanation,"Clarification");
const f=item("flashcard",{text:"Old Q",flashcardBack:"Old A",flashcardFlipped:false});
got=run("F1 old flip/mastery after teacher changes content",f,{...f,flashcardFlipped:true,flashcardMastery:"known"},
 {...f,text:"New Q",flashcardBack:"New A",flashcardFlipped:false});
assert.equal(got.item.flashcardFlipped,false);assert.equal(got.item.flashcardMastery,undefined);assert.equal(got.staleResponses,1);
got=run("Card author change resets old mastery",f,{...f,text:"New Q",flashcardBack:"New A"},{...f,flashcardMastery:"known"});
assert.equal(got.item.flashcardMastery,undefined);assert.equal(got.item.flashcardFlipped,false);
got=run("Old flip cannot clobber new mastery",f,{...f,flashcardFlipped:true},{...f,flashcardMastery:"known",flashcardFlipped:false});
assert.equal(got.item.flashcardMastery,"known");assert.equal(got.item.flashcardFlipped,false);
got=run("Card author-author conflict recovery",f,{...f,text:"Local Q"},{...f,flashcardBack:"Peer A"});
assert.equal(got.conflicts.length,1);assert.equal(got.conflicts[0].local.text,"Local Q");assert.equal(got.item.flashcardBack,"Peer A");
const conflicts=collectStudyEditorConflicts([q],[{...q,quizCorrect:2}],[{...q,quizOptions:["A","B"]}]).conflicts;
assert.equal(studyEditorConflict(q,{...q,quizCorrect:2},undefined)?.reason,"deleted");
assert.equal(studyEditorConflict(q,{...q,quizCorrect:2},{...q,locked:true})?.reason,"locked");
const data=new Map(),storage={get length(){return data.size},key:i=>[...data.keys()][i]??null,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
let seq=0,makeId=()=>String(++seq);
assert.ok(archiveStudyConflictDrafts("a.board",conflicts,storage,makeId));
assert.ok(archiveStudyConflictDrafts("a.board",conflicts,storage,makeId));
assert.equal(readStudyConflictDrafts("a.board",storage).length,1);assert.deepEqual(readStudyConflictDrafts("b.board",storage),[]);
assert.equal(archiveStudyConflictDrafts("quota",conflicts,{...storage,setItem:()=>{throw Error("quota")}},makeId),false);
assert.ok([...data.keys()].every(k=>k.startsWith("a.board.study-editor-conflicts.v1.")));
assert.deepEqual(canonical({...c,checklistEntryIds:ids}).checklistEntryIds,ids);
for(const malformed of [{...c,checklistEntryIds:["same","same","same"]},{...c,checklistEntryIds:["one"]},{...q,quizCorrect:.5},{...q,quizSelected:1.9}])
 assert.throws(()=>canonical(malformed));
// U1: never restore checklist count separately from marks; own
// independent progress can undo when exact same source is still present.
const inverse=history.personalBoardEdit([c],[cut]);
let undone=history.applyPersonalBoardEdit([{...cut,checklistDone:[true,false]}],inverse,"undo");
assert.equal(undone.conflicts,1);assert.deepEqual(undone.items[0].checklistDone,[true,false]);canonical(undone.items[0]);
undone=history.applyPersonalBoardEdit([cut],inverse,"undo");assert.equal(undone.conflicts,0);assert.deepEqual(undone.items[0].checklistItems,c.checklistItems);canonical(undone.items[0]);
const redone=history.applyPersonalBoardEdit(undone.items,inverse,"redo");assert.equal(redone.conflicts,0);canonical(redone.items[0]);
const marksUndo=history.personalBoardEdit([c],[marked]);
undone=history.applyPersonalBoardEdit([{...c,checklistDone:[true,true,false]}],marksUndo,"undo");
assert.deepEqual(undone.items[0].checklistDone,[true,false,false]);assert.equal(undone.conflicts,0);
for(const [base,answered,replaced] of [[q,{...q,quizSelected:2},{...q,quizOptions:["A","B"],quizCorrect:1}],
 [f,{...f,flashcardMastery:"known"},{...f,text:"New Q",flashcardBack:"New A"}]]){
 const undo=history.personalBoardEdit([base],[answered]);
 const result=history.applyPersonalBoardEdit([replaced],undo,"undo");
 assert.equal(result.conflicts,1);assert.deepEqual(result.items[0],replaced);canonical(result.items[0]);
}
// Direct rendered-preview action guard: old option/card/prompt cannot
// send a new answer to a different durable definition (U2/U3).
assert.equal(legacyStudyActionMatches({...q,quizOptions:["A","B"]},q),false);
assert.equal(legacyStudyActionMatches(f,{...f,text:"New Q"}),false);
assert.equal(legacyStudyActionMatches(c,{...c,checklistDone:[true,false,false]}),false);
assert.equal(legacyStudyActionMatches(q,{...q,x:400,y:100,color:"#fff"}),true);
assert.equal(legacyStudyActionMatches({...q,locked:true},q),false);
// Production live-op codec sends all source/response fields atomically.
const live=load("boardLiveObjectEdits");
for(const [before,after,other] of [[q,{...q,quizOptions:["A","B"],quizCorrect:0},{...q,quizSelected:2,quizRevealed:true}],
 [c,cut,{...c,checklistDone:[true,true,false]}],[f,{...f,text:"New Q",flashcardBack:"New A"},{...f,flashcardMastery:"known",flashcardFlipped:true}]]){
 for(const fn of [live.boardObjectLiveOps,live.boardDraftLiveOps]){
  const ops=JSON.parse(JSON.stringify(fn(before,after)));
  const group=merge.legacyStudyFields(before.kind);
  assert.equal(ops.filter(op=>group.includes(op.path[0])).length,group.length);
  const applied=merge.applyEditorOps(other,ops);
  canonical(applied);
  for(const field of group)assert.deepEqual(applied[field],after[field],before.kind+" "+field);
 }
 const rollback=live.boardModalDraftOps(before,after,before,merge.legacyStudyFields(before.kind),merge.legacyStudyFields(before.kind));
 const restored=merge.applyEditorOps(after,rollback);canonical(restored);
 for(const field of merge.legacyStudyFields(before.kind))assert.deepEqual(restored[field],before[field]);
}
// Execute the exact UI closures that previously accepted stale rendered
// option/card, with only host hooks replaced. Their durable guard must
// reject the bad action and accept an unchanged, authorized action.
const ui=read("src/BoardApp.tsx"),app=read("src/App.tsx");
const part=(start,end)=>{
 const a=ui.indexOf(start),b=ui.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return ui.slice(a,b);
};
const uiCode=part("  const studyDurableItem=","  const studyModalCanSave=")+
 part("  const selectQuizAnswer =","  const openFlashcardEditor =")+
 part("  const flipFlashcard =","  const studyItems =")+
 "return {selectQuizAnswer,toggleQuizReveal,resetQuizAnswer,flipFlashcard};";
const uiJS=ts.transpileModule(uiCode,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const commits=[],notices=[],itemsRef={current:[{...q,quizOptions:["A","B"]}]};let membership=true;
const actions=new Function("canEdit","membershipCanSend","authorityEditor","itemsRef","commit","legacyStudyActionMatches","setNotice",uiJS)(
 true,()=>membership,undefined,itemsRef,items=>commits.push(items),legacyStudyActionMatches,s=>notices.push(s));
actions.selectQuizAnswer(q,2);assert.equal(commits.length,0);assert.ok(notices.length);
actions.selectQuizAnswer(itemsRef.current[0],1);assert.equal(commits[0][0].quizSelected,1);
actions.selectQuizAnswer(itemsRef.current[0],2);assert.equal(commits.length,1,"out-of-range rejected");
itemsRef.current=[f];actions.flipFlashcard({...f,text:"another question"});assert.equal(commits.length,1);
actions.flipFlashcard(f);assert.equal(commits[1][0].flashcardFlipped,true);
membership=false;actions.flipFlashcard(f);assert.equal(commits.length,2,"old membership epoch cannot answer");
// Separate archive and role precedence. Existing table protection still
// runs first; this second fence cannot publish or erase the first archive.
const opening=app.slice(app.indexOf("if(!permissionRecoveryHold&&pending"),app.indexOf("const dirty=!sameAsServer(parsed)"));
assert.ok(opening.indexOf("archiveTableConflictDrafts")<opening.indexOf("archiveStudyConflictDrafts"));
assert.ok(opening.indexOf("archiveStudyConflictDrafts")<opening.indexOf("parsed=mergeBoardDocumentEdits"));
assert.match(opening,/else if\(!archiveStudyConflictDrafts\(key,study.conflicts\)\)\{\s*preserveLocalDraft=true;\s*studyRecoveryDrafts=study.conflicts;\s*parsed=server;/);
const receiver=part("receiveRemote.current = row =>","if(!membershipRecovering||!selfhostMode");
assert.ok(receiver.indexOf("if(membershipWrite.current.reconciling)")<receiver.indexOf("rememberStudyConflicts(study.conflicts)"));
assert.ok(receiver.indexOf("rememberStudyConflicts(study.conflicts)")<receiver.indexOf("const merged=mergeBoardDocumentEdits"));
assert.match(receiver,/pendingRemote.current=row;[\s\S]*?return false;/);
for(const [name,id] of [["Checklist","checklist"],["Quiz","quiz"],["Flashcard","flashcard"]]){
 assert.match(ui,new RegExp("if\\(!original&&!studyModalCanSave\\("+id+"EditorId,patch\\)\\)return;"));
 assert.match(ui,new RegExp("studyConflictPanel\\("+id+"EditorId\\)"));
}
assert.match(ui,/if\(mutation.baseVersion===undefined\|\|ops.some\(op=>!answers.includes/);
assert.match(ui,/const base=useDurableStudyBase\?stored:current\[mutation.itemId\]\?\?stored/);
console.log("Study UI: actual stale quiz/card closure denied, valid action accepted, membership fence, atomic preview rollback, modal/CAS/startup archive precedence PASS.");
console.log("Legacy study: 21 valid real document merges, stale responses, durable identity/parser, author recovery quota/scope, atomic Undo/Redo, rendered action fence PASS.");
