/** Decode the owner-only frozen migration projection, not a live wire page. */
type Json=Record<string,unknown>;
export type MixedEntry=Readonly<{id:string;layer:"ink"|"legacy";hidden:boolean;groupId:string|null;body:Json}>;
const IDENT=/^[A-Za-z0-9_-]{1,128}$/;
const KINDS=new Set(["pen","marker","sticky","text","shape","image","pdf","frame","connector","comment",
  "table","formula","graph","fraction","checklist","quiz","flashcard","cover","linkmedia","instrument"]);
function check(ok:unknown,reason:string):asserts ok {if(!ok)throw new Error(reason)}
function object(value:unknown):Json{
  check(value!==null&&typeof value==="object"&&!Array.isArray(value),"invalid_mixed_object");
  return value as Json;
}
export function decodeFrozenMixedOrder(value:unknown){
  const root=object(value);
  check(typeof root.source_version==="number"&&Number.isSafeInteger(root.source_version)&&root.source_version>=1
    &&root.sequence===1&&typeof root.source_digest==="string"&&/^[0-9a-f]{64}$/.test(root.source_digest),"invalid_mixed_baseline");
  check(Array.isArray(root.entries)&&root.entries.length<=10000,"invalid_mixed_entries");
  const entries:MixedEntry[]=[],seen=new Set<string>();
  let total=0;
  for(const raw of root.entries){
    const entry=object(raw),id=entry.id,groupId=entry.groupId;
    check(typeof id==="string"&&IDENT.test(id)&&!seen.has(id),"mixed_identity_conflict");
    check(typeof entry.hidden==="boolean"&&(groupId===null||typeof groupId==="string"&&groupId.length>0&&groupId.length<=128),"invalid_mixed_metadata");
    check(entry.layer==="ink"||entry.layer==="legacy","invalid_mixed_layer");
    const isInk=entry.layer==="ink";
    check(isInk?!("item" in entry):!("stroke" in entry),"mixed_duplicate_body");
    const body=object(isInk?entry.stroke:entry.item);
    check(body.id===id&&typeof body.kind==="string"&&KINDS.has(body.kind),"mixed_body_identity");
    const inkKind=body.kind==="pen"||body.kind==="marker";
    if(isInk){
      check(inkKind&&!entry.hidden&&groupId===null&&body.generation===1&&body.finished===true,"invalid_mixed_stream_ink");
    }else{
      const hidden=body.hidden===undefined?false:body.hidden;
      const group=body.groupId===undefined||body.groupId===null||body.groupId===""?null:body.groupId;
      check(hidden===entry.hidden&&group===groupId,"mixed_body_metadata");
      check(!inkKind||entry.hidden||groupId!==null,"mixed_ink_ownership");
    }
    if(inkKind){
      check(Array.isArray(body.points)&&body.points.length>=1,"invalid_mixed_points");
      total+=body.points.length;
      check(total<=500000,"mixed_point_capacity");
    }
    seen.add(id);
    entries.push(Object.freeze({id,layer:entry.layer,hidden:entry.hidden,groupId,body:structuredClone(body)}));
  }
  return Object.freeze({sourceVersion:root.source_version,sourceDigest:root.source_digest,
    sequence:1 as const,entries:Object.freeze(entries)});
}
