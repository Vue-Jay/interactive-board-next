import {parseDocument,type DocumentData,type Item} from "./boardModel";

// A working copy belongs to an authenticated account, never the last person
// who happened to open the board. The local-only mode retains its old key.
export function accountBoardStorageKey(boardKey:string,actorId:string):string{
 return boardKey+".account."+actorId;
}
export type PendingBoardDraft={document:DocumentData;base:DocumentData|null;version:number|null};

// Persist document and its exact rebase baseline as ONE localStorage value.
// A crash/quota error cannot leave a newer baseline paired with older ink.
// Keeping document fields at the root also preserves ordinary board parsing.
export function serializeBoardDraft(document:DocumentData,base:DocumentData|null,version:number|null):string{
 return JSON.stringify({...document,__lektrusDraft:{base,version}});
}
export function readBoardDraft(raw:string|null,knownCleanRaw?:string):PendingBoardDraft|null{
 // The caller may supply the exact serialization of an already validated
 // server document. An identical cache cannot contain a pending envelope.
 // Do not parse megabytes of identical JSON merely to discover that fact.
 if(raw===null||raw===knownCleanRaw)return null;
 const stored=JSON.parse(raw);
 if(!stored||typeof stored!=="object"||!Object.hasOwn(stored,"__lektrusDraft"))return null;
 const draft=stored.__lektrusDraft;
 if(!draft||typeof draft!=="object"||!Object.hasOwn(draft,"base")||
    !(draft.version===null||Number.isSafeInteger(draft.version)&&draft.version>=0))
  throw new Error("Повреждена базовая версия локального черновика.");
 // The recovery envelope can contain two documents, each within the
 // individual board limit. Strip the envelope before validating the local
 // half, otherwise a legitimate large draft becomes unreadable.
 const {__lektrusDraft:_,...document}=stored;
 return {document:parseDocument(JSON.stringify(document)),base:draft.base===null?null:parseDocument(JSON.stringify(draft.base)),version:draft.version};
}

/** A server-backed cache is optional. Failed setItem is atomic: leave the
 * previous working copy intact rather than freeing space by deleting drafts. */
export function tryWriteBoardCache(key:string,raw:string):boolean{
 try{localStorage.setItem(key,raw);return true;}catch{return false;}
}


/** BoardApp's permanent pen/marker objects are immutable snapshots. Keep
 * a small per-mounted-board cache of their JSON bodies, never a cache of
 * whole historical documents. Other (possibly mutable teaching) objects
 * still use normal serialization. The legacy root document + embedded
 * baseline format and single atomic storage write remain unchanged.
 */
export function createBoardDraftSerializer(maxCachedChars=1024*1024){
 const ink=new WeakMap<Item,string>();
 let cachedChars=0;
 const plain=(value:unknown):value is object=>!!value&&typeof value==="object"&&!Array.isArray(value);
 const supported=(data:DocumentData)=>{
  if(!plain(data)||"toJSON" in data||!Array.isArray(data.items)||
     "toJSON" in data.items||Object.hasOwn(data,"__lektrusDraft"))return false;
  // Sparse or unusual arrays must retain native JSON.stringify semantics.
  for(const item of data.items)if(!plain(item)||"toJSON" in item)return false;
  return true;
 };
 const encodeSupported=(data:DocumentData):string=>{
  const fields=JSON.stringify({...data,items:undefined});
  const bodies:string[]=[];
  for(const item of data.items){
   const cacheable=item.kind==="pen"||item.kind==="marker";
   let encoded=cacheable?ink.get(item):undefined;
   if(encoded===undefined){
    encoded=JSON.stringify(item);
    // Cap retained strings by code units (at most about 2 MiB of text
    // with the default), including a conservative allowance for each entry.
    // Once saturated, serialize other objects normally; never evict a draft.
    if(cacheable&&encoded.length<=32768&&cachedChars+encoded.length+64<=maxCachedChars){
     ink.set(item,encoded);
     cachedChars+=encoded.length+64;
    }
   }
   bodies.push(encoded);
  }
  return fields.slice(0,-1)+(fields.length>2?",":"")+'"items":['+bodies.join(",")+']}';
 };
 const document=(data:DocumentData):string=>supported(data)?encodeSupported(data):JSON.stringify(data);
 const draft=(data:DocumentData,base:DocumentData|null,version:number|null):string=>{
  if(!supported(data)||(base!==null&&!supported(base)))return serializeBoardDraft(data,base,version);
  const body=encodeSupported(data);
  return body.slice(0,-1)+',"__lektrusDraft":{"base":'+(base===null?"null":encodeSupported(base))+',"version":'+JSON.stringify(version)+'}}';
 };
 return {document,draft,cachedChars:()=>cachedChars};
}


// Authenticated working copies use a separate account-scoped IndexedDB
// store. A complete draft and its baseline are one atomic value, just like
// the legacy localStorage envelope. Local-only/demo boards are unchanged.
let workingCopyDatabase:Promise<IDBDatabase>|null=null;
function openWorkingCopyDatabase():Promise<IDBDatabase>{
 if(workingCopyDatabase)return workingCopyDatabase;
 const opening=new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open("lektrus.board-working-copies.v1",1);
  let settled=false;
  const fail=()=>{
   if(settled)return;
   settled=true;clearTimeout(timer);reject(request.error??new Error("Хранилище досок недоступно"));
  };
  const timer=setTimeout(()=>{if(!settled){settled=true;reject(new Error("Хранилище досок занято"));}},3000);
  request.onupgradeneeded=()=>{
   if(!request.result.objectStoreNames.contains("copies"))request.result.createObjectStore("copies");
  };
  request.onsuccess=()=>{
   const db=request.result;
   if(settled){db.close();return;}
   settled=true;clearTimeout(timer);
   db.onversionchange=()=>{db.close();if(workingCopyDatabase===opening)workingCopyDatabase=null;};
   db.onclose=()=>{if(workingCopyDatabase===opening)workingCopyDatabase=null;};
   resolve(db);
  };
  request.onerror=fail;
 });
 workingCopyDatabase=opening;
 void opening.catch(()=>{if(workingCopyDatabase===opening)workingCopyDatabase=null;});
 return opening;
}
type WorkingCopyWrite={raw:string;resolve:(ok:boolean)=>void};
type WorkingCopySlot={queued?:WorkingCopyWrite;drained:Promise<void>;finish:()=>void};
const workingCopyWrites=new Map<string,WorkingCopySlot>();
async function persistWorkingCopy(key:string,raw:string):Promise<boolean>{
 try{
  // Keep the old value intact until the new transaction actually commits.
  // Never delete a legacy value changed by another tab during the write.
  let legacy:string|null=null;
  try{legacy=localStorage.getItem(key);}catch{/* IndexedDB may still work */}
  const database=await openWorkingCopyDatabase();
  await new Promise<void>((resolve,reject)=>{
   const tx=database.transaction("copies","readwrite");
   tx.oncomplete=()=>resolve();
   tx.onabort=()=>reject(tx.error??new Error("Запись отменена"));
   tx.onerror=()=>reject(tx.error??new Error("Ошибка хранилища"));
   tx.objectStore("copies").put(raw,key);
  });
  if(legacy!==null)try{
   if(localStorage.getItem(key)===legacy)localStorage.removeItem(key);
  }catch{/* A committed IndexedDB copy is authoritative. */}
  return true;
 }catch{return false;}
}
export function writeScopedBoardCache(key:string,raw:string):Promise<boolean>{
 if(typeof indexedDB==="undefined")return Promise.resolve(tryWriteBoardCache(key,raw));
 return new Promise(resolve=>{
  let slot=workingCopyWrites.get(key);
  if(slot){
   // One active write and one newest queued copy. Superseded callers get
   // false, never a false claim of persistence. No unbounded draft queue.
   slot.queued?.resolve(false);slot.queued={raw,resolve};return;
  }
  let finish!:()=>void;
  const drained=new Promise<void>(done=>{finish=done;});
  const active:WorkingCopySlot={queued:{raw,resolve},drained,finish};
  workingCopyWrites.set(key,active);
  void (async()=>{
   try{
    while(active.queued){
     const next=active.queued;active.queued=undefined;
     next.resolve(await persistWorkingCopy(key,next.raw));
    }
   }finally{workingCopyWrites.delete(key);active.finish();}
  })();
 });
}
// Explicit read of the IndexedDB copy, separate from the legacy fallback.
export async function readIndexedBoardCache(key:string):Promise<string|null>{
 if(typeof indexedDB==="undefined")throw new Error("IndexedDB unavailable");
 // Opening another board instance in this realm must not read an older
 // draft while its predecessor is still committing the newest value.
 const pending=workingCopyWrites.get(key);
 if(pending)await pending.drained;
 const database=await openWorkingCopyDatabase();
 return new Promise<string|null>((resolve,reject)=>{
  const tx=database.transaction("copies","readonly");
  const request=tx.objectStore("copies").get(key);
  request.onsuccess=()=>resolve(typeof request.result==="string"?request.result:null);
  request.onerror=()=>reject(request.error);
  tx.onabort=()=>reject(tx.error??new Error("Чтение отменено"));
 });
}
export async function readScopedBoardCache(key:string):Promise<string|null>{
 if(typeof indexedDB==="undefined")return localStorage.getItem(key);
 const cached=await readIndexedBoardCache(key);
 // Older builds' copies remain readable until their first committed migration.
 return cached??localStorage.getItem(key);
}

// A confirmed membership downgrade retires the normal automatic-replay
// working copy. A separate account/board archive never becomes input to
// readBoardDraft(). Preserve older recovery records, including malformed bytes.
export const permissionHoldKey=(key:string)=>key+".permission-hold";
export const permissionArchiveKey=(key:string)=>key+".permission-recovery";
type PermissionArchiveEntry={capturedAt:string;raw:string};
export function appendPermissionArchive(previous:string|null,raws:readonly (string|null)[],at:string):string{
 const entries:PermissionArchiveEntry[]=[];
 if(previous!==null){
  try{
   const parsed=JSON.parse(previous);
   if(parsed?.format!=="lektrus-permission-recovery-v1"||!Array.isArray(parsed.entries)||
      parsed.entries.some((e:PermissionArchiveEntry)=>typeof e?.raw!=="string"||typeof e?.capturedAt!=="string"))throw Error("invalid_archive");
   entries.push(...parsed.entries);
  }catch{entries.push({capturedAt:at,raw:previous});}
 }
 const known=new Set(entries.map(e=>e.raw));
 for(const raw of raws)if(raw!==null&&!known.has(raw)){known.add(raw);entries.push({capturedAt:at,raw});}
 return JSON.stringify({format:"lektrus-permission-recovery-v1",entries});
}
// Write the hold synchronously into legacy storage when it is available, so
// a rapid reload cannot mistake an unretired draft for an ordinary offline
// queue while the IndexedDB marker is still being committed.
export function markPermissionDraftHold(key:string,token:string):Promise<boolean>{
 const hold=permissionHoldKey(key),local=tryWriteBoardCache(hold,token);
 return writeScopedBoardCache(hold,token).then(ok=>ok||local,()=>local);
}
export async function readPermissionDraftHold(key:string):Promise<string|null>{
 const hold=permissionHoldKey(key);
 let legacy:string|null=null;try{legacy=localStorage.getItem(hold);}catch{/* IndexedDB may still be available. */}
 if(legacy&&legacy!=="0")return legacy;
 const raw=await readScopedBoardCache(hold);
 return raw&&raw!=="0"?raw:null;
}
// A clean acknowledged cache is not a forbidden draft. Keep pending
// envelopes and malformed bytes, while omitting known plain server copies.
function pendingPermissionRaw(raw:string|null):string|null{
 if(raw===null)return null;
 try{const parsed=JSON.parse(raw);return !parsed||typeof parsed!=="object"||parsed.version!==1||!Array.isArray(parsed.items)||Object.hasOwn(parsed,"__lektrusDraft")?raw:null;}
 catch{return raw;}
}
export function savePermissionDraftImmediately(key:string,raw:string):boolean{
 const archive=permissionArchiveKey(key);
 try{return tryWriteBoardCache(archive,appendPermissionArchive(localStorage.getItem(archive),[raw],new Date().toISOString()));}
 catch{return false;}
}
async function archivePermissionValues(key:string,raws:readonly (string|null)[]):Promise<boolean>{
 if(!raws.some(raw=>raw!==null))return true;
 const archive=permissionArchiveKey(key),at=new Date().toISOString();
 if(typeof indexedDB==="undefined"){
  try{return tryWriteBoardCache(archive,appendPermissionArchive(localStorage.getItem(archive),raws,at));}catch{return false;}
 }
 try{
  const database=await openWorkingCopyDatabase();
  // Atomic read/append within one writer transaction. Concurrent tabs cannot
  // replace a previously archived draft with a later one.
  await new Promise<void>((resolve,reject)=>{
   const tx=database.transaction("copies","readwrite");
   tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error??Error("permission_archive_aborted"));
   tx.onerror=()=>reject(tx.error??Error("permission_archive_failed"));
   const store=tx.objectStore("copies"),request=store.get(archive);
   request.onsuccess=()=>{try{store.put(appendPermissionArchive(typeof request.result==="string"?request.result:null,raws,at),archive)}catch{tx.abort()}};
  });
  return true;
 }catch{
  // Keep the IndexedDB archive intact when inaccessible. A separate legacy
  // fallback is still exportable, never copied into the working draft.
  try{return tryWriteBoardCache(archive,appendPermissionArchive(localStorage.getItem(archive),raws,at));}catch{return false;}
 }
}
export async function archivePermissionDraft(key:string,token:string,raw:string|null):Promise<boolean>{
 try{
  if(await readPermissionDraftHold(key)!==token)return false;
  const previous=await readScopedBoardCache(key);
  let legacy:string|null=null;try{legacy=localStorage.getItem(key);}catch{}
  return await archivePermissionValues(key,[raw,pendingPermissionRaw(previous),pendingPermissionRaw(legacy)]);
 }catch{return false;}
}

// Archive, clean working copy and retire *only our* hold in one IndexedDB
// transaction. We never replace the normal copy before archive commit; an
// expired generation in another tab cannot erase a newly observed hold.
export async function sealPermissionDraft(key:string,token:string,raw:string|null,clean:string,valid=()=>true):Promise<boolean>{
 const hold=permissionHoldKey(key),archive=permissionArchiveKey(key),at=new Date().toISOString();
 const stringOrNull=(value:unknown)=>typeof value==="string"?value:null;
 const local=(k:string)=>{try{return localStorage.getItem(k);}catch{return null;}};
 const tokenCurrent=()=>{const marker=local(hold);return valid()&&(!marker||marker==="0"||marker===token)};
 try{
  if(await readPermissionDraftHold(key)!==token||!tokenCurrent())return false;
  if(typeof indexedDB==="undefined"){
   if(!await archivePermissionValues(key,[raw,pendingPermissionRaw(local(key))])||!tokenCurrent()||local(hold)!==token)return false;
   return tryWriteBoardCache(key,clean)&&local(hold)===token&&tryWriteBoardCache(hold,"0");
  }
  // Drain ordinary cache writes in this realm before an authoritative clean
  // replacement, so a pre-cutoff queued write cannot come after the seal.
  for(const name of [key,hold]){const pending=workingCopyWrites.get(name);if(pending)await pending.drained;}
  if(!tokenCurrent())return false;
  const db=await openWorkingCopyDatabase();if(!tokenCurrent())return false;
  let committed=false,oldLegacy:string|null=null;
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction("copies","readwrite");tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error??Error("permission_seal_aborted"));
   tx.onerror=()=>reject(tx.error??Error("permission_seal_failed"));
   const store=tx.objectStore("copies"),marker=store.get(hold),copy=store.get(key),prior=store.get(archive);
   // All reads are enqueued synchronously, so the final callback may append
   // and write while the same transaction is still active.
   prior.onsuccess=()=>{
    if(marker.result!==token||!tokenCurrent())return;
    try{
     oldLegacy=local(key);
     const raws=[raw,pendingPermissionRaw(stringOrNull(copy.result)),pendingPermissionRaw(oldLegacy)];
     if(raws.some(value=>value!==null))store.put(appendPermissionArchive(stringOrNull(prior.result),raws,at),archive);
     store.put(clean,key);store.put("0",hold);committed=true;
    }catch{tx.abort();}
   };
  });
  if(!committed||!tokenCurrent())return false;
  // Do not remove a changed legacy fallback or another tab's newer marker.
  try{
   if(oldLegacy!==null&&localStorage.getItem(key)===oldLegacy)localStorage.removeItem(key);
   if(localStorage.getItem(hold)===token)localStorage.removeItem(hold);
  }catch{}
  return valid()&&await readPermissionDraftHold(key)===null;
 }catch{return false;}
}
