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
 return {document:parseDocument(raw),base:draft.base===null?null:parseDocument(JSON.stringify(draft.base)),version:draft.version};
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
