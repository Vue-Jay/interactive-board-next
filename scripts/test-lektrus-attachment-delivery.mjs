import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const source=read("src/boardAttachmentApprovalSync.ts");
const board=read("src/BoardApp.tsx");
const exports={};
let status,receive,fail=true,closed=false;
let snapshot={requests:[],results:[]};
let snapshotError=null,snapshotCalls=0;
const attempted=[],delivered=[];
const transport=Object.assign(()=>{closed=true},{sendEvent:frame=>{
 attempted.push(frame);if(fail)return false;delivered.push(frame);return true;
}});
const mock={isSelfhostBackendEnabled:()=>true,selfhostListAttachmentApprovals:async()=>{snapshotCalls++;if(snapshotError){const e=snapshotError;snapshotError=null;throw e;}return snapshot;},selfhostSubscribeBoard:(_id,_version,onStatus,onEvent)=>{
 status=onStatus;receive=onEvent;return transport;
}};
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
new Function("exports","require",compiled.outputText)(exports,name=>name==="./selfhostApi"?mock:{});
const results=[],requests=[];
const channel=exports.connectAttachmentApprovalChannel("board",{userId:"student",name:"Student"},r=>requests.push(r),r=>results.push(r));
const request={requestId:"req",studentId:"student",studentName:"Student",assetId:"asset",name:"file.png",mime:"image/png",kind:"image",width:100,height:100,sentAt:1};
try{
 for(let i=0;i<50;i++)channel.request(request);
 assert.equal(attempted.length,0);
 status("online");
 assert.equal(attempted.length,1,"Repeated offline request must coalesce");
 fail=false;
 await new Promise(resolve=>setTimeout(resolve,650));
 assert.equal(delivered.length,1,"Failed transport send must be retried");
 assert.equal(delivered[0].request_id,"req");
 status("offline");
 channel.result({requestId:"req",studentId:"student",approved:true,name:"file.png"});
 status("online");
 await new Promise(resolve=>setTimeout(resolve,200));
 assert.equal(delivered.length,2);
 receive({type:"attachment_result",request_id:"req",target_user_id:"other",approved:true,attachment_name:"file.png"});
 assert.equal(results.length,0);
 receive({type:"attachment_result",request_id:"req",target_user_id:"student",approved:true,attachment_name:"file.png"});
 assert.equal(results.length,1);
 // Recovered decisions precede old requests; teacher-facing durable results
 // are processed while unrelated legacy targeted events remain ignored.
 snapshot={requests:[{type:"attachment_request",request_id:"old",user_id:"student",asset_id:"asset",durable:true}],
           results:[{type:"attachment_result",request_id:"old",target_user_id:"other",approved:false,attachment_name:"old.png",durable:true}]};
 status("offline");status("online");
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(results.length,2);
 assert.equal(results[1].durable,true);
 assert.equal(results[1].requestId,"old");
 assert.equal(requests.length,0,"Old pending snapshot must not reopen a resolved request");
 // The socket stays online and the original uploader is no longer present.
 // A transient HTTP failure must not strand its persisted request.
 snapshot={requests:[{type:"attachment_request",request_id:"recover-me",user_id:"student",asset_id:"asset",durable:true}],results:[]};
 snapshotError=Object.assign(new Error("temporary failure"),{status:503});
 const callsBefore=snapshotCalls;
 status("offline");status("online");
 await new Promise(resolve=>setTimeout(resolve,650));
 assert.equal(snapshotCalls,callsBefore+2,"Ledger read must retry without a socket reconnect");
 assert.equal(requests.at(-1)?.requestId,"recover-me");
 snapshotError=Object.assign(new Error("temporary failure"),{status:503});
 status("offline");status("online");
 await new Promise(resolve=>setTimeout(resolve,0));
 status("offline");
 const offlineCalls=snapshotCalls;
 await new Promise(resolve=>setTimeout(resolve,650));
 assert.equal(snapshotCalls,offlineCalls,"Offline must cancel scheduled ledger retries");
 snapshotError=Object.assign(new Error("legacy endpoint"),{status:404});
 status("online");
 const legacyCalls=snapshotCalls;
 await new Promise(resolve=>setTimeout(resolve,650));
 assert.equal(snapshotCalls,legacyCalls,"Legacy endpoint must not be polled");
}finally{channel.close()}
assert.equal(closed,true);
assert.match(board,/id:"approved-media-"\+request.requestId/);
assert.match(board,/confirmAttachmentDecisions\(data\)/);
assert.match(board,/if\(acknowledgedBoardData.current\)confirmAttachmentDecisions\(acknowledgedBoardData.current\)/);
assert.match(board,/replayPending\(true\)/);
assert.match(board,/selfhostDecideAttachment\(boardSummary.id,request.requestId,approved,position\)/);
assert.match(board,/if\(response.inserted_item\)/);
assert.match(board,/localStorage\.setItem\(attachmentPendingKey/);
console.log("Attachment delivery: coalesced offline retries, failed transport recovery, target isolation and durable approval wiring.");

await import("./test-legacy-retained-recovery.mjs");

// A dashboard restore happens before a BoardApp has registered its asset
// mode. Exercise both entry points with the real store and fake API/IDB.
{
 const modules={},events=[];
 let denied=false,conflict=false,quota=false,saved;
 function load(name,source=read("src/"+name+".ts")){
  const result={};
  const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  new Function("exports","require","localStorage",code)(result,path=>modules[path],{
   setItem(){throw Error("selfhost import saved only a browser draft")}
  });
  return modules["./"+name]=result;
 }
 modules["./backend"]={isRemoteBackendEnabled:()=>false};
 modules["./boardModel"]={parseDocument:JSON.parse,STORAGE_KEY:"lesson-board.document.v1"};
 modules["./lektrusLocalTestMode"]={LEKTRUS_LOCAL_TEST_MODE:false};
 modules["./authStore"]={};
 modules["./selfhostApi"]={
  isSelfhostBackendEnabled:()=>true,
  selfhostCreateBoard:async()=>{throw Error("Restore must use the backup-board endpoint")},
  selfhostCreateBackupBoard:async title=>{
   events.push("create");assert.equal(title,"Copy");
   if(quota)throw Error("board quota reached");
   return {id:"copy",title,owner_id:"teacher"};
  },
  selfhostUploadAsset:async(board,id,blob)=>{
   assert.equal(board,"copy");assert.notEqual(id,"old");
   events.push("upload");
   if(denied)throw Error("upload denied");
   assert.equal(blob.type,"image/webp");
   assert.equal(await blob.text(),"original bytes");
   saved=id;
  },
  selfhostSaveDocument:async(board,version,data)=>{
   assert.equal(board,"copy");assert.equal(version,0);
   events.push("document");
   if(conflict)throw Error("concurrent write");
   assert.deepEqual(data.items.map(i=>[i.assetId,i.mime]),Array(2).fill([saved,"image/webp"]));
  }
 };
 load("assetStore",read("src/assetStore.ts").replace(/let databasePromise[\s\S]*?const synchronized/,
  "const putLocalAsset=async()=>{};const synchronized"));
 load("backupStore");
 load("boardStore");
 const {importAsNewBoard}=load("dashboardImport"),{importWorkspace}=load("workspaceBackup");
 const asset={id:"old",data:"data:image/webp;base64,"+Buffer.from("original bytes").toString("base64")};
 const data={title:"Copy",items:["one","two"].map(id=>({kind:"image",id,assetId:"old",mime:"image/jpeg"}))};
 const preview={title:data.title,data,bundledAssets:[asset]};
 await assert.rejects(importAsNewBoard({},{...preview,bundledAssets:[]}),/отсутствует вложение/);
 assert.deepEqual(events,[]);
 quota=true;
 await assert.rejects(importAsNewBoard({},preview),/board quota reached/);
 assert.deepEqual(events.splice(0),["create"],"A rejected backup-board creation must not start upload or document save");
 quota=false;
 await importAsNewBoard({},preview);
 assert.deepEqual(events.splice(0),["create","upload","document"]);
 assert.equal(data.items[0].assetId,"old");
 const workspace={boards:[{title:data.title,document:data,assets:[asset]}]};
 const result=await importWorkspace({},workspace);
 assert.deepEqual(result.failed,[]);assert.equal(result.created.length,1);
 assert.deepEqual(events.splice(0),["create","upload","document"]);
 denied=true;
 await assert.rejects(importAsNewBoard({},preview),/upload denied/);
 assert.deepEqual(events.splice(0),["create","upload"]);
 denied=false;conflict=true;
 const failed=await importWorkspace({},workspace);
 assert.equal(failed.created.length,0);assert.match(failed.failed[0],/concurrent write/);
 assert.deepEqual(events,["create","upload","document"]);
 console.log("Dashboard and workspace restore: selfhost upload before CAS, shared IDs, missing files and write failures checked.");
}

{
 const previousDocument=globalThis.document;
 globalThis.document=Object.assign(new EventTarget(),{hidden:false});
 const settled=()=>new Promise(resolve=>setTimeout(resolve,0));
 const delivered=[],recentlyResolved=[];
 const event={type:"attachment_request",request_id:"native-req",user_id:"student",name:"Ученик",
   asset_id:"native-asset",attachment_name:"file.png",mime:"image/png",kind:"image",width:100,height:100,sent_at:1};
 snapshot={requests:[event],results:[]};
 const native=exports.connectNativeAttachmentApprovalChannel("native",r=>delivered.push(r),r=>recentlyResolved.push(r),error=>{throw error;});
 try {
  await settled();
  assert.equal(delivered.length,1);
  native.result({});await settled();
  native.result({});await settled();
  assert.equal(delivered.length,1,"an unresolved native request is delivered only once per mounted channel");
  const result={type:"attachment_result",request_id:event.request_id,target_user_id:event.user_id,
   attachment_name:event.attachment_name,approved:true};
  snapshot={requests:[event,{...event,request_id:"another-req",asset_id:"another-asset"}],results:[result]};
  native.result({});await settled();
  assert.deepEqual(delivered.map(r=>r.requestId),["native-req","another-req"]);
  assert.deepEqual(recentlyResolved.map(r=>r.requestId),["native-req"]);
  native.result({});await settled();
  assert.equal(recentlyResolved.length,1);
  assert.equal(delivered.length,2);
  let resolveStale,staleSignal;
  const previousList=mock.selfhostListAttachmentApprovals;
  mock.selfhostListAttachmentApprovals=(_id,signal)=>{
    staleSignal=signal;
    return new Promise(resolve=>{resolveStale=resolve});
  };
  native.result({});
  await settled();
  assert.ok(resolveStale);
  document.hidden=true; document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(staleSignal.aborted,true);
  mock.selfhostListAttachmentApprovals=previousList;
  snapshot={requests:[{...event,request_id:"fresh-visible",asset_id:"fresh-file"}],results:[]};
  const callsAtHide=snapshotCalls;
  native.result({});await settled();
  assert.equal(snapshotCalls,callsAtHide,"no optional GET while hidden");
  document.hidden=false; document.dispatchEvent(new Event("visibilitychange"));
  await settled();
  assert.equal(delivered.at(-1)?.requestId,"fresh-visible","fresh foreground read does not wait for the stale request");
  resolveStale({requests:[{...event,request_id:"stale-hidden",asset_id:"stale-file"}],results:[]});
  await settled();
  assert.equal(delivered.some(r=>r.requestId==="stale-hidden"),false,"discard even a late fulfilled aborted request");
 } finally {
  native.close();
  if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
 }
 console.log("Native attachment ledger: no duplicate notice on polls, new and decided requests still arrive");
}
