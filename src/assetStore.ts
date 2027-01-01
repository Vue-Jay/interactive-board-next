import { isRemoteBackendEnabled, remoteAssetExists, remoteAssetRequest } from "./backend";
import { selfhostAssetExists, selfhostDownloadAsset, selfhostDownloadOcrAsset, selfhostUploadAsset, getCachedSelfhostAccountId } from "./selfhostApi";
import {LEKTRUS_LOCAL_TEST_MODE,LEKTRUS_LOCAL_TEST_USER} from "./lektrusLocalTestMode";
import type { DocumentData } from "./boardModel";
import { makePreviewIdentity, persistentDisplayPreviewCache } from "./displayPreviewCache";

const DB_NAME = "lesson-board.assets.v1";
const STORE = "assets";

let databasePromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  // Opening IndexedDB is surprisingly expensive on mobile WebView/Chrome. Reuse one
  // connection instead of opening and closing the database for every image/PDF read.
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () => { databasePromise = null; reject(request.error); };
    request.onblocked = () => { /* existing connection will resolve/close via versionchange */ };
  });
  return databasePromise;
}

async function putLocalAsset(id: string, blob: Blob) {
  const database = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getLocalAsset(id: string): Promise<Blob | null> {
  const database = await db();
  const result = await new Promise<Blob | undefined>((resolve, reject) => {
    const tx = database.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(id);
    request.onsuccess = () => resolve(request.result as Blob | undefined);
    request.onerror = () => reject(request.error);
  });
  return result ?? null;
}

const synchronized = new Set<string>();

// Public demo attachments exist only until the sandbox is closed. Never
// fall through to IndexedDB, Supabase or the self-hosted asset endpoints.
const isDemoBoard = (boardId:string) => boardId.startsWith("lektrus-demo-");
const demoAssets = new Map<string,Blob>();
export function clearDemoBoardAssets(boardId:string) {
  if(!isDemoBoard(boardId))return;
  for(const key of demoAssets.keys())if(key.startsWith(boardId+"/"))demoAssets.delete(key);
}
const downloads = new Map<string, Promise<Blob | null>>();
const selfhostBoards = new Set<string>();
export const setSelfhostBoardMode = (boardId:string,enabled:boolean) => {
  if(enabled)selfhostBoards.add(boardId);
  else selfhostBoards.delete(boardId);
};
const usesSelfhostAssets = (boardId:string) => selfhostBoards.has(boardId);
const assetSyncKey=(boardId:string,id:string,selfhost=usesSelfhostAssets(boardId))=>
  (selfhost?"selfhost:":"supabase:")+assetPath(boardId,id);

// Share an immutable Blob URL between mounted consumers only.
const assetObjectUrls=new WeakMap<Blob,{url:string;users:number}>();
export function retainAssetObjectUrl(blob:Blob){
  let entry=assetObjectUrls.get(blob);
  if(!entry){entry={url:URL.createObjectURL(blob),users:0};assetObjectUrls.set(blob,entry);}
  entry.users++;
  const held=entry;
  let released=false;
  return {url:held.url,release(){
    if(released)return;
    released=true;
    if(--held.users===0){assetObjectUrls.delete(blob);URL.revokeObjectURL(held.url);}
  }};
}

const MEMORY_CACHE_LIMIT = 64 * 1024 * 1024;
const MEMORY_ITEM_LIMIT = 16 * 1024 * 1024;
const memoryAssets = new Map<string, Blob>();
let memoryAssetBytes = 0;
const rememberAsset = (key: string, blob: Blob) => {
  if (blob.size > MEMORY_ITEM_LIMIT) return blob;
  const previous = memoryAssets.get(key);
  if (previous) memoryAssetBytes -= previous.size;
  memoryAssets.delete(key);
  memoryAssets.set(key, blob);
  memoryAssetBytes += blob.size;
  while (memoryAssetBytes > MEMORY_CACHE_LIMIT && memoryAssets.size > 1) {
    const oldestKey = memoryAssets.keys().next().value as string | undefined;
    if (!oldestKey) break;
    const oldest = memoryAssets.get(oldestKey);
    memoryAssets.delete(oldestKey);
    if (oldest) memoryAssetBytes -= oldest.size;
  }
  return blob;
};
const assetPath = (boardId: string, id: string) => {
  if (![boardId, id].every(value => /^[a-zA-Z0-9_-]+$/.test(value))) {
    throw new Error("Некорректный идентификатор вложения");
  }
  return `${boardId}/${id}`;
};


// Compress raster photos before they enter IndexedDB or remote storage.
// Preserve GIF/SVG (animations/vectors), and never enlarge a small image.
// Keep alpha when converting PNG to WebP. Original uploads are not modified on disk.
async function optimizeImage(blob: Blob): Promise<Blob> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(blob.type) ||
      blob.size < 250_000 || typeof createImageBitmap !== "function") return blob;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(blob);
    const longest = Math.max(bitmap.width, bitmap.height);
    // Compression is worthwhile for either high resolution OR high byte size.
    if (longest <= 1600 && blob.size <= 500_000) return blob;
    const scale = Math.min(1, 2048 / Math.max(1, longest));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    let optimized: Blob | null = null;
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d", { alpha: true });
      if (!context) return blob;
      context.drawImage(bitmap, 0, 0, width, height);
      optimized = await canvas.convertToBlob({ type: "image/webp", quality: 0.82 });
    } else if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { alpha: true });
      if (!context) return blob;
      context.drawImage(bitmap, 0, 0, width, height);
      optimized = await new Promise<Blob | null>(resolve =>
        canvas.toBlob(resolve, "image/webp", 0.82));
      canvas.width = 0;
      canvas.height = 0;
    }
    // Some browsers silently ignore WebP and produce PNG; never upload a
    // larger or incompatible output just because transcoding was attempted.
    return optimized && optimized.type === "image/webp" &&
      optimized.size < blob.size * 0.88 ? optimized : blob;
  } catch {
    return blob;
  } finally {
    bitmap?.close();
  }
}

export async function putAsset(id: string, blob: Blob, boardId: string, localOnly = false, preserveBytes = false, selfhost = usesSelfhostAssets(boardId)): Promise<string> {
  if(isDemoBoard(boardId)) {
    if(blob.size>50*1024*1024||!(blob.type.startsWith("image/")||blob.type==="application/pdf"))throw new Error("Нужно изображение или PDF размером до 50 МБ");
    demoAssets.set(assetPath(boardId,id),blob);
    return blob.type;
  }
  // A restored backup already contains stored bytes. Avoid another lossy encode.
  if (!preserveBytes) blob = await optimizeImage(blob);
  if (localOnly) { await putLocalAsset(assetPath(boardId, id), blob); invalidateDisplayAsset(boardId,id);return blob.type; }
  if (blob.size > 50 * 1024 * 1024 || !(blob.type.startsWith("image/") || blob.type === "application/pdf")) {
    throw new Error("Нужно изображение или PDF размером до 50 МБ");
  }
  const path = assetPath(boardId, id);
  if (selfhost) await selfhostUploadAsset(boardId,id,blob);
  else if (isRemoteBackendEnabled()) await remoteAssetRequest(path, blob);
  else { await putLocalAsset(id, blob); invalidateDisplayAsset(boardId,id);return blob.type; }
  synchronized.add(assetSyncKey(boardId,id,selfhost));
  rememberAsset(path, blob);
  // A full browser cache must not turn a successful upload into an error.
  await putLocalAsset(path, blob).catch(() => {});
  invalidateDisplayAsset(boardId,id);
  return blob.type;
}

export async function getAsset(id: string, boardId: string): Promise<Blob | null> {
  const path = assetPath(boardId, id);
  if(isDemoBoard(boardId))return demoAssets.get(path)??null;
  const inMemory = memoryAssets.get(path) ?? memoryAssets.get(id);
  if (inMemory) {
    rememberAsset(path, inMemory);
    return inMemory;
  }
  if (!isRemoteBackendEnabled() && !usesSelfhostAssets(boardId)) {
    const local = (await getLocalAsset(path)) ?? await getLocalAsset(id);
    return local ? rememberAsset(path, local) : null;
  }
  // Share the entire cache-read/download operation, not just the network
  // request. Multiple PDF pages often mount in the same viewport frame.
  const key=assetSyncKey(boardId,id);
  const existing=downloads.get(key);
  if(existing)return existing;
  const selfhost=usesSelfhostAssets(boardId);
  const pending = (async () => {
    const cached = await getLocalAsset(path).catch(() => null);
    if (cached) return rememberAsset(path, cached);
    try {
      const blob = selfhost
        ? await selfhostDownloadAsset(boardId,id)
        : await remoteAssetRequest(path);
      if (blob) {
        synchronized.add(key);
        rememberAsset(path, blob);
        await putLocalAsset(path, blob).catch(() => {});
      }
      return blob;
    } catch {
      // v19 attachments may still exist only in this browser.
      const legacy = await getLocalAsset(id).catch(() => null);
      return legacy ? rememberAsset(path, legacy) : null;
    }
  })();
  downloads.set(key, pending);
  try { return await pending; } finally { if(downloads.get(key)===pending)downloads.delete(key); }
}

/** OCR needs an original tied to the specific board. Never use raw-ID
 * legacy fallback or a cross-account memory cache as authorization. */
export async function getOcrBoardAsset(id:string,boardId:string,actorId:string,signal:AbortSignal):Promise<Blob|null>{
 const path=assetPath(boardId,id);
 if(isDemoBoard(boardId)||signal.aborted)return null;
 if(usesSelfhostAssets(boardId))return selfhostDownloadOcrAsset(boardId,id,actorId,signal);
 // The supported production backend is self-hosted; no legacy storage/cache
 // fallback can establish account authorization. Only explicit test builds
 // may read their isolated synthetic local fixtures.
 if(!LEKTRUS_LOCAL_TEST_MODE||actorId!==LEKTRUS_LOCAL_TEST_USER.id)return null;
 const original=await getLocalAsset(path);return signal.aborted?null:original;
}

// Upload legacy local attachments before publishing a document referencing them.
export async function ensureBoardAssets(boardId: string, document: DocumentData) {
  if(isDemoBoard(boardId))return;
  const selfhost=usesSelfhostAssets(boardId);
  if (!isRemoteBackendEnabled()&&!selfhost) return;
  const ids = [...new Set(
    document.items
      .filter(item => item.kind === "image" || item.kind === "pdf")
      .map(item => item.assetId)
      .filter((id): id is string => Boolean(id))
  )];
  // Hundreds of legacy attachments must not launch hundreds of parallel
  // Storage probes (nor overwhelm a slower tablet/network on first save).
  const ensureOne = async (id: string) => {
    const path = assetPath(boardId, id);
    if (synchronized.has(assetSyncKey(boardId,id))) return;
    // A transport error, expired session or RLS denial is NOT proof that the
    // remote object is missing. Never attempt a duplicate upload in that case.
    // In particular, re-uploading a 50-MB legacy PDF after a transient HEAD
    // failure wastes traffic and can turn a recoverable save into a 409.
    const exists = selfhost
      ? await selfhostAssetExists(boardId,id)
      : await remoteAssetExists(path);
    if (exists) {
      synchronized.add(assetSyncKey(boardId,id,selfhost));
      return;
    }
    // Only an explicit Storage "not found" response permits migration.
    const legacy = (await getLocalAsset(path).catch(() => null)) ??
      await getLocalAsset(id).catch(() => null);
    if (!legacy) throw new Error("Вложение не найдено в локальном хранилище или на сервере");
    const item = document.items.find(item => item.assetId === id);
    const mime = item?.kind === "pdf" ? "application/pdf" : legacy.type || item?.mime;
    await putAsset(id, mime && mime !== legacy.type ? legacy.slice(0, legacy.size, mime) : legacy, boardId);
  };
  let cursor = 0;
  const workers = Math.min(6, ids.length);
  await Promise.all(Array.from({length:workers}, async () => {
    while (cursor < ids.length) await ensureOne(ids[cursor++]);
  }));
}

// Pending jobs are separate from completed previews. Each key gets a single
// shared job, and viewport consumers may leave without cancelling peers.
const pendingDisplayPreviews = new Map<string, DisplayPreviewJob>();
type DisplayPreviewJob={pending:Promise<Blob|null>; cancellation:DisplayCancellation; consumers:number; keepAlive:boolean};
type DisplayCancellation={cancelled:boolean; callbacks:Set<()=>void>};
function cancelDisplayWork(cancellation:DisplayCancellation){
  if(cancellation.cancelled)return;
  cancellation.cancelled=true;
  for(const callback of [...cancellation.callbacks])callback();
  cancellation.callbacks.clear();
}

// A work slot bounds concurrently loaded originals (including waiting for
// decode). The separate decode slot never includes IndexedDB/network I/O.
class DisplaySlots {
  private active=0;
  private waiters:(()=>void)[]=[];
  private readonly limit:number;
  constructor(limit:number){this.limit=limit;}
  private acquire(cancellation:DisplayCancellation):Promise<boolean>{
    if(cancellation.cancelled)return Promise.resolve(false);
    if(this.active<this.limit){this.active++;return Promise.resolve(true);}
    return new Promise(resolve=>{
      const next=()=>{cancellation.callbacks.delete(onCancel);resolve(true);};
      const onCancel=()=>{
        const index=this.waiters.indexOf(next);
        if(index>=0)this.waiters.splice(index,1);
        cancellation.callbacks.delete(onCancel);resolve(false);
      };
      cancellation.callbacks.add(onCancel);this.waiters.push(next);
    });
  }
  async run<T>(cancellation:DisplayCancellation,work:()=>Promise<T>):Promise<T|null>{
    if(!await this.acquire(cancellation))return null;
    try{return cancellation.cancelled?null:await work();}
    finally{
      const next=this.waiters.shift();
      if(next)next();else this.active--;
    }
  }
}
const displayWorkSlots=new DisplaySlots(4);
const displayDecodeSlots=new DisplaySlots(2);

// Keep the previous maximum theoretical byte budget (12 * 2 MiB), without
// evicting tiny previews just because a board has more than twelve assets.
const displayPreviews=new Map<string,{pending:Promise<Blob|null>;bytes:number}>();
const DISPLAY_PREVIEW_LIMIT=64;
const DISPLAY_PREVIEW_BYTES=24*1024*1024;
const DISPLAY_PREVIEW_ITEM_BYTES=2*1024*1024;
let displayPreviewBytes=0;
function rememberDisplayPreview(key:string,pending:Promise<Blob|null>,blob:Blob){
  if(blob.size>DISPLAY_PREVIEW_ITEM_BYTES)return;
  const previous=displayPreviews.get(key);
  if(previous){displayPreviewBytes-=previous.bytes;displayPreviews.delete(key);}
  displayPreviews.set(key,{pending,bytes:blob.size});displayPreviewBytes+=blob.size;
  while(displayPreviews.size>DISPLAY_PREVIEW_LIMIT||displayPreviewBytes>DISPLAY_PREVIEW_BYTES){
    const oldest=displayPreviews.keys().next().value as string|undefined;
    if(oldest===undefined)break;
    const entry=displayPreviews.get(oldest)!;
    displayPreviews.delete(oldest);displayPreviewBytes-=entry.bytes;
  }
}

// Selfhost preview RAM and persistent keys are account-scoped. The original
// getAsset path remains the authority boundary and is always consulted before
// reading a persistent derivative. Account change cancels in-flight preview
// jobs and optional writes, instead of reusing another account's RAM entry.
let lastDisplayAccount:string|null|undefined;
const persistentWriteCancellations=new Map<string,Set<DisplayCancellation>>();
function removeDisplayRam(key:string){const old=displayPreviews.get(key);if(old){displayPreviews.delete(key);displayPreviewBytes-=old.bytes;}}
function clearSelfhostDisplayRam(){
  for(const key of displayPreviews.keys())if(key.startsWith("@selfhost/"))removeDisplayRam(key);
  for(const [key,job] of pendingDisplayPreviews)if(key.startsWith("@selfhost/")){pendingDisplayPreviews.delete(key);cancelDisplayWork(job.cancellation);}
  for(const cs of persistentWriteCancellations.values())for(const c of cs)cancelDisplayWork(c);
}
function displayAccount():string|null{
  const value=getCachedSelfhostAccountId();const account=value&&/^[A-Za-z0-9_-]{1,160}$/.test(value)?value:null;
  if(lastDisplayAccount!==account){lastDisplayAccount=account;clearSelfhostDisplayRam();}
  return account;
}
function invalidateDisplayAsset(boardId:string,id:string){
  const path=assetPath(boardId,id);const matching=(key:string)=>key===path||key.startsWith("@selfhost/")&&key.endsWith("/"+path);
  for(const key of displayPreviews.keys())if(matching(key))removeDisplayRam(key);
  for(const [key,job] of pendingDisplayPreviews)if(matching(key)){pendingDisplayPreviews.delete(key);cancelDisplayWork(job.cancellation);}
  for(const c of persistentWriteCancellations.get(path)??[])cancelDisplayWork(c);
}
function trackPersistentWrite(path:string,cancellation:DisplayCancellation,pending:Promise<void>|null){
  if(!pending)return;let cs=persistentWriteCancellations.get(path);if(!cs){cs=new Set();persistentWriteCancellations.set(path,cs);}cs.add(cancellation);
  const held=cs;void pending.finally(()=>{held.delete(cancellation);if(held.size===0&&persistentWriteCancellations.get(path)===held)persistentWriteCancellations.delete(path);});
}
function subscribeDisplayPreview(key:string,job:DisplayPreviewJob,signal?:AbortSignal):Promise<Blob|null>{
  // Existing no-signal callers rely on exact pending Promise identity.
  if(!signal){job.keepAlive=true;return job.pending;}
  if(signal.aborted)return Promise.resolve(null);
  job.consumers++;
  return new Promise((resolve,reject)=>{
    let finished=false;
    const finish=()=>{
      if(finished)return false;
      finished=true;signal.removeEventListener("abort",onAbort);job.consumers--;return true;
    };
    const onAbort=()=>{
      if(!finish())return;
      if(!job.keepAlive&&job.consumers===0){
        if(pendingDisplayPreviews.get(key)===job)pendingDisplayPreviews.delete(key);
        cancelDisplayWork(job.cancellation);
      }
      resolve(null);
    };
    signal.addEventListener("abort",onAbort,{once:true});
    job.pending.then(blob=>{if(finish())resolve(blob);},error=>{if(finish())reject(error);});
  });
}

// The display path already returns the original whenever the decoded longest
// side is <= 1400. A bounded, conservative header check can avoid decoding
// that same small image once here and then again in the browser's <img>.
// This is an optimization, NOT an authenticity/dimension/security validator:
// unrecognized, truncated or unusual formats take the existing decoder path.
const DISPLAY_HEADER_BYTES=64*1024;
async function isSmallDisplayRaster(blob:Blob):Promise<boolean>{
  try{
    const part=blob.slice(0,blob.type==="image/jpeg"?DISPLAY_HEADER_BYTES:blob.type==="image/png"?33:30);
    if(typeof part.arrayBuffer!=="function")return false; // older WebViews
    const bytes=new Uint8Array(await part.arrayBuffer()),n=bytes.length,d=new DataView(bytes.buffer,bytes.byteOffset,n);
    const ascii=(p:number,s:string)=>p+s.length<=n&&[...s].every((v,i)=>bytes[p+i]===v.charCodeAt(0));
    let width=0,height=0;
    if(blob.type==="image/png"){
      if(n<33||d.getUint32(0)!==0x89504e47||d.getUint32(4)!==0x0d0a1a0a||d.getUint32(8)!==13||!ascii(12,"IHDR"))return false;
      let crc=0xffffffff;for(let i=12;i<29;i++){crc^=bytes[i];for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
      if(((crc^0xffffffff)>>>0)!==d.getUint32(29))return false;
      const bitDepth=bytes[24],colorType=bytes[25];
      const depths:Record<number,number[]>={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if(!depths[colorType]?.includes(bitDepth)||bytes[26]!==0||bytes[27]!==0||bytes[28]>1)return false;
      width=d.getUint32(16);height=d.getUint32(20);
    }else if(blob.type==="image/jpeg"){
      if(n<4||d.getUint16(0)!==0xffd8)return false;
      let p=2,scan=false;
      // Dimensions precede the entropy-coded scan; metadata exceeding the
      // bounded prefix, uncommon SOFs or incomplete headers are not guessed.
      while(p+3<n){
        if(bytes[p++]!==255)return false;
        while(p<n&&bytes[p]===255)p++;
        if(p+2>=n)return false;
        const marker=bytes[p++],len=d.getUint16(p),end=p+len;
        if(len<2||end>n)return false;
        if(marker===0xda){scan=len>=6;break;}
        if([0xc0,0xc1,0xc2].includes(marker)){
          if(width||height||len<11||bytes[p+2]!==8)return false;
          const components=bytes[p+7];if(components<1||len!==8+3*components)return false;
          height=d.getUint16(p+3);width=d.getUint16(p+5);
        }else if(marker===0xd8||marker===0xd9||marker===0x00||marker===0x01||marker>=0xd0&&marker<=0xd7||marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return false;
        p=end;
      }
      if(!scan)return false;
    }else if(blob.type==="image/webp"){
      // Only a simple, single-chunk VP8/VP8L container is recognized; VP8X,
      // animation and extended metadata keep the existing decoder behavior.
      if(n<25||!ascii(0,"RIFF")||d.getUint32(4,true)!==blob.size-8||!ascii(8,"WEBP"))return false;
      const size=d.getUint32(16,true),q=20;
      if(q+size+(size%2)!==blob.size)return false;
      if(ascii(12,"VP8 ")){
        if(n<30||size<10||(bytes[q]&1)||bytes[q+3]!==0x9d||bytes[q+4]!==1||bytes[q+5]!==0x2a)return false;
        width=d.getUint16(q+6,true)&0x3fff;height=d.getUint16(q+8,true)&0x3fff;
      }else if(ascii(12,"VP8L")){
        if(size<5||bytes[q]!==0x2f)return false;
        const bits=d.getUint32(q+1,true);if(bits>>>29)return false;
        width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;
      }else return false;
    }else return false;
    return width>0&&height>0&&Math.max(width,height)<=1400;
  }catch{return false;}
}

async function decodeDisplayPreview(blob:Blob,cancellation:DisplayCancellation):Promise<Blob|null>{
  let bitmap:ImageBitmap|undefined;
  try{
    // Existing high-resolution attachments get a smaller display-only copy.
    bitmap=await createImageBitmap(blob);
    if(cancellation.cancelled)return null;
    const longest=Math.max(bitmap.width,bitmap.height);
    if(longest<=1400)return blob;
    const scale=1400/longest;
    const width=Math.max(1,Math.round(bitmap.width*scale));
    const height=Math.max(1,Math.round(bitmap.height*scale));
    let preview:Blob|null=null;
    if(typeof OffscreenCanvas!=="undefined"){
      const canvas=new OffscreenCanvas(width,height);
      const ctx=canvas.getContext("2d");
      if(!ctx)return blob;
      ctx.drawImage(bitmap,0,0,width,height);
      preview=await canvas.convertToBlob({type:"image/webp",quality:0.78});
    }else if(typeof document!=="undefined"){
      const canvas=document.createElement("canvas");
      canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext("2d");
      if(!ctx)return blob;
      ctx.drawImage(bitmap,0,0,width,height);
      preview=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/webp",0.78));
      canvas.width=0;canvas.height=0;
    }
    return cancellation.cancelled?null:preview||blob;
  }catch{return cancellation.cancelled?null:blob;}
  finally{bitmap?.close();}
}

export function getDisplayAsset(id:string,boardId:string,signal?:AbortSignal):Promise<Blob|null>{
  if(signal?.aborted)return Promise.resolve(null);
  if(isDemoBoard(boardId))return getAsset(id,boardId);
  let path:string;try{path=assetPath(boardId,id);}catch(error){return Promise.reject(error);}
  const selfhost=usesSelfhostAssets(boardId),account=selfhost?displayAccount():null;
  // Without a current account namespace, do not consult any derivative cache.
  if(selfhost&&!account)return getAsset(id,boardId);
  const key=selfhost?"@selfhost/"+account+"/"+path:path;
  const existing=displayPreviews.get(key);
  if(existing){displayPreviews.delete(key);displayPreviews.set(key,existing);return existing.pending;}
  const inFlight=pendingDisplayPreviews.get(key);
  if(inFlight)return subscribeDisplayPreview(key,inFlight,signal);
  const cancellation:DisplayCancellation={cancelled:false,callbacks:new Set()};
  const pending=displayWorkSlots.run(cancellation,async()=>{
    // The original load is shared with getAsset consumers. Never abort that
    // shared fetch, delete cached bytes or modify the original attachment.
    const current=()=>!cancellation.cancelled&&(!selfhost||usesSelfhostAssets(boardId)&&getCachedSelfhostAccountId()===account);
    const blob=await getAsset(id,boardId);
    if(!current())return null;
    if(!blob||!["image/jpeg","image/png","image/webp"].includes(blob.type)||typeof createImageBitmap!=="function")return blob;
    const small=await isSmallDisplayRaster(blob);
    if(!current())return null;
    if(small)return blob;
    // Hash only large display candidates, never small originals or PDFs. The
    // exact original Blob was already returned by getAsset above.
    const identity=account?await makePreviewIdentity(account,boardId,id,blob,current):null;
    if(!current())return null;
    if(identity){const cached=await persistentDisplayPreviewCache.load(identity,current);if(!current())return null;if(cached)return cached;}
    const preview=await displayDecodeSlots.run(cancellation,()=>decodeDisplayPreview(blob,cancellation));
    if(!current())return null;
    if(identity&&preview&&preview!==blob)trackPersistentWrite(path,cancellation,persistentDisplayPreviewCache.schedule(identity,preview,current));
    return preview;
  });
  const job:DisplayPreviewJob={pending,cancellation,consumers:0,keepAlive:false};
  pendingDisplayPreviews.set(key,job);
  void pending.then(blob=>{
    if(pendingDisplayPreviews.get(key)!==job)return;
    pendingDisplayPreviews.delete(key);
    if(blob&&!cancellation.cancelled)rememberDisplayPreview(key,pending,blob);
  },()=>{if(pendingDisplayPreviews.get(key)===job)pendingDisplayPreviews.delete(key);});
  return subscribeDisplayPreview(key,job,signal);
}
