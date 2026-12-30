/** Partition the frozen source, never the changing live ink inventory.
 * importedIds must come from the trusted activation grant for this source.
 * Erased imported strokes remain excluded after reconnect and undo.
 */
type SourceItem={id:string;kind:string;hidden?:boolean;groupId?:string|null;assetId?:string|null;mime?:unknown;name?:unknown;text?:unknown;points?:unknown;stickerInk?:unknown;locked?:boolean;x?:unknown;y?:unknown;width?:unknown;height?:unknown;rotation?:unknown};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const COLOR=/^#[0-9a-f]{6}$/i;
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<1e9;
export function pilotStickerPointCount(item:SourceItem):number{
  const nested=item.stickerInk;
  const fail=()=>{throw Error("pilot_unsupported_legacy_metadata")};
  if(nested==null)return 0;
  if(item.kind!=="sticky"||!Array.isArray(nested))return fail();
  if(!nested.length)return 0;
  const {x,y,width:w,height:h}=item,angle=item.rotation??0;
  if(!finite(x)||!finite(y)||!finite(w)||!finite(h)||!finite(angle)||Math.min(w,h)<=0||Math.abs(angle)>36000)return fail();
  const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180),cx=x+w/2,cy=y+h/2;
  const seen=new Set<string>();let count=0;
  for(const ink of nested){
    if(!ink||typeof ink!=="object"||typeof ink.id!=="string"||!IDENT.test(ink.id)||seen.has(ink.id)||
      !["pen","marker"].includes(ink.kind)||typeof ink.color!=="string"||!COLOR.test(ink.color)||
      !finite(ink.weight)||ink.weight<=0||!Array.isArray(ink.points)||!ink.points.length||
      count+ink.points.length>500000)return fail();
    seen.add(ink.id);
    const radius=ink.weight*Math.min(w,h)/2;
    if(!(radius>0&&radius<=10000000))return fail();
    for(const p of ink.points){
      if(!p||typeof p!=="object"||!finite(p.x)||!finite(p.y))return fail();
      const dx=p.x*w-w/2,dy=p.y*h-h/2,wx=cx+dx*c-dy*s,wy=cy+dx*s+dy*c;
      if(Math.max(Math.abs(wx),Math.abs(wy))+radius>10000000)return fail();
    }
    count+=ink.points.length;
  }
  return count;
}
export function pilotLegacyMetadata(item:SourceItem){
  if((item.hidden!==undefined&&typeof item.hidden!=="boolean")||
    (item.locked!==undefined&&typeof item.locked!=="boolean")||
    (item.groupId!=null&&(typeof item.groupId!=="string"||item.groupId.length>128)))throw Error("pilot_unsupported_legacy_metadata");
  return {hidden:item.hidden===true,groupId:item.groupId||null};
}
export function partitionPilotSource<T extends SourceItem>(items:readonly T[],importedIds:readonly string[]=[],pdfPreview=false):T[]{
  if(!Array.isArray(importedIds)||importedIds.length>10000||items.length>10000)throw Error("pilot_import_identity");
  const imported=new Set<string>();
  for(const id of importedIds){
    if(typeof id!=="string"||!IDENT.test(id)||imported.has(id))throw Error("pilot_import_identity");
    imported.add(id);
  }
  const seen=new Set<string>(),legacy:T[]=[];
  let pointCount=0;
  for(const item of items){
    if(!IDENT.test(item.id)||seen.has(item.id))throw Error("pilot_import_identity");
    seen.add(item.id);
    const metadata=pilotLegacyMetadata(item);
    pointCount+=pilotStickerPointCount(item);
    if((item.kind==="pen"||item.kind==="marker")&&Array.isArray(item.points))pointCount+=item.points.length;
    if(pointCount>500000)throw Error("pilot_unsupported_legacy_metadata");
    if(item.kind==="pen"||item.kind==="marker"){
      if(item.assetId)throw Error("pilot_unowned_source_ink");
      if(metadata.hidden||metadata.groupId){
        if(imported.has(item.id)||!Array.isArray(item.points)||!item.points.length)throw Error("pilot_unowned_source_ink");
        legacy.push(item);
      }else if(!imported.delete(item.id))throw Error("pilot_unowned_source_ink");
      continue;
    }
    if(imported.has(item.id))throw Error("pilot_import_identity");
    if(item.kind==="image"){
      if(typeof item.assetId!=="string"||!(/^[A-Za-z0-9_-]{1,160}$/).test(item.assetId)||
        typeof item.mime!=="string"||!["image/png","image/jpeg","image/webp"].includes(item.mime)||
        typeof item.name!=="string"||typeof item.text!=="string"||item.points!=null)
        throw Error("pilot_unsupported_legacy_object");
    }else if(item.kind==="pdf"&&pdfPreview){
      // Only the explicit preactivation preview caller may reach this branch.
      // Its raw source is checked by planPilotPdfSource before normalization.
      if(typeof item.assetId!=="string"||!(/^[A-Za-z0-9_-]{1,160}$/).test(item.assetId)||
        item.mime!=="application/pdf"||typeof item.name!=="string"||typeof item.text!=="string"||item.points!=null)
        throw Error("pilot_unsupported_legacy_object");
    }else{
      if(!["text","shape","sticky","frame"].includes(item.kind))throw Error("pilot_unsupported_legacy_object");
      if(item.points||item.assetId)throw Error("pilot_unsupported_legacy_metadata");
    }
    legacy.push(item);
  }
  if(imported.size)throw Error("pilot_import_identity");
  return legacy;
}
