import { isRemoteBackendEnabled, remoteAssetExists, remoteAssetRequest } from "./backend";
import { selfhostAssetExists, selfhostDownloadAsset, selfhostUploadAsset } from "./selfhostApi";
import type { DocumentData } from "./boardModel";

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
  if (localOnly) { await putLocalAsset(assetPath(boardId, id), blob); return blob.type; }
  if (blob.size > 50 * 1024 * 1024 || !(blob.type.startsWith("image/") || blob.type === "application/pdf")) {
    throw new Error("Нужно изображение или PDF размером до 50 МБ");
  }
  const path = assetPath(boardId, id);
  if (selfhost) await selfhostUploadAsset(boardId,id,blob);
  else if (isRemoteBackendEnabled()) await remoteAssetRequest(path, blob);
  else { await putLocalAsset(id, blob); return blob.type; }
  synchronized.add(assetSyncKey(boardId,id,selfhost));
  rememberAsset(path, blob);
  // A full browser cache must not turn a successful upload into an error.
  await putLocalAsset(path, blob).catch(() => {});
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

// Pending jobs must not be evicted by the completed thumbnail LRU. A
// second viewport entry should join the original load/decode, not duplicate it.
const pendingDisplayPreviews = new Map<string, Promise<Blob | null>>();
const displayPreviews = new Map<string, Promise<Blob | null>>();
const DISPLAY_PREVIEW_LIMIT = 12;
const DISPLAY_DECODE_LIMIT=2;
let activeDisplayDecodes=0;
const displayDecodeWaiters:(()=>void)[]=[];
async function withDisplayDecodeSlot<T>(run:()=>Promise<T>):Promise<T>{
  if(activeDisplayDecodes<DISPLAY_DECODE_LIMIT)activeDisplayDecodes++;
  else await new Promise<void>(resolve=>displayDecodeWaiters.push(resolve));
  try{return await run();}
  finally{
    const next=displayDecodeWaiters.shift();
    if(next)next();else activeDisplayDecodes--;
  }
}
const DISPLAY_PREVIEW_ITEM_BYTES = 2 * 1024 * 1024;
export function getDisplayAsset(id: string, boardId: string): Promise<Blob | null> {
  if(isDemoBoard(boardId))return getAsset(id,boardId);
  const key = boardId + "/" + id;
  const existing = displayPreviews.get(key);
  if (existing) {
    displayPreviews.delete(key);displayPreviews.set(key,existing);
    return existing;
  }
  const inFlight=pendingDisplayPreviews.get(key);
  if(inFlight)return inFlight;
  const pending = withDisplayDecodeSlot(async () => {
    const blob = await getAsset(id, boardId);
    if (!blob || !["image/jpeg", "image/png", "image/webp"].includes(blob.type) ||
        typeof createImageBitmap !== "function") return blob;
    let bitmap: ImageBitmap | undefined;
    try {
      // Existing high-resolution attachments get a smaller display-only copy.
      bitmap = await createImageBitmap(blob);
      const longest = Math.max(bitmap.width, bitmap.height);
      if (longest <= 1400) return blob;
      const scale = 1400 / longest;
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      let preview: Blob | null = null;
      if (typeof OffscreenCanvas !== "undefined") {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return blob;
        ctx.drawImage(bitmap, 0, 0, width, height);
        preview = await canvas.convertToBlob({ type: "image/webp", quality: 0.78 });
      } else if (typeof document !== "undefined") {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return blob;
        ctx.drawImage(bitmap, 0, 0, width, height);
        preview = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.78));
        canvas.width = 0;
        canvas.height = 0;
      }
      return preview || blob;
    } catch {
      return blob;
    } finally {
      bitmap?.close();
    }
  });
  pendingDisplayPreviews.set(key,pending);
  void pending.then(blob => {
    if(pendingDisplayPreviews.get(key)!==pending)return;
    pendingDisplayPreviews.delete(key);
    // Keep only small, successful thumbnails in the completed LRU.
    if(!blob||blob.size>DISPLAY_PREVIEW_ITEM_BYTES)return;
    displayPreviews.set(key,pending);
    while(displayPreviews.size>DISPLAY_PREVIEW_LIMIT){
      const oldest=displayPreviews.keys().next().value;
      if(oldest===undefined)break;
      displayPreviews.delete(oldest);
    }
  }, () => {
    if(pendingDisplayPreviews.get(key)===pending)pendingDisplayPreviews.delete(key);
  });
  return pending;
}
