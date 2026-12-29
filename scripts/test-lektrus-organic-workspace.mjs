import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const canvas=read("src/LektrusOrganicCanvas.tsx");
const editor=read("src/LektrusOrganicEditorPanel.tsx");
const scienceEditor=read("src/LektrusScienceEditor.tsx");
const science=read("src/lektrusScienceCatalog.ts");
const registry=read("src/lektrusSubjectToolRegistry.ts");
const panel=read("src/LektrusSubjectToolsPanel.tsx");
const app=read("src/BoardApp.tsx");
const css=read("src/lektrusOrganicWorkspace.css");
const main=read("src/appEntry.tsx");
for(const [name,source] of [["organic canvas",canvas],["organic panel",editor],["science editor",scienceEditor],["board",app]]){
 const ast=ts.createSourceFile(name+".tsx",source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 assert.equal(ast.parseDiagnostics.length,0,name+": TSX syntax must be valid");
}
const active=science.slice(science.indexOf("export const scienceToolGroups"),science.indexOf("const legacyMolecules"));
assert.ok(active.includes('id:"chem-organic"'),"Organic editor stays available in chemistry");
assert.ok(!active.includes('id:"chem-molecules"'),"Remove the redundant molecules and bonds tool completely from the active catalogue");
assert.ok(science.includes('const legacyMolecules:ScienceToolGroup='),"Existing molecular diagrams must remain readable");
assert.ok(science.includes('legacyMolecules.templates.some('),"Open previously saved molecule graphs");
assert.ok(science.includes('if(id==="chem-molecules")return undefined;'),"Never create an object using the retired tool");
assert.ok(!panel.includes('"chem-molecules"'),"The chemistry tool picker cannot show retired molecules");
assert.ok(registry.includes("...scienceToolGroups.map"),"Active chemistry tools must be derived from visible science groups");
for(const title of ["Управление","Связи","Атомы","Циклы","Группы"])
 assert.ok(canvas.includes('title:"'+title+'"'),"Group the organic editing tools: "+title);
for(const feature of ["const beginGesture=","const endGesture=","const setZoom=","const fit=",
 "const redo=","const viewport=","setPointerCapture(e.pointerId)","getScreenCTM()","ctm.inverse()",
 'onPointerCancel={e=>','onPointerDown={e=>handleAtom','attachFunctionalGroup',
 'const addRing=','touches.current.size===2','onWheel']){
 // Wheel is handled with a non-passive native listener, so it is not a React prop.
 if(feature==="onWheel")assert.ok(canvas.includes('addEventListener("wheel",wheel,{passive:false})'));
 else assert.ok(canvas.includes(feature),"Organic editor interaction missing: "+feature);
}
assert.ok(canvas.includes('className="lektrus-organic-tools-grid"'),"Use a compact tool rail instead of a wrapping strip");
assert.ok(canvas.includes('className="lektrus-organic-stage-actions"'),"Expose undo, redo, zoom and fit");
assert.ok(canvas.includes('tool==="hand"'),"Allow panning with the hand tool");
assert.ok(canvas.includes("pendingBlankTouch.current")&&canvas.includes('e.pointerType==="touch"'),
 "Two-finger zoom must not leave an accidental atom at the first touch");
assert.ok(!canvas.includes("clamp(origin.x+2.15")&&!canvas.includes("clamp(pos.x+2.15"),
 "Organic structures must not be cut off by the old fixed canvas boundaries");
assert.ok(editor.includes('className="lektrus-organic-panel"'),"Use a dedicated full workspace modal");
assert.ok(editor.includes('Сохранить на доску'),"The editor saves into the existing board");
assert.ok(css.includes('height:calc(100dvh - 12px)')&&css.includes('grid-template-columns:226px minmax(0,1fr)'),
 "Full-height editor with a persistent sidebar");
assert.ok(css.includes('@media(max-width:840px)')&&css.includes('overflow-x:auto!important'),
 "Mobile tool rail scrolls without covering the canvas");
assert.ok(main.includes('import "./lektrusOrganicWorkspace.css";'),"Load workspace styles after old organic overrides");
assert.ok(scienceEditor.includes("onOrganicLiveChange")&&scienceEditor.includes("mergeEditedValue"),
 "Organic editor must merge concurrent edits");
assert.ok(app.includes("liveOrganicEditorUpdate(")&&app.includes("editorDiff(latest,updated)"),
 "Publish realtime graph updates to other board participants");
assert.ok(app.includes("finalizePhysicalEditor(next,true)"),
 "Only save a new organic object after explicit confirmation");
const load=(path,deps={})=>{const exports={};new Function("exports","require",ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exports,name=>deps[name]??{});return exports;};
const {captureOrganicAtom,resolveOrganicAtom,moveAnchoredOrganicAtom}=load("src/lektrusOrganicAtomIdentity.ts");
const {mergeEditedValue}=load("src/lektrusLiveEditorMerge.ts");
const point=(x,y)=>({x,y,label:"C",color:"#43566e"});
const [a,b,c,d]=[point(-4,0),point(-2,2),point(0,-2),point(2,1)];
const bond=(a,b)=>({a,b,kind:"segment",label:"",bondOrder:1});
const base={kind:"graph",graphPoints:[a,b,c,d],graphSegments:[bond(0,1),bond(1,2),bond(2,3)]};
const afterDelete={...base,graphPoints:[b,c,d],graphSegments:[bond(0,1),bond(1,2)]};
const current=mergeEditedValue(base,base,afterDelete);
const anchor=captureOrganicAtom(base.graphPoints,1);
assert.equal(resolveOrganicAtom(anchor,current.graphPoints),0,"selected atom follows its identity after earlier peer deletion");
assert.equal(resolveOrganicAtom(captureOrganicAtom(base.graphPoints,0),current.graphPoints),null,"deleted chosen atom must not select its successor");
const first={x:-1,y:3},second={x:-.5,y:2.5};
const moved=moveAnchoredOrganicAtom(current,anchor,[],first);
assert.deepEqual(moved.graphPoints,[{...b,...first},c,d]);assert.deepEqual(moved.graphSegments,afterDelete.graphSegments);
const continued=moveAnchoredOrganicAtom(moved,anchor,[first],second);
assert.deepEqual(continued.graphPoints,[{...b,...second},c,d],"queued local movement samples retain the original atom identity");
assert.deepEqual(continued.graphSegments,afterDelete.graphSegments,"moving atoms does not rewrite chemical bond references");
const missing={...current,graphPoints:[c,d]};
assert.equal(moveAnchoredOrganicAtom(missing,anchor,[first],second),missing,"deleted dragged atom must produce an exact no-op");
assert.equal(resolveOrganicAtom(anchor,[b,{...b},c,d]),null,"ambiguous equal old-format atoms cancel mutation");
assert.equal(resolveOrganicAtom(anchor,[c,d],[c]),null,"an old drag coordinate must not retarget a deleted atom to its original neighbour");
assert.equal(resolveOrganicAtom(anchor,[d,c,b]),2,"the original chosen atom survives reorder");
const stable=base.graphPoints.map((p,i)=>({...p,id:"atom-"+i}));
assert.equal(resolveOrganicAtom(captureOrganicAtom(stable,1),[{...stable[1],x:20,label:"N"},stable[2],stable[3]]),0,"existing explicit identity survives a peer coordinate/element edit");
assert.equal(resolveOrganicAtom(captureOrganicAtom(stable,1),[stable[1],{...stable[1]},stable[2]]),null,"duplicate ID is ambiguous");
assert.equal(resolveOrganicAtom(anchor,base.graphPoints.map(p=>({label:p.label,x:p.x,y:p.y,color:p.color}))),1,"JSON object key order is irrelevant");
assert.equal(resolveOrganicAtom(anchor,base.graphPoints.map((p,i)=>i===1?{...p,x:p.x+9}:p)),null,"unobserved id-less move cancels safely");
assert.equal(continued.graphPoints.some(p=>"id" in p),false,"keep legacy molecule wire format unchanged");
assert.ok(canvas.includes("moveAnchoredOrganicAtom(old,from,issued,pos)"),"actual updater uses anchor resolved against current React state");
assert.ok(canvas.includes("resolveOrganicAtom(closingAtom,points)")&&canvas.includes("closingAtom&&closingStart===null"),"long-lived close-cycle start is never a stale index");
const {createOrganicDraftState,receiveOrganicDraft,editOrganicDraft,drainOrganicDraft,mergeOrganicBoardEdit,captureOrganicHistory,restoreOrganicHistory}=load("src/lektrusOrganicLiveDraft.ts",{"./lektrusLiveEditorMerge":{mergeEditedValue}});
// React can run the incoming setState updater eagerly before the local
// useEffect from the old render. That render may still hold `current`.
// A passive editor must produce no outgoing delta for either direction.
let passive=createOrganicDraftState(current,current);
passive=receiveOrganicDraft(passive,continued);
assert.equal(passive.value,continued);
assert.deepEqual(drainOrganicDraft(passive).edits,[],"remote apply followed by prior render effect cannot echo the inverse edit");
passive=receiveOrganicDraft(passive,current);
assert.equal(passive.value,current);
assert.deepEqual(drainOrganicDraft(passive).edits,[],"remote Undo is not a local Undo");
passive=receiveOrganicDraft(passive,continued);
assert.equal(passive.value,continued);
assert.deepEqual(drainOrganicDraft(passive).edits,[],"remote Redo cannot be overwritten by its own acknowledgement");
let own=createOrganicDraftState(current,current);
own=editOrganicDraft(own,()=>moved,true);
own=editOrganicDraft(own,()=>continued,true);
let drained=drainOrganicDraft(own);
assert.deepEqual(drained.edits,[{before:current,next:continued}],"consecutive local pointer actions coalesce without duplicating intermediate saves");
assert.deepEqual(drainOrganicDraft(drained.state).edits,[],"drain is exactly once even if React replays the effect");
const acknowledged=receiveOrganicDraft(drained.state,continued);
assert.equal(acknowledged.value,continued);assert.deepEqual(drainOrganicDraft(acknowledged).edits,[]);
own=editOrganicDraft(acknowledged,()=>current,true);
drained=drainOrganicDraft(own);
assert.deepEqual(drained.edits,[{before:continued,next:current}],"explicit local Undo is still published");
own=receiveOrganicDraft(drained.state,current);
own=editOrganicDraft(own,()=>continued,true);
own=receiveOrganicDraft(own,continued);
drained=drainOrganicDraft(own);
assert.deepEqual(drained.edits,[{before:current,next:continued}],"ack before effect preserves exactly the explicit Redo, not a compensating save");
assert.equal(drained.state.value,continued);
const unsaved=editOrganicDraft(createOrganicDraftState(current,current),()=>continued,false);
assert.equal(unsaved.value,continued);assert.deepEqual(drainOrganicDraft(unsaved).edits,[],"new molecule remains local until Save");
const noop=editOrganicDraft(drained.state,v=>v,true);assert.equal(noop,drained.state);
assert.ok(scienceEditor.includes("onChange={changeOrganicDraft}")&&scienceEditor.includes("drainOrganicDraft(organicState.current)"));
assert.ok(!scienceEditor.includes("organicLocalPrevious.current"),"no stale-render/ref inequality can infer outgoing organic edits");
// The real Legacy student policy, not a permissive test stand-in, must
// accept the durable ordinary move. Optional teacher-only metadata is not
// manufactured by the organic projection or by its local undo stack.
const roleModel=load("src/lektrusBoardRolePreview.ts");
const {blockedStudentObjectEdits}=load("src/lektrusBoardObjectAuth.ts",{"./boardModel":{isInkItem:item=>item.kind==="pen"||item.kind==="marker"},"./lektrusBoardRolePreview":roleModel});
const oldMolecule={...current,id:"mol",createdBy:"teacher",text:"QA molecule",graphPurpose:"geometry",graphFigureId:"chem-organic-free"};
const localMove={...oldMolecule,graphPoints:continued.graphPoints};
const explicit=drainOrganicDraft(editOrganicDraft(createOrganicDraftState(oldMolecule,oldMolecule),()=>localMove,true)).edits;
assert.equal(explicit.length,1);
const durable=mergeOrganicBoardEdit(explicit[0].before,explicit[0].next,oldMolecule);
assert.deepEqual(durable.graphPoints,localMove.graphPoints);assert.deepEqual(durable.graphSegments,oldMolecule.graphSegments);
assert.equal(durable.id,oldMolecule.id);assert.equal(durable.createdBy,"teacher");
const protectedKeys=["scienceOrganicAnnotations","scienceOrganicShowSystematic","scienceOrganicShowTrivial"];
assert.ok(protectedKeys.every(key=>!Object.hasOwn(durable,key)),"old molecule keeps absent protected fields absent");
assert.deepEqual(blockedStudentObjectEdits([oldMolecule],[durable],"learner"),[],"actual student policy accepts ordinary point movement");
const undone=restoreOrganicHistory(durable,captureOrganicHistory(oldMolecule));
assert.ok(!Object.hasOwn(undone,"scienceOrganicAnnotations"));
assert.deepEqual(mergeOrganicBoardEdit(durable,undone,durable).graphPoints,oldMolecule.graphPoints);
assert.deepEqual(blockedStudentObjectEdits([durable],[undone],"learner"),[],"ordinary Undo on an older molecule cannot add forbidden notes");
const redone=restoreOrganicHistory(undone,captureOrganicHistory(durable));
assert.deepEqual(mergeOrganicBoardEdit(undone,redone,undone),durable);
assert.deepEqual(blockedStudentObjectEdits([undone],[redone],"learner"),[]);
const newer={...oldMolecule,scienceOrganicAnnotations:[{x:1,y:2,text:"Teacher note"}],scienceOrganicShowSystematic:true,scienceOrganicShowTrivial:false};
const newerMoved=mergeOrganicBoardEdit(newer,{...newer,graphPoints:localMove.graphPoints},newer);
for(const key of protectedKeys)assert.deepEqual(newerMoved[key],newer[key],"preserve explicit metadata: "+key);
assert.deepEqual(blockedStudentObjectEdits([newer],[newerMoved],"learner"),[]);
assert.deepEqual(restoreOrganicHistory(newerMoved,captureOrganicHistory(newer)),newer);
const concurrentlyAnnotated=mergeOrganicBoardEdit(oldMolecule,localMove,newer);
for(const key of protectedKeys)assert.deepEqual(concurrentlyAnnotated[key],newer[key],"leave peer-authored optional fields untouched");
const forbidden=mergeOrganicBoardEdit(newer,{...newer,scienceOrganicShowSystematic:false},newer);
assert.equal(blockedStudentObjectEdits([newer],[forbidden],"learner").length,1,"actual teacher-only flag changes remain forbidden to pupils");
assert.ok(app.includes("mergeOrganicBoardEdit(before,next,latest)")&&app.includes("editorDiff(latest,committed)"),"durable projection and preview use the accepted local item");

console.log("Organic workspace: responsive full-screen canvas, gestures, history, subject cleanup, realtime editing, anchored atoms and explicit local edit publication: OK");
