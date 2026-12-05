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

type MergeIndex={originals:Map<string,Item>;received:ReadonlySet<string>};
function indexMerge(base:readonly Item[],remote:readonly Item[]):MergeIndex{
 const originals=new Map<string,Item>(),received=new Set<string>();
 for(const item of base)originals.set(item.id,item);
 for(const item of remote)received.add(item.id);
 return {originals,received};
}
export function mergeBoardItems(base:readonly Item[],local:readonly Item[],remote:readonly Item[]):Item[]{
 return mergeIndexedBoardItems(base,local,remote,indexMerge(base,remote),false);
}
function mergeIndexedBoardItems(base:readonly Item[],local:readonly Item[],remote:readonly Item[],
 index:MergeIndex,normalizedRemote:boolean):Item[]{
 const {originals,received}=index;
 const changed=new Map<string,Item>();
 for(const item of local)changed.set(item.id,item);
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
  }else if(normalizedRemote?original===serverItem:same(original,serverItem)){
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
 // A common ID necessarily survives: it exists in base, local AND remote.
 // Compare their order directly, without allocating/filtering four more
 // collections or stringifying two lists during every pointer frame.
 const shared=(id:string)=>originals.has(id)&&changed.has(id)&&received.has(id);
 let cursor=0,reordered=false;
 for(const item of local){
  if(!shared(item.id))continue;
  while(cursor<base.length&&!shared(base[cursor].id))cursor++;
  if(base[cursor]?.id!==item.id){reordered=true;break;}
  cursor++;
 }
 if(reordered){
  const localOrder=local.filter(item=>shared(item.id)).map(item=>item.id);
  const byId=new Map<string,Item>();
  for(const item of result)byId.set(item.id,item);
  let index=0;
  return result.map(item=>shared(item.id)?byId.get(localOrder[index++])!:item);
 }
 return result;
}

/**
 * Only authenticated committed items and the editor's own draft are rendered.
 * This read-side projection is not a save candidate or a new CAS baseline.
 * Normalize unchanged remote items once per incoming revision, so subsequent
 * pointer frames do not serialize every unchanged stroke to compare it.
 */
export type CommittedBoardProjection={version:number;base:readonly Item[];remote:readonly Item[];index:MergeIndex};
// Only immutable validated/acknowledged snapshots may use this cache, as in
// the existing realtime validation and fingerprint caches. Keep exact
// equality results, not serialized stroke bodies or probabilistic hashes.
export type CommittedProjectionEqualityCache=WeakMap<Item,WeakMap<Item,boolean>>;
function sameProjectedItem(original:Item,item:Item,cache?:CommittedProjectionEqualityCache):boolean{
 if(original===item)return true;
 if(!cache)return same(original,item);
 let comparisons=cache.get(original);
 if(!comparisons){comparisons=new WeakMap();cache.set(original,comparisons);}
 const cached=comparisons.get(item);
 if(cached!==undefined)return cached;
 const equal=same(original,item);
 comparisons.set(item,equal);
 return equal;
}
export function prepareCommittedBoardProjection(version:number,base:readonly Item[],remote:readonly Item[],
 cache?:CommittedProjectionEqualityCache):CommittedBoardProjection{
 const index=indexMerge(base,remote);
 return {version,base,index,remote:remote.map(item=>{
  const original=index.originals.get(item.id);
  return original&&sameProjectedItem(original,item,cache)?original:item;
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
 return retainLocalInkDeletes(mergeIndexedBoardItems(projection.base,local,projection.remote,projection.index,true),local,erased);
}

export function mergeBoardDocumentEdits(
 base:DocumentData|null,local:DocumentData,remote:DocumentData,erased?:ReadonlySet<string>,
 respectRemoteLocks=false
):DocumentData{
 const localItems=expandDocumentInk(local);
 const remoteItems=expandDocumentInk(remote);
 let mergedItems=retainLocalInkDeletes(mergeBoardItems(
  base?expandDocumentInk(base):[],
  localItems,remoteItems),localItems,erased);
 // A pupil's move may race a teacher locking the object. The authoritative
 // lock wins over unconfirmed geometry, but not unrelated ink or answers.
 // The server still validates all other protected fields.
 if(respectRemoteLocks){
  const locked=new Map(remoteItems.filter(item=>item.locked).map(item=>[item.id,item]));
  mergedItems=mergedItems.map(item=>{
   const server=locked.get(item.id);
   if(!server)return item;
   const geometry={x:server.x,y:server.y,width:server.width,height:server.height,rotation:server.rotation,
    ...(server.kind==="connector"?{
     connectorStart:server.connectorStart,connectorEnd:server.connectorEnd,
     connectorStartBinding:server.connectorStartBinding,connectorEndBinding:server.connectorEndBinding
    }:{})};
   const restored={...item,...geometry};
   return same(item,restored)?item:restored;
  });
 }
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
