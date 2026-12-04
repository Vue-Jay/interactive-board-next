import type {DocumentData,Item} from "./boardModel";
import {expandDocumentInk,packDocumentInk} from "./boardModel";
import {mergeEditedValue} from "./lektrusLiveEditorMerge";
import {mergeLabBench} from "./lektrusChemistryBenchModel";

/**
 * Rebase local unsaved board edits onto a newer server version.
 * Normal object moves, resizes, pen strokes and eraser deletions are all
 * identified by stable item IDs, not only edits made inside special editors.
 * Independent edits are preserved, but deletion of an existing ID wins over
 * a stale concurrent edit on either participant.
 */
const same=(a:unknown,b:unknown)=>a===b||JSON.stringify(a)===JSON.stringify(b);

export function mergeBoardItems(base:readonly Item[],local:readonly Item[],remote:readonly Item[]):Item[]{
 const originals=new Map(base.map(item=>[item.id,item]));
 const changed=new Map(local.map(item=>[item.id,item]));
 const received=new Map(remote.map(item=>[item.id,item]));
 const result:Item[]=[];
 for(const serverItem of remote){
  const original=originals.get(serverItem.id);
  const localItem=changed.get(serverItem.id);
  // A locally deleted stroke stays erased instead of reappearing whenever
  // a collaborator commits a different change.
  if(original&&!localItem)continue;
  if(!localItem){result.push(serverItem);continue;}
  if(!original){
   result.push(same(localItem,serverItem)?serverItem:localItem);
  }else if(same(original,serverItem)){
   result.push(localItem);
  }else if(same(original,localItem)){
   result.push(serverItem);
  }else if(original.graphFigureId==="chem-experiment-free"&&
    localItem.graphFigureId==="chem-experiment-free"&&
    serverItem.graphFigureId==="chem-experiment-free"&&
    original.scienceLabBench&&localItem.scienceLabBench&&serverItem.scienceLabBench){
   // Generic positional-array merge can resurrect a cleared worktop when
   // an evaporation tick competes with a server checkpoint. Chemistry arrays
   // use stable vessel IDs and an explicit clear/kit generation barrier.
   const baseWithout={...original,scienceLabBench:undefined};
   const localWithout={...localItem,scienceLabBench:undefined};
   const remoteWithout={...serverItem,scienceLabBench:undefined};
   result.push({...mergeEditedValue(baseWithout,localWithout,remoteWithout),
    scienceLabBench:mergeLabBench(original.scienceLabBench,
     localItem.scienceLabBench,serverItem.scienceLabBench)});
  }else{
   result.push(mergeEditedValue(original,localItem,serverItem));
  }
 }
 for(const item of local){
  if(received.has(item.id))continue;
  const original=originals.get(item.id);
  // Only genuinely new IDs can be appended. An edit based on an old version
  // must not resurrect a photo, stroke or other object deleted by a peer.
  if(!original)result.push(item);
 }
 // Preserve a local layer reordering when rebasing over an independent edit.
 // Reorder shared surviving objects only; peer additions retain their slots.
 const surviving=new Set(result.map(item=>item.id));
 const shared=new Set(base.filter(item=>surviving.has(item.id)&&changed.has(item.id)&&received.has(item.id)).map(item=>item.id));
 const oldOrder=base.filter(item=>shared.has(item.id)).map(item=>item.id);
 const localOrder=local.filter(item=>shared.has(item.id)).map(item=>item.id);
 if(!same(oldOrder,localOrder)){
  const byId=new Map(result.map(item=>[item.id,item]));
  let index=0;
  return result.map(item=>shared.has(item.id)?byId.get(localOrder[index++])!:item);
 }
 return result;
}

/**
 * Only authenticated committed items and the editor's own draft are rendered.
 * This read-side projection is not a save candidate or a new CAS baseline.
 * Normalize unchanged remote items once per incoming revision, so subsequent
 * pointer frames do not serialize every unchanged stroke to compare it.
 */
export type CommittedBoardProjection={version:number;base:readonly Item[];remote:readonly Item[]};
export function prepareCommittedBoardProjection(version:number,base:readonly Item[],remote:readonly Item[]):CommittedBoardProjection{
 const byId=new Map(base.map(item=>[item.id,item]));
 return {version,base,remote:remote.map(item=>{
  const original=byId.get(item.id);
  return original&&same(original,item)?original:item;
 })};
}
// A partially erased fragment can have been inserted and removed while its
// earlier checkpoint is still in flight. Its ID is not in the acknowledged
// base yet, so ordinary three-way merge would misclassify it as peer work.
export function retainLocalInkDeletes(items:Item[],local:readonly Item[],erased?:ReadonlySet<string>):Item[]{
 if(!erased?.size)return items;
 const live=new Set(local.map(item=>item.id));
 return items.filter(item=>!erased.has(item.id)||live.has(item.id));
}
export function projectCommittedBoardItems(projection:CommittedBoardProjection,local:readonly Item[],erased?:ReadonlySet<string>):Item[]{
 return retainLocalInkDeletes(mergeBoardItems(projection.base,local,projection.remote),local,erased);
}

export function mergeBoardDocumentEdits(
 base:DocumentData|null,local:DocumentData,remote:DocumentData,erased?:ReadonlySet<string>
):DocumentData{
 const localItems=expandDocumentInk(local);
 const mergedItems=retainLocalInkDeletes(mergeBoardItems(
  base?expandDocumentInk(base):[],
  localItems,expandDocumentInk(remote)),localItems,erased);
 return packDocumentInk({
  ...remote,
  title:base?mergeEditedValue(base.title,local.title,remote.title):remote.title,
  background:base?mergeEditedValue(base.background,local.background,remote.background):remote.background,
  backgroundShared:base?mergeEditedValue(base.backgroundShared,local.backgroundShared,remote.backgroundShared):remote.backgroundShared,
  subject:base?mergeEditedValue(base.subject,local.subject,remote.subject):remote.subject,
  view:local.view,
  items:mergedItems,
  ink:undefined,
 });
}

/** Detached editors may save only their own fields, and only explicitly new
 * drafts can be inserted. Existing deleted objects must stay deleted. */
export function mergeDetachedBoardItem(base:Item,edited:Item,latest:Item|undefined,allowCreate:boolean,fields:readonly (keyof Item)[]):Item|null{
 if(base.id!==edited.id||base.kind!==edited.kind)return null;
 if(!latest)return allowCreate?edited:null;
 if(latest.id!==base.id||latest.kind!==base.kind||latest.locked)return null;
 const patch=Object.fromEntries(fields.map(field=>[field,edited[field]]));
 return mergeEditedValue(base,{...base,...patch},latest);
}
