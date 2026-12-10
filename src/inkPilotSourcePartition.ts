/** Partition the frozen source, never the changing live ink inventory.
 * importedIds must come from the trusted activation grant for this source.
 * Erased imported strokes remain excluded after reconnect and undo.
 */
type SourceItem={id:string;kind:string;hidden?:boolean;groupId?:string|null;assetId?:string|null;points?:unknown};
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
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
    if(item.kind==="pen"||item.kind==="marker"){
      if(item.hidden||item.groupId||item.assetId||!imported.delete(item.id))throw Error("pilot_unowned_source_ink");
      continue;
    }
    if(imported.has(item.id))throw Error("pilot_import_identity");
    if(item.kind!=="text"&&item.kind!=="shape")throw Error("pilot_unsupported_legacy_object");
    if(item.points||item.groupId||item.hidden||item.assetId)throw Error("pilot_unsupported_legacy_metadata");
    legacy.push(item);
  }
  if(imported.size)throw Error("pilot_import_identity");
  return legacy;
}
