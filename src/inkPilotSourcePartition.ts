/** Partition the frozen source, never the changing live ink inventory.
 * importedIds must come from the trusted activation grant for this source.
 * Erased imported strokes remain excluded after reconnect and undo.
 */
type SourceItem={id:string;kind:string;hidden?:boolean;groupId?:string|null;assetId?:string|null;points?:unknown;stickerInk?:unknown;locked?:boolean};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
export function pilotLegacyMetadata(item:SourceItem){
  if((item.hidden!==undefined&&typeof item.hidden!=="boolean")||
    (item.locked!==undefined&&typeof item.locked!=="boolean")||
    (item.groupId!=null&&(typeof item.groupId!=="string"||item.groupId.length>128)))throw Error("pilot_unsupported_legacy_metadata");
  return {hidden:item.hidden===true,groupId:item.groupId||null};
}
export function partitionPilotSource<T extends SourceItem>(items:readonly T[],importedIds:readonly string[]=[]):T[]{
  if(!Array.isArray(importedIds)||importedIds.length>10000||items.length>10000)throw Error("pilot_import_identity");
  const imported=new Set<string>();
  for(const id of importedIds){
    if(typeof id!=="string"||!IDENT.test(id)||imported.has(id))throw Error("pilot_import_identity");
    imported.add(id);
  }
  const seen=new Set<string>(),legacy:T[]=[];
  for(const item of items){
    if(!IDENT.test(item.id)||seen.has(item.id))throw Error("pilot_import_identity");
    seen.add(item.id);
    const metadata=pilotLegacyMetadata(item);
    if(item.stickerInk!=null&&(item.kind!=="sticky"||!Array.isArray(item.stickerInk)||item.stickerInk.length))
      throw Error("pilot_unsupported_legacy_metadata");
    if(item.kind==="pen"||item.kind==="marker"){
      if(item.assetId)throw Error("pilot_unowned_source_ink");
      if(metadata.hidden||metadata.groupId){
        if(imported.has(item.id)||!Array.isArray(item.points)||!item.points.length)throw Error("pilot_unowned_source_ink");
        legacy.push(item);
      }else if(!imported.delete(item.id))throw Error("pilot_unowned_source_ink");
      continue;
    }
    if(imported.has(item.id))throw Error("pilot_import_identity");
    if(!["text","shape","sticky","frame"].includes(item.kind))throw Error("pilot_unsupported_legacy_object");
    if(item.points||item.assetId)throw Error("pilot_unsupported_legacy_metadata");
    legacy.push(item);
  }
  if(imported.size)throw Error("pilot_import_identity");
  return legacy;
}
