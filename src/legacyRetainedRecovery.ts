import {accountBoardStorageKey,readIndexedBoardCache,permissionArchiveKey} from "./boardDraftStorage";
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
// Preserve the established v1 rollback export contract. The migration
// report also includes the old separate baseline/marker and recovery archives,
// which may exist even when the ordinary working copy was replaced.
export async function inspectMigrationRetainedRecovery(board:string,account:string,readers:Readers={
  indexed:readIndexedBoardCache,local:key=>localStorage.getItem(key)
}){
  const legacy=await inspectLegacyRetainedRecovery(board,account,readers);
  const key=accountBoardStorageKey(boardStorageKey(board),account);
  const [indexedRecoveryBackup,localRecoveryBackup,localPendingMarker,localPendingBase,rejectedStudentInserts]=await Promise.all([
    inspect(readers.indexed,key+".recovery-backup"),
    inspect(readers.local,key+".recovery-backup"),
    inspect(readers.local,key+".pending-sync"),
    inspect(readers.local,key+".pending-base"),
    inspect(readers.local,key+".recovery-student-inserts."+account)
  ]);
  return {format:"lektrus-legacy-migration-recovery-v2",board,account,
    records:{...legacy.records,indexedRecoveryBackup,localRecoveryBackup,localPendingMarker,localPendingBase,rejectedStudentInserts}};
}
export type LegacyRetainedRecovery=Awaited<ReturnType<typeof inspectLegacyRetainedRecovery>>;
export type MigrationRetainedRecovery=Awaited<ReturnType<typeof inspectMigrationRetainedRecovery>>;

// Imported boards must never read or write the legacy attachment approval
// queue. Native-created boards keep their existing scope for compatibility.
export function importedAttachmentKey(base:string,epoch:number):string{
  if(!Number.isSafeInteger(epoch)||epoch<1)throw Error("legacy_recovery_invalid_epoch");
  return base+".imported-authority."+epoch;
}

// Never enumerate all browser storage or inspect another participant's data.
// This export is separate from rollback/migration retained recovery.
export async function inspectPermissionRetainedRecovery(board:string,account:string,volatileRaw:string|null=null,readers:Readers={
 indexed:readIndexedBoardCache,local:key=>localStorage.getItem(key)
}){
 if(!uuid(board)||!uuid(account))throw Error("legacy_recovery_invalid_scope");
 const key=permissionArchiveKey(accountBoardStorageKey(boardStorageKey(board),account));
 const [indexedPermissionArchive,localPermissionArchive]=await Promise.all([inspect(readers.indexed,key),inspect(readers.local,key)]);
 const volatilePermissionDraft:RetainedValue=volatileRaw===null?{status:"missing"}:{status:"present",raw:volatileRaw};
 return {format:"lektrus-legacy-permission-retained-v1",board,account,records:{indexedPermissionArchive,localPermissionArchive,volatilePermissionDraft}};
}
export type PermissionRetainedRecovery=Awaited<ReturnType<typeof inspectPermissionRetainedRecovery>>;
