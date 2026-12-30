import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import vm from "node:vm";
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../tests/fixtures/archive-vnext/inkVNextRetryBudget.ts",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
const {createInkRejectionBudget,isRetryableInkRejection,MAX_AUTOMATIC_REJECTION_RETRIES}=exports;
assert.equal(MAX_AUTOMATIC_REJECTION_RETRIES,5);
assert.equal(isRetryableInkRejection("room_busy"),true);
assert.equal(isRetryableInkRejection("checkpoint_required"),true);
for(const reason of ["forbidden","protected_object","missing_or_stale_stroke","operation_id_conflict","disconnected"])
  assert.equal(isRetryableInkRejection(reason),false);
const budget=createInkRejectionBudget();
const delays=[500,1000,2000,4000,8000];
for(let i=0;i<delays.length;i++){
  const result=budget.reject(i%2?"room_busy":"checkpoint_required");
  assert.equal(result.delayMs,delays[i]);assert.equal(result.blockedReason,null);
  assert.equal(budget.count(),i+1);
}
assert.equal(budget.reject("room_busy").blockedReason,"retry_exhausted_room_busy");
assert.equal(budget.reject("checkpoint_required").blockedReason,"retry_exhausted_checkpoint_required");
assert.equal(budget.count(),6);
budget.progress();assert.equal(budget.count(),0);
assert.equal(budget.reject("checkpoint_required").delayMs,500);
budget.progress();assert.equal(budget.reject("room_busy").delayMs,500);
console.log("Ink vNext rejection budget: mixed reasons, capped retry, progress reset passed");
