import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import ts from "typescript";
const source=readFileSync(new URL("../src/BoardApp.tsx",import.meta.url),"utf8");
const part=(start,end)=>{
 const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
 assert.ok(a>=0&&b>a);return source.slice(a,b);
};
const code=part("  const membershipCanSend=","  const canEdit=")+
 part("  const pasteFormulaSource =","  const copyFormulaSource =")+
 "exports={pasteFormulaSource};";
const compiled=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function harness(canEdit=true){
 let reads=0,resolve,updates=0;
 const origin={id:"formula"},input={tag:"textarea"},initial={text:"original",fontSize:24,color:"#202020"};
 const gate={current:{epoch:0,blocked:false}},notices=[];
 let draft={...initial};
 const g={exports:{},membershipWrite:gate,membershipRenderEpoch:0,canEdit,formulaDraft:initial,formulaEditorId:origin.id,
  modalEditorBase:{current:origin},formulaInput:{current:input},boardMounted:{current:true},
  navigator:{clipboard:{readText(){reads++;return new Promise(r=>resolve=r)},writeText(){throw Error("must not change clipboard")}}},
  setNotice:msg=>notices.push(msg),setFormulaDraft:update=>{assert.equal(typeof update,"function");updates++;draft=update(draft)}};
 vm.runInNewContext(compiled,g);
 return {g,gate,notices,paste:()=>g.exports.pasteFormulaSource(),
  reply:value=>{assert.ok(resolve);resolve(value)},change:patch=>{draft={...draft,...patch}},
  draft:()=>draft,reads:()=>reads,updates:()=>updates};
}
{
 const h=harness(),p=h.paste();h.change({fontSize:32,color:"#404040"});
 h.reply("x^2 + y^2");await p;
 assert.equal(h.reads(),1);assert.equal(h.updates(),1);
 assert.deepEqual({...h.draft()},{text:"x^2 + y^2",fontSize:32,color:"#404040"});
 console.log("Ordinary formula paste retains current draft formatting PASS");
}
for(const change of [
 h=>{h.gate.current.epoch++;h.gate.current.blocked=true;h.gate.current.epoch++;h.gate.current.blocked=false;},
 h=>{h.g.modalEditorBase.current={id:"other-formula"};},
 h=>{h.g.formulaInput.current={tag:"reopened-textarea"};}
]){
 const h=harness(),p=h.paste();change(h);h.change({text:"new draft"});h.reply("stale clipboard result");await p;
 assert.equal(h.updates(),0);assert.equal(h.draft().text,"new draft");
 assert.ok(h.notices.some(msg=>msg.includes("Буфер обмена не изменён")&&msg.includes("повторите вставку")));
}
console.log("Late old epoch, different modal base and reopened same object: no stale update, clear retry notice PASS");
{
 const h=harness(false);await h.paste();assert.equal(h.reads(),0);assert.equal(h.updates(),0);
 assert.ok(h.notices.some(msg=>msg.includes("повторите вставку")));
}
{
 const h=harness(),p=h.paste();h.g.boardMounted.current=false;h.reply("after unmount");await p;
 assert.equal(h.updates(),0);
}
{
 const h=harness(),p=h.paste();h.reply("  ");await p;
 assert.equal(h.updates(),0);assert.ok(h.notices.includes("Буфер обмена пуст"));
}
console.log("Read-only, unmounted and empty clipboard preserve the existing formula PASS");
