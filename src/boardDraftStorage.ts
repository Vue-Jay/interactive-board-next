import {parseDocument,type DocumentData} from "./boardModel";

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
export function readBoardDraft(raw:string|null):PendingBoardDraft|null{
 if(raw===null)return null;
 const stored=JSON.parse(raw);
 if(!stored||typeof stored!=="object"||!Object.hasOwn(stored,"__lektrusDraft"))return null;
 const draft=stored.__lektrusDraft;
 if(!draft||typeof draft!=="object"||!Object.hasOwn(draft,"base")||
    !(draft.version===null||Number.isSafeInteger(draft.version)&&draft.version>=0))
  throw new Error("Повреждена базовая версия локального черновика.");
 return {document:parseDocument(raw),base:draft.base===null?null:parseDocument(JSON.stringify(draft.base)),version:draft.version};
}


type AccountCopy={document:DocumentData;pending:boolean;base?:DocumentData|null;version?:number|null}|{raw:string};
const DB_NAME="lektrus-account-board-drafts";
const STORE="copies";
let database:Promise<IDBDatabase|null>|undefined;
const observedLegacy=new Map<string,string>();
function openCopies():Promise<IDBDatabase|null>{
 if(database)return database;
 database=new Promise(resolve=>{
  if(typeof indexedDB==="undefined"){resolve(null);return;}
  try{
   const request=indexedDB.open(DB_NAME,1);
   request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE)};
   request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();database=undefined};resolve(db)};
   request.onerror=()=>{database=undefined;resolve(null)};
   request.onblocked=()=>{database=undefined;resolve(null)};
  }catch{resolve(null)}
 });
 return database;
}
function rawCopy(copy:AccountCopy):string{
 return "raw" in copy?copy.raw:copy.pending?serializeBoardDraft(copy.document,copy.base??null,copy.version??null):JSON.stringify(copy.document);
}
function getLegacy(key:string):string|null{try{return localStorage.getItem(key)}catch{return null}}
async function persistCopy(key:string,copy:AccountCopy):Promise<boolean>{
 const db=await openCopies();
 if(!db){
  // Older/restricted browser: keep the previous atomic format. Quota failure
  // is a backup failure, NEVER a reason to block a server-backed board.
  try{localStorage.setItem(key,rawCopy(copy));return true}catch{return false}
 }
 const ok=await new Promise<boolean>(resolve=>{
  try{
   const transaction=db.transaction(STORE,"readwrite");
   transaction.oncomplete=()=>resolve(true);
   transaction.onerror=transaction.onabort=()=>resolve(false);
   transaction.objectStore(STORE).put(copy,key);
  }catch{resolve(false)}
 });
 if(ok){
  // Only free the exact legacy value this account session actually read and
  // migrated. Never delete an unseen draft or another tab's newer write.
  const legacy=observedLegacy.get(key);
  if(legacy!==undefined){
   try{if(localStorage.getItem(key)===legacy)localStorage.removeItem(key)}catch{}
   observedLegacy.delete(key);
  }
 }
 return ok;
}
type QueuedCopy={copy:AccountCopy;timer:ReturnType<typeof setTimeout>;promise:Promise<boolean>;resolve:(value:boolean)=>void};
const queuedCopies=new Map<string,QueuedCopy>();
const writingCopies=new Map<string,Promise<boolean>>();
export function flushAccountBoardCopy(key:string):Promise<boolean>{
 const entry=queuedCopies.get(key);
 if(!entry)return writingCopies.get(key)??Promise.resolve(true);
 queuedCopies.delete(key);clearTimeout(entry.timer);
 const prior=writingCopies.get(key)??Promise.resolve(true);
 const next=prior.then(()=>persistCopy(key,entry.copy),()=>persistCopy(key,entry.copy)).catch(()=>false);
 writingCopies.set(key,next);
 void next.then(ok=>{entry.resolve(ok);if(writingCopies.get(key)===next)writingCopies.delete(key)});
 return next;
}
function queueCopy(key:string,copy:AccountCopy):Promise<boolean>{
 const previous=queuedCopies.get(key);
 if(previous){previous.copy=copy;return previous.promise}
 let resolve!:(value:boolean)=>void;
 const promise=new Promise<boolean>(done=>{resolve=done});
 const timer=setTimeout(()=>{void flushAccountBoardCopy(key)},250);
 queuedCopies.set(key,{copy,timer,promise,resolve});
 return promise;
}
export function queueAccountBoardCopy(key:string,document:DocumentData,base:DocumentData|null,version:number|null,pending:boolean):Promise<boolean>{
 return queueCopy(key,{document,pending,...(pending?{base,version}:{})});
}
export async function preserveAccountBoardRaw(key:string,raw:string):Promise<boolean>{
 queueCopy(key,{raw});
 return flushAccountBoardCopy(key);
}
export async function readAccountBoardCopy(key:string):Promise<string|null>{
 await flushAccountBoardCopy(key);
 const db=await openCopies();
 if(db){
  const copy=await new Promise<AccountCopy|undefined>(resolve=>{
   try{
    const request=db.transaction(STORE,"readonly").objectStore(STORE).get(key);
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>resolve(undefined);
   }catch{resolve(undefined)}
  });
  if(copy){
   const legacy=getLegacy(key);
   if(legacy!==null&&!("raw" in copy)&&!copy.pending){
    // A previous-version tab can still write a pending legacy draft after
    // migration. A clean indexed snapshot must not hide that unsaved work.
    try{
     if(readBoardDraft(legacy)){
      observedLegacy.set(key,legacy);
      return legacy;
     }
    }catch{/* Leave the unrecognized legacy record untouched. */}
   }
   return rawCopy(copy);
  }
 }
 const legacy=getLegacy(key);
 if(legacy!==null)observedLegacy.set(key,legacy);
 return legacy;
}
