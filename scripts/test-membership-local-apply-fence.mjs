import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import ts from "typescript";
const filename=process.env.QA_BOARD_SOURCE??new URL("../src/BoardApp.tsx",import.meta.url);
const source=readFileSync(filename,"utf8");
const part=(start,end)=>{
 const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
 assert.ok(a>=0&&b>a);return source.slice(a,b);
};
const code=part("  const membershipCanSend=","  const canEdit=")+
 part("  const applyDocument =","  const nativeImport=")+
 part("  const importBoard =","  const commit =")+
 part("  const restoreHistoryVersion=","  const exportBoard =")+
 "exports={applyDocument,importBoard,restoreHistoryVersion,membershipCanSend};";
const compiled=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const doc={version:1,title:"Explicit import",view:{x:0,y:0,zoom:1},items:[{id:"old-import-item"}]};
const noop=()=>{};
function harness(epoch=0){
 const calls={display:0,flush:0,notices:[],errors:[]};
 const gate={current:{epoch,blocked:false}},g={exports:{},membershipWrite:gate,membershipRenderEpoch:epoch,
  canEdit:true,authorityEditor:undefined,isStudent:false,isBoardOwner:false,canChangeBoardMetadata:true,
  title:"Current",lectrisBoardOrganization:{subject:""},end:noop,saveTimer:{current:null},textEditSession:{current:null},
  setEditing:noop,setSelected:noop,setSpace:noop,setTitle:noop,setBoardBackground:noop,normalizeBoardBackground:x=>x,
  setBackgroundIsShared:noop,setLectrisBoardOrganization:noop,normalizeLektrusSubject:x=>x,setView:noop,
  expandDocumentInk:x=>x.items,display:()=>{calls.display++},history:{current:[]},index:{current:0},personalHistory:{current:{}},
  snapshot:{current:null},setSaveBlocked:noop,flushSave:()=>{calls.flush++},setNotice:x=>calls.notices.push(x),
  importBusy:false,demoMode:false,nativeImport:false,setImportBusy:noop,boardMounted:{current:true},parseDocument:JSON.parse,
  window:{confirm:()=>true},currentDocument:()=>doc,saveBlocked:false,localStorage:{getItem:()=>null,setItem:noop},
  storageKey:"qa",setPrevious:noop,documentSyncEnabled:true,withStoredAttachments:x=>x,
  ensureBoardAssets:async()=>{},boardSummary:{id:"board"},setHistoryBusy:noop,setHistoryError:x=>calls.errors.push(x),
  setHistoryOpen:noop,getBoardHistoryVersion:async()=>doc,clearTimeout,Map,JSON,Error};
 vm.runInNewContext(compiled,g);
 return {api:g.exports,g,calls,gate};
}
const file={size:30,text:async()=>JSON.stringify(doc)};
function regrant(h){h.gate.current.epoch++;h.gate.current.blocked=true;h.gate.current.epoch++;h.gate.current.blocked=false}
{
 const h=harness();await h.api.importBoard(file);
 assert.equal(h.calls.display,1);assert.equal(h.calls.flush,1);
 assert.equal(h.g.snapshot.current.title,doc.title);
 await h.api.restoreHistoryVersion({version:2});
 assert.equal(h.calls.display,2);assert.equal(h.calls.flush,2);
 console.log("Fresh explicit import/history: ordinary local apply and autosave PASS");
}
{
 const h=harness();let release;
 h.g.ensureBoardAssets=()=>new Promise(r=>release=r);
 const pending=h.api.importBoard(file);
 while(!release)await Promise.resolve();
 regrant(h);release();await pending;
 assert.equal(h.calls.display,0);assert.equal(h.calls.flush,0);assert.equal(h.g.snapshot.current,null);
 assert.ok(h.calls.notices.some(s=>s.includes("Исходный файл не изменён")));
 assert.equal(h.api.applyDocument(doc),false,"old local apply cannot replay");
 assert.equal(h.api.applyDocument(doc,true),true,"authoritative apply is not fenced");
 assert.equal(h.calls.display,1);assert.equal(h.calls.flush,0);
 console.log("Old asset-await import after regrant: no model mutation/autosave; authoritative apply unaffected PASS");
}
{
 const h=harness();let release;
 h.g.getBoardHistoryVersion=()=>new Promise(r=>release=r);
 const pending=h.api.restoreHistoryVersion({version:8});
 regrant(h);release(doc);await pending;
 assert.equal(h.calls.display,0);assert.equal(h.calls.flush,0);
 assert.ok(h.calls.errors.some(s=>s.includes("Версия осталась в истории")));
 console.log("Old history response after regrant: no local mutation; history remains explicitly available PASS");
}
{
 const h=harness();let release;
 const pending=h.api.importBoard({size:30,text:()=>new Promise(r=>release=r)});
 regrant(h);release(JSON.stringify(doc));await pending;
 assert.equal(h.calls.flush,0);assert.equal(h.calls.display,0);
 assert.ok(h.calls.notices.some(s=>s.includes("Исходный файл не изменён")));
 console.log("Old file-read response after regrant: explicit repeat required PASS");
}
