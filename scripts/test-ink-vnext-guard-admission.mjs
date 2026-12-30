import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../tests/fixtures/archive-vnext/inkVNextGuardAdmission.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
const {hasLockedInkTarget}=exports;
const locked=id=>id==="locked";
const cases=[
  [[{type:"begin",stroke_id:"locked"}],true],
  [[{type:"append",stroke_id:"free",points:[[1,2]]},{type:"finish",stroke_id:"locked"}],true],
  [[{type:"translate",stroke_id:"free"},{type:"translate",stroke_id:"locked"}],true],
  [[{type:"cut_sweep",stroke_id:"free",children:["locked"]}],true],
  [[{type:"split",stroke_id:"free",fragments:[{id:"locked",start:0,end:1}]}],true],
  [[{type:"undo_cut_tree",stroke_id:"free",descendants:["locked"]}],true],
  [[{type:"begin",stroke_id:"free",op_id:"locked",points:[[0,0]]}],false],
  [[{type:"cut_sweep",stroke_id:"free",children:["free2"]}],false],
  [[{type:"split",stroke_id:"free",fragments:[{id:"free2",start:0,end:1}]}],false],
  [[],false],
];
for(const [operations,expected] of cases){
  const before=JSON.stringify(operations);
  assert.equal(hasLockedInkTarget(operations,locked),expected);
  assert.equal(JSON.stringify(operations),before,"immutable durable intent");
  assert.equal(hasLockedInkTarget(operations,()=>false),false,"unlock permits same IDs");
}
console.log(`Guard admission: ${cases.length} target/fragment/lineage cases passed`);
