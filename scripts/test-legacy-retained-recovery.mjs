import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const exports={};
const board="00000000-0000-4000-8000-000000000001",account="00000000-0000-4000-8000-000000000002";
const other="00000000-0000-4000-8000-000000000003";
const base="doc.board."+board+".account."+account;
const pending="lektrus.attachment.pending."+board+"."+account;
const decisions="lektrus.attachment.decisions."+board+"."+account;
const src=readFileSync(new URL("../src/legacyRetainedRecovery.ts",import.meta.url),"utf8");
const out=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
new Function("exports","require",out)(exports,name=>{
  if(name==="./boardDraftStorage")return {accountBoardStorageKey:(key,id)=>key+".account."+id};
  if(name==="./boardStore")return {boardStorageKey:id=>"doc.board."+id};
  throw Error(name);
});
const inspect=exports.inspectLegacyRetainedRecovery;
const indexed=new Map([[base,'{"__lektrusDraft":{"version":4}}'],[base+".rollback.7."+other,"NEW"],[base.replace(account,other),"FOREIGN"]]);
const local=new Map([[base,"{damaged"],[pending,'[{"requestId":"old"}]'],[decisions,'[["old",{"approved":false}]]'],[pending.replace(account,other),"FOREIGN"]]);
const calls=[];
const readers={indexed:key=>{calls.push(["indexed",key]);return indexed.get(key)??null},
  local:key=>{calls.push(["local",key]);return local.get(key)??null}};
const before=[...indexed,...local];
const report=await inspect(board,account,readers);
assert.deepEqual(report,{format:"lektrus-legacy-retained-recovery-v1",board,account,records:{
  indexedWorkingCopy:{status:"present",raw:indexed.get(base)},localWorkingCopy:{status:"present",raw:local.get(base)},
  attachmentPending:{status:"present",raw:local.get(pending)},attachmentDecisions:{status:"present",raw:local.get(decisions)}}});
assert.deepEqual(calls,[["indexed",base],["local",base],["local",pending],["local",decisions]]);
assert.deepEqual([...indexed,...local],before);
assert.ok(!JSON.stringify(report).includes("FOREIGN")&&!JSON.stringify(report).includes("NEW"));
const partial=await inspect(board,account,{indexed:()=>Promise.reject(Error("private failure")),
  local:key=>key===pending?"":key===decisions?(()=>{throw Error("blocked")})():null});
assert.deepEqual(partial.records,{indexedWorkingCopy:{status:"unavailable"},localWorkingCopy:{status:"missing"},
  attachmentPending:{status:"present",raw:""},attachmentDecisions:{status:"unavailable"}});
const missing=await inspect(board,account,{indexed:()=>null,local:()=>null});
assert.ok(Object.values(missing.records).every(v=>v.status==="missing"));
let invalidReads=0;
await assert.rejects(inspect(board+".rollback",account,{indexed:()=>{invalidReads++;return null},local:()=>{invalidReads++;return null}}),/invalid_scope/);
await assert.rejects(inspect(board,account+".other",readers),/invalid_scope/);
assert.equal(invalidReads,0);
console.log("Legacy retained recovery: exact four scoped reads, divergent and malformed copies, partial/empty states, no writes or foreign scope PASS");
