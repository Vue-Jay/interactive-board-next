// A bounded, optional cache of display-only WebP derivatives. The caller must
// first obtain the original via getAsset; this module never requests an asset
// or grants access to one. Original storage/upload/PDF paths are independent.
export const DISPLAY_DERIVATIVE_VERSION="webp-1400-q78-v1";
export const PERSISTENT_PREVIEW_LIMIT=64;
export const PERSISTENT_PREVIEW_BYTES=24*1024*1024;
export const PERSISTENT_PREVIEW_ITEM_BYTES=2*1024*1024;
const PERSISTENT_ORIGINAL_HASH_LIMIT=16*1024*1024;
const MAX_BACKGROUND_WRITES=4;
const TOUCH_INTERVAL_MS=60_000;
const DB="lesson-board.display-previews.v1",STORE="previews";
const ID=/^[A-Za-z0-9_-]{1,160}$/;
const SHA=/^[a-f0-9]{64}$/;

export type PreviewIdentity={account:string;board:string;asset:string;originalSha256:string;originalBytes:number;originalMime:string;version:string;key:string};
export type PreviewRecord=PreviewIdentity&{preview:Blob;previewSha256:string;previewBytes:number;lastAccess:number};
export type PreviewStorage={
  get(key:string):Promise<unknown>;
  putPruned(record:PreviewRecord,isCurrent:()=>boolean):Promise<void>;
  remove(key:string):Promise<void>;
  touch(key:string,previewSha256:string,now:number):Promise<void>;
};

async function sha256(blob:Blob):Promise<string|null>{
  try{if(typeof blob.arrayBuffer!=="function"||typeof globalThis.crypto?.subtle?.digest!=="function")return null;
    const bytes=await blob.arrayBuffer();const digest=await globalThis.crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  }catch{return null;}
}
function identityKey(i:Omit<PreviewIdentity,"key">):string{
  return JSON.stringify([i.version,i.account,i.board,i.asset,i.originalSha256,i.originalBytes,i.originalMime]);
}
export async function makePreviewIdentity(account:string,board:string,asset:string,original:Blob,isCurrent:()=>boolean):Promise<PreviewIdentity|null>{
  if(!isCurrent()||![account,board,asset].every(v=>ID.test(v))||original.size<1||original.size>PERSISTENT_ORIGINAL_HASH_LIMIT||!["image/jpeg","image/png","image/webp"].includes(original.type))return null;
  const originalSha256=await sha256(original);
  if(!originalSha256||!isCurrent())return null;
  const identity={account,board,asset,originalSha256,originalBytes:original.size,originalMime:original.type,version:DISPLAY_DERIVATIVE_VERSION};
  return {...identity,key:identityKey(identity)};
}
// Generated WebP must at least be a structurally plausible, non-animated
// 1400px derivative. A full digest additionally catches ordinary disk/blob
// corruption; the browser's image decoder remains the format validator.
async function validWebpPreview(blob:Blob):Promise<boolean>{
  if(!(blob instanceof Blob)||blob.type!=="image/webp"||blob.size<26||blob.size>PERSISTENT_PREVIEW_ITEM_BYTES)return false;
  try{const b=new Uint8Array(await blob.slice(0,30).arrayBuffer()),n=b.length,d=new DataView(b.buffer,b.byteOffset,n);
    const ascii=(p:number,s:string)=>p+s.length<=n&&[...s].every((v,i)=>b[p+i]===v.charCodeAt(0));
    if(n<25||!ascii(0,"RIFF")||d.getUint32(4,true)!==blob.size-8||!ascii(8,"WEBP"))return false;
    const size=d.getUint32(16,true),q=20;if(q+size+(size%2)>blob.size)return false;
    let w=0,h=0;
    if(ascii(12,"VP8 ")){if(n<30||size<10||(b[q]&1)||b[q+3]!==0x9d||b[q+4]!==1||b[q+5]!==0x2a||q+size+(size%2)!==blob.size)return false;w=d.getUint16(q+6,true)&0x3fff;h=d.getUint16(q+8,true)&0x3fff;}
    else if(ascii(12,"VP8L")){if(size<5||b[q]!==0x2f||q+size+(size%2)!==blob.size)return false;const bits=d.getUint32(q+1,true);if(bits>>>29)return false;w=(bits&0x3fff)+1;h=((bits>>>14)&0x3fff)+1;}
    else if(ascii(12,"VP8X")){if(n<30||size!==10||(b[q]&0xc3)||b[q+1]||b[q+2]||b[q+3])return false;w=1+b[q+4]+(b[q+5]<<8)+(b[q+6]<<16);h=1+b[q+7]+(b[q+8]<<8)+(b[q+9]<<16);}
    else return false;
    return w>0&&h>0&&Math.max(w,h)<=1400;
  }catch{return false;}
}
function structurallyValid(record:unknown):record is PreviewRecord{
  if(!record||typeof record!=="object")return false;const r=record as Partial<PreviewRecord>;
  return typeof r.account==="string"&&ID.test(r.account)&&typeof r.board==="string"&&ID.test(r.board)&&typeof r.asset==="string"&&ID.test(r.asset)&&typeof r.originalSha256==="string"&&SHA.test(r.originalSha256)&&typeof r.originalBytes==="number"&&Number.isInteger(r.originalBytes)&&r.originalBytes>0&&r.originalBytes<=PERSISTENT_ORIGINAL_HASH_LIMIT&&typeof r.originalMime==="string"&&["image/jpeg","image/png","image/webp"].includes(r.originalMime)&&r.version===DISPLAY_DERIVATIVE_VERSION&&r.key===identityKey(r as PreviewIdentity)&&r.preview instanceof Blob&&r.preview.type==="image/webp"&&r.preview.size>=26&&r.preview.size<=PERSISTENT_PREVIEW_ITEM_BYTES&&r.previewBytes===r.preview.size&&typeof r.previewSha256==="string"&&SHA.test(r.previewSha256)&&typeof r.lastAccess==="number"&&Number.isFinite(r.lastAccess)&&r.lastAccess>=0;
}
// Pure LRU policy used by the single readwrite IDB transaction; compare actual
// Blob sizes (not arbitrary metadata). Bad/stale records and prior content
// versions for the same account/board/asset are derivative-only evictions.
export function previewPruneKeys(entries:{key:string;value:unknown}[],incoming:PreviewRecord):string[]{
  const drop=new Set<string>(),keep:PreviewRecord[]=[];
  for(const entry of entries){const r=entry.value;if(!structurallyValid(r)||r.key!==entry.key){drop.add(entry.key);continue;}
    if(r.key===incoming.key){continue;}
    if(r.account===incoming.account&&r.board===incoming.board&&r.asset===incoming.asset){drop.add(r.key);continue;}
    keep.push(r);
  }
  keep.sort((a,b)=>a.lastAccess-b.lastAccess||(a.key<b.key?-1:a.key>b.key?1:0));
  let bytes=keep.reduce((n,r)=>n+r.preview.size,incoming.preview.size),count=keep.length+1;
  for(const r of keep){if(count<=PERSISTENT_PREVIEW_LIMIT&&bytes<=PERSISTENT_PREVIEW_BYTES)break;drop.add(r.key);count--;bytes-=r.preview.size;}
  return [...drop];
}

export class PersistentDisplayPreviewCache{
  private writes=new Set<string>();
  private readonly storage:PreviewStorage;
  private readonly now:()=>number;
  constructor(storage:PreviewStorage,now:()=>number=()=>Date.now()){this.storage=storage;this.now=now;}
  async load(identity:PreviewIdentity,isCurrent:()=>boolean):Promise<Blob|null>{
    try{if(!isCurrent())return null;const value=await this.storage.get(identity.key);if(!isCurrent())return null;if(value==null)return null;
      if(!structurallyValid(value)||value.key!==identity.key||value.account!==identity.account||value.board!==identity.board||value.asset!==identity.asset||value.originalSha256!==identity.originalSha256||value.originalBytes!==identity.originalBytes||value.originalMime!==identity.originalMime||!await validWebpPreview(value.preview)){
        if(isCurrent())void this.storage.remove(identity.key).catch(()=>{});return null;}
      if(!isCurrent())return null;const digest=await sha256(value.preview);if(!isCurrent())return null;
      if(!digest||digest!==value.previewSha256){void this.storage.remove(identity.key).catch(()=>{});return null;}
      const now=this.now();if(now-value.lastAccess>=TOUCH_INTERVAL_MS)void this.storage.touch(identity.key,value.previewSha256,now).catch(()=>{});
      return value.preview;
    }catch{return null;}
  }
  // Optional writes never block the display/decoder slots. At most four
  // retained derivative Blobs may be hashing/writing; excess saves can be
  // regenerated next visit. No unbounded queue and no stale publication.
  schedule(identity:PreviewIdentity,preview:Blob,isCurrent:()=>boolean):Promise<void>|null{
    if(!isCurrent()||this.writes.has(identity.key)||this.writes.size>=MAX_BACKGROUND_WRITES||preview.type!=="image/webp"||preview.size>PERSISTENT_PREVIEW_ITEM_BYTES)return null;
    this.writes.add(identity.key);
    return (async()=>{try{if(!await validWebpPreview(preview)||!isCurrent())return;const previewSha256=await sha256(preview);if(!previewSha256||!isCurrent())return;
      const record={...identity,preview,previewSha256,previewBytes:preview.size,lastAccess:this.now()};
      await this.storage.putPruned(record,isCurrent);
    }catch{/* quota, blocked, older WebView: display preview still succeeds */}finally{this.writes.delete(identity.key);}})();
  }
}

let dbPromise:Promise<IDBDatabase>|null=null,dbRetryAt=0;
const OPEN_TIMEOUT_MS=750,READ_TIMEOUT_MS=750,WRITE_TIMEOUT_MS=2500;
function previewDb():Promise<IDBDatabase>{
  if(dbPromise)return dbPromise;
  if(Date.now()<dbRetryAt)return Promise.reject(new Error("Preview cache temporarily unavailable"));
  const pending=new Promise<IDBDatabase>((resolve,reject)=>{
    if(typeof indexedDB==="undefined"){reject(new Error("Preview cache unavailable"));return;}
    const req=indexedDB.open(DB,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE);};
    // This optional derivative DB may not hang a visible image. Resolve
    // fallback on block/timeout; a late successful open is closed.
    let settled=false;const fail=(error:unknown)=>{if(settled)return;settled=true;clearTimeout(timer);reject(error);};
    const timer=setTimeout(()=>fail(new Error("Preview cache open timeout")),OPEN_TIMEOUT_MS);
    req.onerror=()=>fail(req.error??new Error("Preview cache error"));req.onblocked=()=>fail(new Error("Preview cache blocked"));
    req.onsuccess=()=>{const db=req.result;if(settled){db.close();return;}settled=true;clearTimeout(timer);db.onversionchange=()=>{db.close();dbPromise=null;};resolve(db);};
  });
  dbPromise=pending;void pending.catch(()=>{if(dbPromise===pending){dbPromise=null;dbRetryAt=Date.now()+60_000;}});return pending;
}
function transactionTimeout(tx:IDBTransaction,ms:number,reject:(reason:unknown)=>void){
  const timer=setTimeout(()=>{try{tx.abort();}catch{}reject(new Error("Preview cache transaction timeout"));},ms);return()=>clearTimeout(timer);
}
async function getRecord(key:string):Promise<unknown>{const db=await previewDb();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readonly"),r=tx.objectStore(STORE).get(key),done=transactionTimeout(tx,READ_TIMEOUT_MS,reject);r.onsuccess=()=>{done();resolve(r.result??null);};r.onerror=()=>{done();reject(r.error);};tx.onabort=()=>{done();reject(tx.error);};});}
async function removeRecord(key:string):Promise<void>{const db=await previewDb();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite"),done=transactionTimeout(tx,WRITE_TIMEOUT_MS,reject);tx.objectStore(STORE).delete(key);tx.oncomplete=()=>{done();resolve();};tx.onerror=tx.onabort=()=>{done();reject(tx.error);};});}
async function touchRecord(key:string,previewSha256:string,now:number):Promise<void>{const db=await previewDb();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite"),store=tx.objectStore(STORE),req=store.get(key),done=transactionTimeout(tx,WRITE_TIMEOUT_MS,reject);req.onsuccess=()=>{const r=req.result;if(structurallyValid(r)&&r.previewSha256===previewSha256&&now>r.lastAccess)store.put({...r,lastAccess:now},key);};tx.oncomplete=()=>{done();resolve();};tx.onerror=tx.onabort=()=>{done();reject(tx.error);};});}
async function putPruned(record:PreviewRecord,isCurrent:()=>boolean):Promise<void>{
  const db=await previewDb();if(!isCurrent()||!structurallyValid(record))return;
  return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,"readwrite"),store=tx.objectStore(STORE),req=store.openCursor(),entries:{key:string;value:unknown}[]=[],done=transactionTimeout(tx,WRITE_TIMEOUT_MS,reject);
    req.onsuccess=()=>{if(!isCurrent()){tx.abort();return;}const cur=req.result;
      if(cur){if(typeof cur.key!=="string"){cur.delete();cur.continue();return;}entries.push({key:cur.key,value:cur.value});
        // Defensive bound against a previously corrupt/foreign derivative DB.
        // Only this disposable derivative store is cleared, never original assets.
        if(entries.length>256){store.clear();store.put(record,record.key);return;}cur.continue();return;
      }
      for(const key of previewPruneKeys(entries,record))store.delete(key);store.put(record,record.key);
    };
    tx.oncomplete=()=>{done();resolve();};tx.onerror=tx.onabort=()=>{done();reject(tx.error);};
  });
}
export const persistentDisplayPreviewCache=new PersistentDisplayPreviewCache({get:getRecord,putPruned,remove:removeRecord,touch:touchRecord});
