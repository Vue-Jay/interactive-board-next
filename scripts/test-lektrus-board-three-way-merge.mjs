import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const compile=path=>ts.transpileModule(read(path),{compilerOptions:{
 target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext
}}).outputText.replace(/^import[\s\S]*?from ["'][^"']+["'];\s*$/gm,"").replace(/^export /gm,"");
const edit=new Function(compile("src/lektrusLiveEditorMerge.ts")+
 "\nreturn {mergeEditedValue,legacyScalarTextBlocked};")();
const images=new Function(compile("src/imageCropGeometry.ts")+"\nreturn {mergeImageCropFrame};")();
const sync=new Function("expandDocumentInk","packDocumentInk","mergeEditedValue","legacyScalarTextBlocked","mergeLabBench","mergeImageCropFrame",
 compile("src/lektrusBoardThreeWayMerge.ts")+
 "\nreturn {mergeBoardItems,mergeBoardDocumentEdits,mergeDetachedBoardItem,prepareCommittedBoardProjection,projectCommittedBoardItems};")(
 data=>[...data.items,...(data.ink??[])],
 data=>({...data,items:data.items,ink:[]}),
 edit.mergeEditedValue,edit.legacyScalarTextBlocked,
 // The independent board-merge test exercises ordinary shapes only.
 // A separate chemical reset test supplies the real chemistry merger.
 ()=>{throw Error("Unexpected lab merge in ordinary board test")},images.mergeImageCropFrame
);
const item=(id,x=0,y=0,kind="shape")=>({id,x,y,width:100,height:100,kind,text:"",color:"#000"});
const base=[item("box"),item("pen",10,10,"pen"),item("eraserTarget",20,20,"pen")];
// A pen stroke added during another user's object movement must not disappear.
const local=[...base,item("newStroke",31,32,"pen")];
const remote=[{...base[0],x:300},base[1],base[2]];
let result=sync.mergeBoardItems(base,local,remote);
assert.equal(result.find(v=>v.id==="box").x,300);
assert.ok(result.some(v=>v.id==="newStroke"),"Local stroke survives remote move");
// Simultaneous new strokes from distinct participants are both kept.
result=sync.mergeBoardItems(base,[...base,item("localStroke",13,12,"pen")],
 [...base,item("remoteStroke",32,12,"pen")]);
assert.ok(result.some(v=>v.id==="localStroke")&&result.some(v=>v.id==="remoteStroke"));
// Read-side projection must show committed foreign geometry while the
// local write baseline is still held by an outstanding save.
const pendingLocal=item("pending-local",10,70,"pen"),peerCommitted=item("peer-committed",40,50,"pen");
const heldBase=base.slice(),heldLocal=[...base,pendingLocal];
const projection=sync.prepareCommittedBoardProjection(51,heldBase,[{...base[0],x:90},base[1],peerCommitted]);
const visible=sync.projectCommittedBoardItems(projection,heldLocal);
assert.deepEqual(visible.map(i=>i.id),["box","pen","peer-committed","pending-local"]);
assert.equal(visible[0].x,90);
assert.equal(visible.find(i=>i.id==="pending-local"),pendingLocal);
assert.deepEqual(heldLocal.map(i=>i.id),["box","pen","eraserTarget","pending-local"],"Projection cannot mutate the draft");
const nextLocal=[...heldLocal,{...item("next-local",50,80,"pen")}];
assert.deepEqual(sync.projectCommittedBoardItems(projection,nextLocal).map(i=>i.id),["box","pen","peer-committed","pending-local","next-local"]);
const erasedPeer=sync.prepareCommittedBoardProjection(52,heldBase,[base[0],base[1]]);
assert.ok(!sync.projectCommittedBoardItems(erasedPeer,nextLocal).some(i=>i.id==="peer-committed"),"Newer committed deletion wins");
assert.equal(sync.projectCommittedBoardItems(sync.prepareCommittedBoardProjection(53,base,base.map(i=>({...i}))),heldLocal)[0],heldLocal[0],"Unchanged objects retain local identity");
// Eraser deletes a stroke locally; another user's update must not recreate it.
result=sync.mergeBoardItems(base,base.filter(v=>v.id!=="eraserTarget"),
 [...base,item("remoteShape",53,32)]);
assert.ok(!result.some(v=>v.id==="eraserTarget"),"Erased stroke cannot reappear");
assert.ok(result.some(v=>v.id==="remoteShape"),"Unrelated remote objects preserved");
// Real race: a previously unacknowledged partial fragment has already been
// cut again locally when its older server checkpoint arrives.
const oldFragment=item("intermediate-fragment",10,10,"pen");
const finalFragment=item("final-fragment",10,20,"pen");
const erasedIds=new Set([oldFragment.id]);
const latePeer=[...base,oldFragment,peerCommitted];
const late=sync.prepareCommittedBoardProjection(54,base,latePeer);
assert.deepEqual(sync.projectCommittedBoardItems(late,[...base,finalFragment],erasedIds).map(i=>i.id),
 ["box","pen","eraserTarget","peer-committed","final-fragment"]);
assert.ok(sync.projectCommittedBoardItems(late,[...base,oldFragment],erasedIds).some(i=>i.id===oldFragment.id),"Explicit restoration remains possible");
 // Dragging and resizing a shared object while another participant changes its
// color must combine all independent fields, without teleporting the object.
result=sync.mergeBoardItems(base,[{...base[0],x:140,y:60,width:200},base[1],base[2]],
 [{...base[0],color:"#fa0"},base[1],base[2]]);
assert.deepEqual(result.find(v=>v.id==="box"),{...base[0],x:140,y:60,width:200,color:"#fa0"});
// A remote deletion must be retained if the local object remained unchanged.
result=sync.mergeBoardItems(base,base,base.slice(1));
assert.ok(!result.some(v=>v.id==="box"));
// Deletion wins over stale concurrent movement, regardless of object kind.
result=sync.mergeBoardItems(base,[{...base[0],x:24},...base.slice(1)],base.slice(1));
assert.ok(!result.some(v=>v.id==="box"));
for(const kind of ["sticky","text","shape","pen","marker","image","pdf","frame","connector","comment",
 "table","formula","graph","fraction","checklist","quiz","flashcard","cover","linkmedia","instrument"]){
 const original=item("original",0,0,kind);
 const edited={...original,x:200,text:"new content"};
 const peer={...original,y:90,color:"#f00"};
 const addition=item("local-creation",10,10,kind);
 const peerAddition=item("peer-creation",20,20,kind);
 const a=[original];
 const l=[edited,addition];
 const r=[peer,peerAddition];
 const combined=sync.mergeBoardItems(a,l,r);
 assert.deepEqual(combined.find(v=>v.id==="original"),{...edited,y:90,color:"#f00"},kind+" independent move/edit");
 assert.ok(combined.some(v=>v.id===addition.id)&&combined.some(v=>v.id===peerAddition.id),kind+" creation");
 assert.deepEqual(sync.mergeBoardItems(a,l,[peerAddition]).map(v=>v.id),[peerAddition.id,addition.id],kind+" remote deletion");
 assert.deepEqual(sync.mergeBoardItems(a,[addition],r).map(v=>v.id),[peerAddition.id,addition.id],kind+" local deletion");
}
// Same stroke, changing bounding box and simplified tail: never splice two
// coordinate systems together during conflict recovery.
const inkBase={...item("growing",10,10,"pen"),points:[{x:0,y:0},{x:10,y:10}]};
const inkLocal={...inkBase,x:0,width:110,points:[{x:10,y:0},{x:20,y:10},{x:0,y:20}]};
const inkPeer={...inkBase,width:110,color:"#f00",points:[{x:0,y:0},{x:10,y:10},{x:15,y:12}]};
const inkMerged=sync.mergeBoardItems([inkBase],[inkLocal],[inkPeer])[0];
assert.deepEqual(inkMerged,{...inkLocal,color:"#f00"},"Concurrent stroke checkpoints keep a single coordinate system");
const inkLonger={...inkLocal,width:120,points:[...inkLocal.points,{x:30,y:30}]};
assert.deepEqual(sync.mergeBoardItems([inkBase],[inkLocal],[inkLonger])[0],inkLonger,"A longer saved prefix cannot be rolled back");
assert.deepEqual(sync.mergeBoardItems(base,[base[2],base[0],base[1]],remote).map(v=>v.id),
 ["eraserTarget","box","pen"],"Layer changes survive independent remote edits");
assert.deepEqual(edit.mergeEditedValue({stickerInk:[{id:"stroke",color:"black"}]},
 {stickerInk:[{id:"stroke",color:"red"},{id:"new",color:"blue"}]}, {stickerInk:[]}),
 {stickerInk:[{id:"new",color:"blue"}]},"Deleted sticker ink cannot reappear");
// Board-level Undo and Redo are inverse three-way edits, not replacement
// snapshots. An unrelated student's new object survives both operations.
const owned={...item("student-own"),createdBy:"student-A"};
const byPeer={...item("peer-later"),createdBy:"student-B"};
const teacherItem={...item("teacher-original"),createdBy:"teacher-A"};
const beforeUndo=[teacherItem,owned];
const targetUndo=[teacherItem];
const withPeer=[teacherItem,owned,byPeer];
const undone=sync.mergeBoardItems(beforeUndo,targetUndo,withPeer);
assert.deepEqual(undone.map(x=>x.id),["teacher-original","peer-later"],
 "Undo removes only the local object, not a remote peer's new item");
const redone=sync.mergeBoardItems(targetUndo,beforeUndo,undone);
assert.deepEqual(redone.map(x=>x.id),["teacher-original","peer-later","student-own"],
 "Redo restores the authored item while keeping peer additions");

// Independent shared metadata edits are rebased too.
const doc=(items,title="Lesson",background="#fff")=>({
 version:1,title,subject:"Химия",background,backgroundShared:true,
 view:{x:0,y:0,zoom:1},items,ink:[],
});
assert.ok(!sync.mergeBoardDocumentEdits(doc(base),doc([...base,finalFragment]),doc(latePeer),erasedIds).items.some(i=>i.id===oldFragment.id),
 "Late intermediate fragment cannot reappear in the durable reconciled model");
const merged=sync.mergeBoardDocumentEdits(doc(base),
 doc(local,"Locally renamed"),doc(remote,"Lesson","#abc"));
assert.ok(merged.items.some(v=>v.id==="newStroke"));
assert.equal(merged.title,"Locally renamed");
assert.equal(merged.background,"#abc");
assert.equal(merged.items.find(v=>v.id==="box").x,300);
// A pupil move races a teacher lock. Roll back only locked geometry;
// permitted answers, independent ink and a later approved image survive.
const assignment={...item("locked-assignment",100,120,"checklist"),createdBy:"teacher",checklistDone:[false]};
const approved={...item("approved",660,384,"image"),createdBy:"teacher"};
const ownStroke=item("independent-stroke",5,6,"pen");
const pupilMove={...assignment,x:110,y:130,width:150,rotation:90,checklistDone:[true]};
const teacherLock={...assignment,locked:true};
const lockedRebase=sync.mergeBoardDocumentEdits(doc([assignment]),
 doc([pupilMove,ownStroke]),doc([teacherLock,approved]),undefined,true);
const lockedResult=lockedRebase.items.find(i=>i.id===assignment.id);
assert.equal(lockedResult.x,100);
assert.equal(lockedResult.y,120);
assert.equal(lockedResult.width,100);
assert.equal(lockedResult.rotation,undefined);
assert.equal(lockedResult.locked,true);
assert.deepEqual(lockedResult.checklistDone,[true]);
assert.ok(lockedRebase.items.some(i=>i.id===ownStroke.id));
assert.ok(lockedRebase.items.some(i=>i.id===approved.id));
const pupilImageMove=sync.mergeBoardDocumentEdits(doc([teacherLock,approved]),doc([teacherLock,{...approved,x:670}]),doc([approved]),undefined,true);
assert.equal(pupilImageMove.items.find(i=>i.id===approved.id).x,670);
assert.ok(!pupilImageMove.items.some(i=>i.id===assignment.id));
const teacherRebase=sync.mergeBoardDocumentEdits(doc([assignment]),doc([pupilMove]),doc([teacherLock]));
assert.equal(teacherRebase.items[0].x,110,"Do not change unrestricted teacher merge semantics");
// Closing and reopening with pending work uses the last confirmed document
// as base. Neither side's deletion is lost and new offline items survive.
const photo=item("photo",0,0,"image"),stroke=item("ink",0,0,"pen");
const reopened=sync.mergeBoardDocumentEdits(doc([photo,stroke]),
 doc([{...photo,x:80},item("offline-new")]),doc([{...stroke,x:45},item("peer-new")]));
assert.deepEqual(reopened.items.map(v=>v.id),["peer-new","offline-new"]);
const appSource=read("src/App.tsx");
assert.ok(appSource.includes("mergeBoardDocumentEdits(base,local,server)"));
assert.ok(appSource.includes('key+".recovery-backup"'));

const code=read("src/BoardApp.tsx"),roles=read("src/lektrusBoardRolePreview.ts");
const roleModule=new Function(compile("src/lektrusBoardRolePreview.ts")+
 "\nreturn {boardRoleCapabilities,isStudentProtectedBoardObject,canTransformStudentBoardObject,canUseBoardCreationTool};")();
const student=roleModule.boardRoleCapabilities({
 preview:"student",boardRole:"editor",accountRole:"student",isAppAdmin:false,adminMaintenance:false
});
const guest=roleModule.boardRoleCapabilities({
 preview:"actual",boardRole:"editor",accountRole:"student",isAppAdmin:false,adminMaintenance:false,isGuest:true
});
assert.ok(student.canEdit&&guest.canEdit);
for(const caps of [student,guest]){
 for(const kind of ["graph","formula","table"]){
  assert.equal(roleModule.isStudentProtectedBoardObject(kind,caps),false,
   "Existing "+kind+" editor is available to pupils");
 }
 for(const kind of ["graph","formula","quiz","frame","table","image","pdf","checklist"]){
  assert.ok(roleModule.canTransformStudentBoardObject(kind,caps),
   "A pupil must be able to move and resize an unlocked "+kind);
 }
 assert.ok(roleModule.isStudentProtectedBoardObject("quiz",caps),
  "Answer key remains teacher-only");
 assert.equal(roleModule.canUseBoardCreationTool("quiz",caps),false,
  "Students cannot author new graded assignments");
}
assert.ok(code.includes("mergeBoardDocumentEdits(acknowledgedBoardData.current,local,remote,localInkDeletes.current,isStudent&&!isBoardOwner,authUser.id)"));
assert.ok(code.includes("acknowledgedBoardData.current = data;"));
assert.ok(code.includes("acknowledgedBoardData.current = remote;"));
assert.ok(!code.includes("applyDocument(merged, true)"),"No destructive UI reset during remote conflict");
assert.ok(!code.includes("applyDocument(data, true)"),"No destructive UI reset on clean revisions");
assert.match(code,/if \(queued && !retryAfterFailure && boardMounted\.current\) \{\s*if\(!needsRebase\)void pushRemoteSnapshot\(snapshot\.current\?\?queued\);\s*else if\(deferred&&\(remoteVersion\.current\?\?-1\)>=deferred\.version\)/,
 "Stale snapshots cannot bypass a rebase; quiet accepted revisions must drain the newest queued work");
assert.ok(code.includes("deferred.version>(remoteVersion.current??-1)"));
assert.ok(code.includes("saving&&!maySupersede"),"Exact foreign successor bypasses the save wait");
assert.ok(code.includes("remoteSaveSuperseded.current||version<(remoteVersion.current??-1)"),"Late pipeline ACK cannot overwrite the accepted foreign revision");
assert.ok(code.includes("queuedRemoteSnapshot.current=maySupersede?merged:null"),"Local merged edits are retained until obsolete writer settles");
const heldConflict=code.indexOf("if(held?.document&&held.version>(remoteVersion.current??expectedVersion))");
const conflictRead=code.indexOf("const latest=await selfhostReadReconcileDocument(boardSummary.id,");
assert.ok(heldConflict>=0&&conflictRead>heldConflict,"Already received conflict revision is reused before shared HTTP recovery");
assert.ok(code.includes("held?.document&&held.version>=rebasedVersion"),"Rebased ACK also reuses a complete already-received revision");
assert.ok(code.includes("!remoteSaveInkMayRebase.current&&!!acknowledgedBoardData.current"),"Foreign successor is not proof of failure during a potentially rebased ink commit");
assert.ok(code.includes("acknowledgedBoardData.current=accepted;"),"Confirmed rebased local operation becomes a merge baseline before authoritative reconciliation");
assert.ok(code.includes("items: editing\n        ? itemsRef.current"),"Autosave uses synchronous model during RAF");
assert.ok(code.includes("const canTransformBoardObject="));
assert.ok(code.includes("boardLiveContent(entry.item,locallyHeld?undefined:live)"),"Realtime content must preserve durable geometry independently of sequenced poses");
assert.ok(code.includes("openGraphEditor(item);"),"Student can open subject editors");
const appAST=ts.createSourceFile("App.tsx",code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
assert.equal(appAST.parseDiagnostics.length,0);
console.log("Board collaboration: pen/eraser, simultaneous ink, move/resize, student/guest transforms and open editors: OK");

// Detached editor saves cannot recreate an existing deleted object, restore
// stale geometry, or bypass a lock applied while the modal was open.
for(const [field,oldValue,newValue] of [
 ["scienceAtomModel",{protons:1},{protons:2}],["sciencePeriodicHighlights",[1],[1,8]],
 ["scienceCircuit",{components:[]},{components:[{id:"c"}]}],["scienceMechanics",{bodies:[]},{bodies:[{id:"b"}]}],
 ["scienceOptics",{rays:[]},{rays:[{id:"r"}]}],["scienceOrganicAnnotations",[],[{id:"a",text:"bond"}]],
 ["scienceExperimentStage",0,1],["schoolDiagram",{kind:"geo-training",title:"Old"},{kind:"geo-training",title:"New"}],
 ["chartEntries",[{label:"A",value:1}],[{label:"A",value:2}]],["fractionNumerator",1,2],
]){
 const base={...item("detached",10,20,"graph"),[field]:oldValue,createdBy:"teacher"};
 const edit={...base,[field]:newValue};
 const peer={...base,x:600,rotation:45,color:"#112233",groupId:"peer-group"};
 assert.deepEqual(sync.mergeDetachedBoardItem(base,edit,peer,false,[field]),{...peer,[field]:newValue},field+" preserves peer geometry");
 assert.equal(sync.mergeDetachedBoardItem(base,edit,undefined,false,[field]),null,field+" cannot resurrect");
 assert.deepEqual(sync.mergeDetachedBoardItem(base,edit,undefined,true,[field]),edit,field+" explicit creation");
 assert.equal(sync.mergeDetachedBoardItem(base,edit,{...peer,locked:true},false,[field]),null,field+" respects peer lock");
}

 // A 4551-object board matching the production journal. Raw version patches
 // keep untouched remote item identities, but local/remote snapshots may
 // have distinct object identities. Count actual full item serializations.
let encodedItems=0;
const dense=Array.from({length:4551},(_,i)=>({...item("dense-"+i,i,0,"pen"),
 points:Array.from({length:24},(_,j)=>({x:j,y:j+i})),
 toJSON(){encodedItems++;const {toJSON,...value}=this;return value;}}));
const remoteDense=dense.map(value=>({...value}));
const cache=new WeakMap();
const firstProjection=sync.prepareCommittedBoardProjection(100,dense,remoteDense,cache);
assert.equal(encodedItems,9102,"First exact comparison must examine both item bodies");
const heldDense=[...dense,item("local-extra",3,4,"pen")];
for(let step=0;step<40;step++){
 const peer=item("peer-"+step,50,50,"pen");
 const projected=sync.prepareCommittedBoardProjection(101+step,dense,[...remoteDense,peer],cache);
 const displayed=sync.projectCommittedBoardItems(projected,heldDense);
 assert.equal(displayed.length,4553);
 assert.equal(displayed[0],dense[0]);
 assert.equal(displayed[4551],peer);
 assert.equal(displayed[4552],heldDense[4551]);
}
assert.equal(encodedItems,9102,"Repeated committed revisions must not serialize unchanged dense ink again");
const changedDense=[...remoteDense];
changedDense[25]={...changedDense[25],x:777};
const changedProjection=sync.prepareCommittedBoardProjection(150,dense,changedDense,cache);
assert.equal(sync.projectCommittedBoardItems(changedProjection,heldDense)[25].x,777);
assert.equal(firstProjection.remote[25],dense[25],"Projection snapshots stay immutable");
 // Check the optimized common-layer-order scan against the previous order
 // algorithm, with deterministic independent removals, additions and reorders.
function oldLayerOrder(base,local,remote){
 const oldIds=new Set(base.map(item=>item.id)),localIds=new Set(local.map(item=>item.id)),peerIds=new Set(remote.map(item=>item.id));
 const result=[...remote.filter(item=>!oldIds.has(item.id)||localIds.has(item.id)),
  ...local.filter(item=>!oldIds.has(item.id)&&!peerIds.has(item.id))];
 const surviving=new Set(result.map(item=>item.id));
 const shared=new Set(base.filter(item=>surviving.has(item.id)&&localIds.has(item.id)&&peerIds.has(item.id)).map(item=>item.id));
 const originalOrder=base.filter(item=>shared.has(item.id)).map(item=>item.id);
 const localOrder=local.filter(item=>shared.has(item.id)).map(item=>item.id);
 if(JSON.stringify(originalOrder)===JSON.stringify(localOrder))return result.map(item=>item.id);
 let cursor=0;return result.map(item=>shared.has(item.id)?localOrder[cursor++]:item.id);
}
let rng=0x5eed;
const rand=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/2**32;};
for(let round=0;round<300;round++){
 const baseline=Array.from({length:30},(_,i)=>item("baseline-"+i));
 const local=baseline.filter(()=>rand()>.2),remote=baseline.filter(()=>rand()>.2);
 for(let i=local.length-1;i>0;i--)if(rand()<.4){const j=Math.floor(rand()*(i+1));[local[i],local[j]]=[local[j],local[i]];}
 for(let i=remote.length-1;i>0;i--)if(rand()<.4){const j=Math.floor(rand()*(i+1));[remote[i],remote[j]]=[remote[j],remote[i]];}
 local.splice(Math.floor(rand()*(local.length+1)),0,item("local-new"));
 remote.splice(Math.floor(rand()*(remote.length+1)),0,item("peer-new"));
 const expected=oldLayerOrder(baseline,local,remote);
 assert.deepEqual(sync.mergeBoardItems(baseline,local,remote).map(item=>item.id),expected);
 assert.deepEqual(sync.projectCommittedBoardItems(sync.prepareCommittedBoardProjection(round,baseline,remote),local).map(item=>item.id),expected);
}
console.log("Dense committed projection: 4551 objects, 40 revisions, no repeated full item encoding; 300 order/delete/add cases: OK");

// Both users cut descendants of the SAME original ink. The saved model must
// converge to the intersection of survivors, never to a union of random IDs.
const eraser=new Function(compile("src/inkEraser.ts")+"\nreturn {eraseInkAlongPath};")();
const brush=x=>[{x,y:-80},{x,y:80}];
const strokeLine=(id,y=0)=>({id,kind:"marker",x:-3,y:y-3,width:1006,height:6,weight:6,color:"#3444aa",text:"",createdBy:"owner",points:[{x:3,y:3},{x:1003,y:3}]});
const line=strokeLine("shared-root");
const left=eraser.eraseInkAlongPath([line],brush(300),8).map(i=>({...i,createdBy:"owner"}));
const right=eraser.eraseInkAlongPath([line],brush(700),8).map(i=>({...i,createdBy:"guest"}));
const coverage=items=>items.flatMap(i=>i.kind==="marker"?[[Math.round((i.x+i.points[0].x)*1e5)/1e5,Math.round((i.x+i.points.at(-1).x)*1e5)/1e5]]:[]).sort((a,b)=>a[0]-b[0]);
const expected=coverage(eraser.eraseInkAlongPath(eraser.eraseInkAlongPath([line],brush(300),8),brush(700),8));
assert.equal(expected.length,3);
const both=sync.mergeBoardItems([line],left,right,"owner");
assert.deepEqual(coverage(both),expected,"both erased intervals survive simultaneous rebase");
assert.deepEqual(coverage(sync.mergeBoardItems([line],right,left,"guest")),expected,"geometry converges in both merge orders");
assert.deepEqual(coverage(sync.projectCommittedBoardItems(sync.prepareCommittedBoardProjection(2,[line],right),left)),expected,"pending committed projection cannot restore removed parts");
assert.deepEqual(sync.mergeBoardItems([line],[],right),[],"whole-stroke deletion defeats a concurrent partial cut");
assert.deepEqual(sync.mergeBoardItems([line],left,[]),[],"peer whole-stroke deletion defeats a concurrent partial cut");
assert.equal(sync.mergeBoardItems([line],left,[line]).length,2,"single cut still uses native local fragment IDs");
assert.equal(sync.mergeBoardItems([line],left,right,"owner").filter(i=>!left.includes(i)&&!right.includes(i)).every(i=>i.createdBy==="owner"),true);
const sameLeft=eraser.eraseInkAlongPath([line],brush(300),8);
const sameRight=eraser.eraseInkAlongPath([line],brush(300),8);
assert.equal(sync.mergeBoardItems([line],sameLeft,sameRight).length,2,"identical simultaneous cuts produce two, not four pieces");
// Dense crossed sweeps, with a stale local edit repeatedly rebased against remote
// checkpoints. Count stays bounded by the actual geometry, never exponential.
let agreed=Array.from({length:48},(_,i)=>strokeLine("root-"+i,i*8-188));
const sweep=x=>[{x,y:-250},{x,y:250}];
for(let step=0;step<28;step++){
 const x=20+step*35;
 const a=eraser.eraseInkAlongPath(agreed,sweep(x),2);
 const b=eraser.eraseInkAlongPath(agreed,sweep(x+12),2);
 const next=sync.mergeBoardItems(agreed,a,b,"owner");
 assert.ok(next.length<=48*(2*step+3),"geometric bound of cut fragments");
 const exact=eraser.eraseInkAlongPath(eraser.eraseInkAlongPath(agreed,sweep(x),2),sweep(x+12),2);
 const ranges=list=>list.map(i=>[i.inkRoot??i.id,...coverage([i])[0]]).sort((a,b)=>String(a).localeCompare(String(b)));
 assert.deepEqual(ranges(next),ranges(exact),"concurrent cuts must equal their sequential geometric union");
 agreed=next;
}
console.log("Concurrent Legacy eraser lineage: 48 strokes, 56 crossing passes, "+agreed.length+" final fragments; exact expected coverage.");

// A root may have surviving fragments on both sides of an unrelated layer
// (e.g. because earlier disjoint server patches inserted peer work between
// them). Subsequent merge must not regroup the root at one slot.
{
 const original=strokeLine("interleaved-root");
 const split=eraser.eraseInkAlongPath([original],brush(500),8);
 const [first,second]=split;
 const middle={...item("unrelated-between"),kind:"shape"};
 const last={...item("last-layer"),kind:"text"};
 const base=[first,middle,second,last];
 const local=eraser.eraseInkAlongPath(base,brush(250),8);
 const remote=eraser.eraseInkAlongPath(base,brush(750),8);
 const both=sync.mergeBoardItems(base,local,remote,"owner");
 const middleIndex=both.findIndex(i=>i.id===middle.id);
 const lastIndex=both.findIndex(i=>i.id===last.id);
 assert.equal(middleIndex,2,"first pair stays at first remote source slot");
 assert.equal(lastIndex,5,"second pair stays after the unrelated shape");
 assert.deepEqual(coverage(both),coverage(eraser.eraseInkAlongPath(local,brush(750),8)));
 const shown=sync.projectCommittedBoardItems(sync.prepareCommittedBoardProjection(20,base,remote),local);
 assert.equal(shown.findIndex(i=>i.id===middle.id),2,"presentation uses the same source slots");
 const peerAddition={...item("peer-added-layer"),kind:"text"};
 const oneSided=sync.mergeBoardItems(base,local,[...base,peerAddition],"owner");
 assert.equal(oneSided.findIndex(i=>i.id===middle.id),2,"only local cut anchors descendants in original layer");
 assert.equal(oneSided[3].id,second.id,"untouched sibling retains authoritative slot");
 assert.equal(oneSided.at(-1).id,peerAddition.id,"peer addition retains its layer");
 console.log("Concurrent erase: anchored existing fragments and new pieces preserve unrelated layer order");
}
