import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const compile=path=>ts.transpileModule(read(path),{compilerOptions:{
 target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS
}}).outputText;
const roles={};
new Function("exports","require",compile("src/lektrusBoardRolePreview.ts"))(
 roles,()=>{throw Error("Unexpected runtime import in board roles")});
const policy={};
new Function("exports","require",compile("src/lektrusBoardObjectAuth.ts"))(
 policy,id=>{
  if(id==="./boardModel")
   return {isInkItem:item=>item.kind==="pen"||item.kind==="marker"};
  assert.equal(id,"./lektrusBoardRolePreview");
  return roles;
 });
const teacher={id:"teacher",createdBy:"teacher-A",kind:"shape",x:0,y:0,width:110,height:30,text:"test"};
// A disabled UI affordance must not broaden or reduce server-authorized edits.
const teacherFraction={...teacher,kind:"fraction",fractionMode:"circle",fractionNumerator:3,fractionDenominator:8};
const ownFraction={...teacherFraction,createdBy:"student-A"};
const teacherFunction={...teacher,kind:"graph",graphPurpose:"function",graphExpression:"x^2"};
for(const foreign of [teacherFraction,{...teacherFraction,createdBy:undefined},teacherFunction]){
 assert.equal(policy.canEditMathDefinition(foreign,"student-A",true),false);
 assert.equal(policy.canEditMathDefinition(foreign,"teacher-A",false),true);
 assert.equal(policy.canEditMathDefinition(foreign,"student-A",true,true),true);
}
assert.equal(policy.canEditMathDefinition(ownFraction,"student-A",true),true);
assert.equal(policy.canEditMathDefinition({...ownFraction,locked:true},"student-A",true),false);
assert.equal(policy.canEditMathDefinition({...teacherFunction,createdBy:"student-A"},"student-A",true),false);
assert.equal(policy.blockedStudentObjectEdits([teacherFraction],[{...teacherFraction,fractionMode:"bar"}],"student-A").length,1);
assert.equal(policy.blockedStudentObjectEdits([teacherFunction],[{...teacherFunction,graphExpression:"2*x"}],"student-A").length,1);
assert.equal(policy.blockedStudentObjectEdits([teacherFunction],[{...teacherFunction,graphXMax:20}],"student-A").length,0);
assert.equal(policy.blockedStudentObjectEdits([teacherFraction],[{...teacherFraction,x:20}],"student-A").length,0);
assert.equal(policy.blockedStudentObjectEdits([ownFraction],[{...ownFraction,fractionNumerator:5}],"student-A").length,0);
console.log("math-definition permissions consistent with existing student guard");
