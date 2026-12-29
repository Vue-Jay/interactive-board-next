import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=name=>readFileSync(new URL("../src/"+name,import.meta.url),"utf8"),modules=Object.create(null),cache=new Map();
let quota=false;const storage={get length(){return cache.size},key:i=>[...cache.keys()][i]??null,getItem:k=>cache.get(k)??null,setItem:(k,v)=>{if(quota&&k.includes(".study-editor-conflicts.v"))throw Error("quota");cache.set(k,v);},removeItem:k=>cache.delete(k)};
function compile(body,tsx=false){const result=ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,...(tsx?{jsx:ts.JsxEmit.Preserve}:{})},reportDiagnostics:true});assert.equal(result.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,result.diagnostics?.map(d=>ts.flattenDiagnosticMessageText(d.messageText,"\n")).join("\n"));return result.outputText;}
function load(name){const ex={};modules["./"+name]=ex;new Function("exports","require","localStorage",compile(read(name+".ts")))(ex,key=>modules[key]??{},storage);return ex;}
load("imageCropGeometry");
const merge=load("lektrusLiveEditorMerge"),model=load("boardModel"),docMerge=load("lektrusBoardThreeWayMerge"),draft=load("boardDraftStorage"),sync=load("boardSync"),history=load("lektrusPersonalBoardHistory");
const canonical=items=>model.parseDocument(JSON.stringify({version:1,title:"scalar CAS QA",view:{x:0,y:0,zoom:1},items}));
const item=(kind,props={})=>({id:"target",kind,x:30,y:30,width:320,height:200,text:kind==="formula"?"old formula":"frame title",...(kind==="frame"?{notes:"old notes"}:{}),...props});
const target=(d)=>d.items.find(i=>i.id==="target");
const draftText="UNACKNOWLEDGED LOCAL SCALAR DRAFT",scope="board.qa.account.alice";
const collect=(b,l,p)=>merge.collectStudyEditorConflicts(b.items,l.items,p.items).conflicts;
const combine=(b,l,p)=>docMerge.mergeBoardDocumentEdits(b,l,p);
let seq=0,makeId=()=>String(++seq);
const fixtureList=[];
for(const kind of ["formula","frame"]){
 const field=kind==="formula"?"text":"notes",base=canonical([item(kind)]),local=canonical([item(kind,{[field]:draftText})]);
 for(const action of ["deleted","locked","replaced"]){
  const peer=canonical(action==="deleted"?[]:action==="locked"?[item(kind,{locked:true,[field]:"peer locked content",x:89})]:[item("text",{text:"replacement",x:89})]);
  const conflicts=collect(base,local,peer);assert.equal(conflicts.length,1);assert.equal(conflicts[0].reason,action==="locked"?"locked":"deleted");assert.equal(conflicts[0].local[field],draftText);
  const merged=combine(base,local,peer);canonical(merged.items);assert.deepEqual(merged.items,peer.items,"No replacement or write into unavailable object");
  const projection=docMerge.prepareCommittedBoardProjection(2,base.items,peer.items);
  assert.deepEqual(docMerge.projectCommittedBoardItems(projection,local.items),peer.items);
  const undo=history.applyPersonalBoardEdit(merged.items,history.personalBoardEdit(base.items,local.items),"undo");assert.equal(undo.changed,false);assert.deepEqual(undo.items,peer.items);
  fixtureList.push({kind,field,base,local,peer,action});
 }
 // Local draft and peer unrelated fields must survive normal available LWW.
 const unlocked=canonical([item(kind,{[field]:"peer other text",x:99})]);
 assert.equal(collect(base,local,unlocked).length,0);assert.equal(target(combine(base,local,unlocked))[field],draftText);assert.equal(target(combine(base,local,unlocked)).x,99);
 const samePeer=canonical([item(kind,{[field]:draftText,locked:true})]);
 assert.equal(collect(base,local,samePeer).length,0);assert.deepEqual(combine(base,local,samePeer).items,samePeer.items);
 // No manufactured write from absent note, new ID, already-ack local, or style-only.
 assert.equal(collect(base,base,canonical([])).length,0);
 assert.equal(collect(canonical([]),local,canonical([])).length,0);
 const styleOnly=canonical([item(kind,{fontSize:42,color:"#222222"})]);assert.equal(collect(base,styleOnly,canonical([])).length,0);
 // Even a mistakenly queued text write with a locked baseline is fenced.
 const alreadyLocked=canonical([item(kind,{locked:true})]),illegitimate=canonical([item(kind,{locked:true,[field]:draftText})]);
 assert.equal(collect(alreadyLocked,illegitimate,alreadyLocked).length,1);assert.deepEqual(combine(alreadyLocked,illegitimate,alreadyLocked).items,alreadyLocked.items);
}
const emptyBefore=canonical([item("frame",{notes:undefined})]),emptyAfter=canonical([item("frame",{notes:""})]);
assert.equal(collect(emptyBefore,emptyAfter,canonical([])).length,0);
console.log("6 unavailable target cases: real parse/merge/project/Undo preserve authoritative lock/deletion; unlocked LWW, no-op/ACK/new/style/no-note controls pass.");
// A different unrelated legal object keeps its local edit through the archive.
const c=fixtureList[0],shape={id:"shape",kind:"shape",x:1,y:2,width:40,height:30,text:""};
const b2=canonical([...c.base.items,shape]),l2=canonical([...c.local.items,{...shape,x:101}]),p2=canonical([...c.peer.items,{...shape,y:102}]);
const independent=combine(b2,l2,p2);assert.equal(independent.items.length,1);assert.equal(independent.items[0].x,101);assert.equal(independent.items[0].y,102);
console.log("Independent legal object survives a rejected scalar draft rebase.");
// One existing ledger preserves both old study entries and new scalar ones.
const cb=canonical([{...item("checklist"),checklistItems:["A"],checklistDone:[false]}]),cl=canonical([{...cb.items[0],checklistItems:["B"]}]);
const old=collect(cb,cl,canonical([])),newer=collect(c.base,c.local,c.peer);assert.equal(old.length,1);
cache.clear();quota=false;assert.ok(merge.archiveStudyConflictDrafts(scope,[...old,...newer],storage,makeId));assert.ok(merge.archiveStudyConflictDrafts(scope,[...old,...newer],storage,makeId));
let all=merge.readStudyConflictDrafts(scope,storage);assert.equal(all.length,2);assert.deepEqual(new Set(all.map(x=>x.kind)),new Set(["checklist","formula"]));assert.deepEqual(merge.readStudyConflictDrafts("board.qa.account.bob",storage),[]);
assert.equal([...cache.keys()].filter(k=>k.startsWith(scope+".study-editor-conflicts.v1.")).length,1);
assert.equal([...cache.keys()].filter(k=>k.startsWith(scope+".study-editor-conflicts.v2.")).length,1);
// An older study-only client scanning v1 still sees only its supported record.
assert.equal(JSON.parse(cache.get([...cache.keys()].find(k=>k.startsWith(scope+".study-editor-conflicts.v1.")))).kind,"checklist");
// Emulate the old reader's v1-only scope selection without requiring an
// external old checkout; an actual old-reader runtime check was also run.
const scalarKeys=[...cache.keys()].filter(k=>k.startsWith(scope+".study-editor-conflicts.v2."));
const archivedBefore=scalarKeys.map(k=>[k,cache.get(k)]);
const originalV1Storage={...storage,get length(){return [...cache.keys()].filter(k=>!k.startsWith(scope+".study-editor-conflicts.v2.")).length},
 key:i=>[...cache.keys()].filter(k=>!k.startsWith(scope+".study-editor-conflicts.v2."))[i]??null};
assert.deepEqual(merge.readStudyConflictDrafts(scope,originalV1Storage).map(r=>r.kind),["checklist"]);
assert.ok(merge.archiveStudyConflictDrafts(scope,old,originalV1Storage,makeId));
assert.deepEqual(scalarKeys.map(k=>[k,cache.get(k)]),archivedBefore);
// Locked records keep explicit peer lock metadata, invalid records fail closed.
const locked=collect(fixtureList[1].base,fixtureList[1].local,fixtureList[1].peer);assert.ok(merge.archiveStudyConflictDrafts(scope,locked,storage,makeId));assert.equal(merge.readStudyConflictDrafts(scope,storage).at(-1).remote.locked,true);
cache.set(scope+".study-editor-conflicts.v2.invalid",JSON.stringify({...locked[0],reason:"definition"}));assert.throws(()=>merge.readStudyConflictDrafts(scope,storage));cache.delete(scope+".study-editor-conflicts.v2.invalid");
console.log("Existing immutable account/board editor archive accepts mixed records, dedup, scope and strict scalar reason/lock validation.");
// Exercise actual App recognized-base reopening branch through actual draft
// serializer, parser/fingerprint, archive and local cache fallback.
const app=read("App.tsx"),start=app.indexOf("            if(!permissionRecoveryHold&&pending&&!sameAsServer(pending.document)){"),end=app.indexOf("            prepared={boardId:board.id",start);assert.ok(start>0&&end>start);
const startupCode=`return async function(){ let parsed=server,preserveLocalDraft=permissionRecoveryHold,tableRecoveryDrafts,studyRecoveryDrafts,studyStaleResponses=0;
 let pending=readBoardDraft(savedRaw);const serverSerialized=JSON.stringify(server),sameAsServer=candidate=>candidate===server||documentFingerprint(candidate)===documentFingerprint(server);
 ${app.slice(start,end)}
 return {parsed,preserveLocalDraft,tableRecoveryDrafts,studyRecoveryDrafts,localCacheFailed,serialized,dirty}; }`;
async function reopen({base,local,peer},permissionRecoveryHold=false){
 const savedRaw=draft.createBoardDraftSerializer().draft(local,base,1);
 cache.set(scope,savedRaw);
 const args={...merge,...model,...docMerge,...draft,...sync,server:peer,savedRaw,key:scope,remote:{version:2},board:{role:"owner"},mayEditMetadata:true,actorId:"alice",permissionRecoveryHold};
 const result=await new Function(...Object.keys(args),compile(startupCode))(...Object.values(args))();
 return {result,savedRaw};
}
for(const example of fixtureList){
 cache.clear();quota=true;let {result,savedRaw}=await reopen(example);assert.equal(result.preserveLocalDraft,true);assert.equal(result.localCacheFailed,true);assert.equal(result.studyRecoveryDrafts[0].local[example.field],draftText);assert.equal(cache.get(scope),savedRaw);assert.deepEqual(result.parsed,example.peer);assert.equal(cache.size,1);
 quota=false;({result}=await reopen(example));assert.equal(result.preserveLocalDraft,false);assert.equal(result.localCacheFailed,false);assert.equal(result.dirty,false);assert.equal(draft.readBoardDraft(cache.get(scope)),null);assert.deepEqual(model.parseDocument(cache.get(scope)),example.peer);assert.equal(merge.readStudyConflictDrafts(scope,storage)[0].local[example.field],draftText);
}
cache.clear();quota=false;let r=await reopen(c,true);assert.equal(cache.get(scope),r.savedRaw);assert.equal(cache.size,1);assert.equal(r.result.preserveLocalDraft,true);
console.log("Actual App reopen: missing target text archived BEFORE replacing cache; quota leaves exact pending bytes, retry succeeds; membership hold bypasses automatic recovery.");
// Actual BoardApp conflict branch pre-CAS fence, including its real remember
// helper storage and state handling. No fake merge; no browser yet.
const board=read("BoardApp.tsx"),part=(a,b)=>{const i=board.indexOf(a),j=board.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);return board.slice(i,j);};
const remember=part("  const rememberStudyConflicts=","  const downloadStudyRecovery=");
const receiver=part("        if(!authorityEditor){\n          const study=collectStudyEditorConflicts(","        const mergedItems=expandDocumentInk(merged);");
const receiveCode=remember+receiver+"\nreturn merged;";
function receive(example,unavailable){
 cache.clear();quota=unavailable;let panel=[],blocked=false;
 const args={...merge,...docMerge,viewerKey:scope,createId:makeId,setStudyRecoveryHidden:()=>{},setStudyRecoveryDrafts:fn=>{panel=fn(panel);},setStudyRecoveryBlocked:v=>{blocked=v;},authorityEditor:undefined,acknowledgedBoardData:{current:example.base},local:example.local,remote:example.peer,pendingRemote:{current:null},remoteSaveSuperseded:{current:false},maySupersede:true,row:{version:2},setSaveStatus:()=>{},setNotice:()=>{},localInkDeletes:{current:new Set()},isStudent:false,isBoardOwner:true,authUser:{id:"alice"}};
 const result=new Function(...Object.keys(args),compile(receiveCode))(...Object.values(args));return {result,args,panel,blocked};
}
for(const example of fixtureList){
 let out=receive(example,true);assert.equal(out.result,false);assert.equal(out.blocked,true);assert.equal(out.args.pendingRemote.current.version,2);assert.equal(out.args.remoteSaveSuperseded.current,true);assert.equal(out.panel[0].local[example.field],draftText);assert.equal(cache.size,0);
 out=receive(example,false);assert.deepEqual(out.result.items,example.peer.items);assert.equal(out.blocked,false);assert.equal(merge.readStudyConflictDrafts(scope,storage)[0].local[example.field],draftText);
}
assert.ok(board.indexOf("rememberStudyConflicts(study.conflicts)",board.indexOf("receiveRemote.current = row =>"))<board.indexOf("const merged=mergeBoardDocumentEdits",board.indexOf("receiveRemote.current = row =>")));
assert.match(board,/if\(membershipWrite.current.reconciling\)\{/);
for(const [name,body] of [["BoardApp.tsx",board],["App.tsx",app]])assert.equal(ts.createSourceFile(name,body,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX).parseDiagnostics.length,0);
console.log("Actual BoardApp pre-CAS storage gate: quota blocks/defer and retains proposal, recovery-before-merge succeeds; membership fence/order unchanged.");
