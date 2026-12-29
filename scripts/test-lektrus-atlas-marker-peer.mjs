/** Atlas marker editors keep a detached local draft until Save. Their
 * validated marker IDs, not the ordinal positions in the array, define the
 * target of a teacher's edit or deletion. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
const cache=new Map();
function load(file){
 const resolved=path.resolve(file);
 if(cache.has(resolved))return cache.get(resolved).exports;
 const mod={exports:{}};cache.set(resolved,mod);
 const js=ts.transpileModule(fs.readFileSync(resolved,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2023}}).outputText;
 new Function("require","module","exports",js)(name=>{
  if(!name.startsWith("."))throw Error("Unexpected "+name);
  return load(path.resolve(path.dirname(resolved),name+".ts"));
 },mod,mod.exports);
 return mod.exports;
}
const {createAtlasDocument,validAtlasDocument}=load("src/lektrusAtlasModel.ts");
const {mergeDetachedBoardItem,mergeBoardDocumentEdits}=load("src/lektrusBoardThreeWayMerge.ts");
const {mergeEditedValue,editorDiff,applyEditorOps}=load("src/lektrusLiveEditorMerge.ts");
const {parseDocument}=load("src/boardModel.ts");
const {personalBoardEdit,applyPersonalBoardEdit,undoCollaborativeValue}=load("src/lektrusPersonalBoardHistory.ts");
const marker=(id,lat,lon)=>({id,title:`Метка ${id}`,description:"",lat,lon,year:1914});
const [a,b,c,d]=[marker("qa-a",15,40),marker("qa-b",20,45),marker("qa-c",35,20),marker("qa-d",-10,-20)];
const doc=item=>({version:1,title:"Atlas QA",view:{x:0,y:0,zoom:1},items:[item]});
const shell=(diagram,scope)=>({id:`atlas-${scope}`,kind:"graph",x:200,y:130,width:650,height:420,text:diagram.title,graphPurpose:"geometry",graphFigureId:scope==="history"?"history-atlas":"maps-atlas",schoolDiagram:diagram});
const slots=markers=>Object.fromEntries(markers.map(m=>[m.id,m]));
for(const scope of ["geography","history"]){
 const source={...createAtlasDocument(scope),markers:[a,b,c]};
 const localRemove={...source,markers:source.markers.filter(m=>m.id!==a.id)};
 // Maps editor onChange changes a marker by ID. The other teacher renames B,
 // changes its coordinate, and adds D while the first detached draft is open.
 const editedB={...b,title:"Исправленная метка B",lon:48,description:"Сохранить пояснение"};
 const peerEdit={...source,markers:[...source.markers.map(m=>m.id===b.id?editedB:m),d],showGrid:true};
 const base=shell(source,scope),mine=shell(localRemove,scope),theirs=shell(peerEdit,scope);
 assert.ok([source,localRemove,peerEdit].every(validAtlasDocument));
 const expected=[editedB,c,d];
 const saved=mergeDetachedBoardItem(base,mine,theirs,false,["text","schoolDiagram"]);
 console.log(JSON.stringify({scope,actual:saved.schoolDiagram.markers.map(m=>[m.id,m.title,m.lon]),expected:expected.map(m=>[m.id,m.title,m.lon])}));
 assert.deepEqual(slots(saved.schoolDiagram.markers),slots(expected),"Detached Save must preserve the peer edit and peer addition while deleting A");
 for(const [first,second] of [[mine,theirs],[theirs,mine]]){
  const merged=mergeDetachedBoardItem(base,first,second,false,["text","schoolDiagram"]);
  assert.deepEqual(slots(merged.schoolDiagram.markers),slots(expected));
  assert.equal(merged.schoolDiagram.showGrid,true,"Unrelated atlas setting survives");
  assert.ok(validAtlasDocument(merged.schoolDiagram));
  const durable=mergeBoardDocumentEdits(doc(base),doc(first),doc(second)).items[0];
  assert.deepEqual(slots(durable.schoolDiagram.markers),slots(expected),"CAS rebase preserves the same marker intent");
  assert.deepEqual(slots(parseDocument(JSON.stringify(doc(durable))).items[0].schoolDiagram.markers),slots(expected),"Saved board reopens with exact named markers");
 }
 // Edit B after a peer deletes B: deletion wins; independent C title remains.
 const deletedB={...source,markers:[a,c]};
 const editBoth={...source,markers:[a,editedB,{...c,title:"C исправлена"}]};
 const expectedDelete=[a,{...c,title:"C исправлена"}];
 for(const [first,second] of [[deletedB,editBoth],[editBoth,deletedB]])
  assert.deepEqual(slots(mergeEditedValue(source,first,second).markers),slots(expectedDelete));
 // The realtime delta encoder must address the same stable ID, and a delayed
 // edit may not recreate the deleted marker through the existing receiver.
 const packet=JSON.parse(JSON.stringify(editorDiff(source,editBoth)));
 assert.ok(packet.some(op=>op.kind==="upsert-id"&&op.id===b.id&&op.path.join(".")==="markers"));
 assert.deepEqual(slots(applyEditorOps(deletedB,packet).markers),slots(expectedDelete));
 const delPacket=editorDiff(source,deletedB);
 assert.ok(delPacket.some(op=>op.kind==="remove-id"&&op.id===b.id&&op.path.join(".")==="markers"));
 assert.deepEqual(slots(applyEditorOps(editBoth,delPacket).markers),slots(expectedDelete));
 // Actual board Undo/Redo must reverse the teacher's own deletion only;
 // later edits to C and a new E belong to the peer and are preserved.
 const ownDeletion=personalBoardEdit([theirs],[saved]);assert.ok(ownDeletion);
 const laterC={...c,title:"Peer later C"},e=marker("qa-e",12,13);
 const later=shell({...saved.schoolDiagram,markers:[editedB,laterC,d,e]},scope);
 const undone=applyPersonalBoardEdit([later],ownDeletion,"undo");
 assert.ok(undone.changed);assert.deepEqual(slots(undone.items[0].schoolDiagram.markers),slots([a,editedB,laterC,d,e]));
 const redone=applyPersonalBoardEdit(undone.items,ownDeletion,"redo");
 assert.ok(redone.changed);assert.deepEqual(slots(redone.items[0].schoolDiagram.markers),slots([editedB,laterC,d,e]));
 const ownEdit=personalBoardEdit([base],[shell({...source,markers:[a,editedB,c]},scope)]);assert.ok(ownEdit);
 const noRevive=applyPersonalBoardEdit([shell(deletedB,scope)],ownEdit,"undo");
 assert.deepEqual(slots(noRevive.items[0].schoolDiagram.markers),slots([a,c]),"Undo cannot restore a peer-deleted edited marker");
 assert.deepEqual(slots(undoCollaborativeValue(editBoth,source,deletedB).markers),slots([a,c]),"Shared inverse likewise never revives a deleted marker");
}
// There are no valid persisted ID-less or duplicate Atlas markers (both
// validators require uniqueness). A malformed older draft must not fall
// into ID-map deduplication or positional guessing during a concurrent merge.
const atlas=createAtlasDocument("history");
const invalidFixtures=[
 [{title:"A"},{title:"B"}],
 [{id:"duplicate",title:"A"},{id:"duplicate",title:"B"}],
 [{id:"",title:"A"},{id:"B",title:"B"}],
];
for(const marks of invalidFixtures){
 const base={...atlas,markers:marks};
 const mine={...base,markers:[marks[1]],showLabels:false};
 const peer={...base,markers:[marks[0],{...marks[1],title:"peer B"}],showGrid:true};
 assert.equal(validAtlasDocument(base),false);
 const merged=mergeEditedValue(base,mine,peer);
 assert.deepEqual(merged.markers,peer.markers,"Ambiguous atlas conflict retains latest list without targeting a bogus ID");
 assert.equal(merged.showLabels,false);assert.equal(merged.showGrid,true);
 assert.deepEqual(mergeEditedValue(base,mine,{...base,showGrid:true}).markers,mine.markers,"No conflict on marker list keeps established one-sided edit");
 assert.ok(editorDiff(base,mine).every(op=>op.kind!=="upsert-id"&&op.kind!=="remove-id"),"Invalid marker list produces no ID-addressed mutation");
 const otherKind=mergeEditedValue({kind:"unrelated",markers:marks},{kind:"unrelated",markers:mine.markers},{kind:"unrelated",markers:peer.markers});
 assert.deepEqual(otherKind.markers,mine.markers,"Unrelated positional marker array keeps pre-existing fallback behavior");
}
console.log("Geographic/historical atlas marker identity, detached saves, durable CAS, deletion and exact readback OK.");
