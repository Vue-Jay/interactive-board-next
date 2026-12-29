import type { DocumentData } from "./boardModel";
import type { RemoteBoardDocument } from "./backend";

// Stable compact hash for JSON-compatible board content. Supabase JSONB may reorder
// object keys, so key order cannot participate in equality. Hashing while walking the
// value avoids allocating a second multi-megabyte canonical JSON string for big boards.
const stableJsonHash = (value: unknown): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const feed = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x85ebca6b);
      h2 ^= h2 >>> 13;
    }
  };
  const visit = (entry: unknown) => {
    if (entry === null) { feed("n;"); return; }
    if (typeof entry === "string") { feed("s"); feed(JSON.stringify(entry)); feed(";"); return; }
    if (typeof entry === "number") { feed("d"); feed(Number.isFinite(entry) ? String(entry) : "null"); feed(";"); return; }
    if (typeof entry === "boolean") { feed(entry ? "t;" : "f;"); return; }
    if (Array.isArray(entry)) {
      feed("[");
      for (const item of entry) { visit(item); feed(","); }
      feed("]");
      return;
    }
    if (entry && typeof entry === "object") {
      feed("{");
      const object = entry as Record<string, unknown>;
      const keys = Object.keys(object).filter((key) => object[key] !== undefined).sort();
      for (const key of keys) {
        feed(JSON.stringify(key));
        feed(":");
        visit(object[key]);
        feed(",");
      }
      feed("}");
      return;
    }
    // JSON.stringify omits undefined/function/symbol object properties. Arrays in the
    // document do not contain those values, but keep a marker for defensive stability.
    feed("u;");
  };
  visit(value);
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
};

export function documentFingerprint(document: DocumentData,cache?:WeakMap<object,string>): string {
  // Immutable realtime item snapshots keep the same identity until changed.
  // Uncached callers retain normal validation semantics.
  const itemHash=(item:unknown):string=>{
    if(!cache||!item||typeof item!=="object")return stableJsonHash(item);
    let hash=cache.get(item);
    if(hash===undefined){hash=stableJsonHash(item);cache.set(item,hash);}
    return hash;
  };
  // Viewport is personal UI state. Panning/zooming must never create a collaborative
  // revision or a false conflict between participants.
  // These fields are shared board state too. Omitting them made a subject-only
  // or shared-background-toggle edit look identical to the acknowledged version,
  // so autosave could skip that real change entirely.
  return stableJsonHash({
    version: document.version, title: document.title,
    subject: document.subject ?? "",
    background: document.background,
    backgroundShared: document.backgroundShared !== false,
    items: document.items.map(itemHash), ink: (document.ink ?? []).map(itemHash),
  });
}

/** BoardApp snapshots are immutable at the item/array level. Repeated ACK,
 * dirty-check, backup and viewport reads of the SAME item array need not
 * walk thousands of item hashes again. Keep the existing wire fingerprint
 * exactly; only memoize its result for a fully described shared metadata key.
 * Noncanonical metadata uses the normal hash, never a lossy cache key. */
export function createDocumentFingerprintReader(){
  const itemHashes=new WeakMap<object,string>();
  const snapshots=new WeakMap<DocumentData["items"],{
    metadata:string; ink:DocumentData["ink"]; hash:string;
  }>();
  return (document:DocumentData):string=>{
    const bg=document.background;
    const canonicalBackground=bg===undefined||(bg!==null&&typeof bg==="object"&&
      Object.keys(bg).length===3&&
      Object.prototype.hasOwnProperty.call(bg,"mode")&&
      Object.prototype.hasOwnProperty.call(bg,"color")&&
      Object.prototype.hasOwnProperty.call(bg,"opacity")&&
      typeof bg.mode==="string"&&typeof bg.color==="string"&&
      typeof bg.opacity==="number"&&Number.isFinite(bg.opacity));
    if(!canonicalBackground||document.version!==1||typeof document.title!=="string"||
       (document.subject!==undefined&&document.subject!==null&&typeof document.subject!=="string"))
      return documentFingerprint(document,itemHashes);
    const metadata=JSON.stringify([document.version,document.title,document.subject??"",
      bg===undefined?null:[bg.mode,bg.color,bg.opacity],document.backgroundShared!==false]);
    const prior=snapshots.get(document.items);
    if(prior?.metadata===metadata&&prior.ink===document.ink)return prior.hash;
    const hash=documentFingerprint(document,itemHashes);
    snapshots.set(document.items,{metadata,ink:document.ink,hash});
    return hash;
  };
}

// A foreign exact successor proves that our outstanding compare-and-swap
// for that version cannot succeed. A jump is NOT proof: an unseen local
// checkpoint may have committed in the gap and must be ACKed before rebase.
export function isForeignSuccessor(currentVersion:number|null,nextVersion:number,author:string|null|undefined,localUser:string):boolean{
  return currentVersion!==null&&Number.isSafeInteger(currentVersion)&&Number.isSafeInteger(nextVersion)&&
    nextVersion===currentVersion+1&&!!author&&author!==localUser;
}
export function remoteUpdateDecision(currentVersion: number | null, nextVersion: number,
  saving: boolean, hasLocalChanges: boolean): "ignore" | "defer" | "conflict" | "apply" {
  if (!Number.isSafeInteger(nextVersion) || nextVersion <= (currentVersion ?? 0)) return "ignore";
  // RPC acknowledgement records our own version before queued events are handled.
  if (saving) return "defer";
  return hasLocalChanges ? "conflict" : "apply";
}

// The viewport is personal to each participant. Comparing it as shared
// board content creates false edit conflicts every time users pan differently.
export function sharedBoardFingerprint(document: DocumentData): string {
  // documentFingerprint already deliberately omits the personal viewport.
  // Do not clone a multi-megabyte document merely to overwrite an ignored field.
  return documentFingerprint(document);
}

export function isOwnRemoteRevision(row: RemoteBoardDocument, userId: string,
  attempt: { version: number; fingerprint: string } | null,
  fingerprint:(document:DocumentData)=>string=documentFingerprint): boolean {
  return !!attempt && row.updated_by === userId && row.version === attempt.version &&
    fingerprint(row.document as DocumentData) === attempt.fingerprint;
}

// Shared backoff for ordinary and ink saves. A new pointer sample is not
// permission to retry a failing server before the scheduled deadline.
export function remoteSaveRetryDelay(failures:number,denied:boolean):number{
  return denied?30000:Math.min(8000,1000*2**Math.max(0,Math.min(failures-1,3)));
}

// A permission denial belongs to the rejected authoritative revision. An
// actual newer shared document can change permissions or remove the rejected
// object. Pointer samples, duplicate revisions and viewport-only updates
// must not bypass either kind of backoff.
export function canReleaseDeniedSaveRetry(deniedVersion:number|null,incomingVersion:number,
 previousFingerprint:string|null,incomingFingerprint:string):boolean{
 return deniedVersion!==null&&incomingVersion>deniedVersion&&previousFingerprint!==incomingFingerprint;
}


/** Frame opportunities within one continuously visible interval. Browsers
 * suspend rAF in the background, so visibilitychange must explicitly reset
 * the baseline even when no hidden frame was ever delivered. */
export function createVisibleFrameSampler(){
  let previous:number|null=null,maxGap=0,slowFrames=0,frames=0,totalGap=0;
  const summary=()=>({max_ms:Math.round(maxGap),count:Math.min(frames,10000),slow_frames:Math.min(slowFrames,10000)});
  return {
    reset(){previous=null;},
    sample(now:number,hidden:boolean){
      if(hidden){previous=null;return;}
      if(previous!==null){
        const gap=Math.max(0,now-previous);
        maxGap=Math.max(maxGap,gap);
        totalGap+=gap;
        if(gap>=50)slowFrames++;
        frames++;
      }
      previous=now;
    },
    summary,
    drain(){
      const result={...summary(),window_ms:Math.min(86400000,Math.round(totalGap))};
      previous=null;maxGap=0;slowFrames=0;frames=0;totalGap=0;
      return result;
    }
  };
}


/** Compare the editor's ACK and visible model through the same parser.
 * This is diagnostic only: a raw equality shortcut here must never become
 * a reason to ignore a real revision or to bypass validation of a write.
 * Independent caches and the raw hashes remain available for investigation. */
export function canonicalCheckpointFingerprints(local:DocumentData,ack:DocumentData,
 normalize:(doc:DocumentData)=>DocumentData,hash:(doc:DocumentData)=>string){
 const canonicalAck=normalize(ack);
 const ackHash=hash(canonicalAck);
 const localHash=local===ack?ackHash:hash(normalize(local));
 return {ack_canonical_fingerprint:ackHash,local_canonical_fingerprint:localHash};
}
