import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const compile=path=>ts.transpileModule(read(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const roles={},policy={};
new Function("exports","require",compile("src/lektrusBoardRolePreview.ts"))(roles,()=>{throw Error("unexpected import")});
new Function("exports","require",compile("src/lektrusBoardObjectAuth.ts"))(policy,id=>id==="./boardModel"?{isInkItem:x=>x.kind==="pen"||x.kind==="marker"}:roles);
const motion={id:"m",kind:"graph",createdBy:"teacher",x:0,y:0,width:400,height:300,text:"title",graphFigureId:"physics-motion",graphPurpose:"coordinates",graphGrid:true,graphSnap:true,graphXMax:10,graphYMin:0,graphYMax:10,graphPoints:[{x:0,y:0}],graphConnectPoints:true,graphShowLabels:false};
const equation={...motion,id:"e",graphFigureId:"chem-formula-free",graphPurpose:"geometry",graphExpression:"CO2 + H2O → H2CO3"};
assert.equal(policy.canOpenStandaloneChemicalEditor(equation,"teacher",false),true);
assert.equal(policy.canOpenStandaloneChemicalEditor(equation,"student",true),false);
assert.equal(policy.canOpenStandaloneChemicalEditor({...equation,createdBy:undefined},"student",true),false);
assert.equal(policy.canOpenStandaloneChemicalEditor({...equation,createdBy:"student"},"student",true),true,"existing own editor entry preserved; actual field permissions unchanged");
assert.equal(policy.canOpenStandaloneChemicalEditor({...equation,graphFigureId:"subject-board-chemistry"},"student",true),true,"worksheet/answer UI unaffected");
assert.equal(policy.canOpenStandaloneChemicalEditor(motion,"student",true),true);
assert.equal(policy.canEditMathDefinition(motion,"student",true),false);
for(const patch of [{text:"unauthorized"},{graphFigureId:"physics-speed"},{graphConnectPoints:false},{graphShowLabels:true}]){
 const draft={...motion,...patch};
 assert.equal(policy.blockedStudentObjectEdits([motion],[draft],"student").length,1);
 assert.equal(policy.acceptedLegacyEditorDraft(motion,draft),false);
}
for(const patch of [{graphXMax:12},{graphGrid:false},{graphSnap:false},{graphPoints:[{x:0,y:0},{x:2,y:4}]}]){
 const draft={...motion,...patch};
 assert.equal(policy.blockedStudentObjectEdits([motion],[draft],"student").length,0);
 assert.equal(policy.acceptedLegacyEditorDraft(draft,draft),true);
 assert.equal(policy.acceptedLegacyEditorDraft(motion,draft),false);
}
const draft={...equation,graphExpression:"2H2 + O2 → 2H2O"};
assert.equal(policy.blockedStudentObjectEdits([equation],[draft],"student").length,1);
assert.equal(policy.acceptedLegacyEditorDraft(equation,draft),false);
assert.equal(policy.acceptedLegacyEditorDraft(draft,draft),true);
assert.equal(policy.acceptedLegacyEditorDraft(undefined,draft),false);
console.log("protected science editor policy and accepted-only relay passed");
