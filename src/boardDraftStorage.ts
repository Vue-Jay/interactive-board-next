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
