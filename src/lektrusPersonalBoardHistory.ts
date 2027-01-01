import {cachedStickerVisualBounds} from './stickerInk';
import type {Item} from "./boardModel";
import {imageCropFrameFields,undoImageCropFrame} from "./imageCropGeometry";

/**
 * An operation belongs to the viewer who COMMITTED it, not to the author
 * of every affected object. Students are allowed to move a teacher's
 * unlocked object and erase shared ink, but Undo must never roll back a
 * separate participant's later changes.
 */
type InkHistoryFamily={root:string;before:Item[];after:Item[]};
export type PersonalBoardEdit={before:Item[];after:Item[];beforeOrder?:string[];afterOrder?:string[];inkFamilies?:InkHistoryFamily[];inkGesture?:string;coveredInkRoots?:readonly string[];nativeEraseOrder?:{before:string[];after:string[]};nativeLayoutOrder?:{before:string[];after:string[];beforeFence:string;afterFence:string}};
/** Geometry and attachment scope only; no source text or answer contents.
 * An exact layout redo must not enclose a peer's moved object or create a
 * page spread against a different original page/asset. */
export function nativeLayoutOrderFence(items:readonly Item[]):string{return JSON.stringify(items.map(i=>[i.id,i.kind,i.x,i.y,i.width,i.height,i.rotation??0,!!i.hidden,!!i.locked,i.groupId??null,i.connectorStartBinding?[i.connectorStartBinding.itemId,i.connectorStartBinding.nx,i.connectorStartBinding.ny]:null,i.connectorEndBinding?[i.connectorEndBinding.itemId,i.connectorEndBinding.nx,i.connectorEndBinding.ny]:null,i.assetId??null,i.kind==='pdf'?[i.pdfPage??1,i.name??null,i.mime??null]:i.kind==='image'?[i.name??null,i.mime??null,i.imageSourceAspect??null,i.imageCrop?[i.imageCrop.x,i.imageCrop.y,i.imageCrop.width,i.imageCrop.height]:null]:null,i.presentationOrder??null,i.kind==='cover'?[!!i.coverOpen,i.coverOpacity??1]:null,!!i.inkMasks?.length,i.inkRoot??null,i.stickerInk?.length?cachedStickerVisualBounds(i):null,i.instrumentType??null,i.instrumentScale??null,i.weight??null,i.arrowHeadSize??null]));}
export function nativeLayoutOrderFor(before:readonly Item[],after:readonly Item[]){return {before:before.map(i=>i.id),after:after.map(i=>i.id),beforeFence:nativeLayoutOrderFence(before),afterFence:nativeLayoutOrderFence(after)};}
const historyInkRoot=(item:Item|undefined)=>item&&(item.kind==="pen"||item.kind==="marker")?
 (item.inkRoot??item.id):undefined;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
// JSONB and the board parser reorder keys. Equality must describe content,
// including nested point objects, not the insertion order of properties.
const same=(a:unknown,b:unknown):boolean=>{
 if(a===b)return true;
 if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((v,i)=>same(v,b[i]));
 if(!record(a)||!record(b))return false;
 const keys=Object.keys(a).filter(k=>a[k]!==undefined);
 const other=Object.keys(b).filter(k=>b[k]!==undefined);
 return keys.length===other.length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
};
type Identified=Record<string,unknown>&{id:string};
const idList=(v:unknown):v is Identified[]=>Array.isArray(v)&&v.every(x=>record(x)&&typeof x.id==="string"&&!!x.id)&&new Set(v.map(x=>x.id)).size===v.length;
type InverseResult={value:unknown;changed:boolean;conflicts:number};

// Compare against what this participant actually wrote, recursively. An
// independent edit to a peer's sticker stroke, atlas mark or circuit element
// must not block undo of our own element or be reverted by it.
function inverseValue(expected:unknown,desired:unknown,live:unknown):InverseResult{
 if(same(expected,desired))return {value:live,changed:false,conflicts:0};
 if(same(expected,live))return {value:desired,changed:true,conflicts:0};
 if(record(expected)&&record(desired)&&record(live)){
  const result={...live};let changed=false,conflicts=0;
  // Assignment answers must be undone as a coherent unit and only against
  // the original source. A later peer edit to one response field must not
  // leave a mixture of the old answer and a new exercise.
  const grouped=new Set<string>();
  if(expected.kind===desired.kind&&expected.kind===live.kind){
   const kind=expected.kind;
   const subjectTask=kind==="task"&&typeof expected.id==="string"&&expected.id===desired.id&&expected.id===live.id;
   const taskSource=["format","activity","prompt","details"];
   const taskResponses=["activityResponse","answer","russianWork","workedSolution"];
   const taskSourceChanged=subjectTask&&taskSource.some(k=>!same(expected[k],desired[k])||!same(expected[k],live[k]));
   const source=subjectTask?taskSourceChanged?taskSource:[]:kind==="sentence-builder"?["parts"]:kind==="geo-training"?["exercise","relation","reverse","countryCodes"]:
     kind==="flashcards"?["cards","direction"]:kind==="orthography"?["questions"]:kind==="place-value"?["base"]:[];
   const answer=subjectTask?taskResponses:kind==="sentence-builder"?["answerOrder","answerChecked"]:kind==="geo-training"?["practice"]:
     kind==="flashcards"||kind==="orthography"?["response"]:kind==="place-value"?["digits"]:[];
   if(source.length&&answer.length){
    const keys=[...source,...answer];keys.forEach(k=>grouped.add(k));
    if(keys.some(k=>!same(expected[k],desired[k]))){
     if(keys.every(k=>same(expected[k],live[k]))){
      for(const k of keys)if(!same(expected[k],desired[k])){
       if(desired[k]===undefined)delete result[k];else result[k]=desired[k];
       changed=true;
      }
     }else conflicts++;
    }
   }
   // When the task source is unchanged, independent written fields can
   // still be undone separately. Interactive check and selection stay atomic.
   if(subjectTask&&!taskSourceChanged){
    grouped.add("activityResponse");
    if(!same(expected.activityResponse,desired.activityResponse)){
     if(same(expected.activityResponse,live.activityResponse)){
      if(desired.activityResponse===undefined)delete result.activityResponse;
      else result.activityResponse=desired.activityResponse;
      changed=true;
     }else conflicts++;
    }
   }
   // Syntax words carry both teacher text and pupil role. Independent
   // markings may still undo independently, but not across a replaced word.
   if(kind==="syntax"&&Array.isArray(expected.words)&&Array.isArray(desired.words)&&Array.isArray(live.words)&&
      expected.words.every(record)&&desired.words.every(record)&&live.words.every(record)){
    const sourceOf=(words:Record<string,unknown>[])=>words.map(w=>[w.id,w.text]);
    if(!same(sourceOf(expected.words),sourceOf(desired.words))||!same(sourceOf(expected.words),sourceOf(live.words))){
     grouped.add("words");
     if(!same(expected.words,desired.words)){
      if(same(expected.words,live.words)){result.words=desired.words;changed=true;}
      else conflicts++;
     }
    }
   }
  }
  for(const key of new Set([...Object.keys(expected),...Object.keys(desired)])){
   if(grouped.has(key))continue;
   if(key==="id"||key==="createdBy"||key==="__proto__"||key==="constructor"||key==="prototype")continue;
   const next=inverseValue(expected[key],desired[key],live[key]);
   conflicts+=next.conflicts;
   if(!next.changed)continue;
   if(next.value!==undefined||Object.hasOwn(desired,key))result[key]=next.value;else delete result[key];
   changed=true;
  }
  return {value:changed?result:live,changed,conflicts};
 }
 const expectedList=expected===undefined?[]:expected;
 const desiredList=desired===undefined?[]:desired;
 if(idList(expectedList)&&idList(desiredList)&&idList(live)){
  const old=new Map(expectedList.map(x=>[x.id,x])),target=new Map(desiredList.map(x=>[x.id,x]));
  const result=new Map(live.map(x=>[x.id,x]));
  let changed=false,conflicts=0;
  for(const id of new Set([...old.keys(),...target.keys()])){
   const next=inverseValue(old.get(id),target.get(id),result.get(id));
   conflicts+=next.conflicts;
   if(!next.changed)continue;
   if(next.value===undefined)result.delete(id);else result.set(id,next.value as Identified);
   changed=true;
  }
  // Stable IDs permit independent additions/deletions. Preserve live slots;
  // never impose an obsolete array order on a collaborator's new element.
  const shared=new Set(expectedList.filter(x=>target.has(x.id)&&result.has(x.id)).map(x=>x.id));
  const oldOrder=expectedList.filter(x=>shared.has(x.id)).map(x=>x.id);
  const nextOrder=desiredList.filter(x=>shared.has(x.id)).map(x=>x.id);
  const items=[...result.values()];
  if(!same(oldOrder,nextOrder)){
   const liveOrder=items.filter(x=>shared.has(x.id)).map(x=>x.id);
   if(!same(liveOrder,oldOrder))conflicts++;
   else{
    let index=0;
    for(let i=0;i<items.length;i++)if(shared.has(items[i].id))items[i]=result.get(nextOrder[index++])!;
    changed=true;
   }
  }
  return {value:changed?(desired===undefined&&!items.length?undefined:items):live,changed,conflicts};
 }
 // Positional arrays (including pen geometry and non-ID graph vertices)
 // cannot safely be merged when another participant changed their structure.
 return {value:live,changed:false,conflicts:1};
}

export function personalBoardEdit(before:readonly Item[],after:readonly Item[]):PersonalBoardEdit|null{
 const old=new Map<string,Item>(),next=new Map<string,Item>();
 for(const item of before)old.set(item.id,item);
 for(const item of after)next.set(item.id,item);
 const touched=new Set<string>(),beforeTouched:Item[]=[],afterTouched:Item[]=[];
 // Compare existing objects exactly once; a second reverse equality check
 // needlessly walks every point of large structurally equal strokes.
 for(const item of before)if(!same(item,next.get(item.id))){
  touched.add(item.id);beforeTouched.push(item);
 }
 let cursor=0,reordered=false;
 for(const item of after){
  if(touched.has(item.id)||!old.has(item.id))afterTouched.push(item);
  if(!old.has(item.id))continue;
  if(!reordered){
   while(cursor<before.length&&!next.has(before[cursor].id))cursor++;
   if(before[cursor]?.id!==item.id)reordered=true;
   else cursor++;
  }
 }
 if(!beforeTouched.length&&!afterTouched.length&&!reordered)return null;
 // A partial erase replaces one ID with several fragments. The inverse
 // must compare the complete lineage, including untouched siblings, before
 // restoring any removed ID. A peer can cut the same original into new IDs.
 const familyRoots=new Set<string>();
 for(const item of beforeTouched)if(!next.has(item.id)){
  const root=historyInkRoot(item);if(root!==undefined)familyRoots.add(root);
 }
 for(const item of afterTouched)if(!old.has(item.id)){
  const root=historyInkRoot(item);if(root!==undefined)familyRoots.add(root);
 }
 const families=new Map<string,InkHistoryFamily>();
 for(const root of familyRoots)families.set(root,{root,before:[],after:[]});
 if(families.size){
  for(const item of before){const root=historyInkRoot(item);if(root!==undefined)families.get(root)?.before.push(item);}
  for(const item of after){const root=historyInkRoot(item);if(root!==undefined)families.get(root)?.after.push(item);}
 }
 return {
  before:beforeTouched,
  after:afterTouched,
  ...(families.size?{inkFamilies:[...families.values()]}:{}),
  // Store full layer ID arrays only for real layer-order edits.
  ...(reordered?{beforeOrder:before.filter(item=>next.has(item.id)).map(item=>item.id),
                 afterOrder:after.filter(item=>old.has(item.id)).map(item=>item.id)}:{}),
 };
}

export function applyPersonalBoardEdit(
 current:readonly Item[],edit:PersonalBoardEdit,direction:"undo"|"redo",
 canonicalize?:(item:Item)=>Item
):{items:Item[];changed:boolean;conflicts:number}{
 // An explicit assistant eraser is a sealed single action, including its
 // source layer slots. If a peer changed object order/identity afterward,
 // decline this exact inverse rather than append restored ink on top.
 const exactOrder=edit.nativeLayoutOrder??edit.nativeEraseOrder;
 if(edit.nativeLayoutOrder&&nativeLayoutOrderFence(current)!==(direction==="undo"?edit.nativeLayoutOrder.afterFence:edit.nativeLayoutOrder.beforeFence))return {items:current as Item[],changed:false,conflicts:1};
 const exactExpected=exactOrder&&(direction==="undo"?exactOrder.after:exactOrder.before);
 const exactDesired=exactOrder&&(direction==="undo"?exactOrder.before:exactOrder.after);
 if(exactExpected&&!same(current.map(item=>item.id),exactExpected))return {items:current as Item[],changed:false,conflicts:1};
 const expected=direction==="undo"?edit.after:edit.before;
 const desired=direction==="undo"?edit.before:edit.after;
 const expectedById=new Map(expected.map(item=>[item.id,item]));
 const desiredById=new Map(desired.map(item=>[item.id,item]));
 const currentById=new Map(current.map(item=>[item.id,item]));
 const ids=new Set([...expectedById.keys(),...desiredById.keys()]);
 const changes=new Map<string,Item|null>();
 const blockedFamilies=new Set<string>(edit.coveredInkRoots??[]);
 let conflicts=blockedFamilies.size;
 if(edit.inkFamilies?.length){
  const wanted=new Set(edit.inkFamilies.map(family=>family.root));
  const liveFamilies=new Map<string,Item[]>();
  for(const item of current){
   const root=historyInkRoot(item);if(root===undefined||!wanted.has(root))continue;
   const group=liveFamilies.get(root)??[];group.push(item);liveFamilies.set(root,group);
  }
  for(const family of edit.inkFamilies){
   const expectedFamily=direction==="undo"?family.after:family.before;
   const live=liveFamilies.get(family.root)??[];
   const byId=new Map(live.map(item=>[item.id,item]));
   if(live.length!==expectedFamily.length||expectedFamily.some(item=>{
    const present=byId.get(item.id);
    return !present||!same(canonicalize?canonicalize(item):item,canonicalize?canonicalize(present):present);
   })){
    // Cannot determine which erased interval belongs exclusively to this
    // participant after a concurrent cut. Fail closed for the whole root,
    // not only the missing fragment. Unrelated own edits can still undo.
    blockedFamilies.add(family.root);conflicts++;
   }
  }
 }
 for(const id of ids){
  const root=historyInkRoot(expectedById.get(id)??desiredById.get(id));
  if(root!==undefined&&blockedFamilies.has(root))continue;
  const rawOld=expectedById.get(id),rawTarget=desiredById.get(id),rawLive=currentById.get(id);
  // Locally created objects may omit defaults added by the validated server
  // parser. Compare the same representation for touched IDs only.
  const normalize=(item:Item|undefined)=>item&&canonicalize?canonicalize(item):item;
  const old=normalize(rawOld),target=normalize(rawTarget),live=normalize(rawLive);
  if(!old&&target){
   // Undo of this user's deletion or redo of this user's insertion.
   // Never replace an independently resurrected/created item with this ID.
   if(live){conflicts++;continue;}
   changes.set(id,rawTarget!);continue;
  }
  if(old&&!target){
   // A peer has since edited the item: that work must NOT disappear.
   if(!live||!same(live,old)){conflicts++;continue;}
   changes.set(id,null);continue;
  }
  if(!old||!target)continue;
  if(!live){conflicts++;continue;}
  const next={...rawLive} as Record<string,unknown>;
  const comparison=live as unknown as Record<string,unknown>;
  const was=old as unknown as Record<string,unknown>;
  const to=target as unknown as Record<string,unknown>;
  let changed=false;
  // Page inverses are meaningful only on the same unlocked PDF source.
  // A stale page must not abort an independent legal part of personal Undo.
  const stalePdfInverse=old.kind==="pdf"&&target.kind==="pdf"&&old.pdfPage!==target.pdfPage&&
    (live.kind!=="pdf"||live.assetId!==old.assetId||live.locked===true);
  if(stalePdfInverse){conflicts++;continue;}
  const cropUndo=old.kind==="image"&&target.kind==="image"&&live.kind==="image"?undoImageCropFrame(old,target,live,direction):null;
  if(cropUndo){
   if(cropUndo.conflict)conflicts++;
   else if(cropUndo.frame){
    for(const field of imageCropFrameFields){
     const value=cropUndo.frame[field];
     if(same(comparison[field],value))continue;
     if(value===undefined)delete next[field];else next[field]=value;
     changed=true;
    }
   }
  }
  const tableFields=old.kind==="table"&&target.kind==="table"&&live.kind==="table"?
    ["tableRows","tableCols","tableCells","tableRowIds","tableColIds"]:[];
  // Undo the matrix as one unit. If another participant changed any part
  // of it, fail closed; never detach cell payload from its row/column IDs.
  if(tableFields.some(field=>!same(was[field],to[field]))){
   if(tableFields.every(field=>same(was[field],comparison[field]))){
    for(const field of tableFields){
     if(to[field]===undefined)delete next[field];else next[field]=to[field];
    }
    changed=true;
   }else conflicts++;
  }
  const studyKind=old.kind===target.kind&&old.kind===live.kind?old.kind:null;
  const studySource=studyKind==="checklist"?["text","checklistItems","checklistEntryIds"]:
    studyKind==="quiz"?["text","quizOptions","quizCorrect","quizExplanation"]:
    studyKind==="flashcard"?["text","flashcardBack"]:[];
  const studyResponses=studyKind==="checklist"?["checklistDone"]:studyKind==="quiz"?["quizSelected","quizRevealed"]:
    studyKind==="flashcard"?["flashcardFlipped","flashcardMastery"]:[];
  const studyFields=[...studySource,...studyResponses];
  if(studyFields.some(field=>!same(was[field],to[field]))){
   const sourceChanged=studySource.some(field=>!same(was[field],to[field]));
   const peerSourceChanged=studySource.some(field=>!same(was[field],comparison[field]));
   const write=(field:string)=>{if(to[field]===undefined)delete next[field];else next[field]=to[field];changed=true;};
   if(!sourceChanged&&!peerSourceChanged&&studyKind==="checklist"&&Array.isArray(was.checklistDone)&&
      Array.isArray(to.checklistDone)&&Array.isArray(comparison.checklistDone)&&
      was.checklistDone.length===to.checklistDone.length&&was.checklistDone.length===comparison.checklistDone.length){
    // Independent completed rows can undo independently, but only on the
    // exact unchanged prompt list. Never apply marks by stale index.
    const marks=comparison.checklistDone.slice();let any=false;
    for(let i=0;i<marks.length;i++)if(was.checklistDone[i]!==to.checklistDone[i]){
     if(marks[i]===was.checklistDone[i]){marks[i]=to.checklistDone[i];any=true;}else conflicts++;
    }
    if(any){next.checklistDone=marks;changed=true;}
   }else if(!peerSourceChanged&&studyResponses.every(field=>same(was[field],comparison[field]))){
    // Source replacement and responses form one indivisible undo step.
    for(const field of studyFields)if(!same(was[field],to[field]))write(field);
   }else conflicts++;
  }
  for(const field of new Set([...Object.keys(was),...Object.keys(to)])){
   if(tableFields.includes(field)||studyFields.includes(field)||cropUndo&&(
     (imageCropFrameFields as readonly string[]).includes(field)||
     cropUndo.conflict&&["assetId","name","mime","imageSourceAspect"].includes(field)))continue;
   if(field==="id"||field==="createdBy"||same(was[field],to[field]))continue;
   const inverse=inverseValue(was[field],to[field],comparison[field]);
   conflicts+=inverse.conflicts;
   if(!inverse.changed)continue;
   if(inverse.value!==undefined||Object.hasOwn(to,field))next[field]=inverse.value;
   else delete next[field];
   changed=true;
  }
  if(changed)changes.set(id,next as unknown as Item);
 }
 const result:Item[]=[];
 for(const item of current){
  if(!changes.has(item.id)){result.push(item);continue;}
  const replacement=changes.get(item.id);
  if(replacement)result.push(replacement);
 }
 // A restored stroke/object is inserted without touching the stacking order
 // of any surviving collaborator object.
 for(const item of desired)if(changes.get(item.id)===item&&!currentById.has(item.id))
  result.push(item);
 const expectedOrder=direction==="undo"?edit.afterOrder:edit.beforeOrder;
 const desiredOrder=direction==="undo"?edit.beforeOrder:edit.afterOrder;
 let reordered=false;
 if(expectedOrder&&desiredOrder){
  const byId=new Map(result.map(item=>[item.id,item]));
  const shared=new Set(expectedOrder.filter(id=>byId.has(id)));
  const expectedSurvivors=expectedOrder.filter(id=>shared.has(id));
  const targetSurvivors=desiredOrder.filter(id=>shared.has(id));
  const liveOrder=result.filter(item=>shared.has(item.id)).map(item=>item.id);
  if(!same(liveOrder,expectedSurvivors))conflicts++;
  else if(!same(liveOrder,targetSurvivors)){
   let index=0;
   for(let i=0;i<result.length;i++)if(shared.has(result[i].id))result[i]=byId.get(targetSurvivors[index++])!;
   reordered=true;
  }
 }
 if(exactDesired){
  const byId=new Map(result.map(item=>[item.id,item]));
  if(conflicts||byId.size!==exactDesired.length||new Set(exactDesired).size!==exactDesired.length||exactDesired.some(id=>!byId.has(id)))return {items:current as Item[],changed:false,conflicts:Math.max(1,conflicts)};
  const ordered=exactDesired.map(id=>byId.get(id)!);return {items:ordered,changed:changes.size>0||!same(current.map(item=>item.id),exactDesired),conflicts:0};
 }
 const changed=changes.size>0||reordered;
 return {items:changed?result:current as Item[],changed,conflicts};
}

/** A newly restored shared stroke is a new write by the undoing participant.
 * Keep its ID and geometry, attribute the insertion to that participant, and
 * update the history entry so redo still compares against the actual object.
 * Do not reattribute any existing object or anyone else's surviving ink. */
export function reattributeRestoredSharedInk(
 current:readonly Item[],items:Item[],edit:PersonalBoardEdit,actorId:string
):{items:Item[];edit:PersonalBoardEdit}{
 const present=new Set(current.map(item=>item.id));
 const restored=new Map<string,Item>();
 const next=items.map(item=>{
  if(present.has(item.id)||!(item.kind==="pen"||item.kind==="marker")||item.createdBy===actorId)return item;
  const owned={...item,createdBy:actorId};
  restored.set(item.id,owned);return owned;
 });
 if(!restored.size)return {items,edit};
 return {items:next,edit:{...edit,before:edit.before.map(item=>restored.get(item.id)??item),
                         after:edit.after.map(item=>restored.get(item.id)??item),
                         ...(edit.inkFamilies?{inkFamilies:edit.inkFamilies.map(family=>({...family,
                           before:family.before.map(item=>restored.get(item.id)??item),
                           after:family.after.map(item=>restored.get(item.id)??item)}))}:{})}};
}

/** Typing checkpoints can be persisted before the user leaves the editor.
 * Track the local action separately from the mutable acknowledged board. */
export type TextEditSession={id:string;before:string;draft:string;changed:boolean};
export function beginTextEdit(id:string,text:string):TextEditSession{
 return {id,before:text,draft:text,changed:false};
}
export function updateTextEdit(session:TextEditSession,text:string):TextEditSession{
 return {...session,draft:text,changed:session.changed||text!==session.draft};
}
export function rebaseTextEdit(session:TextEditSession,acknowledged:string|undefined,remote:string,merged:string):TextEditSession{
 // A genuinely new peer value either supersedes our already saved typing,
 // or becomes the base under an outstanding local text change. An unrelated
 // revision merely echoing our text checkpoint must not erase the undo step.
 if(remote!==acknowledged&&remote!==session.draft)
  return {...session,before:remote,draft:merged,changed:merged!==remote};
 return {...session,draft:merged};
}

// Nested tool-local Undo uses the same conflict rule as board Undo, not a
// last-writer-wins forward merge that can overwrite a collaborator's edit.
export function undoCollaborativeValue<T>(expected:T,desired:T,live:T):T{
 return inverseValue(expected,desired,live).value as T;
}


/** Keep the current compatibility snapshot, not a second undo stack, when
 * personal operations are authoritative. Offline snapshot-based Undo keeps
 * the existing adaptive limits and redo truncation. */
export function appendBoardSnapshotHistory(history:Item[][],cursor:number,items:Item[],
 personal:boolean,simulation:boolean):{entries:Item[][];cursor:number}{
 if(personal)return {entries:[items],cursor:0};
 const entries=history.slice(0,cursor+1);
 if(simulation){entries[cursor]=items;return {entries,cursor};}
 entries.push(items);
 const inkPoints=items.reduce((sum,item)=>sum+(item.points?.length??0)+
   (item.stickerInk??[]).reduce((count,ink)=>count+ink.points.length,0),0);
 const limit=items.length>1200||inkPoints>120000?30:items.length>500||inkPoints>50000?50:80;
 while(entries.length>limit)entries.shift();
 return {entries,cursor:entries.length-1};
}
