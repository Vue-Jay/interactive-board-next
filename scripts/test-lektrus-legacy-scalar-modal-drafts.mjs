import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=name=>readFileSync(new URL("../src/"+name,import.meta.url),"utf8");
const modules=Object.create(null);
const compile=body=>ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
function load(name){const result=compile(read(name+".ts"));assert.equal(result.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,name);const ex={};modules["./"+name]=ex;new Function("exports","require",result.outputText)(ex,k=>modules[k]??{});return ex;}
load("imageCropGeometry");
const {mergeEditedValue,applyEditorOps}=load("lektrusLiveEditorMerge"),model=load("boardModel"),history=load("lektrusPersonalBoardHistory"),docMerge=load("lektrusBoardThreeWayMerge"),live=load("boardLiveObjectEdits"),helpers=load("lektrusScalarModalDraft");
const doc=items=>({version:1,title:"scalar QA",view:{x:0,y:0,zoom:1},items});
const canonical=item=>model.parseDocument(JSON.stringify(doc([item]))).items[0];
const base=kind=>canonical({id:"i",kind,x:30,y:30,width:320,height:200,text:kind==="formula"?"x+y":"frame title"});
const merge=(base,mine,peer)=>docMerge.mergeBoardDocumentEdits(doc([base]),doc([mine]),doc([peer])).items[0];
const app=read("BoardApp.tsx"),ast=ts.createSourceFile("BoardApp.tsx",app,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
assert.equal(ast.parseDiagnostics.length,0);
function part(a,b){const s=app.indexOf(a),e=app.indexOf(b,s+a.length);assert.ok(s>=0&&e>s);return app.slice(s,e);}
const body=part("  const mergeModalPatch=","  const remoteLiveCleanup=")+part("  const failScalarModal=","  const insertFormulaSnippet =")+part("  const saveFrameNotes =","  const toggleSelectedCommentResolved =")+"\nreturn {saveFrameNotes,saveFormulaEditor,closeFormulaEditor};";
function wire({original,latest,notes="",formulaText=original.text,style={},allow=true,blocked=false,resume=false,pending,decline=false,baseOverride}){
 const values={itemsRef:{current:latest?[latest]:[]},formulaEditorId:original.id,formulaDraft:{...helpers.formulaModalDraft(original),text:formulaText,...style},frameNotesEditorId:original.id,frameNotesDraft:notes,modalEditorBase:{current:baseOverride??original},pendingMathItem:pending??null,authorityEditor:undefined,canEdit:allow,membershipCanSend:()=>!blocked,boardResumePendingRef:{current:resume},canEditFrame:allow,structurallyLockedForStudent:()=>false,mergeEditedValue,...helpers,formulaHistory:[],setFormulaHistory:()=>{},demoMode:true};
 const messages=[],closes=[],proposals=[],errors=[];
 Object.assign(values,{setNotice:x=>messages.push(x),setScalarModalError:x=>errors.push(x),setFormulaEditorId:x=>closes.push(["formula",x]),setFormulaDraft:x=>closes.push(["formulaDraft",x]),setPendingMathItem:()=>{},setFrameNotesEditorId:x=>closes.push(["notes",x]),setFrameNotesDraft:x=>closes.push(["notesDraft",x]),commit:next=>{proposals.push(next);if(!decline)values.itemsRef.current=next;}});
 const api=new Function(...Object.keys(values),compile(body).outputText)(...Object.values(values));
 return {api,messages,closes,proposals,errors,values};
}
const n=base("frame"),f=base("formula");assert.equal(n.notes,undefined);assert.equal(f.fontSize,undefined);assert.equal(f.color,undefined);
for(const original of [n,{...n,notes:""}]){
 const latest={...original,notes:"Peer note",x:70};
 const w=wire({original,latest});w.api.saveFrameNotes();
 assert.equal(w.proposals.length,0);assert.equal(w.values.itemsRef.current[0],latest);assert.equal(w.closes[0][1],null);assert.equal(w.messages.length,0);
}
console.log("N1 untouched absent/empty notes: no write, no false cleared notice.");
let w=wire({original:n,latest:{...n,notes:"Peer note",x:70},notes:"Local note"});w.api.saveFrameNotes();
assert.equal(w.proposals[0][0].notes,"Local note");assert.equal(w.proposals[0][0].x,70);
// True same-field LWW is intentionally unchanged.
assert.equal(merge(n,{...n,notes:"Local note"},{...n,notes:"Peer note"}).notes,"Local note");
console.log("Existing same-field LWW retained; peer geometry remains.");
const styled={...f,fontSize:42,color:"#ff0000",y:99};
for(const close of ["saveFormulaEditor","closeFormulaEditor"]){
 w=wire({original:f,latest:styled});w.api[close]();assert.equal(w.proposals.length,0);assert.equal(w.closes[0][1],null);assert.equal(w.values.itemsRef.current[0],styled);assert.equal(w.messages.length,0);
 w=wire({original:f,latest:styled,formulaText:"x^2+y"});w.api[close]();assert.equal(w.proposals[0][0].fontSize,42);assert.equal(w.proposals[0][0].color,"#ff0000");assert.equal(w.proposals[0][0].text,"x^2+y");assert.equal(w.proposals[0][0].y,99);canonical(w.proposals[0][0]);
}
console.log("N3 explicit/implicit legacy formula saves: absent style defaults are not edits, local text and peer styling preserved.");
assert.deepEqual(helpers.formulaModalPatch({...f,fontSize:100},helpers.formulaModalDraft({...f,fontSize:100})),{});
assert.deepEqual(helpers.formulaModalPatch({...f,fontSize:28.2},helpers.formulaModalDraft({...f,fontSize:28.2})),{});
assert.deepEqual(helpers.formulaModalPatch(f,{...helpers.formulaModalDraft(f),fontSize:40}),{fontSize:40});
w=wire({original:f,latest:{...f,text:"Peer expression"},style:{fontSize:40}});w.api.saveFormulaEditor();assert.equal(w.proposals[0][0].fontSize,40);assert.equal(w.proposals[0][0].text,"Peer expression");
console.log("Normalized style values not spuriously written, explicit style-only patch preserved.");
for(const original of [f,n])for(const options of [
 {latest:undefined},{latest:{...original,locked:true}},{latest:{...original,kind:"shape"}},
 {latest:original,allow:false},{latest:original,blocked:true},{latest:original,resume:true},{latest:original,decline:true}
]){
 w=wire({original,...options,notes:"Local notes",formulaText:"Local formula"});
 const method=original.kind==="formula"?"saveFormulaEditor":"saveFrameNotes";w.api[method]();
 assert.equal(w.closes.length,0);assert.ok(w.errors.at(-1)?.message.includes("Черновик оставлен открытым"));
 assert.ok(!w.messages.some(x=>x.includes("приняты локально")));
 assert.equal(w.values.itemsRef.current[0],options.latest);
 if(!options.decline)assert.equal(w.proposals.length,0);
}
for(const latest of [undefined,{...f,locked:true}]){
 w=wire({original:f,latest,formulaText:"Local formula"});assert.equal(w.api.closeFormulaEditor(),false);assert.equal(w.closes.length,0);assert.equal(w.api.closeFormulaEditor(false),true);assert.equal(w.closes[0][1],null);
}
console.log("N2 denied/delete/lock/resume/mismatched target and failed commit: no false success, local draft stays open, explicit cancel works.");
w=wire({original:f,latest:undefined,pending:f,formulaText:"Staged equation"});w.api.saveFormulaEditor();assert.equal(w.proposals[0][0].text,"Staged equation");assert.equal(w.proposals[0][0].fontSize,28);assert.equal(w.closes[0][1],null);canonical(w.proposals[0][0]);
w=wire({original:f,latest:undefined,pending:f,formulaText:"Staged equation"});assert.equal(w.api.closeFormulaEditor(),true);assert.equal(w.proposals.length,0);
console.log("Explicit staged new formula still inserts; ordinary close of unsaved staged creation stays cancel.");
// Actual preview diff function plus exact filtered patch/field selection; a
// lost reset/rollback may reassert formerly touched fields but not unrelated styles.
const local={...helpers.formulaModalDraft(f),text:"x^2+y"};
let patch=helpers.formulaModalPatch(f,local),next=mergeEditedValue(f,{...f,...patch},styled);
let fields=Object.keys(patch),ops=live.boardModalDraftOps(styled,undefined,next,fields,[]);
assert.deepEqual(ops,[{path:["text"],kind:"set",value:"x^2+y"}]);
let rendered=applyEditorOps(styled,ops);assert.equal(rendered.color,"#ff0000");assert.equal(rendered.fontSize,42);
const touched=ops.map(op=>String(op.path[0]));
const prior=next;patch=helpers.formulaModalPatch(f,helpers.formulaModalDraft(f));
const latest={...styled,text:"Peer expression",color:"#cc9900"};next=mergeEditedValue(f,{...f,...patch},latest);fields=[...new Set([...Object.keys(patch),...touched])];
ops=live.boardModalDraftOps(latest,prior,next,fields,touched);assert.deepEqual(ops,[{path:["text"],kind:"set",value:"Peer expression"}]);
assert.match(app,/patch=authorityEditor\?normalizedFormulaDraft\(formulaDraft\):origin\?\.id===id&&origin.kind==="formula"\?formulaModalPatch\(origin,formulaDraft\):null/);
assert.match(app,/const fields=!authorityEditor&&latest.kind==="formula"\?[\s\S]*?Object.keys\(patch\),\.\.\.lastModalLiveTouched.current/);
assert.match(app,/if\(!authorityEditor&&formulaEditorId&&!closeFormulaEditor\(\)\)return/);
console.log("Actual preview and rollback only touch intentional fields; guarded presentation/auto-close wiring.");
const text={...base("text"),text:"origin"},peerText={...text,text:"peer"},mine={...text,text:"local"};
assert.equal(merge(text,mine,peerText).text,"local");let session=history.updateTextEdit(history.beginTextEdit(text.id,text.text),mine.text);session=history.rebaseTextEdit(session,text.text,peerText.text,mine.text);assert.equal(session.before,"peer");
assert.equal(history.applyPersonalBoardEdit([mine],history.personalBoardEdit([{...mine,text:session.before}],[mine]),"undo").items[0].text,"peer");
console.log("Existing inline text LWW and personal Undo invariant unchanged.");
