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

/** A server-backed cache is optional. Failed setItem is atomic: leave the
 * previous working copy intact rather than freeing space by deleting drafts. */
export function tryWriteBoardCache(key:string,raw:string):boolean{
 try{localStorage.setItem(key,raw);return true;}catch{return false;}
}
