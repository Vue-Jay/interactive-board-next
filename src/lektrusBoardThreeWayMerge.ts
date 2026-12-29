import type {DocumentData,Item} from "./boardModel";
import {expandDocumentInk,packDocumentInk} from "./boardModel";
import {mergeEditedValue,legacyScalarTextBlocked} from "./lektrusLiveEditorMerge";
import {mergeLabBench} from "./lektrusChemistryBenchModel";
import {mergeImageCropFrame} from "./imageCropGeometry";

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
/** Concurrent partial erasing is monotone: both participants remove intervals
 * of the SAME original polyline. Appending independently generated fragment IDs
 * duplicates its survivors, resurrects erased portions, and grows the board
 * exponentially. Reconcile only roots whose membership changed on both sides;
 * ordinary object edits, a single cut, and independent new strokes remain on
 * the established three-way path. */
type InkSpan={item:Item;from:number;to:number;marks:readonly number[]};
const trackedInk=(i:Item)=> (i.kind==="pen"||i.kind==="marker")&&!!i.points?.length;
const inkRoot=(i:Item)=>trackedInk(i)?i.inkRoot??i.id:undefined;
const spans=(items:readonly Item[]):InkSpan[]=>items.map(item=>{
 const marks=item.inkTrace??item.points!.map((_,i)=>i);
 return {item,marks,from:marks[0],to:marks[marks.length-1]};
}).sort((a,b)=>a.from-b.from||a.to-b.to);
const within=(a:number,b:number)=>Math.abs(a-b)<=1e-8;
const sameSpan=(s:InkSpan,from:number,to:number)=>within(s.from,from)&&within(s.to,to);
const clippedInkCache=new WeakMap<Item,WeakMap<Item,Map<string,Item>>>();
function clipConcurrentInk(local:InkSpan,remote:InkSpan,from:number,to:number,author?:string):Item{
 // Existing intact fragments preserve identity and authoritative ownership.
 if(sameSpan(remote,from,to))return remote.item;
 if(sameSpan(local,from,to)&&(!author||local.item.createdBy===author))return local.item;
 let byRemote=clippedInkCache.get(local.item);if(!byRemote){byRemote=new WeakMap();clippedInkCache.set(local.item,byRemote);}
 let cached=byRemote.get(remote.item);if(!cached){cached=new Map();byRemote.set(remote.item,cached);}
 const key=from+":"+to+":"+(author??"");const prior=cached.get(key);if(prior)return prior;
 const source=local.item,marks=local.marks,points=source.points!;
 const angle=(source.rotation??0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
 const world=(p:{x:number;y:number})=>{
  const dx=p.x-source.width/2,dy=p.y-source.height/2;
  return {x:source.x+source.width/2+dx*c-dy*s,y:source.y+source.height/2+dx*s+dy*c};
 };
 const at=(t:number)=>{
  let i=1;while(i<marks.length&&marks[i]<t)i++;
  if(i>=marks.length)return points[points.length-1];
  if(t<=marks[0])return points[0];
  const den=marks[i]-marks[i-1],r=den>0?(t-marks[i-1])/den:0;
  return {x:points[i-1].x+r*(points[i].x-points[i-1].x),y:points[i-1].y+r*(points[i].y-points[i-1].y)};
 };
 const trace=[from],worldPoints=[world(at(from))];
 for(let i=0;i<marks.length;i++)if(marks[i]>from&&marks[i]<to){trace.push(marks[i]);worldPoints.push(world(points[i]));}
 if(to>from){trace.push(to);worldPoints.push(world(at(to)));}
 const weight=source.weight??3;
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
 for(const p of worldPoints){minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);}
 const x=minX-weight/2,y=minY-weight/2;
 const result:Item={...source,id:crypto.randomUUID(),createdBy:author??source.createdBy,
  inkRoot:source.inkRoot??source.id,inkTrace:trace,x,y,width:Math.max(weight,maxX-minX+weight),
  height:Math.max(weight,maxY-minY+weight),rotation:undefined,locked:undefined,
  points:worldPoints.map(p=>({x:p.x-x,y:p.y-y}))};
 cached.set(key,result);return result;
}
function groupInk(items:readonly Item[],roots:ReadonlySet<string>){
 const groups=new Map<string,Item[]>();
 for(const i of items){const root=inkRoot(i);if(root===undefined||!roots.has(root))continue;
  const g=groups.get(root);if(g)g.push(i);else groups.set(root,[i]);}
 return groups;
}
const sameMembership=(a:readonly Item[],b:readonly Item[])=>a.length===b.length&&(()=>{const ids=new Set(a.map(i=>i.id));return b.every(i=>ids.has(i.id));})();
function reconcileConcurrentInkCuts(base:readonly Item[],local:readonly Item[],remote:readonly Item[],merged:Item[],author?:string):Item[]{
 // No cut lineage: the hot path remains the original merge.
 const roots=new Set<string>();
 for(const i of local)if(trackedInk(i)&&i.inkRoot)roots.add(i.inkRoot);
 for(const i of remote)if(trackedInk(i)&&i.inkRoot)roots.add(i.inkRoot);
 if(!roots.size)return merged;
 type AnchoredInk={item:Item;anchor:string};
 const bg=groupInk(base,roots),lg=groupInk(local,roots),rg=groupInk(remote,roots),replacements=new Map<string,AnchoredInk[]>();
 const mergedById=new Map(merged.map(item=>[item.id,item]));
 for(const root of roots){
  const before=bg.get(root)??[],left=lg.get(root)??[],right=rg.get(root)??[];
  // A brand new independent local/remote stroke must not be discarded. When
  // both branches have that same unacknowledged root, ancestry proves it is
  // the same stroke (e.g. a peer erased a checkpoint still awaiting its ACK).
  if(!before.length){
   if(!left.length||!right.length||sameMembership(left,right))continue;
   // A checkpoint extending an original ID may be simplified differently
   // while the peer cuts it. The cut geometry is already authoritative;
   // do not interpret a different sampled polyline as exact ancestry.
   if(left.some(i=>i.id===root&&!i.inkRoot)){replacements.set(root,right.map(item=>({item,anchor:item.id})));continue;}
   if(right.some(i=>i.id===root&&!i.inkRoot)){replacements.set(root,left.map(item=>({item,anchor:root})));continue;}
  }else{
   if(sameMembership(before,left))continue;
   if(sameMembership(before,right)){
    // Only the local side cut this lineage. Its new fragment IDs would
    // otherwise be appended after every remote object. Anchor each fragment
    // where its authoritative parent used to be, including unchanged
    // siblings separated by an ordinary board object.
    const remoteById=new Map(right.map(item=>[item.id,item]));
    const parents=spans(right),anchored:AnchoredInk[]=[];
    let cursor=0,valid=true;
    for(const piece of spans(left)){
     if(remoteById.has(piece.item.id)){
      anchored.push({item:mergedById.get(piece.item.id)??piece.item,anchor:piece.item.id});continue;
     }
     while(cursor<parents.length&&parents[cursor].to<piece.from-1e-8)cursor++;
     const parent=parents[cursor];
     if(!parent||parent.from>piece.from+1e-8||parent.to<piece.to-1e-8){valid=false;break;}
     anchored.push({item:piece.item,anchor:parent.item.id});
    }
    if(valid)replacements.set(root,anchored);
    continue;
   }
  }
  const a=spans(left),b=spans(right),out:AnchoredInk[]=[];
  let i=0,j=0;
  while(i<a.length&&j<b.length){
   const l=a[i],r=b[j],from=Math.max(l.from,r.from),to=Math.min(l.to,r.to);
   // Intersect positive-length surviving intervals. A standalone dot survives
   // only when both sides retain precisely that point.
   if(to-from>1e-8||(within(from,to)&&within(l.from,l.to)&&within(r.from,r.to)))
    out.push({item:clipConcurrentInk(l,r,from,to,author),anchor:r.item.id});
   if(l.to<r.to-1e-8)i++;else if(r.to<l.to-1e-8)j++;else{i++;j++;}
  }
  replacements.set(root,out);
 }
 if(!replacements.size)return merged;
 // Do NOT regroup a root at its first surviving ID. That moves already
 // committed siblings across unrelated layers, triggering a false reorder
 // on every following erase checkpoint. Preserve every remote source slot
 // individually. If a parent was locally removed, insert its descendants
 // before the next surviving remote slot (or at the end of remote layers).
 const anchored=new Map<string,Item[]>();
 for(const parts of replacements.values())for(const {item,anchor} of parts){
  const values=anchored.get(anchor)??[];values.push(item);anchored.set(anchor,values);
 }
 const remoteIds=new Set(remote.map(item=>item.id)),prefixes=new Map<string,Item[][]>(),tail:Item[][]=[];
 let nextRemoteSlot:string|undefined;
 for(let i=remote.length-1;i>=0;i--){
  const item=remote[i],id=item.id;
  if(mergedById.has(id)){nextRemoteSlot=id;continue;}
  const pieces=anchored.get(id);
  if(!pieces?.length)continue;
  if(nextRemoteSlot!==undefined){
   const list=prefixes.get(nextRemoteSlot)??[];list.push(pieces);prefixes.set(nextRemoteSlot,list);
  }else tail.push(pieces);
 }
 const result:Item[]=[];
 const emit=(groups:Item[][]|undefined)=>{if(groups)for(let i=groups.length-1;i>=0;i--)result.push(...groups[i]);};
 let tailEmitted=false;
 for(const item of merged){
  if(!remoteIds.has(item.id)&&!tailEmitted){emit(tail);tailEmitted=true;}
  emit(prefixes.get(item.id));
  const root=inkRoot(item);
  if(root===undefined||!replacements.has(root)){result.push(item);continue;}
  if(remoteIds.has(item.id))result.push(...(anchored.get(item.id)??[]));
 }
 if(!tailEmitted)emit(tail);
 return result;
}
/** A PDF page number addresses a particular source, not a reusable scalar
 * that remains meaningful after a replacement. A page selected before a
 * peer lock must also not turn the subsequent pupil CAS into a forbidden
 * write (which would block unrelated permitted work in the same snapshot). */
function mergePdfReference(base:Item,local:Item,peer:Item):Partial<Pick<Item,"assetId"|"name"|"mime"|"pdfPage">>|null{
 if(base.kind!=="pdf"||local.kind!=="pdf"||peer.kind!=="pdf")return null;
 const source=(item:Item)=>({assetId:item.assetId,name:item.name,mime:item.mime,pdfPage:item.pdfPage});
 const stalePage=base.pdfPage!==local.pdfPage;
 const localSource=base.assetId!==local.assetId,peerSource=base.assetId!==peer.assetId;
 if(peer.locked===true&&stalePage)return localSource||peerSource?source(peer):{pdfPage:peer.pdfPage};
 // Keep the existing source-asset last writer, but carry its own page and
 // metadata as one reference. Never use an old book's page for a new file.
 if(localSource||peerSource)return source(localSource?local:peer);
 return null;
}
export function mergeBoardItems(base:readonly Item[],local:readonly Item[],remote:readonly Item[],author?:string):Item[]{
 return reconcileConcurrentInkCuts(base,local,remote,mergeIndexedBoardItems(base,local,remote,indexMerge(base,remote),false),author);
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
  const imageFrame=original&&localItem&&original.kind==="image"&&localItem.kind==="image"&&serverItem.kind==="image"?
    mergeImageCropFrame(original,localItem,serverItem):null;
  const pdfReference=original&&localItem&&original.kind==="pdf"&&localItem.kind==="pdf"&&serverItem.kind==="pdf"?
    mergePdfReference(original,localItem,serverItem):null;
  const coherentFields=imageFrame??pdfReference;
  // A locally deleted stroke stays erased instead of reappearing whenever
  // a collaborator commits a different change.
  if(original&&!localItem)continue;
  if(!localItem){result.push(serverItem);continue;}
  if(!original){
   result.push(same(localItem,serverItem)?serverItem:localItem);
  }else if(coherentFields){
   // Crop/frame and PDF source/page references have their own coherent
   // merge. Unrelated metadata retains the normal field-wise rule.
   const strip=(item:Item)=>Object.fromEntries(Object.entries(item).filter(([field])=>!Object.hasOwn(coherentFields,field)));
   result.push({...mergeEditedValue(strip(original),strip(localItem),strip(serverItem)),...coherentFields} as Item);
  }else if(original.kind==="pdf"&&localItem.kind==="pdf"&&serverItem.kind!=="pdf"&&original.pdfPage!==localItem.pdfPage){
   // The original book was replaced by a different kind under the same ID.
   result.push(serverItem);
  }else if(legacyScalarTextBlocked(original,localItem,serverItem)){
   // The caller archives the unpublished form before advancing its CAS.
   // A locked/replaced target cannot receive that stale text (or its style).
   result.push(serverItem);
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
 return retainLocalInkDeletes(reconcileConcurrentInkCuts(projection.base,local,projection.remote,mergeIndexedBoardItems(projection.base,local,projection.remote,projection.index,true)),local,erased);
}

export function mergeBoardDocumentEdits(
 base:DocumentData|null,local:DocumentData,remote:DocumentData,erased?:ReadonlySet<string>,
 respectRemoteLocks=false,localAuthor?:string
):DocumentData{
 const localItems=expandDocumentInk(local);
 const remoteItems=expandDocumentInk(remote);
 let mergedItems=retainLocalInkDeletes(mergeBoardItems(
  base?expandDocumentInk(base):[],
  localItems,remoteItems,localAuthor),localItems,erased);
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
