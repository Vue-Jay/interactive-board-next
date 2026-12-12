import {accountBoardStorageKey,readIndexedBoardCache} from "./boardDraftStorage";
import {boardStorageKey} from "./boardStore";

type Read=(key:string)=>string|null|Promise<string|null>;
type RetainedValue={status:"present";raw:string}|{status:"missing"}|{status:"unavailable"};
type Readers={indexed:Read;local:Read};
const uuid=(value:string)=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
async function inspect(read:Read,key:string):Promise<RetainedValue>{
  try{
    const raw=await read(key);
    if(raw===null)return {status:"missing"};
    if(typeof raw!=="string")return {status:"unavailable"};
    return {status:"present",raw};
  }catch{return {status:"unavailable"}}
}

// Exact old account/board keys only. Never enumerate storage, parse/repair a
// retained value, or put it into the new editor. Preserve malformed bytes too.
// Attachment entries are metadata, not copies of the referenced asset blobs.
export async function inspectLegacyRetainedRecovery(board:string,account:string,readers:Readers={
  indexed:readIndexedBoardCache,local:key=>localStorage.getItem(key)
}){
  if(!uuid(board)||!uuid(account))throw Error("legacy_recovery_invalid_scope");
  const key=accountBoardStorageKey(boardStorageKey(board),account);
  const [indexedWorkingCopy,localWorkingCopy,attachmentPending,attachmentDecisions]=await Promise.all([
    inspect(readers.indexed,key),inspect(readers.local,key),
    inspect(readers.local,"lektrus.attachment.pending."+board+"."+account),
    inspect(readers.local,"lektrus.attachment.decisions."+board+"."+account)
  ]);
  return {format:"lektrus-legacy-retained-recovery-v1",board,account,
    records:{indexedWorkingCopy,localWorkingCopy,attachmentPending,attachmentDecisions}};
}
export type LegacyRetainedRecovery=Awaited<ReturnType<typeof inspectLegacyRetainedRecovery>>;
