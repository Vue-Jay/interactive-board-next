/** Three-way, field-level merge for collaborative geometry and contour editors.
 * Changed fields win, untouched fields retain the most recently received value.
 * Atlas marks/strokes have persistent IDs and can be concurrently added/edited.
 * Point-indexed geometry is merged conservatively: independent point moves are
 * combined, but structural deletions replace the affected collection.
 */
const same=(a:unknown,b:unknown)=>a===b||JSON.stringify(a)===JSON.stringify(b);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
// PostgreSQL JSONB can reorder object keys. That is not a change in the
// exercise source, and must never clear a pupil's answer.
const sameContent=(a:unknown,b:unknown):boolean=>{
 if(a===b)return true;
 if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((v,i)=>sameContent(v,b[i]));
 if(!record(a)||!record(b))return false;
 const keys=Object.keys(a).filter(k=>a[k]!==undefined);
 return keys.length===Object.keys(b).filter(k=>b[k]!==undefined).length&&keys.every(k=>sameContent(a[k],b[k]));
};
/** A table is a matrix, not three unrelated positional arrays. Identity
 * belongs to a row/column, not its text: equal blank rows are common. Legacy
 * tables acquire deterministic initial IDs on their first actual grid edit. */
export type TableGrid={tableRows:number;tableCols:number;tableCells:string[];tableRowIds?:string[];tableColIds?:string[]};
export type TableGridMerge={grid:TableGrid;conflict?:"ambiguous-structure"|"deleted-cell"|"cell-conflict"};
export const tableGridFields=["tableRows","tableCols","tableCells","tableRowIds","tableColIds"] as const;
const validTableIds=(ids:unknown,count:number):ids is string[]=>Array.isArray(ids)&&ids.length===count&&
 ids.every(id=>typeof id==="string"&&/^[a-zA-Z0-9:_-]{1,80}$/.test(id))&&new Set(ids).size===count;
export function readTableGrid(value:unknown):TableGrid|null{
 if(!record(value))return null;
 const {tableRows:r,tableCols:c,tableCells:cells,tableRowIds:rows,tableColIds:cols}=value;
 if(typeof r!=="number"||typeof c!=="number"||!Number.isInteger(r)||!Number.isInteger(c)||r<1||r>20||c<1||c>12||
    !Array.isArray(cells)||cells.length!==r*c||!cells.every(v=>typeof v==="string"))return null;
 if(rows===undefined&&cols===undefined)return {tableRows:r,tableCols:c,tableCells:cells};
 if(!validTableIds(rows,r)||!validTableIds(cols,c))return null;
 return {tableRows:r,tableCols:c,tableCells:cells,tableRowIds:rows,tableColIds:cols};
}
export function identifyTableGrid(g:TableGrid){
 return {...g,tableRowIds:g.tableRowIds??Array.from({length:g.tableRows},(_,i)=>"legacy:r:"+i),
  tableColIds:g.tableColIds??Array.from({length:g.tableCols},(_,i)=>"legacy:c:"+i)};
}
export const sameTableGrid=(a:TableGrid,b:TableGrid)=>a.tableRows===b.tableRows&&a.tableCols===b.tableCols&&
 same(a.tableCells,b.tableCells)&&same(a.tableRowIds,b.tableRowIds)&&same(a.tableColIds,b.tableColIds);
type IdentifiedGrid=ReturnType<typeof identifyTableGrid>;
/** Do not guess missing IDs on a modified compatibility-client grid. This
 * rejects even equal-size structural edits made by an older client rather
 * than addressing potentially different cells by a stale index. */
function identifiedChange(base:TableGrid,changed:TableGrid):IdentifiedGrid|null{
 if(changed.tableRowIds&&changed.tableColIds)return identifyTableGrid(changed);
 if(sameTableGrid(base,changed))return identifyTableGrid(base);
 return null;
}
function mergeTableAxis(base:string[],local:string[],peer:string[]):string[]|null{
 if(same(local,base)||same(local,peer))return peer;
 if(same(peer,base))return local;
 // Independent changes to different axes compose. On one axis, conflicting
 // order or membership needs explicit recovery, not guessed positioning.
 return null;
}
function tableCellMap(g:IdentifiedGrid):Map<string,string>{
 const cells=new Map<string,string>();
 for(let r=0;r<g.tableRows;r++)for(let c=0;c<g.tableCols;c++)
  cells.set(JSON.stringify([g.tableRowIds[r],g.tableColIds[c]]),g.tableCells[r*g.tableCols+c]);
 return cells;
}
export function mergeTableGrid(base:TableGrid,local:TableGrid,remote:TableGrid):TableGridMerge{
 if(sameTableGrid(base,local)||sameTableGrid(local,remote))return {grid:remote};
 if(sameTableGrid(base,remote))return {grid:local};
 const before=identifyTableGrid(base),mine=identifiedChange(base,local),peer=identifiedChange(base,remote);
 if(!mine||!peer)return {grid:remote,conflict:"ambiguous-structure"};
 const rows=mergeTableAxis(before.tableRowIds,mine.tableRowIds,peer.tableRowIds),
  cols=mergeTableAxis(before.tableColIds,mine.tableColIds,peer.tableColIds);
 if(!rows||!cols)return {grid:remote,conflict:"ambiguous-structure"};
 const b=tableCellMap(before),l=tableCellMap(mine),r=tableCellMap(peer);
 const keys=rows.flatMap(row=>cols.map(col=>JSON.stringify([row,col]))),kept=new Set(keys);
 // Neither removal of an existing edited cell nor deletion of a genuinely
 // new nonempty crossing cell may silently discard the other author's text.
 for(const k of new Set([...l.keys(),...r.keys()])){
  if(kept.has(k))continue;
  if((l.has(k)&&l.get(k)!==(b.get(k)??""))||(r.has(k)&&r.get(k)!==(b.get(k)??"")))
   return {grid:remote,conflict:"deleted-cell"};
 }
 const cells:string[]=[];
 for(const k of keys){
  const old=b.get(k)??"",left=l.get(k)??old,right=r.get(k)??old;
  if(left!==old&&right!==old&&left!==right)return {grid:remote,conflict:"cell-conflict"};
  cells.push(left===old?right:left);
 }
 return {grid:{tableRows:rows.length,tableCols:cols.length,tableCells:cells,tableRowIds:rows,tableColIds:cols}};
}
export type TableConflictDraft={id:string;at:number;reason:NonNullable<TableGridMerge["conflict"]>|"deleted-table"|"locked-table";base:TableGrid;local:TableGrid;remote:TableGrid|null};
export function tableGridConflict(base:unknown,local:unknown,remote:unknown,at=Date.now()):TableConflictDraft|null{
 if(!record(base)||!record(local)||base.kind!=="table"||local.kind!=="table"||typeof base.id!=="string"||base.id!==local.id)return null;
 const b=readTableGrid(base),l=readTableGrid(local),r=readTableGrid(remote);
 if(!b||!l||sameTableGrid(b,l))return null;
 const reason=!record(remote)||remote.kind!=="table"||!r?"deleted-table":remote.locked===true?"locked-table":mergeTableGrid(b,l,r).conflict;
 return reason?{id:base.id,at,reason,base:b,local:l,remote:r}:null;
}
export function collectTableGridConflicts(base:readonly unknown[],local:readonly unknown[],remote:readonly unknown[]):TableConflictDraft[]{
 const tables=(items:readonly unknown[])=>{
  const result=new Map<string,Record<string,unknown>>();
  for(const i of items)if(record(i)&&i.kind==="table"&&typeof i.id==="string")result.set(i.id,i);
  return result;
 };
 const b=tables(base),out:TableConflictDraft[]=[];
 if(!b.size)return out; // Don't scan pen objects three times on a busy board.
 const l=tables(local),r=tables(remote);
 for(const [id,mine] of l){const conflict=tableGridConflict(b.get(id),mine,r.get(id));if(conflict)out.push(conflict);}
 return out;
}
/** One immutable scoped key per conflict, not a read/modify/write list that
 * can lose the other window's recovery when two tabs share one account. */
const conflictPrefix=(scope:string)=>scope+".table-grid-conflicts.v1.";
const validDraft=(v:unknown):v is TableConflictDraft=>record(v)&&typeof v.id==="string"&&typeof v.at==="number"&&
 ["ambiguous-structure","deleted-cell","cell-conflict","deleted-table","locked-table"].includes(String(v.reason))&&
 !!readTableGrid(v.base)&&!!readTableGrid(v.local)&&(v.remote===null||!!readTableGrid(v.remote));
type ConflictStorage=Pick<Storage,"getItem"|"setItem"|"key"|"length">;
export function readTableConflictDrafts(scope:string,storage:ConflictStorage=localStorage):TableConflictDraft[]{
 const prefix=conflictPrefix(scope),keys=Array.from({length:storage.length},(_,i)=>storage.key(i))
  .filter((key):key is string=>key!==null&&key.startsWith(prefix));
 const drafts:TableConflictDraft[]=[];
 for(const key of keys){
  const raw=storage.getItem(key);if(raw===null)continue;
  const draft:unknown=JSON.parse(raw);
  if(!validDraft(draft))throw Error("Unreadable table conflict archive");
  drafts.push(draft);
 }
 return drafts.sort((a,b)=>a.at-b.at);
}
export function archiveTableConflictDrafts(scope:string,drafts:readonly TableConflictDraft[],storage?:ConflictStorage,
 makeId:()=>string=()=>crypto.randomUUID()):boolean{
 if(!drafts.length)return true;
 try{
  storage??=localStorage;
  const signature=(d:TableConflictDraft)=>JSON.stringify([d.id,d.base,d.local,d.remote,d.reason]);
  const seen=new Set(readTableConflictDrafts(scope,storage).map(signature));
  for(const d of drafts){
   const sig=signature(d);if(seen.has(sig))continue;
   const key=conflictPrefix(scope)+makeId(),raw=JSON.stringify(d);
   if(storage.getItem(key)!==null)return false;
   storage.setItem(key,raw);if(storage.getItem(key)!==raw)return false;
   seen.add(sig);
  }
  return true;
 }catch{return false;}
}

/** Legacy collaborative study items have a definition and a response.
 * A response belongs to that definition, not to the current positional array. */
type StudyKind="checklist"|"quiz"|"flashcard";
type StudyRecord=Record<string,unknown>&{kind:StudyKind;id:string};
const studyDefinitionFields:Record<StudyKind,readonly string[]>={
 checklist:["text","checklistItems","checklistEntryIds"],
 quiz:["text","quizOptions","quizCorrect","quizExplanation"],
 flashcard:["text","flashcardBack"]
};
const studyAnswerFields:Record<StudyKind,readonly string[]>={
 checklist:["checklistDone"],quiz:["quizSelected","quizRevealed"],flashcard:["flashcardFlipped","flashcardMastery"]
};
const isStudyRecord=(v:unknown):v is StudyRecord=>record(v)&&typeof v.id==="string"&&
 (v.kind==="checklist"||v.kind==="quiz"||v.kind==="flashcard");
export const legacyStudyFields=(kind:StudyKind)=>[...studyDefinitionFields[kind],...studyAnswerFields[kind]];
export const legacyStudyResponseFields=(kind:StudyKind)=>studyAnswerFields[kind];
const copyStudyField=(to:Record<string,unknown>,from:Record<string,unknown>,field:string)=>{
 if(from[field]===undefined)delete to[field];else to[field]=from[field];
};
const studySubset=(item:StudyRecord)=>Object.fromEntries(["id","kind",...legacyStudyFields(item.kind)].flatMap(k=>item[k]===undefined?[]:[[k,item[k]]]));
const changedStudyFields=(a:StudyRecord,b:StudyRecord,fields:readonly string[])=>fields.some(f=>!sameContent(a[f],b[f]));
const textList=(x:unknown):x is string[]=>Array.isArray(x)&&x.every(v=>typeof v==="string");
// The real board parser supplies a complete definition. Generic editor
// helpers are also called on partial non-persisted field fixtures; leave
// such objects to the existing generic field merge.
const usableStudyRecord=(v:unknown):v is StudyRecord=>isStudyRecord(v)&&typeof v.text==="string"&&
 (v.kind==="checklist"?textList(v.checklistItems)&&Array.isArray(v.checklistDone)&&v.checklistDone.length===v.checklistItems.length:
  v.kind==="quiz"?textList(v.quizOptions)&&typeof v.quizCorrect==="number":typeof v.flashcardBack==="string");

export function checklistAddresses(items:readonly string[],ids?:readonly string[]):string[]{
 return ids&&ids.length===items.length?[...ids]:items.map((_,i)=>"legacy:check:"+i);
}
function sameStudyDefinition(a:StudyRecord,b:StudyRecord):boolean{
 if(a===b)return true;
 if(a.kind!==b.kind||a.id!==b.id)return false;
 if(a.kind!=="checklist")return !changedStudyFields(a,b,studyDefinitionFields[a.kind]);
 if(a.text!==b.text||!sameContent(a.checklistItems,b.checklistItems))return false;
 const items=a.checklistItems;
 if(!textList(items))return false;
 // Deterministic identity adoption for old lists is not a new task. Once
 // actual row IDs diverge from legacy positions, their loss is ambiguous.
 const aIds=textList(a.checklistEntryIds)?a.checklistEntryIds:undefined;
 const bIds=textList(b.checklistEntryIds)?b.checklistEntryIds:undefined;
 return sameContent(checklistAddresses(items,aIds),checklistAddresses(items,bIds));
}
export function legacyStudyActionMatches(stored:unknown,rendered:unknown):boolean{
 if(!isStudyRecord(stored)||!isStudyRecord(rendered)||stored.locked||!sameStudyDefinition(stored,rendered))return false;
 return !changedStudyFields(stored,rendered,studyAnswerFields[stored.kind]);
}
type StudyFieldMerge={fields:Record<string,unknown>;conflict?:boolean;staleResponse?:boolean};
const quizMeaning=["text","quizOptions","quizCorrect"];
const sameMeaning=(a:StudyRecord,b:StudyRecord)=>a.kind===b.kind&&a.id===b.id&&
 !(a.kind==="quiz"?changedStudyFields(a,b,quizMeaning):!sameStudyDefinition(a,b));
function studyResponseChanged(a:StudyRecord,b:StudyRecord):boolean{
 return changedStudyFields(a,b,studyAnswerFields[a.kind]);
}
function checklistRowState(item:StudyRecord){
 if(!textList(item.checklistItems)||!Array.isArray(item.checklistDone)||item.checklistDone.length!==item.checklistItems.length)return null;
 const raw=item.checklistEntryIds;
 if(raw!==undefined&&!validTableIds(raw,item.checklistItems.length))return null;
 const ids=checklistAddresses(item.checklistItems,raw as string[]|undefined),rows=new Map<string,{text:string;done:boolean}>();
 ids.forEach((id,i)=>rows.set(id,{text:(item.checklistItems as string[])[i],done:(item.checklistDone as boolean[])[i]===true}));
 return {ids,rows,known:raw!==undefined};
}
function checklistMerge(base:StudyRecord,local:StudyRecord,peer:StudyRecord,chosen:StudyRecord):StudyFieldMerge{
 const fields=studySubset(chosen),b=checklistRowState(base),l=checklistRowState(local),r=checklistRowState(peer),target=checklistRowState(chosen);
 if(!b||!l||!r||!target)return {fields:studySubset(peer),conflict:true};
 const localSame=sameStudyDefinition(base,local),peerSame=sameStudyDefinition(base,peer);
 const chosenSame=sameStudyDefinition(base,chosen);
 // If a compatibility client changed the structure with no explicit IDs,
 // its new positional indices are not proof of retained row identity.
 const mayCarry=chosenSame||target.known;
 const done=target.ids.map(id=>{
  const targetRow=target.rows.get(id)!;
  // Source-changing author controls genuinely new/renamed rows. A stale
  // answer may transfer only to a retained ID AND unchanged prompt/title.
  const before=b.rows.get(id),mine=l.rows.get(id),theirs=r.rows.get(id);
  if(!mayCarry||base.text!==chosen.text||!before||before.text!==targetRow.text)return targetRow.done;
  const eligible=(row:typeof mine,side:typeof l,sameSource:boolean)=>!!row&&row.text===before.text&&
   (sameSource||side.known);
  const localEligible=eligible(mine,l,localSame)&&local.text===base.text;
  const peerEligible=eligible(theirs,r,peerSame)&&peer.text===base.text;
  if(localEligible&&mine!.done!==before.done)return mine!.done;
  if(peerEligible&&theirs!.done!==before.done)return theirs!.done;
  return targetRow.done;
 });
 fields.checklistDone=done;
 // Keep proven persisted IDs even when the old source was adopted by an
 // editor with identical legacy positions. No metadata is invented for a
 // pure learner response when the server still uses its old representation.
 if(!target.known&&sameStudyDefinition(chosen,peer)&&r.known)fields.checklistEntryIds=r.ids;
 let staleResponse=false;
 if(localSame&&!sameStudyDefinition(base,peer)&&studyResponseChanged(base,local)){
  for(const id of b.ids){
   const old=b.rows.get(id)!,mine=l.rows.get(id),newRow=target.rows.get(id);
   if(mine&&mine.done!==old.done&&(!mayCarry||base.text!==chosen.text||!newRow||newRow.text!==old.text))staleResponse=true;
  }
 }
 return {fields,...(staleResponse?{staleResponse:true}:{})};
}
/** Atomic source/response merge. Different author definitions conflict; the
 * committed definition stays intact and caller retains the local draft. */
export function mergeLegacyStudyFields(base:StudyRecord,local:StudyRecord,peer:StudyRecord):StudyFieldMerge{
 const localSource=!sameStudyDefinition(base,local),remoteSource=!sameStudyDefinition(base,peer);
 const localAnswer=studyResponseChanged(base,local),remoteAnswer=studyResponseChanged(base,peer);
 if(peer.locked===true)return {fields:studySubset(peer),...(localSource?{conflict:true}:localAnswer?{staleResponse:true}:{})};
 if(localSource&&remoteSource&&!sameStudyDefinition(local,peer))return {fields:studySubset(peer),conflict:true};
 const chosen=localSource&&!remoteSource?local:peer;
 if(base.kind==="checklist")return checklistMerge(base,local,peer,chosen);
 const fields=studySubset(chosen),answers=studyAnswerFields[base.kind];
 const localMeaning=!sameMeaning(base,local),remoteMeaning=!sameMeaning(base,peer);
 const copyAnswers=(from:StudyRecord)=>answers.forEach(field=>copyStudyField(fields,from,field));
 if(localMeaning&&!remoteMeaning){
  // Authoring changed the actual task. A prior answer is not a response
  // to the new question, even when a stale editor included that answer.
  for(const field of answers)delete fields[field];
  fields[base.kind==="quiz"?"quizRevealed":"flashcardFlipped"]=false;
 }else if(remoteMeaning||localMeaning&&sameMeaning(local,peer)){
  // The committed new meaning may already have received a valid response.
  copyAnswers(peer);
  if(!localMeaning&&localAnswer)return {fields,staleResponse:true};
 }else if(localAnswer){
  // Selected answer and reveal form one action. A reveal referring to the
  // old selection cannot reveal a peer's newly selected answer. Likewise
  // a mere card flip cannot overwrite a concurrent mastery/reset action.
  const anchor=base.kind==="quiz"?"quizSelected":"flashcardMastery";
  const localAnchor=!sameContent(base[anchor],local[anchor]);
  const peerAnchor=!sameContent(base[anchor],peer[anchor]);
  copyAnswers(remoteAnswer&&peerAnchor&&!localAnchor?peer:local);
 }else copyAnswers(peer);
 return {fields};
}
// Legacy chart rows have no durable identity. A label can be renamed or
// reused, and duplicates are legal. Never infer a retained row by position
// after a structural change: preserve the authoritative chart and recover
// the uncommitted form. Only simultaneous value-only edits on an unchanged,
// uniquely-labelled row sequence have an unambiguous common address.
type ChartDatum={label:string;value:number};
type ChartRecord=Record<string,unknown>&{id:string;kind:"graph";graphFigureId:"lektrus-chart";text:string;chartStyle:"bar"|"line"|"pie";chartEntries:ChartDatum[]};
const chartFields=["text","chartStyle","chartEntries"] as const;
const isChartRecord=(v:unknown):v is ChartRecord=>record(v)&&typeof v.id==="string"&&v.kind==="graph"&&v.graphFigureId==="lektrus-chart"&&typeof v.text==="string"&&
 typeof v.chartStyle==="string"&&["bar","line","pie"].includes(v.chartStyle)&&Array.isArray(v.chartEntries)&&v.chartEntries.length>=1&&v.chartEntries.length<=12&&
 v.chartEntries.every(e=>record(e)&&typeof e.label==="string"&&e.label.length<=80&&typeof e.value==="number"&&Number.isFinite(e.value)&&Math.abs(e.value)<=1e9);
const chartSubset=(v:ChartRecord)=>Object.fromEntries(["id","kind","graphFigureId",...chartFields,"locked"].flatMap(k=>v[k]===undefined?[]:[[k,v[k]]]));
const sameChart=(a:ChartRecord,b:ChartRecord)=>chartFields.every(k=>sameContent(a[k],b[k]));
const chartIntent=(a:unknown,b:unknown)=>isChartRecord(a)&&isChartRecord(b)&&a.id===b.id&&!sameChart(a,b);
function mergeChartDefinition(base:ChartRecord,local:ChartRecord,peer:ChartRecord):{fields:Record<string,unknown>;conflict?:true}{
 const conflict=()=>({fields:chartSubset(peer),conflict:true as const});
 if(peer.locked===true&&!sameChart(local,base)&&!sameChart(local,peer))return conflict();
 const fields=chartSubset(peer);
 for(const field of ["text","chartStyle"] as const){
  if(sameContent(base[field],local[field]))continue;
  if(!sameContent(base[field],peer[field])&&!sameContent(local[field],peer[field]))return conflict();
  fields[field]=local[field];
 }
 const b=base.chartEntries,l=local.chartEntries,p=peer.chartEntries;
 const lc=!sameContent(b,l),pc=!sameContent(b,p);
 let entries=p;
 if(lc&&pc&&!sameContent(l,p)){
  const labels=b.map(e=>e.label);
  if(new Set(labels).size!==labels.length||l.length!==b.length||p.length!==b.length||
     [...b,...l,...p].some(e=>Object.keys(e).length!==2)||
     !l.every((e,i)=>e.label===labels[i])||!p.every((e,i)=>e.label===labels[i]))return conflict();
  entries=p.map((entry,i)=>{
   const before=b[i].value,mine=l[i].value;
   if(mine===before)return entry;
   return {...entry,value:mine};
  });
  if(b.some((entry,i)=>l[i].value!==entry.value&&p[i].value!==entry.value&&l[i].value!==p[i].value))return conflict();
 }else if(lc&&!pc)entries=l;
 // A style and an independent value edit must not jointly produce an
 // invalid pie chart that another client's parser cannot even open.
 if(fields.chartStyle==="pie"&&(entries.some(e=>e.value<0)||!entries.some(e=>e.value>0)))return conflict();
 fields.chartEntries=entries;
 return {fields};
}
// A user may continue editing after an initial conflict. Before reopening
// the server's version or downloading recovery, capture the *current* valid
// local proposal, even if those later changes would now merge independently.
export function captureChartRecoveryDraft(base:unknown,local:unknown,remote:unknown,at=Date.now()):StudyConflictDraft|null{
 if(!isChartRecord(base)||!isChartRecord(local)||!chartIntent(base,local))return null;
 if(local.chartStyle==="pie"&&(local.chartEntries.some(e=>e.value<0)||!local.chartEntries.some(e=>e.value>0)))return null;
 const peer=isChartRecord(remote)&&remote.id===base.id?remote:null;
 if(peer&&sameChart(local,peer))return null; // No unpublished intent remains.
 const reason=!peer?"deleted":peer.locked===true?"locked":"definition";
 return {id:base.id,kind:"chart",at,reason,base:chartSubset(base),local:chartSubset(local),remote:peer?chartSubset(peer):null};
}
function chartEditorConflict(base:unknown,local:unknown,remote:unknown,at:number):StudyConflictDraft|null{
 if(!isChartRecord(base)||!isChartRecord(local)||!chartIntent(base,local))return null;
 const peer=isChartRecord(remote)&&remote.id===base.id?remote:null;
 const reason=!peer?"deleted":sameChart(local,peer)?null:peer.locked===true?"locked":mergeChartDefinition(base,local,peer).conflict?"definition":null;
 return reason?{id:base.id,kind:"chart",at,reason,base:chartSubset(base),local:chartSubset(local),remote:peer?chartSubset(peer):null}:null;
}
function collectChartDrafts(base:readonly unknown[],local:readonly unknown[],peer:readonly unknown[]):StudyConflictDraft[]{
 const originals=new Map<string,ChartRecord>();for(const i of base)if(isChartRecord(i))originals.set(i.id,i);
 if(!originals.size)return [];
 const latest=new Map<string,ChartRecord>();for(const i of peer)if(isChartRecord(i))latest.set(i.id,i);
 const out:StudyConflictDraft[]=[];
 for(const i of local)if(isChartRecord(i)&&originals.has(i.id)){
  const conflict=chartEditorConflict(originals.get(i.id),i,latest.get(i.id),Date.now());if(conflict)out.push(conflict);
 }
 return out;
}

// The existing scoped editor-recovery ledger also protects a closed Legacy
// scalar form whose target was deleted or locked before its queued save.
// Keep true same-field author-author LWW unchanged for available objects.
type ScalarEditorKind="formula"|"frame";
type ScalarEditorRecord=Record<string,unknown>&{id:string;kind:ScalarEditorKind;text:string};
const isScalarEditorRecord=(v:unknown):v is ScalarEditorRecord=>record(v)&&typeof v.id==="string"&&typeof v.text==="string"&&
 (v.kind==="formula"||v.kind==="frame"&&(v.notes===undefined||typeof v.notes==="string"));
const scalarEditorText=(v:ScalarEditorRecord)=>v.kind==="formula"?v.text:v.notes??"";
const scalarEditorIntent=(base:unknown,local:unknown)=>isScalarEditorRecord(base)&&isScalarEditorRecord(local)&&
 base.id===local.id&&base.kind===local.kind&&scalarEditorText(base)!==scalarEditorText(local);
// Rebase must not send a stale form edit to a locked/replaced target, even
// when the remote object is byte-identical to the last acknowledged base.
export function legacyScalarTextBlocked(base:unknown,local:unknown,peer:unknown):boolean{
 if(chartIntent(base,local)&&isChartRecord(base)&&record(peer)&&peer.id===base.id&&(!isChartRecord(peer)||peer.locked===true))return true;
 return scalarEditorIntent(base,local)&&isScalarEditorRecord(base)&&record(peer)&&peer.id===base.id&&
 (peer.kind!==base.kind||peer.locked===true);
}
const scalarEditorSubset=(item:ScalarEditorRecord)=>Object.fromEntries([
 "id","kind","text",...(item.kind==="formula"?["fontSize","color"]:["notes"]),"locked"
 ].flatMap(k=>item[k]===undefined?[]:[[k,item[k]]]));
// Historical public identifier/namespace retained for existing study drafts;
// the same non-replaying, deduplicated ledger now accepts these scalar forms.
export type StudyConflictDraft={id:string;kind:StudyKind|ScalarEditorKind|"chart";at:number;reason:"definition"|"deleted"|"locked";base:Record<string,unknown>;local:Record<string,unknown>;remote:Record<string,unknown>|null};
function collectUnavailableScalarDrafts(base:readonly unknown[],local:readonly unknown[],remote:readonly unknown[]):StudyConflictDraft[]{
 const originals=new Map<string,ScalarEditorRecord>();
 for(const item of base)if(isScalarEditorRecord(item))originals.set(item.id,item);
 if(!originals.size)return [];
 const peer=new Map<string,unknown>();for(const item of remote)if(record(item)&&typeof item.id==="string")peer.set(item.id,item);
 const result:StudyConflictDraft[]=[];
 for(const edited of local){
  if(!isScalarEditorRecord(edited))continue;
  const before=originals.get(edited.id);if(!before||!scalarEditorIntent(before,edited))continue;
  const candidate=peer.get(edited.id);
  const theirs=isScalarEditorRecord(candidate)&&candidate.kind===before.kind?candidate:null;
  // A locked target which already contains the same text has no missing
  // text intent to recover. Unlocked competing text retains existing LWW.
  if(theirs&&(theirs.locked!==true||scalarEditorText(theirs)===scalarEditorText(edited)))continue;
  result.push({id:before.id,kind:before.kind,at:Date.now(),reason:theirs?"locked":"deleted",
   base:scalarEditorSubset(before),local:scalarEditorSubset(edited),remote:theirs?scalarEditorSubset(theirs):null});
 }
 return result;
}
export function studyEditorConflict(base:unknown,local:unknown,remote:unknown,at=Date.now()):StudyConflictDraft|null{
 if(isChartRecord(base))return chartEditorConflict(base,local,remote,at);
 if(!isStudyRecord(base)||!isStudyRecord(local)||base.kind!==local.kind||base.id!==local.id||sameStudyDefinition(base,local))return null;
 const peer=isStudyRecord(remote)&&remote.kind===base.kind&&remote.id===base.id?remote:null;
 const reason=!peer?"deleted":peer.locked===true?"locked":mergeLegacyStudyFields(base,local,peer).conflict?"definition":null;
 return reason?{id:base.id,kind:base.kind,at,reason,base:studySubset(base),local:studySubset(local),remote:peer?studySubset(peer):null}:null;
}
export function collectStudyEditorConflicts(base:readonly unknown[],local:readonly unknown[],peer:readonly unknown[]){
 const index=(items:readonly unknown[])=>{const m=new Map<string,StudyRecord>();for(const i of items)if(isStudyRecord(i))m.set(i.id,i);return m;};
 const b=index(base),conflicts:StudyConflictDraft[]=[...collectUnavailableScalarDrafts(base,local,peer),...collectChartDrafts(base,local,peer)];let staleResponses=0;
 if(!b.size)return {conflicts,staleResponses};
 const l=index(local),r=index(peer);
 for(const [id,mine] of l){
  const before=b.get(id),theirs=r.get(id);if(!before||before.kind!==mine.kind||
    (sameStudyDefinition(before,mine)&&!studyResponseChanged(before,mine)))continue;
  const conflict=studyEditorConflict(before,mine,theirs);if(conflict)conflicts.push(conflict);
  else if(theirs&&theirs.kind===before.kind){if(mergeLegacyStudyFields(before,mine,theirs).staleResponse)staleResponses++;}
  else if(studyResponseChanged(before,mine))staleResponses++;
 }
 return {conflicts,staleResponses};
}
const studyArchivePrefix=(scope:string)=>scope+".study-editor-conflicts.v1.";
// Version the scalar records within the existing editor recovery ledger.
// A rollback to a study-only reader must not reject its v1 records when
// it encounters a newly supported record kind; it simply leaves v2 intact.
const scalarArchivePrefix=(scope:string)=>scope+".study-editor-conflicts.v2.";
const scalarConflictKind=(kind:StudyConflictDraft["kind"])=>kind==="formula"||kind==="frame";
// Separate version so earlier builds safely ignore chart records on rollback.
const chartArchivePrefix=(scope:string)=>scope+".study-editor-conflicts.v3.";
const validStudyConflict=(d:unknown):d is StudyConflictDraft=>{
 if(!record(d)||typeof d.id!=="string"||typeof d.at!=="number"||
    !["definition","deleted","locked"].includes(String(d.reason)))return false;
 if(d.kind==="chart")return isChartRecord(d.base)&&isChartRecord(d.local)&&d.base.id===d.id&&d.local.id===d.id&&
  (d.reason==="deleted"&&d.remote===null||isChartRecord(d.remote)&&d.remote.id===d.id&&
    (d.reason==="definition"||d.reason==="locked"&&d.remote.locked===true));
 if(d.kind==="formula"||d.kind==="frame")return isScalarEditorRecord(d.base)&&isScalarEditorRecord(d.local)&&
  d.base.id===d.id&&d.local.id===d.id&&d.base.kind===d.kind&&d.local.kind===d.kind&&
  (d.reason==="deleted"&&d.remote===null||d.reason==="locked"&&isScalarEditorRecord(d.remote)&&
   d.remote.id===d.id&&d.remote.kind===d.kind&&d.remote.locked===true);
 return isStudyRecord(d.base)&&isStudyRecord(d.local)&&d.base.id===d.id&&d.local.id===d.id&&
  d.base.kind===d.kind&&d.local.kind===d.kind&&
  (d.remote===null||isStudyRecord(d.remote)&&d.remote.id===d.id&&d.remote.kind===d.kind);
};
export function readStudyConflictDrafts(scope:string,storage:ConflictStorage=localStorage):StudyConflictDraft[]{
 const prefix=studyArchivePrefix(scope),scalarPrefix=scalarArchivePrefix(scope),chartPrefix=chartArchivePrefix(scope),keys=Array.from({length:storage.length},(_,i)=>storage.key(i))
  .filter((key):key is string=>key!==null&&(key.startsWith(prefix)||key.startsWith(scalarPrefix)||key.startsWith(chartPrefix))),drafts:StudyConflictDraft[]=[];
 for(const key of keys){
  const raw=storage.getItem(key);if(raw===null)continue;
  const d:unknown=JSON.parse(raw);if(!validStudyConflict(d)||scalarConflictKind(d.kind)!==key.startsWith(scalarPrefix)||(d.kind==="chart")!==key.startsWith(chartPrefix))
   throw Error("Unreadable editor conflict archive");
  drafts.push(d);
 }
 return drafts.sort((a,b)=>a.at-b.at);
}
export function archiveStudyConflictDrafts(scope:string,drafts:readonly StudyConflictDraft[],storage?:ConflictStorage,makeId:()=>string=()=>crypto.randomUUID()):boolean{
 if(!drafts.length)return true;
 try{
  storage??=localStorage;
  const signature=(d:StudyConflictDraft)=>JSON.stringify([d.id,d.base,d.local,d.remote,d.reason]);
  const seen=new Set(readStudyConflictDrafts(scope,storage).map(signature));
  for(const d of drafts){
   const sig=signature(d);if(seen.has(sig))continue;
   const key=(d.kind==="chart"?chartArchivePrefix(scope):scalarConflictKind(d.kind)?scalarArchivePrefix(scope):studyArchivePrefix(scope))+makeId(),raw=JSON.stringify(d);
   if(storage.getItem(key)!==null)return false;
   storage.setItem(key,raw);if(storage.getItem(key)!==raw)return false;seen.add(sig);
  }
  return true;
 }catch{return false;}
}

// Old saved motion graphs used positional points. Assign a stable identity
// on both sides before merging, so the first live edit upgrades safely.
export function withMotionPointIds<T extends {id:string;graphPoints?:{id?:string}[]}>(item:T):T{
 if(!item.graphPoints?.some(point=>!point.id))return item;
 return {...item,graphPoints:item.graphPoints.map((point,index)=>({...point,id:point.id??`legacy-${item.id}-${index}`}))};
}
// Atlas user markers already require unique, nonempty string IDs in both
// the editor and durable validator. Never infer identity for malformed old
// arrays or collapse duplicate IDs in a Map.
const atlasMarkerIds=(value:unknown):boolean=>Array.isArray(value)&&value.every(v=>
 record(v)&&typeof v.id==="string"&&!!v.id.trim()&&v.id.length<=64)&&
 new Set(value.map(v=>v.id)).size===value.length;
const isIdCollection=(values:unknown[],key:string)=>(
 ["markers","contourMarks","contourStrokes","bodies","supports","forces","components","junctions","wires","elements","rays",
  // Chemical glassware and appliances are addressed by persistent IDs.
  // Index-based array appends can duplicate a beaker on an evaporation tick.
  "vessels","placedDevices","graphPoints","points","stickerInk","subjectBoardEntries"].includes(key)&&
 values.every(x=>record(x)&&typeof x.id==="string")&&
 (key!=="markers"||atlasMarkerIds(values))
);
function mergeArray(base:unknown[],edit:unknown[],latest:unknown[],key:string):unknown[]{
 if(isIdCollection(base,key)&&isIdCollection(edit,key)&&isIdCollection(latest,key)){
  const before=new Map(base.map(v=>[(v as {id:string}).id,v]));
  const result=new Map(latest.map(v=>[(v as {id:string}).id,v]));
  for(const value of edit){
   const id=(value as {id:string}).id;
   const original=before.get(id);
   if(original===undefined){result.set(id,value);continue;}
   // Deleted nested items (including sticker ink) must not be resurrected
   // by a concurrent edit that still references their old IDs.
   if(result.has(id)&&!same(original,value))result.set(id,mergeEditedValue(original,value,result.get(id),key));
  }
  for(const [id] of before)if(!edit.some(v=>(v as {id:string}).id===id))result.delete(id);
  const values=[...result.values()];
  if(key==="subjectBoardEntries"){
   // Reorder only surviving common entries. Peer additions retain their slots.
   const ids=(list:unknown[])=>list.map(v=>(v as {id:string}).id);
   const common=new Set(ids(base).filter(id=>result.has(id)&&ids(edit).includes(id)&&ids(latest).includes(id)));
   const old=ids(base).filter(id=>common.has(id)),ordered=ids(edit).filter(id=>common.has(id));
   if(!same(old,ordered)){
    let i=0;
    return values.map(v=>common.has((v as {id:string}).id)?result.get(ordered[i++]):v);
   }
  }
  return values;
 }
 // Editing coordinates of an existing vertex cannot overwrite edits to other
 // vertices. Unrelated new vertices and strokes are appended, not discarded.
 if(base.length<=edit.length&&base.length<=latest.length){
  const result=latest.slice();
  for(let i=0;i<base.length;i++){
   if(!same(base[i],edit[i]))result[i]=mergeEditedValue(base[i],edit[i],result[i]??base[i],key);
  }
  const newEntries=edit.slice(base.length);
  // Append only entries absent from this revision. Prevent retransmissions
  // duplicating a vertex, while preserving independently-created entries.
  for(const entry of newEntries)if(!result.slice(base.length).some(value=>same(value,entry)))result.push(entry);
  return result;
 }
 // Structural removal/reordering is atomic. A conflicting reordering cannot
 // safely be combined with index-based geometry references.
 return edit;
}
export function mergeEditedValue<T>(base:T,edit:T,latest:T,key=""):T{
 if(same(base,edit))return latest;
 if(same(edit,latest))return latest;
 // A stale structural chart edit must never overwrite a committed value
 // update. The caller archives conflicting local intent before adopting the
 // authoritative definition; unrelated pose/geometry still merges normally.
 if(isChartRecord(base)&&isChartRecord(edit)&&isChartRecord(latest)&&base.id===edit.id&&base.id===latest.id){
  const strip=(v:ChartRecord)=>Object.fromEntries(Object.entries(v).filter(([k])=>!(chartFields as readonly string[]).includes(k)));
  const merged=mergeChartDefinition(base,edit,latest);
  const fields=Object.fromEntries(chartFields.map(k=>[k,merged.fields[k]]));
  return {...mergeEditedValue(strip(base),strip(edit),strip(latest),key),...fields} as T;
 }
 // Read-side projections and durable merges share the same matrix rule.
 // The durable caller must archive any rejected local intent before adopting
 // this remote grid (see collectTableGridConflicts).
 if(record(base)&&record(edit)&&record(latest)&&base.kind==="table"&&edit.kind==="table"&&latest.kind==="table"){
  const before=readTableGrid(base),mine=readTableGrid(edit),peer=readTableGrid(latest);
  if(before&&mine&&peer){
   const strip=(v:Record<string,unknown>)=>Object.fromEntries(Object.entries(v).filter(([k])=>!(tableGridFields as readonly string[]).includes(k)));
   const grid=latest.locked===true?peer:mergeTableGrid(before,mine,peer).grid;
   return {...mergeEditedValue(strip(base),strip(edit),strip(latest),key),...grid} as T;
  }
 }
 // Keep Legacy checkpoint definitions and answer payload coherent even
 // when the response CAS reaches a newer author revision.
 if(usableStudyRecord(base)&&usableStudyRecord(edit)&&usableStudyRecord(latest)&&
    base.kind===edit.kind&&base.kind===latest.kind&&base.id===edit.id&&base.id===latest.id){
  const fields=legacyStudyFields(base.kind);
  const strip=(v:Record<string,unknown>)=>Object.fromEntries(Object.entries(v).filter(([k])=>k!=="kind"&&k!=="id"&&!fields.includes(k)));
  return {...mergeEditedValue(strip(base),strip(edit),strip(latest),key),
    ...mergeLegacyStudyFields(base,edit,latest).fields} as T;
 }
 // A queued pupil response can reach the three-way merge *after* a teacher
 // has replaced the exercise. Reject stale response fields at this boundary,
 // not only in the UI callback (which may run before the peer revision).
 if(record(base)&&record(edit)&&record(latest)&&
    base.kind===edit.kind&&base.kind===latest.kind&&
    ["sentence-builder","geo-training","flashcards","orthography"].includes(String(base.kind))){
  const source=base.kind==="sentence-builder"?["parts"]:base.kind==="geo-training"?["exercise","relation","reverse","countryCodes"]:base.kind==="flashcards"?["cards","direction"]:["questions"];
  const answers=base.kind==="sentence-builder"?["answerOrder","answerChecked"]:base.kind==="geo-training"?["practice"]:["response"];
  const changed=(a:Record<string,unknown>,b:Record<string,unknown>,fields:string[])=>fields.some(f=>!sameContent(a[f],b[f]));
  const localSource=changed(base,edit,source),remoteSource=changed(base,latest,source);
  const result:Record<string,unknown>={...latest};
  const copy=(from:Record<string,unknown>,field:string)=>{
   if(from[field]===undefined)delete result[field];else result[field]=from[field];
  };
  for(const field of new Set([...Object.keys(base),...Object.keys(edit)])){
   if(source.includes(field)||answers.includes(field)||same(base[field],edit[field]))continue;
   if(!(field in edit))delete result[field];
   else result[field]=mergeEditedValue(base[field],edit[field],latest[field],field);
  }
  if(localSource){
   for(const field of source)copy(edit,field);
   // A newly authored assignment starts unanswered. If a peer already
   // published the identical new source, its answers are still legitimate.
   if(changed(edit,latest,source))for(const field of answers)delete result[field];
  }else if(!remoteSource&&changed(base,edit,answers)){
   // Keep answerOrder and answerChecked together (including a reset).
   for(const field of answers)copy(edit,field);
  }
  return result as T;
 }
 // Syntax annotations refer to a specific word identity and text. A stale
 // pupil marking must not overwrite a replacement sentence, even when the
 // teacher reused word IDs. Merge independent roles only on identical source.
 if(record(base)&&record(edit)&&record(latest)&&base.kind==="syntax"&&edit.kind==="syntax"&&latest.kind==="syntax"&&
    Array.isArray(base.words)&&Array.isArray(edit.words)&&Array.isArray(latest.words)&&
    base.words.every(record)&&edit.words.every(record)&&latest.words.every(record)){
  const before=base.words as Record<string,unknown>[],local=edit.words as Record<string,unknown>[],remote=latest.words as Record<string,unknown>[];
  const source=(words:Record<string,unknown>[])=>words.map(w=>[w.id,w.text]);
  const localChanged=!same(source(before),source(local)),remoteChanged=!same(source(before),source(remote));
  const result:Record<string,unknown>={...latest};
  for(const field of new Set([...Object.keys(base),...Object.keys(edit)])){
   if(field==="words"||same(base[field],edit[field]))continue;
   if(!(field in edit))delete result[field];else result[field]=mergeEditedValue(base[field],edit[field],latest[field],field);
  }
  if(localChanged){
   result.words=local.map(w=>{
    const b=before.find(v=>v.id===w.id&&v.text===w.text),r=remote.find(v=>v.id===w.id&&v.text===w.text);
    return b&&r&&same(w.role,b.role)?{...w,role:r.role}:w;
   });
  }else if(!remoteChanged){
   result.words=remote.map((w,i)=>({...w,role:same(local[i].role,before[i].role)?w.role:local[i].role}));
  }
  return result as T;
 }
 // A numeric answer belongs to its original base. Preserve unrelated
 // properties, but never carry old binary digits into a replacement task.
 if(record(base)&&record(edit)&&record(latest)&&base.kind==="place-value"&&edit.kind==="place-value"&&latest.kind==="place-value"){
  const result:Record<string,unknown>={...latest};
  for(const field of new Set([...Object.keys(base),...Object.keys(edit)])){
   if(field==="base"||field==="digits"||same(base[field],edit[field]))continue;
   if(!(field in edit))delete result[field];else result[field]=mergeEditedValue(base[field],edit[field],latest[field],field);
  }
  if(!same(base.base,edit.base)){result.base=edit.base;result.digits=edit.digits;}
  else if(same(base.base,latest.base)&&!same(base.digits,edit.digits))result.digits=edit.digits;
  return result as T;
 }
 // A response is tied to the task's authored interactive source. The
 // same numerical indices can refer to completely different answers after
 // the teacher changes the task. Never carry an old response across it.
 if(key==="subjectBoardEntries"&&record(base)&&record(edit)&&record(latest)&&
    base.id===edit.id&&base.id===latest.id&&base.kind==="task"&&edit.kind==="task"&&latest.kind==="task"){
  const source=["format","activity","prompt","details"],answers=["activityResponse","answer","russianWork","workedSolution"];
  const changed=(a:Record<string,unknown>,b:Record<string,unknown>)=>source.some(k=>!sameContent(a[k],b[k]));
  const result:Record<string,unknown>={...latest};
  const copy=(from:Record<string,unknown>,k:string)=>{if(from[k]===undefined)delete result[k];else result[k]=from[k];};
  for(const field of new Set([...Object.keys(base),...Object.keys(edit)])){
   if(source.includes(field)||answers.includes(field)||sameContent(base[field],edit[field]))continue;
   if(!(field in edit))delete result[field];else result[field]=mergeEditedValue(base[field],edit[field],latest[field],field);
  }
  const localSource=changed(base,edit),remoteSource=changed(base,latest);
  if(localSource){
   // The format and authored activity are a coherent pair; details from
   // the previous format are not valid in a replacement assignment.
   if(!sameContent(base.format,edit.format)){
    for(const field of source)copy(edit,field);
   }else if(sameContent(base.format,latest.format)){
    for(const field of source){
     if(sameContent(base[field],edit[field]))continue;
     if(field==="details"&&record(base[field])&&record(edit[field])&&record(latest[field]))
      result[field]=mergeEditedValue(base[field],edit[field],latest[field],field);
     else copy(edit,field);
    }
   }
   if(changed(result,latest)){
    delete result.activityResponse;delete result.russianWork;delete result.workedSolution;
    result.answer="";
   }
  }else if(!remoteSource){
   for(const field of answers){
    if(sameContent(base[field],edit[field]))continue;
    if(field==="activityResponse"||edit[field]===undefined){copy(edit,field);continue;}
    // Foreign grammar and reading store one answer per row in a string.
    // Two people typing in different rows must not overwrite each other.
    if(field==="answer"&&(base.format==="grammar"||base.format==="reading")&&
       typeof base.answer==="string"&&typeof edit.answer==="string"&&typeof latest.answer==="string"&&
       (base.subject==="languages"||record(base.details))){
     const detail=record(base.details)?base.details:{};
     const material=base.format==="grammar"?detail.material:detail.questions;
     const rows=typeof material==="string"?material.split(/\r?\n/).filter(s=>s.trim()).slice(0,base.format==="grammar"?12:15).length:0;
     if(rows>0){
      const a=base.answer.split("\n"),b=edit.answer.split("\n"),c=latest.answer.split("\n");
      const combined=Array.from({length:rows},(_,i)=>(a[i]??"")!==(b[i]??"")?(b[i]??""):(c[i]??"")).join("\n");
      // Respect the persisted text limit even under concurrent input.
      result.answer=combined.length<=2000?combined:latest.answer;continue;
     }
    }
    const original=base[field]??{},local=edit[field],remote=latest[field]??{};
    result[field]=record(original)&&record(local)&&record(remote)?
     mergeEditedValue(original,local,remote,field):local;
   }
  }
  return result as T;
 }
 if(same(base,latest))return edit;
 // Ink points are expressed relative to their moving bounding box. Generic
 // positional-array merging can combine one checkpoint\'s box with another\'s
 // simplified tail, duplicate points, or shorten a stroke. Resolve concurrent
 // geometry atomically; independent colour/style edits still merge normally.
 if(record(base)&&record(edit)&&record(latest)&&base.id===edit.id&&base.id===latest.id&&
    (base.kind==="pen"||base.kind==="marker")&&base.kind===edit.kind&&base.kind===latest.kind&&
    Array.isArray(base.points)&&Array.isArray(edit.points)&&Array.isArray(latest.points)){
   const fields=["x","y","width","height","rotation","points"];
   const geometry=(v:Record<string,unknown>)=>Object.fromEntries(fields.map(k=>[k,v[k]]));
   const oldGeometry=geometry(base),localGeometry=geometry(edit),serverGeometry=geometry(latest);
   const localChanged=!same(oldGeometry,localGeometry),remoteChanged=!same(oldGeometry,serverGeometry);
   if(localChanged&&remoteChanged){
     const localPoints=edit.points,remotePoints=latest.points;
     const cent=(v:number)=>Math.round(v*100);
     const world=(v:Record<string,unknown>,p:Record<string,unknown>,axis:string)=>cent(Number(v[axis]??0)+Number(p[axis]));
     const extendsLocal=edit.rotation===latest.rotation&&remotePoints.length>localPoints.length&&localPoints.every((p,index)=>{
       const q=remotePoints[index];return record(p)&&record(q)&&world(edit,p,"x")===world(latest,q,"x")&&world(edit,p,"y")===world(latest,q,"y");
     });
     const strip=(v:Record<string,unknown>)=>Object.fromEntries(Object.entries(v).filter(([k])=>!fields.includes(k)));
     const result=mergeEditedValue(strip(base),strip(edit),strip(latest),key);
     const chosen=extendsLocal?latest:edit;
     for(const field of fields)if(Object.hasOwn(chosen,field))result[field]=chosen[field];
     return result as T;
   }
 }
 // Permutations are atomic. Index merging can create duplicate words.
 if(key==="answerOrder"||key==="practice"||key==="response")return edit;
 // Old stickers have no ink field. Concurrent first strokes must merge just
 // as two additions to an existing sticker, instead of replacing each other.
 if(key==="stickerInk"&&base==null&&Array.isArray(edit)&&Array.isArray(latest))
  return mergeArray([],edit,latest,key) as T;
 if(Array.isArray(base)&&Array.isArray(edit)&&Array.isArray(latest))
  return mergeArray(base,edit,latest,key) as T;
 if(record(base)&&record(edit)&&record(latest)){
  let effectiveEdit:Record<string,unknown>=edit;
  // Concurrent point additions need index rebasing. Point-indexed graph
  // elements refer to vertices by integer, so simply concatenating the
  // vertex arrays would attach a newly drawn line to somebody else's point.
  const pointKey="graphPoints" in base?"graphPoints":
    "figureId" in base&&"points" in base?"points":null;
  if(pointKey){
   const old=base[pointKey],changed=edit[pointKey],remote=latest[pointKey];
   if(Array.isArray(old)&&Array.isArray(changed)&&Array.isArray(remote)&&
     changed.length>old.length&&remote.length>old.length&&
     !same(changed,remote)&&
     !(isIdCollection(old,pointKey)&&isIdCollection(changed,pointKey)&&isIdCollection(remote,pointKey))){
    // Match the exact append/deduplication rules of mergeArray. A fixed
    // offset is wrong when a previously delivered point is already present.
    const mergedTail=remote.slice(old.length);
    const rebasedIndices=new Map<number,number>();
    const remoteNames=new Set(remote.filter(record).map(p=>String(p.label??"")));
    const nameFor=(index:number)=>{
     let n=index,label="";
     do{label=String.fromCharCode(65+n%26)+label;n=Math.floor(n/26)-1;}while(n>=0);
     return label;
    };
    const appended=changed.slice(old.length).map((point,index)=>{
      let match=mergedTail.findIndex(value=>same(value,point));
      if(match<0){
        if(record(point)&&typeof point.label==="string"&&point.label){
          let label=point.label;
          if(remoteNames.has(label)){
            let i=0;label=nameFor(i);
            while(remoteNames.has(label))label=nameFor(++i);
            point={...point,label};
          }
          remoteNames.add(label);
        }
        match=mergedTail.length;
        mergedTail.push(point);
      }
      rebasedIndices.set(old.length+index,old.length+match);
      return point;
    });
    const shifted:Record<string,unknown>={...edit,[pointKey]:[...changed.slice(0,old.length),...appended]};
    const shift=(index:unknown)=>typeof index==="number"?(rebasedIndices.get(index)??index):index;
    const fields=pointKey==="graphPoints"?
      ["graphSegments","graphAngles","graphCircles","graphPolygons","graphMidpoints","graphConstraints"]:
      ["segments","angles","circles","polygons","midpoints","constraints"];
    for(const field of fields){
     const previous=base[field],following=edit[field];
     if(!Array.isArray(previous)||!Array.isArray(following))continue;
     shifted[field]=following.map((entry,i)=>{
      if(i<previous.length&&same(entry,previous[i])||!record(entry))return entry;
      const transformed:{[key:string]:unknown}={...entry};
      for(const key of ["a","b","center","edge","vertex"])
       if(key in transformed)transformed[key]=shift(transformed[key]);
      if(Array.isArray(transformed.points))
       transformed.points=transformed.points.map(shift);
      return transformed;
     });
    }
    effectiveEdit=shifted;
   }
  }
  const result:{[k:string]:unknown}={...latest};
  for(const field of new Set([...Object.keys(base),...Object.keys(effectiveEdit)])){
   if(!same(base[field],effectiveEdit[field])){
    // There is no safe positional target when both peers structurally change
    // an invalid/ID-less atlas marker list. Keep the latest list rather than
    // guessing identity; valid atlas lists take the ID merge below. Other
    // document types and independent atlas fields retain their old path.
    if(field==="markers"&&base.kind==="atlas"&&effectiveEdit.kind==="atlas"&&
       latest.kind==="atlas"&&!same(base[field],latest[field])&&
       ![base[field],effectiveEdit[field],latest[field]].every(atlasMarkerIds))continue;
    if(!(field in effectiveEdit))delete result[field];
    else result[field]=mergeEditedValue(base[field],effectiveEdit[field],latest[field],field);
   }
  }
  return result as T;
 }
 return edit;
}

/** Small independent mutations for the editor realtime channel.
 * Other users do not need to download an entire world atlas on each stroke.
 */
export type LiveEditorOp={path:(string|number)[];kind:"set"|"remove"|"append"|"upsert-id"|"remove-id";value?:unknown;id?:string;before?:unknown};
const MAX_DEPTH=18;
export function editorDiff(before:unknown,after:unknown):LiveEditorOp[]{
 const changes:LiveEditorOp[]=[];
 let overflow=false;
 const walk=(a:unknown,b:unknown,path:(string|number)[],depth:number)=>{
  if(overflow||same(a,b))return;
  if(depth>MAX_DEPTH){overflow=true;return;}
  if(b===undefined&&path.length){changes.push({path,kind:"remove"});return;}
  if(Array.isArray(a)&&Array.isArray(b)){
   const key=String(path[path.length-1]??"");
   if(isIdCollection(a,key)&&isIdCollection(b,key)){
    const previous=new Map(a.map(v=>[(v as {id:string}).id,v]));
    const following=new Map(b.map(v=>[(v as {id:string}).id,v]));
    if(key==="subjectBoardEntries"){
     const old=[...previous.keys()].filter(id=>following.has(id));
     const next=[...following.keys()].filter(id=>previous.has(id));
     // A reorder cannot be represented by upsert-id. Leave it to the
     // complete durable revision rather than broadcast a positional patch.
     if(!same(old,next)){overflow=true;return;}
    }
    for(const [id,value] of following)
     if(!same(value,previous.get(id)))
      changes.push({path,kind:"upsert-id",id,value,before:previous.get(id)});
    for(const [id] of previous)if(!following.has(id))
      changes.push({path,kind:"remove-id",id});
    return;
   }
   // Upgrade existing motion graphs without appending the same legacy points.
   if(key==="graphPoints"&&isIdCollection(b,key)&&b.length){
    changes.push({path,kind:"set",value:b});return;
   }
   if(b.length>=a.length){
    for(let i=0;i<a.length;i++)walk(a[i],b[i],[...path,i],depth+1);
    if(b.length>a.length)changes.push({path,kind:"append",value:b.slice(a.length)});
    return;
   }
  }
  if(record(a)&&record(b)){
   for(const field of new Set([...Object.keys(a),...Object.keys(b)])){
    if(!(field in b))changes.push({path:[...path,field],kind:"remove"});
    else walk(a[field],b[field],[...path,field],depth+1);
   }
   return;
  }
  changes.push({path,kind:"set",value:b});
 };
 walk(before,after,[],0);
 // Never publish half of a related geometry/diagram update. The durable
 // revision still carries the entire edit when the preview budget is exceeded.
 return overflow||changes.length>300?[]:changes;
}
export function applyEditorOps<T>(input:T,ops:readonly LiveEditorOp[]):T{
 let result:unknown=input;
 const replaceAt=(value:unknown,path:readonly (string|number)[],action:LiveEditorOp,depth=0):unknown=>{
  if(depth<path.length){
   const field=path[depth];
   const output:Array<unknown>|Record<string,unknown>=Array.isArray(value)?
     value.slice():record(value)?{...value}:typeof field==="number"?[]:{};
   (output as unknown as Record<string|number,unknown>)[field]=replaceAt(
     (output as unknown as Record<string|number,unknown>)[field],path,action,depth+1);
   return output;
  }
  switch(action.kind){
   case "set":return action.value;
   case "remove":return undefined;
   case "append":{
     if(!Array.isArray(value)||!Array.isArray(action.value))return value;
     return [...value,...action.value];
   }
   case "upsert-id":{
     if(!Array.isArray(value)||!action.id||!record(action.value))return value;
     const index=value.findIndex(v=>record(v)&&v.id===action.id);
     // An update with a prior value is not a creation. A delayed preview
     // must not revive a peer-deleted point, wire, vessel or attached stroke.
     if(index<0)return action.before!==undefined?value:[...value,action.value];
     return value.map((v,i)=>i===index&&action.before!==undefined?mergeEditedValue(action.before,action.value,v,String(path[path.length-1]??"")):i===index?action.value:v);
   }
   case "remove-id":{
     if(!Array.isArray(value))return value;
     return value.filter(v=>!record(v)||v.id!==action.id);
   }
  }
 };
 for(const op of ops){
  if(op.path.length>MAX_DEPTH||op.path.some(p=>typeof p==="string"&&
   (p==="__proto__"||p==="constructor"||p==="prototype")))continue;
  result=replaceAt(result,op.path,op);
 }
 return result as T;
}
