import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Buffer} from "node:buffer";
import vm from "node:vm";
import ts from "typescript";

const read=(path)=>readFileSync(new URL("../src/"+path,import.meta.url),"utf8");
const app=read("BoardApp.tsx"),preview=read("boardPreview.ts"),sync=read("boardSync.ts");
const inkOverlay=read("RemoteInkOverlay.tsx");

assert.doesNotMatch(app,/<RemoteInkOverlay|remoteInkStore|pendingPeerErasures/,"No separate temporary ink overlay in production board");
assert.match(app,/const displayInkItems=visibleItems;/,"Render only local and server-confirmed document items");
assert.match(app,/projectCommittedBoardItems\(committedProjection,items,localInkDeletes\.current\)/);
assert.match(app,/event:"revision_presented",version:committedProjection\.version/);
assert.match(app,/const peerCursor=row\.ink_cursors\?\.some\(cursor=>cursor\.user_id!==authUser\.id\)\?\?false;/);
assert.match(app,/const urgent=peerCursor\|\|\(row\.updated_by!==authUser\.id&&row\.version>\(remoteVersion\.current\?\?-1\)&&\s*\(!!gesture\.current\|\|!!eraserSession\.current\)\);/,
 "Incoming foreign committed geometry has urgent priority; local echoes still reconcile without a forced paint");
assert.match(app,/return urgent\?flushSync\(\(\)=>receiveRemote\.current\(row\)\):receiveRemote\.current\(row\)/);
assert.match(app,/inert=\{!!committedProjection&&!locallyHeld&&editing!==entry\.item\.id&&itemById\.get\(entry\.item\.id\)!==entry\.item\}/,
 "A deferred own checkpoint must not blur the currently focused text editor");
assert.doesNotMatch(app,/flushSync\(\(\)=>paintDurableInk\(g\)\)/,
 "Continuous local pointer frames must not monopolize synchronous React commits");
assert.match(app,/parseRealtimeDocument\(currentDocument\(\),validatedLocalItems\.current\)/,
 "Reconciliation must reuse validation of unchanged local items");
assert.match(app,/committedDisplayItems\.filter\(/);
assert.doesNotMatch(app,/inkMotionLedger|createInkMotionSender|publishInkMotion|INK_MOTION_GRACE_MS/,"No speculative ink or expiration in production board");
assert.match(app,/localDraftSerializer\.draft\(latestLocal,data,result\.version\)/,"ACK must advance the paired local snapshot and baseline atomically");
assert.match(app,/localDraftSerializer\.draft\(data,acknowledgedBoardData\.current,remoteVersion\.current\)/);
assert.match(app,/if\(serialized!==lastLocalSerialized\.current\)\{\s*writeLocalWorkingCopy\(serialized\);/);
assert.match(app,/accountBoardStorageKey\(boardStorageKey\(boardSummary\.id\),authUser\.id\)/,"Drafts are account-scoped");
assert.match(app,/parseRealtimeDocument\(row\.document,validatedRemoteItems\.current\)/);
assert.match(app,/scheduleRemoteBackup\(data\)/);
assert.match(app,/let runKey="ink-root"/,"Erasing first stroke must not remount the entire canvas run");
assert.match(app,/writeDurableInk\(itemsRef\.current/);
assert.match(app,/requestAnimationFrame\(\(\)=>\{\s*inkPaintFrame\.current=null/);
assert.match(app,/<RemoteCursorOverlay store=\{remoteCursorStore\}/);
assert.match(app,/<RemoteCursorCount store=\{remoteCursorStore\}/);
assert.doesNotMatch(app,/setRemoteCursors\(/,"Cursor activity must not rerender the board");
assert.match(app,/const storedById=getCurrentItemIndex\(itemsRef\.current\)/);
assert.match(app,/const byId=itemById;/,"Do not rebuild the durable index on each peer transform");
assert.match(inkOverlay,/<polyline key=\{ink\.id\+":"\+run\.offset\}/);
assert.match(inkOverlay,/<circle key=\{ink\.id\+":"\+run\.offset\}/,
 "Every peer stroke must keep a stable unique SVG key");
const sampleObjects=Array.from({length:10_000},(_,i)=>({id:"obj-"+i}));
const sampleRemoteInk=Array.from({length:150},(_,i)=>({id:i%10===0?"obj-"+i:"new-"+i}));
const persistedIds=new Set(sampleObjects.map(item=>item.id));
const slow=()=>sampleRemoteInk.filter(ink=>!sampleObjects.some(item=>item.id===ink.id));
const indexed=()=>sampleRemoteInk.filter(ink=>!persistedIds.has(ink.id));
assert.deepEqual(slow(),indexed(),"Fast overlay must include exactly the same uncommitted strokes");
let slowElapsed=0,fastElapsed=0;
for(let trial=0;trial<4;trial++){
 const t=Date.now();for(let n=0;n<8;n++)slow();slowElapsed+=Date.now()-t;
 const t2=Date.now();for(let n=0;n<8;n++)indexed();fastElapsed+=Date.now()-t2;
}

const receivedStart=app.indexOf("  receiveRemote.current = row => {");
// The visit effect is outside the receiver; its permission guard can evolve.
const receivedEnd=app.lastIndexOf("  useEffect(",app.indexOf("trackBoardVisit(boardSummary.id)",receivedStart));
assert.ok(receivedStart>=0 && receivedEnd>receivedStart);
assert.match(app.slice(receivedEnd,receivedEnd+500),/trackBoardVisit\(boardSummary.id\)/);
const receiver=app.slice(receivedStart,receivedEnd);
assert.ok(receiver.indexOf('if (preliminary === "ignore")')>=0);
// Geometry gestures and in-flight saves defer only write-side reconciliation.
const deferGuard=receiver.indexOf('if (preliminary === "defer"||gestureDefers)');
assert.ok(deferGuard>=0,"Both save and geometry gesture guards must defer the remote revision");
const localHash=receiver.indexOf("documentFingerprint(currentDocument())");
assert.ok(localHash>deferGuard,"Deferred revisions must not hash the local board");
assert.match(receiver.slice(deferGuard,localHash),/if \(!deferredRemote\.current \|\| row\.version > deferredRemote\.current\.version\) \{/);
assert.match(receiver.slice(deferGuard,localHash),/prepareCommittedBoardProjection\(row\.version/);
assert.match(receiver.slice(deferGuard,localHash),/setCommittedProjection\(/,
 "Present the newest committed revision without waiting for the local writer");
assert.doesNotMatch(receiver.slice(deferGuard,localHash),/itemsRef\.current\s*=|acknowledgedBoardData\.current\s*=|remoteVersion\.current\s*=/,
 "Rendering must not overwrite the outstanding write baseline");
assert.ok(receiver.indexOf('if (preliminary === "ignore")')<
          receiver.indexOf("documentFingerprint(currentDocument())"),
 "Stale Realtime echoes must be discarded before hashing the local board");
assert.match(receiver,/applyServerDocument\(row,\s*data,\s*remoteFingerprint\)/,
 "Pass the already parsed and hashed remote document to the apply path");
assert.match(app,/const applyServerDocument = \(row: RemoteBoardDocument, data: DocumentData, remoteFingerprint: string,\s*forceFull=false\) => \{/);

const applyStart=app.indexOf("  const applyServerDocument = ");
const applyEnd=app.indexOf("  receiveRemote.current = row => {",applyStart);
assert.ok(applyStart>=0&&applyEnd>applyStart);
const apply=app.slice(applyStart,applyEnd);
assert.doesNotMatch(apply,/parseDocument\(/);
assert.match(apply,/const incomingFingerprint=data\.items===incomingItemsBeforeSync\?remoteFingerprint:documentFingerprint\(data\);/);
assert.match(apply,/JSON\.stringify\(localDoc\.background\)!==JSON\.stringify\(data\.background\) &&\s*sharedBoardFingerprint/,
 "Only hash the hypothetical background-only update when the background actually differs");
assert.match(apply,/acknowledgedDocument\.current = incomingFingerprint;/);
assert.match(apply,/acknowledgedSharedContent\.current = incomingFingerprint;/);
assert.doesNotMatch(apply,/acknowledgedSharedContent\.current = sharedBoardFingerprint\(data\)/,
 "Remote version must not hash the same validated document twice");
assert.match(receiver,/acknowledgedSharedContent\.current = remoteFingerprint;/,
 "Merging a remote conflict should reuse the validated document hash");


// Exercise the REAL decision helper, while recording the heavy call count
// implied by the old/new receiver order. No arbitrary elapsed-time CI gate.
const compiledSync=ts.transpileModule(sync,{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText;
const syncAPI={};
vm.runInNewContext(compiledSync,{exports:syncAPI,require:()=>({})});
// A viewport-only change, repeated ACK/backup or equivalent shared metadata
// must not traverse an unchanged 10k-item immutable array again. Verify exact
// wire equality with the old hash, not merely equality between cached calls.
{
 const backing=Array.from({length:10000},(_,i)=>({id:"ink-"+i,kind:"pen",points:[{x:i,y:i+1}]}));
 let reads=0;
 const items=new Proxy(backing,{get(target,key,receiver){
   if(typeof key==="string"&&/^\d+$/.test(key))reads++;
   return Reflect.get(target,key,receiver);
 }});
 const doc={version:1,title:"lesson",subject:"math",view:{x:0,y:0,zoom:1},items,
  background:{mode:"dots",color:"#f7f7f8",opacity:100},backgroundShared:true};
 const reader=syncAPI.createDocumentFingerprintReader();
 const original=syncAPI.documentFingerprint(doc);
 assert.equal(reader(doc),original);
 const afterFirst=reads;
 for(let i=0;i<200;i++)assert.equal(reader({...doc,view:{x:i,y:i,zoom:1},
  background:{opacity:100,color:"#f7f7f8",mode:"dots"}}),original);
 assert.equal(reads,afterFirst,"Unchanged shared snapshot must not traverse the item array");
 const variants=[
  {...doc,title:"new title"},{...doc,subject:"physics"},
  {...doc,backgroundShared:false},{...doc,background:{...doc.background,opacity:50}},
  {...doc,background:undefined},{...doc,background:{...doc.background,extra:1}},
  {...doc,items:[...backing.slice(0,-1),{...backing.at(-1),points:[{x:1,y:2}]}]},
  {...doc,items:backing.slice().reverse()},
  {...doc,ink:[{after:1,stroke:{id:"legacy",kind:"pen",points:[{x:2,y:3}]}}]},
 ];
 for(const variant of variants)assert.equal(reader(variant),syncAPI.documentFingerprint(variant));
 assert.equal(reader(doc),original,"Cache must not keep the previous metadata or legacy ink");
 assert.match(app,/useState\(createDocumentFingerprintReader\)/);
}
// Exercise the actual save admission path with a pending retry. Repeated
// pointer/autosave calls must return before even inspecting the document.
const saveEntry=app.slice(app.indexOf("  const pushRemoteSnapshot = useCallback(async"),app.indexOf("    // An inverse edit can equal"));
const admissionStart=saveEntry.indexOf("    if (!membershipCanSend() || rollbackWriteBlocked.current || layoutEditing");
assert.ok(admissionStart>=0,"Exercise the actual recovery stop and ordinary save guard");
const saveAdmission=saveEntry.slice(admissionStart);
const guard=new Function("membershipCanSend","rollbackWriteBlocked","remoteRetryTimer","layoutEditing","documentSyncEnabled","canEdit","boardMounted","pendingRemote","boardIdleSleeping","boardResumePendingRef",saveAdmission+"return true;");
const retry={current:1},blocked={current:false};
let membershipAllowed=true;
const canSave=()=>guard(()=>membershipAllowed,blocked,retry,false,true,true,{current:true},{current:null},{current:false},{current:false});
for(let i=0;i<200;i++)assert.equal(canSave(),undefined,"Fresh edits must not bypass an active retry timer");
retry.current=null;assert.equal(canSave(),true,"Retry timer may send the newest snapshot");
blocked.current=true;
for(let i=0;i<200;i++)assert.equal(canSave(),undefined,"A stopped rollback editor must never retry");
blocked.current=false;assert.equal(canSave(),true);
membershipAllowed=false;assert.equal(canSave(),undefined,"Revoked membership must stop stale save entry");
membershipAllowed=true;assert.equal(canSave(),true);
assert.deepEqual([1,2,3,4,5,50].map(n=>syncAPI.remoteSaveRetryDelay(n,false)),[1000,2000,4000,8000,8000,8000]);
assert.equal(syncAPI.remoteSaveRetryDelay(1,true),30000);
assert.equal(syncAPI.canReleaseDeniedSaveRetry(null,140,"a","b"),false,"Network backoff is not a permission denial");
assert.equal(syncAPI.canReleaseDeniedSaveRetry(139,139,"a","b"),false,"Same revision cannot release denial");
assert.equal(syncAPI.canReleaseDeniedSaveRetry(139,138,"a","b"),false,"Stale revision cannot release denial");
assert.equal(syncAPI.canReleaseDeniedSaveRetry(139,140,"a","a"),false,"Unchanged shared content cannot release denial");
assert.equal(syncAPI.canReleaseDeniedSaveRetry(139,140,"a","b"),true,"New authoritative content releases obsolete denial");
assert.match(receiver,/canReleaseDeniedSaveRetry\(\s*remoteDeniedRetryVersion\.current,row\.version,acknowledgedSharedContent\.current,remoteFingerprint\)\)\{\s*clearTimeout\(remoteRetryTimer\.current\);\s*remoteRetryTimer\.current=null;/);
// Evaluate the actual apply path's fingerprint and background classification
// with deterministic inputs. Unchanged connectors keep the receiver's hash.
const classifySource=apply.slice(0,apply.indexOf("    remoteVersion.current = row.version;"))+
 "return {incomingFingerprint,onlyBackgroundChanged}; };";
const compiledClassify=ts.transpileModule(classifySource+"\nexports.classify=applyServerDocument;",{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText;
const classifyAPI={};
let classHashes=0,localDoc,changedConnectors=false;
const hash=value=>{classHashes++;return syncAPI.documentFingerprint(value)};
vm.runInNewContext(compiledClassify,{exports:classifyAPI,currentDocument:()=>localDoc,
 documentFingerprint:hash,sharedBoardFingerprint:hash,
 syncBoundConnectors:items=>changedConnectors?items.map(item=>({...item,x:item.x+1})):items});
localDoc={version:1,title:"Large board",background:{color:"white"},items:[{id:"a",x:0,text:"я".repeat(800_000)}]};
const updated={...localDoc,items:[{...localDoc.items[0],x:2}]};
const updatedHash=syncAPI.documentFingerprint(updated);
assert.equal(classifyAPI.classify({},updated,updatedHash).incomingFingerprint,updatedHash);
assert.equal(classHashes,0,"Unchanged connectors and background need zero extra full hashes");
const recolored={...localDoc,background:{color:"black"}};
assert.equal(classifyAPI.classify({},recolored,syncAPI.documentFingerprint(recolored)).onlyBackgroundChanged,true);
assert.equal(classHashes,1,"A background-only change must still be identified");
changedConnectors=true;
const adjusted={...updated};
assert.equal(classifyAPI.classify({},adjusted,updatedHash).incomingFingerprint,syncAPI.documentFingerprint(adjusted));
assert.equal(classHashes,2,"Changed connector geometry must refresh the hash");
let oldHashes=0,newHashes=0;
const fakeHash=()=>{oldHashes++;return "same"};
const fakeHashNew=()=>{newHashes++;return "same"};
const count=1000,acceptedVersion=51;
for(let n=0;n<count;n++){
 // Previous receiver computed dirty (full hash), THEN checked the version.
 const dirty=fakeHash()!=="same";
 assert.equal(syncAPI.remoteUpdateDecision(acceptedVersion,51,false,dirty),"ignore");
 // Current receiver checks version before evaluating the local hash.
 const preliminary=syncAPI.remoteUpdateDecision(acceptedVersion,51,false,false);
 if(preliminary!=="ignore"&&preliminary!=="defer")fakeHashNew();
}
assert.equal(oldHashes,count);assert.equal(newHashes,0);
assert.equal(syncAPI.remoteUpdateDecision(50,51,true,false),"defer");
assert.equal(syncAPI.isForeignSuccessor(50,51,"peer","me"),true);
for(const [current,next,author] of [[50,52,"peer"],[50,50,"peer"],[50,51,"me"],[50,51,null],[null,1,"peer"],[50,51.5,"peer"]])
 assert.equal(syncAPI.isForeignSuccessor(current,next,author,"me"),false,"Only an exact authenticated foreign successor can supersede an outstanding CAS");
assert.equal(syncAPI.remoteUpdateDecision(50,51,false,true),"conflict");
assert.equal(syncAPI.remoteUpdateDecision(50,51,false,false),"apply");

// Run just the actual preview scheduler with deterministic mocked media/Storage.
const schedulerStart=preview.indexOf("type PreviewIdleWindow=");
assert.ok(schedulerStart>0);
const schedulerSource=preview.slice(schedulerStart);
function runScenario(source,sameImage){
 const mock={id:0,timers:new Map(),calls:[],cache:"data:image/webp;base64,AAAA"};
 const newImage=sameImage?mock.cache:"data:image/webp;base64,BBBB";
 const exports={};
 const compiled=ts.transpileModule(source,{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText;
 const timeout=(fn,delay)=>{const id=++mock.id;mock.timers.set(id,{fn,delay});return id};
 vm.runInNewContext(compiled,{
  exports,window:{},setTimeout:timeout,clearTimeout:id=>mock.timers.delete(id),
  renderBoardPreview:async()=>newImage,
  cachedBoardPreview:()=>mock.cache,
  cacheBoardPreview:(_id,v)=>{mock.cache=v},
  isRemoteBackendEnabled:()=>true,
  remoteRequest:async(path,options)=>{mock.calls.push({
   path,method:options.method,bytes:Buffer.byteLength(options.body),body:options.body
  });},
  encodeURIComponent,JSON,Map,Number,Date,Promise,
 });
 return {mock,schedule:exports.scheduleBackgroundBoardPreview};
}
assert.match(schedulerSource,/if\(image===cachedBoardPreview\(boardId\)\)return;/);
const oldSource=schedulerSource.replace(
 '      if(image===cachedBoardPreview(boardId))return;\n','');
assert.notEqual(oldSource,schedulerSource);
const doc={version:1,title:"Test",view:{x:0,y:0,zoom:1},items:[
 {id:"obj-1",kind:"text",text:"school work ".repeat(20_000),x:0,y:0,width:100,height:50}
]};
async function tick(h){
 h.schedule("board-one",doc,77);
 for(const entry of [...h.mock.timers.values()])entry.fn();
 for(let n=0;n<16;n++)await Promise.resolve();
 return h.mock.calls;
}
const old=runScenario(oldSource,true);
const newer=runScenario(schedulerSource,true);
await tick(old);await tick(newer);
assert.equal(old.mock.calls.length,1,"Old code always PATCHed an unchanged preview");
assert.equal(newer.mock.calls.length,0,"Unchanged preview must not rewrite full board JSONB");
const changed=runScenario(schedulerSource,false);
await tick(changed);
assert.equal(changed.mock.calls.length,1,"A changed preview must still publish");
assert.match(changed.mock.calls[0].path,/version=eq\.77/,
 "Thumbnail patch still checks expected board version");
assert.equal(changed.mock.calls[0].method,"PATCH");
assert.ok(changed.mock.calls[0].bytes>200_000);
console.log(JSON.stringify({
 test:"board runtime hot paths, deterministic offline harness",
 overlayFilter:{objects:sampleObjects.length,remoteStrokes:sampleRemoteInk.length,passes:32,oldElapsedMs:slowElapsed,newElapsedMs:fastElapsed},
 ignoredRealtimeNotifications:count,
 fullLocalFingerprintCalls:{before:oldHashes,after:newHashes},
 unchangedThumbnail:{beforeFullDocPatches:old.mock.calls.length,
  beforeInboundBytes:old.mock.calls[0].bytes,afterFullDocPatches:newer.mock.calls.length,
  afterInboundBytes:0},
 changedThumbnail:{patches:changed.mock.calls.length,
  inboundBytes:changed.mock.calls[0].bytes},
 note:"Saved network bytes and computation counts are measured in mock transport; no live FPS or remote billing."
}));

const motionAPI={};
vm.runInNewContext(ts.transpileModule(read("boardInkMotion.ts"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:motionAPI,require:()=>({}),Map,Set,WeakMap,Date,setTimeout,clearTimeout});
const ledger=motionAPI.createInkMotionLedger();
const motionStroke={id:"stroke-a",kind:"pen",createdBy:"teacher",text:"",x:0,y:0,width:20,height:3,color:"#112233",weight:2,points:[{x:1,y:1},{x:19,y:1}]};
const shape=(item)=>{const {text,...rest}=item;return rest};
const motion=(seq,value,base=1,user="teacher",gesture="stroke-a",id="stroke-a")=>({
 type:"ink_motion",client_id:"client-"+user,user_id:user,name:user,role:"owner",sent_at:seq,
 gesture,base_version:base,seq,x:19,y:1,changes:[{id,index:0,seq,value}]
});
const baseItems=[];
ledger.reconcile(baseItems,1);
assert.equal(ledger.receive(motion(1,shape(motionStroke))),true);
assert.equal(ledger.project(baseItems)[0].id,"stroke-a");
assert.equal(baseItems.length,0,"Motion must never mutate persisted model");
const extended={...motionStroke,width:40,points:[...motionStroke.points,{x:39,y:1}]};
ledger.receive(motion(2,shape(extended)));
assert.equal(ledger.project(baseItems)[0].width,40);
ledger.reconcile([motionStroke],2,"teacher");
assert.equal(ledger.project([motionStroke]).length,1);
assert.equal(ledger.project([motionStroke])[0].width,40,"Older checkpoint cannot shorten geometry");
ledger.receive({type:"ink_motion_ack",client_id:"client-teacher",user_id:"teacher",seq:2,version:3});
assert.equal(ledger.project([motionStroke])[0].width,40,"ACK ahead of revision must not remove geometry");
ledger.reconcile([extended],3,"teacher");
assert.equal(ledger.project([extended])[0],extended,"Persisted object replaces projection without duplicate");
ledger.receive(motion(3,shape({...extended,width:50}),3));
ledger.receive(motion(1,null,3,"student","erase:brush"));
assert.equal(ledger.project([extended]).length,0,"Peer erase wins over in-flight draw extension");
ledger.reconcile([],4,"student");
ledger.receive(motion(4,shape({...extended,width:60}),3));
assert.equal(ledger.project([]).length,0,"Stale motion cannot resurrect deleted ID");
ledger.receive(motion(5,shape({...extended,width:70}),4));
assert.equal(ledger.project([]).length,0,"Even a new version cannot resurrect interrupted gesture");
// Repeated remote erasure of a known durable deletion must not create
// a phantom pending operation that expires a minute later.
ledger.receive(motion(2,null,4,"student","erase:repeat"));
assert.equal(ledger.expire(Date.now()+motionAPI.INK_MOTION_GRACE_MS+1),false);
assert.ok(!ledger.takeDiagnostics().some(row=>row.reason==="expired"));
const restoredLedger=motionAPI.createInkMotionLedger();
restoredLedger.reconcile([motionStroke],1);
restoredLedger.reconcile([],2,"teacher");
restoredLedger.reconcile([motionStroke],3,"teacher");
restoredLedger.receive(motion(1,null,1,"student","erase:stale"));
assert.equal(restoredLedger.project([motionStroke]).length,1,"Stale erase must not hide ink restored by a newer undo");
const catchup=motionAPI.createInkMotionLedger();
catchup.reconcile([motionStroke],1);
const longest={...extended,width:60,points:[...extended.points,{x:59,y:1}]};
catchup.receive(motion(1,shape(longest),1));
catchup.reconcile([extended],5,"other");
assert.equal(catchup.project([extended])[0].width,60,"Skipped peer revisions must not shorten a growing stroke");
catchup.expire(Date.now()+1000);
assert.equal(catchup.project([extended])[0].width,60,"Short outage cannot erase a visible preview");
catchup.reconcile([longest],6,"teacher");
assert.equal(catchup.project([longest])[0],longest);
const ownDeletion=motionAPI.createInkMotionLedger();
ownDeletion.reconcile([motionStroke],1);
ownDeletion.receive(motion(1,shape(extended),1));
ownDeletion.reconcile([],2,"teacher");
assert.equal(ownDeletion.project([]).length,0,"Even the original author can delete a stroke; old live motion cannot revive it");
const abandoned=motionAPI.createInkMotionLedger();
abandoned.reconcile([],1);
abandoned.receive(motion(1,shape(motionStroke)));
assert.equal(abandoned.expire(Date.now()+motionAPI.INK_MOTION_GRACE_MS+1),true);
assert.equal(abandoned.project([]).length,0,"Abandoned unconfirmed geometry is bounded");
const expiredDiagnostic=abandoned.takeDiagnostics().find(row=>row.reason==="expired");
assert.equal(expiredDiagnostic.count,1);
assert.equal(expiredDiagnostic.seq,1);
assert.equal(expiredDiagnostic.version,1);
assert.equal(abandoned.takeDiagnostics().length,0,"Diagnostic counters drain without retaining content");
// Independent local/remote drawing on one sheet must preserve all marks.
// A burst of 100 received changes publishes exactly one paint. The next
// frame can publish again; unmount cancels outstanding work.
{
 const frames=new Map();let seq=0,painted=0,received=0;
 const publisher=motionAPI.createInkFramePublisher(()=>{painted++;assert.ok(received>=100);},
   cb=>{frames.set(++seq,cb);return seq;},id=>frames.delete(id));
 for(let i=0;i<100;i++){received++;publisher.schedule();}
 assert.equal(frames.size,1);assert.equal(painted,0);
 const frame=[...frames][0];frames.delete(frame[0]);frame[1]();
 assert.equal(painted,1);
 publisher.schedule();assert.equal(frames.size,1);
 publisher.reset();assert.equal(frames.size,0);
}
const sheetLedger=motionAPI.createInkMotionLedger();
const mark=(id,x=0)=>({id,kind:"pen",color:"#112233",weight:.01,points:[{x,y:0},{x:x+.1,y:.1}]});
const oldMark=mark("old"),aMark=mark("a",.2),bMark=mark("b",.4),localMark=mark("local",.6);
const sheet={id:"sheet",kind:"sticky",text:"",x:0,y:0,width:100,height:100,stickerInk:[oldMark]};
const legacy=(seq,user,id,strokes,base=1)=>motion(seq,{kind:"sticky",id:"sheet",stickerInk:strokes},base,user,id,"sheet");
const scoped=(seq,user,id,strokes,base=1)=>motion(seq,{kind:"sticky",id:"sheet",stroke_id:id,stickerInk:strokes},base,user,id,"sheet");
const ids=items=>Array.from(items[0].stickerInk,s=>s.id).sort();
sheetLedger.reconcile([sheet],1);
sheetLedger.receive(legacy(1,"teacher","a",[oldMark,aMark]));
sheetLedger.receive(scoped(1,"student","b",[bMark]));
assert.deepEqual(ids(sheetLedger.project([{...sheet,stickerInk:[oldMark,localMark]}])),["a","b","local","old"]);
const committedA={...sheet,stickerInk:[oldMark,aMark]};
sheetLedger.reconcile([committedA],2,"teacher");
assert.deepEqual(ids(sheetLedger.project([committedA])),["a","b","old"],"Peer checkpoint must not cancel another mark");
const grownB={...bMark,points:[...bMark.points,{x:.9,y:.9}]};
sheetLedger.receive(scoped(2,"student","b",[grownB],2));
const committedB={...sheet,stickerInk:[oldMark,aMark,bMark]};
sheetLedger.reconcile([committedB],3,"student");
assert.equal(sheetLedger.project([committedB])[0].stickerInk.find(s=>s.id==="b").points.length,3);
sheetLedger.reconcile([committedA],4,"teacher");
sheetLedger.receive(scoped(3,"student","b",[grownB],3));
assert.deepEqual(ids(sheetLedger.project([committedA])),["a","old"],"Delayed attached ink must not resurrect erased mark");
sheetLedger.reset();
sheetLedger.receive(scoped(4,"student","b",[grownB],3));
assert.deepEqual(ids(sheetLedger.project([committedA])),["a","old"],"Resetting the connection must retain nested durable deletion history");
const restored={...committedA,stickerInk:[...committedA.stickerInk,bMark]};
sheetLedger.reconcile([restored],5,"teacher");
sheetLedger.receive(scoped(5,"student","b",[grownB],3));
assert.equal(sheetLedger.project([restored])[0].stickerInk.find(s=>s.id==="b").points.length,bMark.points.length,"Old preview must not override restored durable stroke");
const cancelLedger=motionAPI.createInkMotionLedger();
cancelLedger.reconcile([sheet],1);
cancelLedger.receive(scoped(1,"teacher","a",[aMark]));
cancelLedger.receive(scoped(2,"teacher","a",[]));
assert.deepEqual(ids(cancelLedger.project([sheet])),["old"]);
// Erasing several marks on a filled sheet must not replace unrelated marks.
const eraseLedger=motionAPI.createInkMotionLedger();
const eraseBase={...sheet,stickerInk:[oldMark,aMark,bMark]};
eraseLedger.reconcile([eraseBase],1);
const fragment=mark("fragment",.8);
const eraser=motion(1,null,1,"teacher","erase:sheet","sheet");
eraser.changes=[{id:"sheet",index:0,seq:1,value:{kind:"sticky",id:"sheet",stroke_id:"old",stickerInk:[]}},
 {id:"sheet",index:0,seq:1,value:{kind:"sticky",id:"sheet",stroke_id:"a",stickerInk:[]}},
 {id:"sheet",index:0,seq:1,value:{kind:"sticky",id:"sheet",stroke_id:"fragment",stickerInk:[fragment]}}];
eraseLedger.receive(eraser);
assert.deepEqual(ids(eraseLedger.project([{...eraseBase,stickerInk:[...eraseBase.stickerInk,localMark]}])),["b","fragment","local"]);
const peerAdded={...eraseBase,stickerInk:[...eraseBase.stickerInk,localMark]};
eraseLedger.reconcile([peerAdded],2,"student");
assert.deepEqual(ids(eraseLedger.project([peerAdded])),["b","fragment","local"]);
const eraseSaved={...sheet,stickerInk:[bMark,fragment,localMark]};
eraseLedger.reconcile([eraseSaved],3,"teacher");
assert.equal(eraseLedger.project([eraseSaved])[0],eraseSaved,"Durable handoff leaves no duplicate or hidden marks");
// A stale cut must not reintroduce fragments later in the same packet.
const staleCut=motionAPI.createInkMotionLedger();
staleCut.reconcile([eraseBase],1);
staleCut.reconcile([{...sheet,stickerInk:[aMark,bMark]}],2,"student");
staleCut.receive(eraser);
assert.deepEqual(ids(staleCut.project([{...sheet,stickerInk:[aMark,bMark]}])),["a","b"],
 "Once a gesture is blocked by a tombstone, subsequent changes in the same packet must not reappear");
const changes=motionAPI.inkMotionChanges([extended],[{...extended,id:"cut-fragment",createdBy:"student"}]);
assert.deepEqual(Array.from(changes,c=>[c.id,c.value?.kind??null]),[["stroke-a",null],["cut-fragment","pen"]]);
console.log("Ink motion: one item identity, early rendering, ordered ACK, erase and tombstones verified.");

// Cold-open work must not run again on every React render or first stroke.
const coldBoard=readFileSync("src/BoardApp.tsx","utf8");
const coldApp=readFileSync("src/App.tsx","utf8");
assert.match(coldApp,/void loadBoardApp\(\)\.catch\(\(\)=>\{\}\);\s*const selfhost=isSelfhostBackendEnabled\(\);\s*let entry:Awaited<ReturnType<typeof getSelfhostBoardEntry>>=null;\s*if\(selfhost\)\{\s*try\{entry=await readBoardWithRetry\(\(\)=>getSelfhostBoardEntry\(authUser,boardId,entryAbort\.signal\),\(\)=>alive\)\}/,
 "Start loading the lazy board module before the authorized entry request");
assert.match(coldApp,/await openBoard\(board, \(\) => alive,startedAt,entry\?\.document\)/);
assert.match(coldApp,/const remote = selfhost \? prefetched\?\?await readBoardWithRetry/,"An authorized prefetched document must not be fetched twice");
assert.match(coldApp,/alive = false; entryAbort\.abort\(\);/);
assert.match(coldApp,/initialPrepared=\{preparedBoard\?\.boardId===activeBoard\.id&&preparedBoard\.actorId===authUser\.id/);
assert.match(coldBoard,/initialPrepared\?\{data:initialPrepared\.document,error:""\}/);
assert.match(coldBoard,/const \[initialFingerprint\]=useState\(\(\)=>initialAcknowledged===null\?null:documentFingerprint\(initialAcknowledged\)\)/);
assert.doesNotMatch(coldBoard,/trustedAssetIds\.current\.clear\(\)/);
assert.match(coldBoard,/event:"board_document_ready"/);
assert.match(coldBoard,/event:"board_first_frame"/);


// Compare the actual on-disk recovery envelope with the established format.
// Instrument reads, not elapsed time, for deterministic dense-board coverage.
{
 const model={};
 vm.runInNewContext(ts.transpileModule(read("boardModel.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText,{exports:model});
 const storage={};
 let storageParses=0;
 const trackedJson={parse(...args){storageParses++;return JSON.parse(...args)},stringify:JSON.stringify};
 vm.runInNewContext(ts.transpileModule(read("boardDraftStorage.ts"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText,{exports:storage,require:()=>model,JSON:trackedJson});
 let pointReads=0;
 const strokes=Array.from({length:4551},(_,i)=>({
  id:"backup-"+i,kind:"pen",text:"",x:i,y:0,width:24,height:3,color:"#123456",weight:2,
  points:new Proxy(Array.from({length:24},(_,j)=>({x:j,y:j%2})),{
   get(target,key,receiver){pointReads++;return Reflect.get(target,key,receiver);}
  })
 }));
 const base={version:1,title:"Урок",view:{x:0,y:0,zoom:1},items:strokes};
 const serializer=storage.createBoardDraftSerializer(8*1024*1024);
 const original=storage.serializeBoardDraft(base,base,1);
 const first=serializer.draft(base,base,1);
 assert.deepEqual(JSON.parse(first),JSON.parse(original));
 pointReads=0;
 for(let revision=2;revision<=41;revision++){
  const fresh={...strokes[0],id:"new-"+revision,points:[{x:1,y:1}]};
  const next={...base,items:[...strokes,fresh]};
  const raw=serializer.draft(next,base,revision);
  const parsed=JSON.parse(raw);
  assert.equal(parsed.__lektrusDraft.version,revision);
  assert.equal(parsed.items.length,4552);
  assert.equal(parsed.items.at(-1).id,fresh.id);
  assert.equal(parsed.__lektrusDraft.base.items.length,4551);
 }
 assert.equal(pointReads,0,"Repeated draft serialization must not reread cached immutable stroke geometry");
 const changed={...base,items:strokes.map((item,i)=>i===17?{...item,x:1000,points:[{x:3,y:4}]}:item)};
 const raw=serializer.draft(changed,base,42);
 assert.deepEqual(JSON.parse(raw),JSON.parse(storage.serializeBoardDraft(changed,base,42)));
 const restored=storage.readBoardDraft(raw);
 assert.equal(restored.document.items[17].x,1000);
 assert.equal(restored.base.items[17].x,17);
 assert.equal(restored.version,42);
 assert.equal(storage.readBoardDraft(serializer.document(changed)),null);
 const cleanRaw=JSON.stringify(base);
 storageParses=0;
 assert.equal(storage.readBoardDraft(cleanRaw,cleanRaw),null);
 assert.equal(storageParses,0,"Exact clean 4551-stroke cache must not be decoded on open");
 assert.equal(storage.readBoardDraft(cleanRaw+" ",cleanRaw),null);
 assert.equal(storageParses,1,"Nonidentical cache still uses normal parsing");
 const recovered=storage.readBoardDraft(raw,cleanRaw);
 assert.equal(recovered.version,42);
 assert.equal(recovered.document.items[17].x,1000);
 assert.equal(recovered.base.items[17].x,17);
 // A pending envelope may exceed 24 MiB even when each document is valid.
 // Validate the two halves independently; the envelope itself is not a board.
 const large={version:1,title:"Large recovery",view:{x:0,y:0,zoom:1},items:
   Array.from({length:3000},(_,i)=>({id:"large-"+i,kind:"text",text:"x".repeat(4500),x:i,y:0,width:20,height:20}))};
 const largeRaw=storage.serializeBoardDraft(large,large,7);
 assert.ok(largeRaw.length>24*1024*1024);
 const largeRestored=storage.readBoardDraft(largeRaw);
 assert.equal(largeRestored.document.items.length,3000);
 assert.equal(largeRestored.base.items.length,3000);
 assert.equal(largeRestored.version,7);
 assert.throws(()=>storage.readBoardDraft("{broken",cleanRaw));
 assert.throws(()=>storage.readBoardDraft(JSON.stringify({...base,__lektrusDraft:{version:-1,base:null}}),cleanRaw));
 assert.match(coldApp,/try\{savedRaw=await readScopedBoardCache\(key\);\}catch\{preserveLocalDraft=true;\}/);
 assert.match(coldApp,/readBoardDraft\(savedRaw,serverSerialized\?\?undefined\)/);
 assert.match(coldApp,/parsed===server\?serverSerialized:JSON\.stringify\(parsed\)/);
 console.log("Cold open: exact 4551-stroke cache requires zero JSON parses; different, malformed and pending copies retain recovery semantics.");
 // Also exercise the actual production memory budget on this larger board.
 const production=storage.createBoardDraftSerializer();
 pointReads=0;production.draft(base,base,1);
 const firstReads=pointReads;
 pointReads=0;production.draft(base,base,2);
 assert.ok(pointReads<firstReads,"Default cache still reduces traversal on a board larger than its budget");
 assert.ok(production.cachedChars()<=1024*1024);
 const limited=storage.createBoardDraftSerializer(1024);
 assert.deepEqual(JSON.parse(limited.draft(changed,base,43)),JSON.parse(storage.serializeBoardDraft(changed,base,43)));
 assert.ok(limited.cachedChars()<=1024,"Memory budget cannot be exceeded");
 const unusual={...base,items:[{...strokes[0],toJSON(key){return {id:key}}}]};
 assert.equal(serializer.document(unusual),JSON.stringify(unusual));
 assert.equal(serializer.draft(unusual,base,1),storage.serializeBoardDraft(unusual,base,1));
 const other={id:"mutable-table",kind:"table",text:"old"};
 const mixed={...base,items:[other]};
 serializer.document(mixed);other.text="new";
 assert.equal(JSON.parse(serializer.document(mixed)).items[0].text,"new");
 console.log("Draft storage: 4551 immutable strokes, 40 backups, zero repeated cached geometry reads, exact legacy envelope, recovery and bounded cache");
}


// Execute the actual save-finally branch, not a second implementation of it.
{
 const start=app.indexOf("      inkPipeline.current=null;\n      remoteSaveInFlight.current = false;");
 const end=app.indexOf("\n    }\n  }, [boardSummary.id",start);
 assert.ok(start>=0&&end>start,"Locate writer finalization");
 const finalize=new Function("state","retryAfterFailure",`
  const {inkPipeline,remoteSaveInFlight,remoteSaveInkMayRebase,remoteSaveSuperseded,
   deferredRemote,remoteVersion,queuedRemoteSnapshot,snapshot,boardMounted,
   receiveRemote,saveTimer,flushSave,pushRemoteSnapshot,setTimeout,membershipCanSend}=state;
  ${app.slice(start,end)}
 `);
 const ref=current=>({current});
 const run=({revision=null,accept=true,retry=false,mounted=true,timer=null,permission=true}={})=>{
  const queued={id:"before-rebase"},merged={id:"merged"};
  const calls=[],timers=[];
  const state={membershipCanSend:()=>permission,inkPipeline:ref({}),remoteSaveInFlight:ref(true),remoteSaveInkMayRebase:ref(true),
   remoteSaveSuperseded:ref(true),deferredRemote:ref(revision),remoteVersion:ref(10),
   queuedRemoteSnapshot:ref(queued),snapshot:ref(queued),boardMounted:ref(mounted),saveTimer:ref(timer),
   receiveRemote:ref(row=>{
    if(row.version<=state.remoteVersion.current)return;
    if(accept){state.remoteVersion.current=row.version;state.snapshot.current=merged;}
    else state.deferredRemote.current=row;
   }),
   flushSave:()=>calls.push(["flush",state.snapshot.current.id]),
   pushRemoteSnapshot:data=>calls.push(["send",data.id]),
   setTimeout:callback=>{timers.push(callback);return timers.length}
  };
  finalize(state,retry);
  timers.forEach(callback=>callback());
  return {state,calls,timers};
 };
 assert.deepEqual(run().calls,[["send","before-rebase"]]);
 const denied=run({revision:{version:11},permission:false});
 assert.equal(denied.calls.length,0,"Old writer must not drain revoked membership");
 assert.equal(denied.state.queuedRemoteSnapshot.current,null);
 assert.equal(denied.state.deferredRemote.current.version,11,"Retain deferred server revision for authoritative reconciliation");
 assert.deepEqual(run({revision:{version:10}}).calls,[["send","before-rebase"]]);
 const accepted=run({revision:{version:11}});
 assert.deepEqual(accepted.calls,[["flush","merged"]],"Rebased quiet ACK must drain latest model");
 const deferred=run({revision:{version:11},accept:false});
 assert.equal(deferred.calls.length,0);
 assert.equal(deferred.state.queuedRemoteSnapshot.current.id,"before-rebase");
 assert.equal(deferred.state.deferredRemote.current.version,11);
 assert.equal(run({revision:{version:11},retry:true}).calls.length,0);
 assert.equal(run({revision:{version:11},mounted:false}).calls.length,0);
 assert.equal(run({revision:{version:11},timer:42}).timers.length,0);
 // Replay the actual receiver tail on a postponed gesture ACK.
 const tailStart=app.indexOf("      if((remoteVersion.current??-1)>=row.version&&!remoteSaveInFlight.current&&");
 const tailEnd=app.indexOf("      publishCommittedCursors();journalSettleRevision();",tailStart);
 assert.ok(tailStart>=0&&tailEnd>tailStart);
 const settle=new Function("state","row",`
  const {remoteVersion,remoteSaveInFlight,deferredRemote,queuedRemoteSnapshot,saveTimer,
   setTimeout,boardMounted,flushSave}=state;
  ${app.slice(tailStart,tailEnd)}
 `);
 deferred.state.remoteVersion.current=11;
 deferred.state.deferredRemote.current=null;
 settle(deferred.state,{version:11});
 assert.equal(deferred.state.queuedRemoteSnapshot.current,null);
 assert.equal(deferred.timers.length,1);
 deferred.timers[0]();
 assert.deepEqual(deferred.calls,[["flush","before-rebase"]]);
 console.log("Save queue: stale echo, accepted quiet rebase, postponed gesture, retry, unmount and timer deduplication verified.");
}

// The actual exit predicate follows the latest merged document and still
// waits for an inverse edit whose fingerprint equals the previous ACK.
{
 const start=app.indexOf("      let checked=latest,expected=sharedBoardFingerprint(latest);");
 const end=app.indexOf("      if(canEdit&&documentSyncEnabled&&hasUnconfirmedSave())",start);
 assert.ok(start>=0&&end>start);
 const build=new Function("latest","snapshot","remoteSaveInFlight","queuedRemoteSnapshot","acknowledgedSharedContent","sharedBoardFingerprint",
   app.slice(start,end)+"return hasUnconfirmedSave;");
 const latest={hash:"local"},snapshot={current:latest},writer={current:false},queue={current:null},ack={current:"old"};
 let reads=0;
 const pending=build(latest,snapshot,writer,queue,ack,doc=>{reads++;return doc.hash});
 assert.equal(pending(),true);
 ack.current="local";assert.equal(pending(),false);
 writer.current=true;assert.equal(pending(),true);
 writer.current=false;queue.current=latest;assert.equal(pending(),true);
 queue.current=null;snapshot.current={hash:"merged"};ack.current="merged";
 assert.equal(pending(),false,"No false eight-second timeout after accepted peer rebase");
 for(let i=0;i<100;i++)assert.equal(pending(),false);
 assert.equal(reads,2,"Exit wait only hashes a changed snapshot");
 console.log("Board exit: accepted merge, pending inverse edit and cached polling verified.");
}


// A remote subject preview should not repeatedly serialize unchanged
// geometry while unrelated ink checkpoints replace the board array.
{
 const start=app.indexOf("    for(const [id,baseline] of remoteLiveBases.current){");
 const end=app.indexOf("    if(!stale.length)return;",start);
 assert.ok(start>=0&&end>start);
 let encodes=0;
 const scan=new Function("remoteLiveBases","itemById","JSON",
   "const stale=[];"+app.slice(start,end)+"return stale;");
 const value={id:"lab",points:Array.from({length:20000},(_,i)=>({x:i,y:0}))};
 const baseline={item:value,serialized:JSON.stringify(value)};
 const bases={current:new Map([["lab",baseline]])};
 const json={stringify(v){encodes++;return JSON.stringify(v);}};
 const run=item=>scan(bases,new Map(item?[["lab",item]]:[]),json);
 for(let i=0;i<1000;i++)assert.deepEqual(run(value),[]);
 assert.equal(encodes,0);
 const clone={...value};
 assert.deepEqual(run(clone),[]);assert.equal(encodes,1);
 for(let i=0;i<1000;i++)assert.deepEqual(run(clone),[]);
 assert.equal(encodes,1,"Structurally identical snapshot becomes the next identity baseline");
 assert.deepEqual(run({...clone,text:"peer edit"}),["lab"]);
 assert.deepEqual(run(null),["lab"]);
 console.log("Live subject previews: 2000 unrelated revisions, no redundant geometry serialization.");
}

// Check cleanup on graph virtualization/unmount and every gesture exit.
{
 const graphStart=app.indexOf("function GraphView("),graphEnd=app.indexOf("function LegacyBoardApp(");
 assert.ok(graphStart>=0&&graphEnd>graphStart,"GraphView must be isolated from the board component");
 const graph=app.slice(graphStart,graphEnd);
 assert.match(graph,/useEffect\(\(\)=>\(\)=>\{graphPointerCleanup\.current\?\.\(\);\},\[\]\)/);
 assert.equal((graph.match(/graphPointerCleanup\.current=cleanup;/g)||[]).length,3);
 assert.equal((graph.match(/window\.addEventListener\("blur",blur\);/g)||[]).length,3);
 assert.equal((graph.match(/window\.removeEventListener\("blur",blur\);/g)||[]).length,3);
 // Run the two actual handler bodies against a small instrumented event
 // target, stripping only TypeScript annotations with the compiler.
 const begin=graph.indexOf("  const beginOrbit=");
 const finish=graph.indexOf("  if(item.scienceAtomModel",begin);
 assert.ok(begin>=0&&finish>begin);
 const source=ts.transpileModule(graph.slice(begin,finish),{
  compilerOptions:{target:ts.ScriptTarget.ES2022}
 }).outputText;
 const listeners=new Map(),commits=[];
 const window={addEventListener(name,fn){listeners.set(name,fn);},removeEventListener(name,fn){if(listeners.get(name)===fn)listeners.delete(name);}};
 const cleanup={current:null};
 const make=new Function("window","graphPointerCleanup","orbitX","orbitY","onRotate","onRayChange","gp","coord","setLiveSpin","setLiveRay",source+"return {beginOrbit,beginRayDrag};");
 const handlers=make(window,cleanup,25,-35,(...v)=>commits.push(v),(...v)=>commits.push(v),[{x:0,y:0}],(x,y)=>({x,y}),()=>{},()=>{});
 const evt={button:0,isPrimary:true,pointerId:1,clientX:0,clientY:0,preventDefault(){},stopPropagation(){},currentTarget:{ownerSVGElement:{}}};
 for(const start of Object.values(handlers)){
  for(let i=0;i<100;i++){
   start(evt);assert.equal(listeners.size,4);
   listeners.get("pointermove")({...evt,clientX:10,clientY:10});
   listeners.get("pointerup")({...evt,pointerId:2});assert.equal(listeners.size,4);
   cleanup.current();assert.equal(listeners.size,0);assert.equal(cleanup.current,null);
  }
  start(evt);listeners.get("blur")();assert.equal(listeners.size,0);
  start(evt);listeners.get("pointercancel")(evt);assert.equal(listeners.size,0);
 }
 assert.equal(commits.length,0,"Unmount, blur and cancellation must not commit an obsolete graph edit");
 for(const start of Object.values(handlers)){
  start(evt);listeners.get("pointermove")({...evt,clientX:10,clientY:10});listeners.get("pointerup")(evt);
  assert.equal(listeners.size,0);
 }
 assert.equal(commits.length,2,"Normal release still commits each graph gesture");
 console.log("Graph pointer lifecycle: 200 interrupted gestures, foreign pointer release, blur, cancellation and normal commit.");
}


// Execute the actual display cache with mocked IO and decoder. Rapid
// viewport changes must never duplicate in-flight work or decode all images
// at once, even when more than twelve assets are visible.
{
 const source=read("assetStore.ts");
 const start=source.indexOf("const pendingDisplayPreviews =");
 assert.ok(start>=0);
 const compiled=ts.transpileModule(source.slice(start),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText;
 const exports={},calls=new Map(),gates=[];
 let active=0,peak=0,closed=0;
 const getAsset=async id=>{calls.set(id,(calls.get(id)||0)+1);return {id,type:"image/jpeg",size:1000};};
 const createImageBitmap=blob=>new Promise(resolve=>{
  active++;peak=Math.max(peak,active);
  gates.push(()=>resolve({width:2000,height:1000,close(){active--;closed++;}}));
 });
 class Canvas {
  getContext(){return {drawImage(){}}}
  async convertToBlob(){return {size:123,type:"image/webp"}}
 }
 vm.runInNewContext(compiled,{exports,getAsset,createImageBitmap,OffscreenCanvas:Canvas,isDemoBoard:()=>false});
 const jobs=Array.from({length:20},(_,i)=>exports.getDisplayAsset("image-"+i,"board"));
 const again=exports.getDisplayAsset("image-0","board");
 assert.equal(again,jobs[0],"Pending thumbnail must remain joinable beyond LRU capacity");
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 await tick();assert.equal(gates.length,2);
 while(closed<20){
  assert.ok(gates.length>0,"Decoder queue stalled");
  gates.splice(0).forEach(release=>release());
  await tick();
 }
 await Promise.all(jobs);
 assert.equal(peak,2);assert.equal(closed,20);
 assert.equal(calls.size,20);
 assert.ok([...calls.values()].every(n=>n===1));
 assert.equal((await exports.getDisplayAsset("image-19","board")).size,123);
 assert.equal(calls.get("image-19"),1);
 assert.equal(exports.getDisplayAsset("image-0","board"),jobs[0],"Tiny completed previews fit into the retained byte budget");
 assert.equal(calls.get("image-0"),1);
 // The separate queue regression checks exact count and byte eviction bounds.
 assert.match(source,/const existing=downloads\.get\(key\);\s*if\(existing\)return existing;[\s\S]*?const cached = await getLocalAsset\(path\)/);
 console.log("Attachment preview: 20 simultaneous assets, one job per key, maximum two decodes, bounded completed cache.");
}
await import("./test-lektrus-asset-preview-queue.mjs");

// A multi-page PDF shares its Blob URL and parser while pages are mounted.
{
 const source=read("assetStore.ts");
 const start=source.indexOf("const assetObjectUrls=");
 const end=source.indexOf("const MEMORY_CACHE_LIMIT",start);
 const exports={};let created=0;const revoked=[];
 vm.runInNewContext(ts.transpileModule(source.slice(start,end),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText,{exports,URL:{createObjectURL:()=> "blob:"+ ++created,revokeObjectURL:url=>revoked.push(url)}});
 const blob={};
 const leases=Array.from({length:20},()=>exports.retainAssetObjectUrl(blob));
 assert.equal(created,1);
 for(const lease of leases.slice(0,-1)){lease.release();lease.release();}
 assert.equal(revoked.length,0);
 leases.at(-1).release();assert.deepEqual(revoked,["blob:1"]);
 const next=exports.retainAssetObjectUrl(blob);assert.equal(next.url,"blob:2");next.release();
}
{
 const source=read("pdfPagination.ts");
 const start=source.indexOf("type PdfSourceEntry=");
 const end=source.indexOf("export function beginPdfPageRender",start);
 const exports={};let fetches=0,opens=0,destroys=0;
 const signals=[];
 const fetch=async(src,{signal})=>{fetches++;signals.push(signal);return {ok:true,arrayBuffer:async()=>new ArrayBuffer(16)}};
 const openPdfDocument=()=>{opens++;return {promise:Promise.resolve({numPages:20}),destroy:async()=>{destroys++}}};
 vm.runInNewContext(ts.transpileModule(source.slice(start,end),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText,{exports,fetch,openPdfDocument,AbortController,Uint8Array});
 for(let cycle=0;cycle<30;cycle++){
  const leases=Array.from({length:20},()=>exports.retainPdfSource("blob:pdf"));
  assert.ok(leases.every(lease=>lease.promise===leases[0].promise));
  assert.equal((await leases[0].promise).numPages,20);
  leases.slice(0,-1).forEach(lease=>lease.release());
  assert.equal(destroys,cycle);
  assert.equal(signals.at(-1).aborted,false);
  leases.at(-1).release();leases.at(-1).release();
  assert.equal(destroys,cycle+1);
  assert.equal(signals.at(-1).aborted,true);
 }
 assert.equal(fetches,30);assert.equal(opens,30);
 const cancelled=exports.retainPdfSource("blob:cancel");
 cancelled.release();await assert.rejects(cancelled.promise);
 assert.equal(fetches,30,"Unmount before download must not open another PDF");
 const page=read("PdfPageCanvas.tsx");
 assert.match(page,/render\.cancel\(\);\s*void render\.promise\.then\(releaseCanvas,releaseCanvas\)/);
 assert.match(page,/renderGeneration\.current!==generation/);
 assert.match(page,/target\.width=0;target\.height=0/);
 console.log("PDF lifecycle: 600 page leases, 30 document loads and destroys, abort before fetch and canvas release guards.");
}


{
 const source=read("boardDraftStorage.ts");
 assert.match(source,/tx\.oncomplete=\(\)=>resolve\(\)/,"Only committed IndexedDB transactions confirm a backup");
 assert.match(source,/slot\.queued\?\.resolve\(false\);slot\.queued=\{raw,resolve\}/,"Coalesce queued copies");
 assert.match(app,/localBackupGeneration\.current!==generation/,"A superseded backup cannot report success");
 assert.match(app,/localBackupPending\.current=pending/);
 assert.match(app,/journalCanonicalEligibleAt\.current=performance\.now\(\)\+60_000/);
 assert.match(app,/measureBoardWork\("revision_receive"/);
 console.log("Working-copy and phase telemetry wiring verified.");
}

{
 const start=app.indexOf("  const rememberCommittedAssets=");
 const end=app.indexOf("  // Only new/draft attachments",start);
 assert.ok(start>=0&&end>start);
 const source=app.slice(start,end);
 const exports={},trustedAssetIds={current:new Set(["initial"])};
 vm.runInNewContext(ts.transpileModule(source+"\nexports.remember=rememberCommittedAssets;",{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText,{exports,trustedAssetIds,selfhostMode:true});
 exports.remember({items:[{kind:"image",assetId:"peer-photo"},{kind:"pdf",assetId:"peer-pdf"},{kind:"text",assetId:"not-an-attachment"}]});
 assert.deepEqual([...trustedAssetIds.current],["initial","peer-photo","peer-pdf"]);
 assert.equal((app.match(/rememberCommittedAssets\(data\);/g)||[]).length,3);
 // A membership refresh is an authoritative full-document read too.
 assert.match(app,/rememberCommittedAssets\(data\);\s*const clean=localDraftSerializer\.document\(data\);\s*if\(!await sealPermissionDraft/);
 assert.match(app,/useLayoutEffect\(\(\) => \{\s*const keyDown = \(e: KeyboardEvent\)/);
}

// Native application preferences are local only and must not enable Legacy writes.
assert.match(app,/const documentSyncEnabled=!demoMode&&\(remoteEnabled\|\|selfhostMode\)/);
assert.match(app,/const lectrisToolbarKey=sharedToolbarKey\+\(applicationServices\?"\.vnext":""\)/);
assert.match(app,/localStorage.getItem\(lectrisToolbarKey\)\?\?\(applicationServices\?localStorage.getItem\(sharedToolbarKey\):null\)/);
assert.match(app,/localStorage.getItem\(lectrisSavedLayoutKey\)\?\?\(applicationServices\?localStorage.getItem\(sharedSavedLayoutKey\):null\)/);
assert.match(app,/if \(!realBoardUI\) return initial.data.view;/);
assert.match(app,/viewRef.current = view;\s*if \(!realBoardUI\) return;/);
assert.match(app,/if \(!realBoardUI\) return;\s*const saveViewNow/);
