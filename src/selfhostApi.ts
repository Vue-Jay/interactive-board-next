/**
 * Primary Lektrus self-hosted API client.
 * The primary API client used by the regular Lektrus application.
 */
import { Capacitor, CapacitorHttp } from "@capacitor/core";

const backendMode = String(import.meta.env.VITE_LEKTRUS_BACKEND || "").trim().toLowerCase();
export const SELFHOST_BACKEND_ENABLED = backendMode === "selfhost";
export type SelfhostRole = "teacher" | "student";
export type SelfhostBoardRole = "owner" | "editor" | "viewer";
export type SelfhostParticipantRole = "owner" | "co_teacher" | "student" | "observer";
type InvitedParticipantRole = Exclude<SelfhostParticipantRole,"owner">;
export type SelfhostUser = {
  id: string; email: string;
  guest_board_id?: string | null;
  user_metadata: { display_name?: string; first_name?: string; last_name?: string };
  account_role: SelfhostRole;
  teacher_status: "none" | "pending" | "approved" | "rejected";
  is_admin: boolean;
  requested_at?: string | null;
  reviewed_at?: string | null;
  subscription_plan?: "free" | "pro";
  subscription_until?: string | null;
};
export type SelfhostSession = {access_token:string;refresh_token:string;expires_at:number;user:SelfhostUser};
export type SelfhostBoard = {
  native_created?:boolean;
  id:string;owner_id:string;title:string;role:SelfhostBoardRole;participant_role?:SelfhostParticipantRole;plan_read_only?:boolean;
  created_at:string;updated_at:string;
};
export type SelfhostDocument = {
  board_id:string;document:Record<string,unknown>|null;version:number;
  updated_by:string|null;updated_at:string|null;
  committed_at_ms?:number;
  ink_cursors?:SelfhostCommittedCursor[];
  initial_subject?:string;
  board?:SelfhostBoard;
  writer_admission?:unknown;
};
export type SelfhostAccess = {
  members:Array<{user_id:string;name:string;email:string;role:"editor"|"viewer";participant_role?:InvitedParticipantRole;added_at:string}>;
  invites:Array<{id:string;email:string;role:"editor"|"viewer";participant_role?:InvitedParticipantRole;created_at:string}>;
};
import type {RemoteInkMotion} from "./boardInkMotion";
import {boardIdleAge,boardIdleExpired} from "./boardIdle";
export type SelfhostRealtimeStatus = "online"|"reconnecting"|"offline";
export type SelfhostPoint={x:number;y:number};
export type SelfhostLiveInkPacket={
  type:"live_ink"|"live_erase";client_id:string;stroke_id:string;kind:"pen"|"marker"|"eraser";
  color:string;weight:number;offset:number;points:SelfhostPoint[];finished:boolean;
  cancelled?:boolean;
  cut_ids?:string[];
  erase_mode?:"partial"|"stroke";
};
export type SelfhostPresenceUser={user_id:string;name:string;role:SelfhostBoardRole;participant_role?:SelfhostParticipantRole;online_at?:string;color?:string};
export type SelfhostLiveEvent=
  | RemoteInkMotion
  | {type:"cursor";client_id:string;user_id:string;name:string;role:SelfhostBoardRole;x:number;y:number;sent_at:number}
  | (SelfhostLiveInkPacket&{user_id:string;name:string;role:SelfhostBoardRole;sent_at:number})
  | SelfhostRemoteObjectPreview
  | {type:"presence_state";users:SelfhostPresenceUser[]}
  | {type:"presence_diff";joins:SelfhostPresenceUser[];leaves:SelfhostPresenceUser[]}
  | {type:"work_state";user_id:string;name:string;role:SelfhostBoardRole;selected_ids:string[];editing_id:string|null;sent_at:number}
  | {type:"editor_mutation";user_id:string;name:string;role:SelfhostBoardRole;id:string;item_id:string;client_id:string;ops:Array<Record<string,unknown>>;sent_at:number;base_version?:number}
  | {type:"object_transform";user_id:string;name:string;role:SelfhostBoardRole;client_id:string;seq:number;finished:boolean;items:Array<Record<string,unknown>>;sent_at:number}
  | {type:"focus_view";user_id:string;name:string;role:SelfhostBoardRole;target_user_id:string;center_x:number;center_y:number;zoom:number;sent_at:number}
  | {type:"teacher_view";user_id:string;name:string;role:SelfhostBoardRole;center_x:number;center_y:number;zoom:number;sent_at:number}
  | {type:"guided_follow";user_id:string;name:string;role:SelfhostBoardRole;enabled:boolean;sent_at:number}
  | {type:"attachment_request";user_id:string;name:string;role:SelfhostBoardRole;request_id:string;asset_id:string;attachment_name:string;mime:string;kind:"image"|"pdf";width:number;height:number;sent_at:number;durable?:boolean}
  | {type:"attachment_result";user_id:string;name:string;role:SelfhostBoardRole;request_id:string;target_user_id:string;approved:boolean;attachment_name:string;sent_at:number;durable?:boolean}
  | {type:"ink_ack";client_id:string;stroke_id:string;offset:number;finished:boolean}
  | {type:"idle_timeout"}
  | {type:"comments_changed"}
  | {type:"event_error";reason:string};
export type SelfhostCommittedCursor=Extract<SelfhostLiveEvent,{type:"cursor"}>;
export type InkCommitCursor={x:number;y:number;client_id:string};
type InkCommitRequest={expected_version:number;delta:DocumentDelta;ink_gesture?:string;cursor?:InkCommitCursor;after_request_id?:string};
type InkCommitPromise=Promise<{version:number}>&{requestId:string};
const MAX_INK_IN_FLIGHT=3;
// Keep live geometry streaming independently. During competing writes, do not
// speculate several durable versions ahead of the actual accepted revision.
const INK_CONTENTION_MS=2000;
export type SelfhostBoardChannel=(()=>void)&{
  canCommitInk:()=>boolean;
  canPipelineInk:()=>boolean;
  hasPendingCommits:()=>boolean;
  canSendInkMotion:()=>boolean;
  canSendStickerStroke:()=>boolean;
  canSendStickerErase:()=>boolean;
  noteActivity:(expired?:boolean)=>void;
  commitInk:(request:InkCommitRequest)=>InkCommitPromise|null;
  sendCursor:(clientId:string,x:number,y:number)=>boolean;
  sendInk:(ink:SelfhostLiveInkPacket)=>boolean;
  sendObjectPreview:(preview:SelfhostObjectPreview)=>boolean;
  sendEvent:(event:Record<string,unknown>,actionAt?:number)=>boolean};

const SESSION_KEY="lektrus.selfhost.session.v1";
const REMEMBERED_SESSION_KEY="lektrus.selfhost.remembered.v1";
const TIMEOUT_MS=15000;
const NATIVE_AUTH_TIMEOUT_MS=30000;
const HEALTH_TIMEOUT_MS=20000;
let refreshInFlight:Promise<SelfhostSession|null>|null=null;

export class SelfhostHttpError extends Error {
  readonly status:number;
  readonly code?:string;
  readonly committedVersion?:number;
  readonly coveredRoots?:readonly string[];
  constructor(status:number,message:string,code?:string,committedVersion?:number,coveredRoots?:readonly string[]){
    super(message);this.name="SelfhostHttpError";this.status=status;this.code=code;this.committedVersion=committedVersion;this.coveredRoots=coveredRoots;
  }
}
function readCoveredRoots(value:unknown):readonly string[]|undefined{
  return Array.isArray(value)&&value.length>0&&value.length<=256&&value.every(v=>typeof v==="string"&&v.length>0&&v.length<=1024)?value:undefined;
}
export function selfhostOrigin():string{
  if(!SELFHOST_BACKEND_ENABLED)throw new Error("Собственный сервер Lektrus не подключён.");
  const configured=(import.meta.env.VITE_LEKTRUS_API_ORIGIN as string|undefined)?.trim();
  const origin=new URL(configured||window.location.origin);
  const devLocal=import.meta.env.DEV&&["localhost","127.0.0.1"].includes(origin.hostname);
  if((origin.protocol!=="https:"&&!(devLocal&&origin.protocol==="http:"))||
     origin.username||origin.password||origin.search||origin.hash||
     origin.pathname!=="/"||(origin.port&&!devLocal)||
     origin.hostname.endsWith(".supabase.co")){
     throw new Error("Для API Lektrus нужен HTTPS-домен без пути и параметров.");
  }
  return origin.origin;
}
function loadSession():SelfhostSession|null{
  try{
    const raw=localStorage.getItem(SESSION_KEY);
    if(!raw)return null;
    const v=JSON.parse(raw) as SelfhostSession;
    if(typeof v?.access_token!=="string"||typeof v?.refresh_token!=="string"||
       typeof v?.user?.id!=="string"||!Number.isFinite(v.expires_at))return null;
    return v;
  }catch{return null}
}
// Read-only account namespace for optional local display derivatives. Never
// refresh or expose credentials merely to look up a cache key.
export function getCachedSelfhostAccountId():string|null{return loadSession()?.user.id??null;}
function saveSession(session:SelfhostSession|null){
  if(!session||loadSession()?.user.id!==session.user.id){documentBase=null;clearBoardJournals();}
  if(!session)localStorage.removeItem(SESSION_KEY);
  else localStorage.setItem(SESSION_KEY,JSON.stringify(session));
  if(typeof window!=="undefined"&&typeof window.dispatchEvent==="function"&&typeof Event==="function")
    window.dispatchEvent(new Event("lektrus:session-changed"));
}
// Quick login is opt-in via the existing "Exit" affordance. Keep the
// credential separately so a page reload never silently signs back in.
function loadRememberedSession():SelfhostSession|null{
 try{
  const raw=localStorage.getItem(REMEMBERED_SESSION_KEY);
  if(!raw)return null;
  const value=JSON.parse(raw) as SelfhostSession;
  if(typeof value?.access_token!=="string"||typeof value?.refresh_token!=="string"||
     !Number.isFinite(value.expires_at)||typeof value.user?.id!=="string"||
     !value.user.email||value.user.guest_board_id)return null;
  return value;
 }catch{return null;}
}
function saveRememberedSession(session:SelfhostSession|null){
 if(session)localStorage.setItem(REMEMBERED_SESSION_KEY,JSON.stringify(session));
 else localStorage.removeItem(REMEMBERED_SESSION_KEY);
}
export function getRememberedSelfhostAccount(){
 const session=loadRememberedSession();
 if(!session)return null;
 const meta=session.user.user_metadata||{};
 return {id:session.user.id,email:session.user.email,
  name:String(meta.display_name||[meta.first_name,meta.last_name].filter(Boolean).join(" ")||session.user.email.split("@")[0])};
}
/** Leave workspace without revoking the explicitly remembered account. */
export function leaveSelfhostAccountRemembered(){
 const session=loadSession();
 if(session&&!session.user.guest_board_id&&session.user.email)saveRememberedSession(session);
 else saveRememberedSession(null);
 refreshInFlight=null;
 saveSession(null);
}
export async function forgetRememberedSelfhostAccount(){
 const session=loadRememberedSession();
 saveRememberedSession(null);
 if(!session)return;
 // Do not log out another account; this revokes only the saved credential.
 try{await rawRequest("/api/v1/auth/logout",{method:"POST"},session.access_token);}
 catch{/* Removing it locally never depends on the network. */}
}
export async function resumeRememberedSelfhostAccount():Promise<SelfhostSession>{
 const remembered=loadRememberedSession();
 if(!remembered)throw new Error("Сохранённый вход больше недоступен.");
 // Inactive until the user explicitly clicks the quick-login button.
 saveSession(remembered);
 try{
  const current=await selfhostSession();
  if(!current)throw new SelfhostHttpError(401,"Сохранённая сессия истекла. Введите пароль ещё раз.");
  // A cached access token may have been revoked. Verify it server-side.
  await selfhostRequest<SelfhostUser>("/api/v1/auth/me");
  const ready=loadSession();
  if(!ready||ready.user.id!==remembered.user.id)throw new Error("Аккаунт изменился во время входа.");
  saveRememberedSession(null);
  return ready;
 }catch(error){
  const live=loadSession();
  if(live?.user.id===remembered.user.id){
   if(!(error instanceof SelfhostHttpError&&error.status===401))saveRememberedSession(live);
   saveSession(null);
  }
  if(error instanceof SelfhostHttpError&&error.status===401)saveRememberedSession(null);
  throw error;
 }
}
export const cachedSelfhostSession=()=>loadSession();
export function clearSelfhostSession(){refreshInFlight=null;saveSession(null);}
export function notifyPlanLimit(detail:{resource?:string;message?:string}){if(typeof window!=="undefined")window.dispatchEvent(new CustomEvent("lektrus:plan-limit",{detail}));}
async function responseError(response:Response):Promise<SelfhostHttpError>{
  let detail="",code:string|undefined;
  try{
    const data=await response.json() as {detail?:string|Array<{msg:string}>|{code?:string;resource?:string;message?:string};message?:string};
    detail=typeof data.detail==="string"?data.detail:
      Array.isArray(data.detail)?data.detail.map(x=>x.msg).join("; "):data.detail?.message||data.message||"";
    if(typeof data.detail==="object"&&!Array.isArray(data.detail)){
      if(data.detail?.code==="plan_limit"){code=data.detail.code;notifyPlanLimit(data.detail);}
      else if(data.detail?.code==="ink_writer_admission_required"||data.detail?.code==="ink_native_rollback_entry_required")code=data.detail.code;
    }
  }catch{/* Do not display unsafe arbitrary response bodies. */}
  return new SelfhostHttpError(response.status,detail||("Ошибка сервера: HTTP "+response.status),code);
}
// Android's native HTTPS transport avoids the WebView's cross-origin preflight
// round trip and legacy Chromium networking. Do not patch global fetch: binary
// transfers, streamed/cancellable document requests and the web app retain it.
async function androidJsonRequest(url:string,init:RequestInit,headers:Headers,signal:AbortSignal,timeoutMs:number):Promise<Response>{
  const nativeHeaders:Record<string,string>={};
  headers.forEach((value,key)=>{nativeHeaders[key]=value;});
  nativeHeaders["cache-control"]="no-store";
  let onAbort:()=>void=()=>{};
  try{
    if(signal.aborted)throw new DOMException("Request aborted","AbortError");
    const aborted=new Promise<never>((_,reject)=>{
      onAbort=()=>reject(new DOMException("Request aborted","AbortError"));
      signal.addEventListener("abort",onAbort,{once:true});
    });
    const result=await Promise.race([aborted,CapacitorHttp.request({
      url,method:init.method||"GET",headers:nativeHeaders,
      ...(typeof init.body==="string"?{data:init.body}:{}),
      connectTimeout:timeoutMs,readTimeout:timeoutMs,
      disableRedirects:true,responseType:"text",
    })]);
    // Capacitor parses application/json even with responseType=text. Preserve
    // HTTP status (including 401 and 204), rather than treating them as errors
    // in the transport itself. Never expose arbitrary native exception text.
    const body=[204,205,304].includes(result.status)?null:
      typeof result.data==="string"?result.data:JSON.stringify(result.data??null);
    return new Response(body,{status:result.status});
  }catch(error){
    if(signal.aborted)throw error;
    const code=String((error as {code?:unknown})?.code||"");
    if(code==="UnknownHostException")throw new Error("Не удалось найти сервер Lektrus (DNS). Проверьте соединение с интернетом.");
    if(code==="SSLHandshakeException"||code==="SSLPeerUnverifiedException")throw new Error("Android не смог установить защищённое соединение с сервером Lektrus (TLS). Проверьте дату, время и обновления Android.");
    if(code==="SocketTimeoutException")throw new Error("Сервер Lektrus не ответил на запрос Android вовремя. Проверьте соединение и повторите попытку.");
    throw new Error("Не удалось установить соединение с сервером Lektrus через Android. Проверьте интернет.");
  }finally{signal.removeEventListener("abort",onAbort);}
}
// Report transport failures, not auth/permission errors. Consumers must verify
// the public health endpoint before treating an individual error as an outage.
function notifyServiceRequestFailure(path:string){
  if(path==="/api/v1/health"||path==="/api/v1/mobile/android-update"||path==="/api/v1/maintenance"||path.endsWith("/sync-journal"))return;
  if(typeof window!=="undefined"&&typeof window.dispatchEvent==="function"&&typeof Event==="function")
    window.dispatchEvent(new Event("lektrus:service-request-failed"));
}
async function rawRequest(path:string,init:RequestInit={},token?:string,timeoutMs=TIMEOUT_MS,binary=false):Promise<Response>{
  if(!path.startsWith("/api/v1/"))throw new Error("Неправильный путь API Lektrus.");
  const nativeJson=!binary&&!init.signal&&Capacitor.getPlatform()==="android"&&Capacitor.isPluginAvailable("CapacitorHttp")&&
    (init.body===undefined||typeof init.body==="string");
  if(nativeJson&&path.startsWith("/api/v1/auth/")&&timeoutMs===TIMEOUT_MS)timeoutMs=NATIVE_AUTH_TIMEOUT_MS;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  const upstream=init.signal;
  const onAbort=()=>controller.abort();
  if(upstream?.aborted)controller.abort();
  else upstream?.addEventListener("abort",onAbort,{once:true});
  try{
    const headers=new Headers(init.headers);
    if(token)headers.set("Authorization","Bearer "+token);
    if(init.body!==undefined&&!headers.has("Content-Type"))headers.set("Content-Type","application/json");
    const response=nativeJson?await androidJsonRequest(selfhostOrigin()+path,init,headers,controller.signal,timeoutMs):
      await fetch(selfhostOrigin()+path,{
        ...init,headers,signal:controller.signal,cache:"no-store",credentials:"omit",
      });
    if(response.status>=500)notifyServiceRequestFailure(path);
    return response;
  }catch(error){
    if(!upstream?.aborted)notifyServiceRequestFailure(path);
    if(controller.signal.aborted&&!upstream?.aborted)
      throw new Error(nativeJson?"Сервер Lektrus не ответил на запрос Android вовремя. Проверьте соединение и повторите попытку.":"Время ожидания собственного сервера истекло.");
    throw error;
  }finally{
    clearTimeout(timer);
    upstream?.removeEventListener("abort",onAbort);
  }
}
/** Unauthenticated and uncached: no session refresh, no private data. */
export async function selfhostServiceHealthy():Promise<boolean>{
  try{
    const response=await rawRequest("/api/v1/health",{},undefined,HEALTH_TIMEOUT_MS);
    if(!response.ok)return false;
    const data=await response.json() as {ok?:unknown;service?:unknown};
    return data?.ok===true&&data.service==="lektrus-selfhost";
  }catch{return false}
}
function normalizeSession(data:{
  access_token:string;refresh_token:string;expires_in:number;user:SelfhostUser;
}):SelfhostSession{
  if(!data?.access_token||!data?.refresh_token||!data?.user?.id)
    throw new Error("Сервер вернул неполную сессию.");
  return {access_token:data.access_token,refresh_token:data.refresh_token,
    expires_at:Math.floor(Date.now()/1000)+Number(data.expires_in||900),user:data.user};
}
export async function selfhostLogin(email:string,password:string):Promise<SelfhostSession>{
  const response=await rawRequest("/api/v1/auth/login",{
    method:"POST",body:JSON.stringify({email:email.trim().toLowerCase(),password}),
  });
  if(!response.ok)throw await responseError(response);
  const session=normalizeSession(await response.json());
  saveRememberedSession(null);
  saveSession(session);
  return session;
}
export async function selfhostGuestLogin(name:string,token:string,password?:string):Promise<SelfhostSession>{
  const response=await rawRequest("/api/v1/auth/guest",{
    method:"POST",body:JSON.stringify({name,token,password}),
  });
  if(!response.ok)throw await responseError(response);
  const session=normalizeSession(await response.json());
  if(!session.user.guest_board_id)throw new Error("Сервер не вернул приглашённую доску.");
  saveSession(session);
  return session;
}
async function refreshSession(snapshot:SelfhostSession):Promise<SelfhostSession|null>{
  const current=loadSession();
  if(!current||current.user.id!==snapshot.user.id)return null;
  // Another tab may have rotated the token while this request was waiting.
  if(current.refresh_token!==snapshot.refresh_token)return current;
  let response=await rawRequest("/api/v1/auth/refresh",{
    method:"POST",body:JSON.stringify({refresh_token:snapshot.refresh_token}),
  });
  if(response.status===401){
    // A deploy or an overlapping browser tab can briefly reject a refresh.
    // Do not delete a persisted login after ONE rejection: first check whether
    // another tab rotated it, then retry the same still-current token once.
    await new Promise(resolve=>setTimeout(resolve,1000));
    let latest=loadSession();
    if(latest?.user.id!==snapshot.user.id)return null;
    if(latest.refresh_token!==snapshot.refresh_token)return latest;
    response=await rawRequest("/api/v1/auth/refresh",{
      method:"POST",body:JSON.stringify({refresh_token:snapshot.refresh_token}),
    });
    if(response.status===401){
      await new Promise(resolve=>setTimeout(resolve,400));
      latest=loadSession();
      if(latest?.user.id!==snapshot.user.id)return null;
      if(latest.refresh_token!==snapshot.refresh_token)return latest;
      saveSession(null);
      return null;
    }
  }
  if(!response.ok)throw await responseError(response);
  const next=normalizeSession(await response.json());
  const latest=loadSession();
  if(latest?.user.id!==snapshot.user.id)return null;
  if(latest.refresh_token!==snapshot.refresh_token)return latest;
  saveSession(next);
  return next;
}
async function refreshAcrossTabs(snapshot:SelfhostSession):Promise<SelfhostSession|null>{
  const locks=typeof navigator!=="undefined"?navigator.locks:undefined;
  if(!locks)return refreshSession(snapshot);
  let entered=false;
  try{
    return await locks.request("lektrus.selfhost.refresh.v1",()=>{
      entered=true;
      return refreshSession(snapshot);
    });
  }catch(error){
    // Some native WebViews expose the API but deny locking. Never retry a
    // refresh that actually ran, since valid refresh tokens are single-use.
    if(entered)throw error;
    return refreshSession(snapshot);
  }
}
function sharedRefresh(snapshot:SelfhostSession):Promise<SelfhostSession|null>{
  if(refreshInFlight)return refreshInFlight;
  const request=refreshAcrossTabs(snapshot).finally(()=>{
    if(refreshInFlight===request)refreshInFlight=null;
  });
  refreshInFlight=request;
  return request;
}
function refreshAfterUnauthorized(session:SelfhostSession):Promise<SelfhostSession|null>{
  const current=loadSession();
  if(!current||current.user.id!==session.user.id)
    throw new SelfhostHttpError(401,"Аккаунт изменился.");
  // A delayed 401 for an old access token must not rotate a fresh token again.
  return current.access_token!==session.access_token?Promise.resolve(current):sharedRefresh(current);
}
export async function selfhostSession():Promise<SelfhostSession|null>{
  const session=loadSession();if(!session)return null;
  const remaining=session.expires_at*1000-Date.now();
  if(remaining>60000)return session;
  // Ordinary HTTP reads must not revoke a bearer with pending durable writes.
  // A real 401 still uses the normal forced refresh path. The scheduled socket
  // renewal has its own hard deadline and will stop accepting new commits.
  if(remaining>20000&&[...selfhostBoardSockets.values()].some(board=>board.hasPendingCommits()))return session;
  return sharedRefresh(session);
}
export async function selfhostLogout():Promise<void>{
  const session=loadSession();
  clearSelfhostSession();
  if(!session)return;
  try{await rawRequest("/api/v1/auth/logout",{method:"POST"},session.access_token)}
  catch{/* Clearing the local session is unconditional. */}
}
// Legacy membership changes can retire a board write while it awaits auth
// or a compatibility fallback. Gate each new transmission, not its ACK.
const requireBoardWritePermit=(canSend?:()=>boolean)=>{
  if(canSend&&!canSend())throw new Error("membership_write_fenced");
};
export async function selfhostRequest<T>(path:string,init:RequestInit={},timeoutMs=TIMEOUT_MS,canSend?:()=>boolean):Promise<T>{
  requireBoardWritePermit(canSend);
  let session=await selfhostSession();
  requireBoardWritePermit(canSend);
  if(!session)throw new SelfhostHttpError(401,"Сессия завершена. Войдите в Lektrus заново.");
  let response=await rawRequest(path,init,session.access_token,timeoutMs);
  if(response.status===401){
    requireBoardWritePermit(canSend);
    session=await refreshAfterUnauthorized(session);
    requireBoardWritePermit(canSend);
    if(!session)throw new SelfhostHttpError(401,"Сессия завершена. Войдите снова.");
    response=await rawRequest(path,init,session.access_token,timeoutMs);
  }
  if(!response.ok)throw await responseError(response);
  if(response.status===204)return undefined as T;
  return await response.json() as T;
}
export type MaintenanceStatus={
  state:"off"|"scheduled"|"active";starts_at:string|null;ends_at:string|null;
  notice:string;access_allowed:boolean;server_time:string;
};
export type MaintenanceConfig=MaintenanceStatus&{allowed_accounts:string[]};
export type MaintenanceSetting=Pick<MaintenanceConfig,"starts_at"|"ends_at"|"notice"|"allowed_accounts">&{start_now?:boolean};
export async function selfhostMaintenanceStatus(authenticated=false):Promise<MaintenanceStatus>{
  const session=authenticated?await selfhostSession():null;
  const response=await rawRequest("/api/v1/maintenance",{},session?.access_token,6500);
  if(!response.ok)throw await responseError(response);
  const data=await response.json() as MaintenanceStatus;
  if(!["off","scheduled","active"].includes(data?.state)||typeof data.access_allowed!=="boolean")
    throw new Error("Не удалось проверить режим технических работ.");
  return data;
}
export const selfhostMaintenanceAdmin=()=>selfhostRequest<MaintenanceConfig>("/api/v1/admin/maintenance");
export const selfhostSaveMaintenance=(value:MaintenanceSetting)=>selfhostRequest<MaintenanceConfig>("/api/v1/admin/maintenance",{method:"PUT",body:JSON.stringify(value)});
export const selfhostBoards=()=>selfhostRequest<SelfhostBoard[]>("/api/v1/boards");
// Public update discovery must work before login, and must never refresh auth.
export async function selfhostAndroidUpdate():Promise<unknown>{
  const response=await rawRequest("/api/v1/mobile/android-update",{},undefined,6500);
  if(!response.ok)throw await responseError(response);
  return response.json();
}
export const selfhostNotifications=()=>selfhostRequest<any[]>("/api/v1/notifications");
export const selfhostOrganization=()=>selfhostRequest<{categories:Array<{kind:"subject"|"group";name:string}>;boards:Array<{board_id:string;subject:string;group_name:string}>}>("/api/v1/organization");
export const selfhostDirectChats=()=>selfhostRequest<any[]>("/api/v1/direct-chats");
export const selfhostDirectContacts=()=>selfhostRequest<any[]>("/api/v1/direct-chats/contacts");
export const selfhostEnsureDirectChat=(user_id:string)=>selfhostRequest<{id:string}>("/api/v1/direct-chats",{method:"POST",body:JSON.stringify({user_id})});
export const selfhostDirectMessages=(id:string)=>selfhostRequest<any[]>("/api/v1/direct-chats/"+encodeURIComponent(id)+"/messages");
export const selfhostSendDirectMessage=(id:string,body:string)=>selfhostRequest<{ok:boolean}>("/api/v1/direct-chats/"+encodeURIComponent(id)+"/messages",{method:"POST",body:JSON.stringify({body})});
export const selfhostMarkDirectChatRead=(id:string)=>selfhostRequest<{ok:boolean}>("/api/v1/direct-chats/"+encodeURIComponent(id)+"/read",{method:"POST",body:"{}"});
export const selfhostDirectReadState=(id:string)=>selfhostRequest<{other_last_read_at:string|null}>("/api/v1/direct-chats/"+encodeURIComponent(id)+"/read-state");
export const selfhostEditDirectMessage=(id:string,body:string)=>selfhostRequest<{ok:boolean}>("/api/v1/direct-messages/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({body})});
export const selfhostDeleteDirectMessage=(id:string)=>selfhostRequest<{ok:boolean}>("/api/v1/direct-messages/"+encodeURIComponent(id),{method:"DELETE"});
export const selfhostSaveBoardOrganization=(board_id:string,subject:string,group_name:string)=>selfhostRequest<{ok:boolean}>("/api/v1/organization/board",{method:"PUT",body:JSON.stringify({board_id,subject,group_name})});
export const selfhostSaveCategory=(kind:"subject"|"group",name:string)=>selfhostRequest<{ok:boolean}>("/api/v1/organization/category",{method:"POST",body:JSON.stringify({kind,name})});
export const selfhostReadNotification=(id:string)=>selfhostRequest<{ok:boolean}>("/api/v1/notifications/"+encodeURIComponent(id)+"/read",{method:"POST",body:"{}"});
export const selfhostReadAllNotifications=()=>selfhostRequest<{ok:boolean}>("/api/v1/notifications/read-all",{method:"POST",body:"{}"});
export const selfhostNotificationSettings=()=>selfhostRequest<any>("/api/v1/notification-settings");
export const selfhostSaveNotificationSettings=(value:Record<string,boolean>)=>selfhostRequest<{ok:boolean}>("/api/v1/notification-settings",{method:"PUT",body:JSON.stringify(value)});
export const selfhostMaterials=()=>selfhostRequest<any[]>("/api/v1/materials");
export const selfhostMaterialMeta=(id:string,title:string,folder:string)=>selfhostRequest<any>("/api/v1/materials/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({title,folder})});
export const selfhostMaterialFavorite=(id:string,favorite:boolean)=>selfhostRequest<any>("/api/v1/materials/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({favorite})});
export const selfhostMaterialUsed=(id:string)=>selfhostRequest<{ok:boolean}>("/api/v1/materials/"+encodeURIComponent(id)+"/used",{method:"POST",body:"{}"});
export async function selfhostMaterialFile(id:string,file?:File,title?:string,folder?:string):Promise<any>{
  const path="/api/v1/materials/"+encodeURIComponent(id)+(file?"":"/file");
  let session=await selfhostSession(); if(!session)throw new SelfhostHttpError(401,"Сессия завершена. Войдите снова.");
  const init:RequestInit=file?{method:"POST",headers:{"Content-Type":file.type||"application/octet-stream","X-File-Name":encodeURIComponent(file.name),"X-Material-Title":encodeURIComponent(title||file.name),"X-Material-Folder":encodeURIComponent(folder||"")},body:file}:{};
  let response=await rawRequest(path,init,session.access_token,120000,true);
  if(!response.ok)throw await responseError(response); return file?response.json():response.blob();
}
export const selfhostDeleteMaterial=(id:string)=>selfhostRequest<void>("/api/v1/materials/"+encodeURIComponent(id),{method:"DELETE"});
export const selfhostCreateBoard=(title:string,isPilot=false)=>selfhostRequest<SelfhostBoard>("/api/v1/boards",{
  method:"POST",body:JSON.stringify({title,is_pilot:isPilot}),
});

function assetEndpoint(boardId:string,assetId:string):string{
  if(!/^[0-9a-f-]{36}$/i.test(boardId)||!/^[A-Za-z0-9_-]{1,160}$/.test(assetId))
    throw new Error("Некорректный идентификатор вложения.");
  return "/api/v1/boards/"+encodeURIComponent(boardId)+"/assets/"+encodeURIComponent(assetId);
}
async function selfhostAssetRequest(path:string,init:RequestInit,timeoutMs=TIMEOUT_MS):Promise<Response>{
  let session=await selfhostSession();
  if(!session)throw new SelfhostHttpError(401,"Сессия завершена. Войдите в Lektrus заново.");
  let response=await rawRequest(path,init,session.access_token,timeoutMs,true);
  if(response.status===401){
    session=await refreshAfterUnauthorized(session);
    if(!session)throw new SelfhostHttpError(401,"Сессия завершена. Войдите снова.");
    response=await rawRequest(path,init,session.access_token,timeoutMs,true);
  }
  return response;
}
export async function selfhostAssetExists(boardId:string,assetId:string):Promise<boolean>{
  const response=await selfhostAssetRequest(assetEndpoint(boardId,assetId),{method:"HEAD"});
  if(response.status===404)return false;
  if(!response.ok)throw await responseError(response);
  return true;
}
export async function selfhostUploadAsset(boardId:string,assetId:string,blob:Blob,allowExisting=true):Promise<void>{
  const response=await selfhostAssetRequest(assetEndpoint(boardId,assetId),{
    method:"POST",headers:{"Content-Type":blob.type||"application/octet-stream"},body:blob,
  },120000);
  if(allowExisting&&response.status===409&&await selfhostAssetExists(boardId,assetId))return;
  if(!response.ok)throw await responseError(response);
}
export async function selfhostDownloadAsset(boardId:string,assetId:string):Promise<Blob|null>{
  const response=await selfhostAssetRequest(assetEndpoint(boardId,assetId),{method:"GET"},120000);
  if(response.status===404)return null;
  if(!response.ok)throw await responseError(response);
  return response.blob();
}
type JsonObject=Record<string,unknown>;
type PointEdit={id:string;stroke_id?:string;count:number;keep:number;points:JsonObject[];geometry?:JsonObject};
type DocumentDelta={set?:JsonObject;remove?:string[];items?:{upsert?:JsonObject[];remove?:string[];order?:string[];point_edits?:PointEdit[]}};
type DeltaResponse=SelfhostDocument&{base_version?:number;patches?:DocumentDelta[];ink_point_deltas?:boolean};
type RevisionPatch={base_version:number;delta:DocumentDelta;updated_at:string;updated_by:string;committed_at_ms?:number;ink_cursor?:SelfhostCommittedCursor};
const MAX_DELTA_BYTES=1024*1024;
// The raw acknowledged document, not the normalized editor snapshot. Keep only
// the currently used board to avoid retaining every board opened in a session.
let documentBase:{userId:string;boardId:string;version:number;document:JsonObject}|null=null;
let deltaSupported=true;
let pointDeltasSupported=false;
const documentPath=(boardId:string)=>"/api/v1/boards/"+encodeURIComponent(boardId)+"/document";
const jsonObject=(value:unknown):value is JsonObject=>!!value&&typeof value==="object"&&!Array.isArray(value);
function equalJson(a:unknown,b:unknown):boolean{
  if(a===b)return true;
  if(Array.isArray(a))return Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>equalJson(v,b[i]));
  if(!jsonObject(a)||!jsonObject(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&equalJson(a[key],b[key]));
}
function itemMap(items:unknown):Map<string,JsonObject>|null{
  if(!Array.isArray(items))return null;
  const result=new Map<string,JsonObject>();
  for(const item of items){
    if(!jsonObject(item)||typeof item.id!=="string"||!item.id||result.has(item.id))return null;
    result.set(item.id,item);
  }
  return result;
}
// Compare plain editor values against an already JSON-normalized snapshot.
// Undefined properties are omitted by JSON.stringify. Exotic objects/toJSON
// are never reused: those values take the normal serialization path.
function plainWireObject(value:object):boolean{
  const prototype=Object.getPrototypeOf(value);
  return (prototype===null||Object.getPrototypeOf(prototype)===null)&&Object.prototype.toString.call(value)==="[object Object]";
}
function equalWireJson(raw:unknown,saved:unknown):boolean{
  // saved is the detached, JSON-normalized ACK snapshot. The student
  // projection intentionally reuses its unchanged wire objects; walking
  // their geometry again on every checkpoint cannot reveal any difference.
  if(raw===saved)return true;
  if(raw===null||typeof raw!=="object")return raw===saved||
    (typeof raw==="number"&&!Number.isFinite(raw)&&saved===null);
  if("toJSON" in raw)return false;
  if(Array.isArray(raw)){
    if(!Array.isArray(saved)||raw.length!==saved.length)return false;
    for(let index=0;index<raw.length;index++)if(!equalWireJson(raw[index]??null,saved[index]))return false;
    return true;
  }
  if(!jsonObject(saved)||!plainWireObject(raw))return false;
  const record=raw as JsonObject;
  let count=0;
  for(const key of Object.keys(record)){
    const value=record[key];
    if(typeof value==="function"&&"toJSON" in value)return false;
    if(value===undefined||typeof value==="function"||typeof value==="symbol")continue;
    if(!Object.hasOwn(saved,key)||!equalWireJson(value,saved[key]))return false;
    count++;
  }
  return count===Object.keys(saved).length;
}
function normalizedField(key:string,value:unknown):unknown{
  const parsed=JSON.parse(JSON.stringify({[key]:value}));
  return Object.hasOwn(parsed,key)?parsed[key]:undefined;
}
// The editor's validator supplies defaults and drops obsolete fields. Never
// interpret those normalizations as user edits to someone else's object.
// Keep the exact stored fields and overlay only fields changed since the
// locally acknowledged canonical model. Legacy packed ink is expanded once.
export function projectStudentDocument(raw:JsonObject,baseline:JsonObject,next:JsonObject):JsonObject|null{
  if(raw.version!==1||baseline.version!==1||next.version!==1)return null;
  if(!Array.isArray(raw.items))return null;
  let original=raw.items;
  if(Array.isArray(raw.ink)&&raw.ink.length){
    original=[...original];
    let offset=0;
    for(const entry of raw.ink){
      if(!jsonObject(entry)||!Number.isInteger(entry.after)||!jsonObject(entry.stroke))return null;
      original.splice(Number(entry.after)+offset++,0,entry.stroke);
    }
  }
  const stored=itemMap(original),before=itemMap(baseline.items),after=itemMap(next.items);
  if(!stored||!before||!after||stored.size!==before.size||[...before.keys()].some(id=>!stored.has(id)))return null;
  const output:JsonObject={...raw,items:[...after].map(([id,item])=>{
    const old=before.get(id),wire=stored.get(id);
    if(!old||!wire)return item;
    // The local validator and immutable editor share unchanged item refs.
    // Preserve the wire object instead of walking every field/point on every
    // student checkpoint. Never normalize or rewrite a peer\'s unchanged item.
    if(old===item)return wire;
    let edited=wire;
    for(const key of new Set([...Object.keys(old),...Object.keys(item)])){
      if(equalJson(old[key],item[key]))continue;
      const value=normalizedField(key,item[key]);
      if(edited===wire)edited={...wire};
      if(value===undefined)delete edited[key];else edited[key]=value;
    }
    return edited;
  })};
  // Preserve the empty legacy array; removing it is an unrelated metadata
  // edit that disables the restricted small-ink fast path.
  if(Array.isArray(raw.ink)&&raw.ink.length)delete output.ink;
  // Title, subject, background and unknown metadata remain server-owned.
  if(next.view!==undefined)output.view=next.view;
  if(next.preview!==undefined)output.preview=next.preview;
  return output;
}
// parseDocument supplies these exact sticky text defaults after receiving a
// revision. Omitted and explicit default are visually/semantically identical;
// preserve the ACKed wire representation during owner ink writes, so merely
// reconciling a peer stroke cannot turn every historical sticky into an edit.
// This is not a role projection: actual edits and document metadata stay
// intact. Never coerce null, numbers, invalid styles or unrelated fields.
const stickyTextDefaults:JsonObject={textAlign:"left",fontWeight:"normal",fontStyle:"normal",
  textDecoration:"none",textList:"none",lineHeight:1.45};
function preserveStickyWireDefaults(base:JsonObject,raw:JsonObject):JsonObject{
  if(!Array.isArray(raw.items)||"toJSON" in raw||"toJSON" in raw.items||!plainWireObject(raw))return raw;
  // Ordinary ink-heavy boards do not allocate another item map or array.
  let stored:Map<string,JsonObject>|undefined,items:unknown[]|undefined;
  for(let index=0;index<raw.items.length;index++){
    const item=raw.items[index];
    if(!jsonObject(item)||item.kind!=="sticky"||typeof item.id!=="string"||"toJSON" in item||!plainWireObject(item))continue;
    if(!stored){
      const indexed=itemMap(base.items);if(!indexed)return raw;
      stored=indexed;
    }
    const old=stored.get(item.id);
    if(!old||old.kind!=="sticky")continue;
    let next=item;
    for(const [key,value] of Object.entries(stickyTextDefaults)){
      if(!Object.hasOwn(old,key)&&item[key]===value){
        if(next===item)next={...item};
        delete next[key];
      }else if(old[key]===value&&item[key]===undefined){
        if(next===item)next={...item};
        next[key]=old[key];
      }
    }
    if(next!==item){(items??=raw.items.slice())[index]=next;}
  }
  return items?{...raw,items}:raw;
}
// For small edits on large native boards, reuse detached ACKed objects and
// serialize only changed values. The conservative lower bound on full JSON
// size guarantees that the PATCH is smaller without building the full body.
export function prepareSmallDocumentDelta(base:JsonObject,raw:JsonObject,expectedVersion:number,inkGesture?:string):{next:JsonObject;body:string}|null{
  if(raw.version!==1||base.version!==1||raw.pilot_schema!=null||base.pilot_schema!=null||
     "toJSON" in raw||!Array.isArray(raw.items)||"toJSON" in raw.items||(!inkGesture&&raw.items.length<100)||
     !plainWireObject(raw))return null;
  const previous=itemMap(base.items);
  if(!previous)return null;
  const entries:[string,unknown][]=[];
  try{
    for(const key of Object.keys(raw)){
      if(key==="items")continue;
      const value=raw[key];
      const normalized=Object.hasOwn(base,key)&&equalWireJson(value,base[key])?base[key]:normalizedField(key,value);
      if(normalized!==undefined)entries.push([key,normalized]);
    }
    const items:JsonObject[]=[];
    let changedItems=0;
    const changedLimit=Math.max(8,Math.ceil(raw.items.length*.05));
    for(let index=0;index<raw.items.length;index++){
      const item=raw.items[index];
      if(!jsonObject(item)||typeof item.id!=="string")return null;
      const saved=previous.get(item.id);
      const unchanged=!!saved&&equalWireJson(item,saved);
      // A bulk edit should immediately use the established full serializer
      // instead of doing an extra complete object-by-object normalization.
      if(!unchanged&&++changedItems>changedLimit)return null;
      const normalized=unchanged?saved:normalizedField(String(index),item);
      if(!jsonObject(normalized)||typeof normalized.id!=="string"||!normalized.id)return null;
      items.push(normalized);
    }
    const next=Object.fromEntries([...entries,["items",items]]);
    const fullDelta=diffSelfhostDocument(base,next);
    if(!fullDelta)return null;
    const delta=inkGesture?compactInkPointDelta(base,fullDelta,inkGesture):fullDelta;
    const body=JSON.stringify({expected_version:expectedVersion,delta});
    const bytes=new TextEncoder().encode(body).byteLength;
    // A JSON item with a nonempty id is at least 10 ASCII bytes; the actual
    // full request is larger still (metadata, commas, wrapper, etc.).
    return bytes<MAX_DELTA_BYTES&&(inkGesture||bytes<items.length*10)?{next,body}:null;
  }catch{return null}
}
const reservedField=(key:string)=>["items","version","pilot_schema","__proto__","constructor","prototype"].includes(key);
export function diffSelfhostDocument(base:JsonObject,next:JsonObject):DocumentDelta|null{
  if(base.version!==1||next.version!==1||base.pilot_schema!=null||next.pilot_schema!=null)return null;
  const before=itemMap(base.items),after=itemMap(next.items);
  if(!before||!after)return null;
  const changed=Object.entries(next).filter(([key,value])=>key!=="items"&&(!Object.hasOwn(base,key)||!equalJson(base[key],value)));
  const removed=Object.keys(base).filter(key=>key!=="items"&&!Object.hasOwn(next,key));
  if(changed.some(([key])=>reservedField(key))||removed.some(reservedField))return null;
  const upsert=[...after].filter(([id,item])=>!equalJson(before.get(id),item)).map(([,item])=>item);
  const remove=[...before.keys()].filter(id=>!after.has(id));
  const implicitOrder=[...before.keys()].filter(id=>after.has(id)).concat([...after.keys()].filter(id=>!before.has(id)));
  const order=[...after.keys()];
  const reorder=!equalJson(implicitOrder,order);
  return {
    ...(changed.length?{set:Object.fromEntries(changed)}:{}),
    ...(removed.length?{remove:removed}:{}),
    ...(upsert.length||remove.length||reorder?{items:{...(upsert.length?{upsert}:{}),...(remove.length?{remove}:{}),...(reorder?{order}:{})}}:{}),
  };
}
const geometryKeys=["x","y","width","height"] as const;
const inkKind=(item:JsonObject)=>item.kind==="pen"||item.kind==="marker";
const validPoint=(p:unknown):p is JsonObject=>jsonObject(p)&&Object.keys(p).length===2&&
  typeof p.x==="number"&&Number.isFinite(p.x)&&typeof p.y==="number"&&Number.isFinite(p.y);
const cents=(n:unknown):number=>{
  if(typeof n!=="number"||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>0.00001)
    throw new Error("Invalid ink coordinate");
  return Math.round(n*100);
};
function translatedPoints(points:JsonObject[],old:JsonObject,geometry:JsonObject):JsonObject[]{
  const dx=cents(old.x)-cents(geometry.x),dy=cents(old.y)-cents(geometry.y);
  if(!dx&&!dy)return points;
  return points.map(p=>shiftInkPoint(p,dx,dy));
}
function shiftInkPoint(p:JsonObject,dx:number,dy:number):JsonObject{
  const x=cents(p.x)+dx,y=cents(p.y)+dy;
  if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y))throw new Error("Invalid ink shift");
  return {x:x/100,y:y/100};
}
const without=(item:JsonObject,keys:string[])=>Object.fromEntries(Object.entries(item).filter(([k])=>!keys.includes(k)));
function applyPointEdit(old:JsonObject,edit:PointEdit):JsonObject{
  if(!jsonObject(edit)||Object.keys(edit).some(k=>!["id","stroke_id","count","keep","points","geometry"].includes(k))||
     old.id!==edit.id||!Number.isSafeInteger(edit.count)||!Number.isSafeInteger(edit.keep)||edit.keep<1||
     edit.keep>edit.count||!Array.isArray(edit.points)||!edit.points.every(validPoint))throw new Error("Invalid point edit");
  let stroke=old,attached:Map<string,JsonObject>|null=null;
  if(edit.stroke_id!==undefined){
    if(typeof edit.stroke_id!=="string"||old.kind!=="sticky"||edit.geometry!==undefined)throw new Error("Invalid sticker edit");
    attached=itemMap(old.stickerInk);
    const found=attached?.get(edit.stroke_id);
    if(!found)throw new Error("Missing sticker ink");
    stroke=found;
  }else{
    const g=edit.geometry;
    if(!jsonObject(g)||Object.keys(g).length!==4||geometryKeys.some(k=>typeof g[k]!=="number"||!Number.isFinite(g[k]))||
      Number(g.width)<=0||Number(g.height)<=0)throw new Error("Invalid ink geometry");
  }
  if(!inkKind(stroke)||!Array.isArray(stroke.points)||stroke.points.length!==edit.count||!stroke.points.every(validPoint))
    throw new Error("Missing or changed ink base");
  const prefix=stroke.points.slice(0,edit.keep);
  const points=[...(edit.geometry?translatedPoints(prefix,stroke,edit.geometry):prefix),...edit.points];
  const updated={...stroke,...edit.geometry,points};
  if(attached){attached.set(edit.stroke_id!,updated);return {...old,stickerInk:[...attached.values()]}}
  return updated;
}
/** Lossless suffix encoding of an acknowledged permanent stroke. The existing
 * simplifier may revise its tail and the local bounding box may move left/up. */
export function compactInkPointDelta(base:JsonObject,delta:DocumentDelta,gesture:string):DocumentDelta{
  const changes=delta.items;
  if(!changes||changes.upsert?.length!==1||changes.remove?.length||changes.order||gesture.startsWith("erase:"))return delta;
  const next=changes.upsert[0],old=itemMap(base.items)?.get(String(next.id));
  if(!old)return delta;
  let a=old,b=next,geometry:JsonObject|undefined,strokeId:string|undefined;
  try{
    if(next.kind==="sticky"){
      if(!equalJson(without(old,["stickerInk"]),without(next,["stickerInk"])))return delta;
      const before=itemMap(old.stickerInk),after=itemMap(next.stickerInk);
      if(!before||!after||!equalJson([...before.keys()],[...after.keys()])||
        [...before].some(([id,value])=>id!==gesture&&!equalJson(value,after.get(id))))return delta;
      const prev=before.get(gesture),updated=after.get(gesture);
      if(!prev||!updated||!equalJson(without(prev,["points"]),without(updated,["points"])))return delta;
      a=prev;b=updated;strokeId=gesture;
    }else{
      if(next.id!==gesture||!equalJson(without(old,[...geometryKeys,"points"]),without(next,[...geometryKeys,"points"])))return delta;
      geometry=Object.fromEntries(geometryKeys.map(k=>[k,next[k]]));
    }
    if(!inkKind(a)||!inkKind(b)||!Array.isArray(a.points)||!Array.isArray(b.points)||
      !a.points.every(validPoint)||!b.points.every(validPoint))return delta;
    const dx=geometry?cents(a.x)-cents(geometry.x):0,dy=geometry?cents(a.y)-cents(geometry.y):0;
    let keep=0;
    while(keep<a.points.length&&keep<b.points.length){
      const prior=dx||dy?shiftInkPoint(a.points[keep],dx,dy):a.points[keep];
      if(prior.x!==b.points[keep].x||prior.y!==b.points[keep].y)break;
      keep++;
    }
    if(!keep)return delta;
    const edit:PointEdit={id:String(next.id),...(strokeId?{stroke_id:strokeId}:{}),count:a.points.length,keep,
      points:b.points.slice(keep),...(geometry?{geometry}:{})};
    if(geometry&&(!geometryKeys.every(k=>typeof geometry![k]==="number"&&Number.isFinite(geometry![k]))||
      Number(geometry.width)<=0||Number(geometry.height)<=0))return delta;
    const compact:DocumentDelta={...delta,items:{point_edits:[edit]}};
    // Each retained point costs at least 13 characters in a complete upsert.
    // Long strokes therefore do not need a second full JSON serialization.
    const overhead=JSON.stringify({point_edits:[{...edit,points:[]}]}).length;
    return keep*13>overhead||JSON.stringify(compact.items).length<JSON.stringify(delta.items).length?compact:delta;
  }catch{return delta}
}
export function applySelfhostDocumentDelta(base:JsonObject,delta:DocumentDelta):JsonObject{
  if(!jsonObject(delta)||Object.keys(delta).some(key=>!["set","remove","items"].includes(key)))throw new Error("Invalid delta");
  const fields=delta.set??{},removed=delta.remove??[];
  if(!jsonObject(fields)||!Array.isArray(removed)||Object.keys(fields).some(reservedField)||removed.some(key=>typeof key!=="string"||reservedField(key)||Object.hasOwn(fields,key)))throw new Error("Invalid delta fields");
  const result={...base,...fields};
  for(const key of removed)delete result[key];
  if(delta.items!==undefined){
    const changes=delta.items;
    if(!jsonObject(changes)||Object.keys(changes).some(key=>!["upsert","remove","order","point_edits"].includes(key)))throw new Error("Invalid item delta");
    const map=itemMap(base.items),upserts=itemMap(changes.upsert??[]),deletes=changes.remove??[];
    if(!map||!upserts||!Array.isArray(deletes))throw new Error("Invalid items");
    for(const id of deletes){if(typeof id!=="string"||upserts.has(id)||!map.delete(id))throw new Error("Invalid item removal")}
    if(changes.point_edits!==undefined){
      if(!Array.isArray(changes.point_edits)||changes.point_edits.length!==1||upserts.size||deletes.length||changes.order)
        throw new Error("Ambiguous point edit");
      const edit=changes.point_edits[0],old=map.get(edit?.id);
      if(!old)throw new Error("Missing ink item");
      map.set(edit.id,applyPointEdit(old,edit));
    }
    for(const [id,item] of upserts)map.set(id,item);
    const order=changes.order??[...map.keys()];
    if(!Array.isArray(order)||order.length!==map.size||new Set(order).size!==map.size||order.some(id=>!map.has(id)))throw new Error("Invalid item order");
    result.items=order.map(id=>map.get(id));
  }
  return result;
}
function rememberDocument(boardId:string,userId:string|undefined,version:number,document:JsonObject|null){
  if(!userId||loadSession()?.user.id!==userId||!document||!Number.isSafeInteger(version))return;
  if(documentBase?.boardId===boardId&&documentBase.userId===userId&&documentBase.version>version)return;
  documentBase={boardId,userId,version,document};
}
function validBoardEntrySummary(board:unknown,boardId:string):board is SelfhostBoard{
  return jsonObject(board)&&board.id===boardId&&typeof board.title==="string"&&
    typeof board.owner_id==="string"&&typeof board.created_at==="string"&&typeof board.updated_at==="string"&&
    (board.role==="owner"||board.role==="editor"||board.role==="viewer")&&
    (board.participant_role===undefined||board.participant_role==="owner"||board.participant_role==="co_teacher"||
      board.participant_role==="student"||board.participant_role==="observer")&&
    (board.plan_read_only===undefined||typeof board.plan_read_only==="boolean");
}
function requireLegacyEntry(row:DeltaResponse){
  // Old API deployments ignore entry_protocol. A recognized response from a
  // new server must explicitly match the legacy revision before cache/rebase.
  if(!Object.hasOwn(row,"writer_admission"))return;
  const a=row.writer_admission;
  if(!jsonObject(a)||a.state!=="legacy"||a.epoch!==0||a.version!==row.version)
    throw new SelfhostHttpError(409,"Режим синхронизации доски изменился. Обычный редактор недоступен.","ink_writer_admission_required");
}
export async function selfhostReadDocument(boardId:string,signal?:AbortSignal,incremental=true,includeBoard=false,entryAdmission=includeBoard):Promise<SelfhostDocument>{
  const userId=loadSession()?.user.id;
  const base=incremental&&documentBase?.boardId===boardId&&documentBase.userId===userId?documentBase:null;
  const path=documentPath(boardId);
  const query="?ink_point_deltas=true"+(includeBoard?"&include_board=true":"")+(entryAdmission?"&entry_protocol=true":"");
  let row=await selfhostRequest<DeltaResponse>(path+query+(base?"&since_version="+base.version:""),{signal});
  if(!jsonObject(row))throw new Error("Invalid board response");
  requireLegacyEntry(row);
  if(row.patches!==undefined){
    try{
      if(!base||row.board_id!==boardId||row.base_version!==base.version||!Number.isSafeInteger(row.version)||!Array.isArray(row.patches)||row.patches.length!==row.version-base.version||row.patches.length>8)throw new Error("Invalid delta chain");
      row={...row,document:row.patches.reduce(applySelfhostDocumentDelta,base.document)};
    }catch{
      // A missing/malformed chain must never replace an acknowledged snapshot.
      row=await selfhostRequest<DeltaResponse>(path+query,{signal});
    }
  }
  // Do not poison the delta cache with an unrelated board, an invalid
  // revision, a malformed full snapshot or a response from a previous login.
  if(!jsonObject(row)||row.board_id!==boardId||!Number.isSafeInteger(row.version)||row.version<0||
     !(jsonObject(row.document)||row.version===0&&row.document===null)||
     (userId!==undefined&&loadSession()?.user.id!==userId)||signal?.aborted)
    throw new Error("Invalid board snapshot");
  requireLegacyEntry(row);
  if(includeBoard&&row.board!==undefined&&!validBoardEntrySummary(row.board,boardId))
    throw new Error("Invalid board entry");
  pointDeltasSupported=row.ink_point_deltas===true;
  rememberDocument(boardId,userId,row.version,row.document);
  return row;
}
// The socket watchdog and the writer's conflict recovery often ask for the
// same revision simultaneously. One authenticated read is sufficient; never
// share a full resync, admission request, old account or too-old response.
const reconcileDocumentReads=new Map<string,Promise<SelfhostDocument>>();
export async function selfhostReadReconcileDocument(boardId:string,minimumVersion:number,signal?:AbortSignal):Promise<SelfhostDocument>{
  const actor=loadSession()?.user.id;
  const key=JSON.stringify([actor,boardId]);
  const check=()=>{
    if(signal?.aborted||loadSession()?.user.id!==actor)throw new Error("Board revision read cancelled");
  };
  check();
  const prior=reconcileDocumentReads.get(key);
  if(prior){
    let row:SelfhostDocument|undefined;
    try{row=await prior}catch{/* A failed shared read must not poison recovery. */}
    check();
    if(row&&row.version>=minimumVersion&&row.document)return row;
  }
  // Another waiter may have started a newer read while this waiter resumed.
  const newer=reconcileDocumentReads.get(key);
  if(newer&&newer!==prior){
    let row:SelfhostDocument|undefined;
    try{row=await newer}catch{/* Retry a failed read without sharing its rejection. */}
    check();
    if(row&&row.version>=minimumVersion&&row.document)return row;
  }
  const pending=selfhostReadDocument(boardId);
  reconcileDocumentReads.set(key,pending);
  try{
    const row=await pending;
    check();
    return row;
  }finally{if(reconcileDocumentReads.get(key)===pending)reconcileDocumentReads.delete(key);}
}
/** New servers authorize and return the entry summary with the document.
 * A pre-upgrade server ignores the query flag; retain a safe metadata GET
 * only when that field is absent, never when a response is malformed. */
export async function selfhostReadBoardEntry(boardId:string,signal?:AbortSignal):Promise<{board:SelfhostBoard;document:SelfhostDocument}>{
  const actor=loadSession()?.user.id;
  const document=await selfhostReadDocument(boardId,signal,true,true);
  if(loadSession()?.user.id!==actor||signal?.aborted)throw new Error("Invalid board entry");
  const board=document.board===undefined?
    await selfhostRequest<SelfhostBoard>("/api/v1/boards/"+encodeURIComponent(boardId),{signal}):document.board;
  if(!validBoardEntrySummary(board,boardId)||loadSession()?.user.id!==actor||signal?.aborted)
    throw new Error("Invalid board entry");
  return {board,document};
}
export const selfhostReadDocumentVersion=(boardId:string,signal?:AbortSignal)=>selfhostRequest<{version:number}>(
  "/api/v1/boards/"+encodeURIComponent(boardId)+"/document?version_only=true",{signal}
);
/** A bounded window of version-chained permanent writes. Each successor is
 * accepted only after its exact predecessor committed on this same socket.
 * No speculative geometry is published to peers and a failed chain is never
 * replayed. ACK callbacks advance the editor's merge base one version at a time.
 */
export type SelfhostInkPipeline={
  offer:(document:JsonObject,cursor:InkCommitCursor|undefined,onAck:(version:number)=>void)=>boolean;
  done:Promise<{version:number}>;
};
function inkPipelineDelta(base:JsonObject,next:JsonObject,delta:DocumentDelta,gesture:string):boolean{
  if(Object.keys(delta.set??{}).some(key=>key!=="view"&&key!=="preview")||delta.remove?.length||!delta.items)return false;
  const before=itemMap(base.items),after=itemMap(next.items);
  if(!before||!after)return false;
  const erase=gesture.startsWith("erase:");
  const changes=delta.items;
  if(changes.point_edits?.length){
    const edit=changes.point_edits[0];
    return !erase&&changes.point_edits.length===1&&(edit.stroke_id??edit.id)===gesture;
  }
  if(!changes.upsert?.length&&!changes.remove?.length)return false;
  for(const id of changes.remove??[]){
    const old=before.get(id);
    if(!erase||!old||!inkKind(old))return false;
  }
  for(const item of changes.upsert??[]){
    if(inkKind(item)){
      if(!erase&&item.id!==gesture)return false;
      continue;
    }
    const old=before.get(String(item.id));
    if(item.kind!=="sticky"||!old||old.kind!=="sticky"||
      !equalJson(without(old,["stickerInk"]),without(item,["stickerInk"])))return false;
    if(!erase){
      const a=itemMap(old.stickerInk??[]),b=itemMap(item.stickerInk??[]);
      if(!a||!b||!b.has(gesture)||!equalJson([...a].filter(([id])=>id!==gesture),[...b].filter(([id])=>id!==gesture)))return false;
    }
  }
  if(changes.order&&!equalJson([...before.values()].filter(item=>!inkKind(item)).map(item=>item.id),
      [...after.values()].filter(item=>!inkKind(item)).map(item=>item.id)))return false;
  return true;
}
export function selfhostStartInkPipeline(boardId:string,expectedVersion:number,document:JsonObject,inkGesture:string,
  cursor:InkCommitCursor|undefined,onAck:(version:number)=>void,studentBase?:JsonObject,
  onRebased?:(accepted:JsonObject,version:number,coveredRoots?:readonly string[])=>void,canSend?:()=>boolean):SelfhostInkPipeline|null{
  if(canSend&&!canSend())return null;
  const userId=loadSession()?.user.id;
  const base=documentBase;
  const socket=selfhostBoardSockets.get(boardId);
  if(!userId||!base||base.userId!==userId||base.boardId!==boardId||base.version!==expectedVersion||
      expectedVersion<1||!deltaSupported||!pointDeltasSupported||!socket?.canPipelineInk()||
      socket.latestForeignRevision()>expectedVersion)return null;
  let planned=base.document,version=expectedVersion,committed=expectedVersion;
  let canonical=studentBase;
  let pending=0,previousId:string|undefined,failed:Error|undefined,closed=false;
  let resolveDone!:(value:{version:number})=>void,rejectDone!:(error:Error)=>void;
  const done=new Promise<{version:number}>((resolve,reject)=>{resolveDone=resolve;rejectDone=reject});
  const settle=()=>{
    if(pending||closed)return;
    closed=true;
    if(failed)rejectDone(failed);else resolveDone({version:committed});
  };
  const offer:SelfhostInkPipeline["offer"]=(raw,position,ack)=>{
    if(closed||failed||canSend&&!canSend()||pending>=socket.inkPipelineLimit()||socket.latestForeignRevision()>committed)return false;
    const wire=canonical?projectStudentDocument(planned,canonical,raw):preserveStickyWireDefaults(planned,raw);
    if(!wire)return false;
    const prepared=prepareSmallDocumentDelta(planned,wire,version,inkGesture);
    if(!prepared)return false;
    const request=JSON.parse(prepared.body) as {expected_version:number;delta:DocumentDelta};
    if(!inkPipelineDelta(planned,prepared.next,request.delta,inkGesture))return false;
    const target=version+1,started=journalClock();
    const sent=socket.commitInk({...request,ink_gesture:inkGesture,
      ...(previousId?{after_request_id:previousId}:{}),...(position?{cursor:position}:{})});
    if(!sent)return false;
    previousId=sent.requestId;planned=prepared.next;version=target;pending++;
    if(canonical)canonical=raw;
    void sent.then(result=>{
      if(result.version!==target||failed)throw failed??new SelfhostHttpError(409,"Нарушена последовательность версий штриха.");
      committed=result.version;
      rememberDocument(boardId,userId,committed,prepared.next);
      journalRevisionAck(boardId,committed,started,userId,true);
      pending--;
      try{ack(committed)}catch(error){failed=error instanceof Error?error:new Error(String(error))}
      settle();
    },error=>{
      // Every successful remapped checkpoint advances the local merge base,
      // including successors arriving after the first remapped ACK. Do not
      // advance the authoritative document version until peer edits arrive.
      if(error instanceof SelfhostHttpError&&error.code==="ink_rebased"&&error.committedVersion!==undefined){
        onRebased?.(raw,error.committedVersion,error.coveredRoots);
        journalRevisionAck(boardId,error.committedVersion,started,userId,true);
      }
      failed??=error instanceof Error?error:new Error(String(error));
      pending--;settle();
    }).catch(error=>{
      failed??=error instanceof Error?error:new Error(String(error));
      pending--;settle();
    });
    return true;
  };
  if(!offer(document,cursor,onAck))return null;
  return {offer,done};
}

export async function selfhostSaveDocument(boardId:string,expectedVersion:number,document:JsonObject,inkGesture?:string,inkCursor?:InkCommitCursor,studentBase?:JsonObject,canSend?:()=>boolean,httpOnly=false){
  requireBoardWritePermit(canSend);
  const userId=loadSession()?.user.id,started=journalClock();
  // Any known foreign revision invalidates this CAS, not just ink. An
  // ordinary text/shape/worksheet edit must also rebase before transmitting.
  if((selfhostBoardSockets.get(boardId)?.latestForeignRevision()??-1)>expectedVersion)
    throw new SelfhostHttpError(409,"Версия доски изменилась.","peer_revision_pending");
  let base=documentBase?.boardId===boardId&&documentBase.userId===userId&&documentBase.version===expectedVersion?documentBase:null;
  if(studentBase&&expectedVersion>0&&!base){
    const row=await selfhostReadDocument(boardId,undefined,false);
    requireBoardWritePermit(canSend);
    if(row.version!==expectedVersion||!row.document)throw new SelfhostHttpError(409,"Версия доски изменилась.");
    base=documentBase;
  }
  if(studentBase&&base){
    const projected=projectStudentDocument(base.document,studentBase,document);
    if(!projected)throw new SelfhostHttpError(409,"Сверяем исходные объекты доски.");
    document=projected;
  }else if(inkGesture&&base){
    document=preserveStickyWireDefaults(base.document,document);
  }
  const prepared=base&&deltaSupported&&expectedVersion>0?prepareSmallDocumentDelta(base.document,document,expectedVersion,pointDeltasSupported?inkGesture:undefined):null;
  const fullBody=prepared?null:JSON.stringify({expected_version:expectedVersion,document});
  // The fast path owns a detached snapshot, too. Changed fields are normalized
  // before any network await; unchanged values come from the ACKed snapshot.
  const next=prepared?.next??JSON.parse(fullBody!).document as JsonObject;
  const path=documentPath(boardId)+"?version_only=true"+(inkGesture?"&ink_gesture="+encodeURIComponent(inkGesture):"");
  let result:{version:number;rebased?:boolean;covered_roots?:unknown}|undefined;
  let sentOverSocket=false;
  if(base&&deltaSupported&&expectedVersion>0){
    const fullDelta=prepared?null:diffSelfhostDocument(base.document,next);
    const delta=fullDelta&&inkGesture&&pointDeltasSupported?compactInkPointDelta(base.document,fullDelta,inkGesture):fullDelta;
    if(prepared||delta){
      const body=prepared?.body??JSON.stringify({expected_version:expectedVersion,delta});
      const bytes=new TextEncoder().encode(body).byteLength;
      if(prepared||(bytes<MAX_DELTA_BYTES&&(inkGesture||!!delta?.items||(fullBody&&(bytes<fullBody.length||bytes<new TextEncoder().encode(fullBody).byteLength))))){
        try{
          // Never replay an ambiguous websocket write as HTTP. A lost ACK
          // takes the normal version-conflict recovery path.
          requireBoardWritePermit(canSend);
          // An admin inspecting a foreign board keeps its viewer seat
          // on the realtime socket. Explicit admin-maintenance edits use
          // the already authorized HTTP CAS route, before sending anything.
          const ws=httpOnly?null:selfhostBoardSockets.get(boardId)?.commitInk({
            ...JSON.parse(body),...(inkGesture?{ink_gesture:inkGesture}:{}),...(inkCursor?{cursor:inkCursor}:{})
          });
          sentOverSocket=!!ws;
          result=ws?await ws:await selfhostRequest<{version:number;rebased?:boolean;covered_roots?:unknown}>(
            path+(inkGesture?"&disjoint_ink_rebase=true&covered_erase_ack=true":""),{method:"PATCH",body},TIMEOUT_MS,canSend);
        }
        catch(error){
          // Older servers still support the version-checked full PUT. Do not
          // retry permissions/conflicts/unknown outcomes as a second write.
          if(!(error instanceof SelfhostHttpError)||error.status!==405)throw error;
          deltaSupported=false;
        }
      }
    }
  }
  result??=await selfhostRequest<{version:number}>(path,{method:"PUT",body:fullBody??JSON.stringify({expected_version:expectedVersion,document:next})},TIMEOUT_MS,canSend);
  // HTTP fallback negotiates the same disjoint-ink proof as the socket.
  // A remapped ACK confirms local work, not the complete peer-inclusive
  // snapshot. Use the existing BoardApp reconciliation path, never cache
  // the locally predicted document as the remapped authoritative version.
  if(result?.rebased===true&&inkGesture&&Number.isSafeInteger(result.version)&&result.version>expectedVersion){
    journalRevisionAck(boardId,result.version,started,userId,true);
    throw new SelfhostHttpError(409,"Запись сохранена вместе с изменениями другого участника. Сверяем доску.","ink_rebased",result.version,readCoveredRoots(result.covered_roots));
  }
  // A successful write advances exactly one revision. Never associate a local
  // snapshot with an impossible ACK or replay a write whose outcome is unknown.
  if(!result||!Number.isSafeInteger(result.version)||result.version!==expectedVersion+1)
    throw new SelfhostHttpError(409,"Некорректное подтверждение сохранения. Сверяем версию доски.");
  rememberDocument(boardId,userId,result.version,next);
  journalRevisionAck(boardId,result.version,started,userId,!!inkGesture);
  if(inkCursor&&!sentOverSocket)selfhostBoardSockets.get(boardId)?.sendCursor(inkCursor);
  return result;
}
export type SelfhostObjectPreview={
  type:"object_preview";client_id:string;object_id:string;gesture_id:string;
  seq:number;object_revision:number;x:number;y:number;
};
export type SelfhostRemoteObjectPreview=SelfhostObjectPreview&{
  user_id:string;name:string;role:SelfhostBoardRole;sent_at:number;
};
export type SelfhostAttachmentRequestEvent=Extract<SelfhostLiveEvent,{type:"attachment_request"}>;
export type SelfhostAttachmentResultEvent=Extract<SelfhostLiveEvent,{type:"attachment_result"}>;
export const selfhostListAttachmentApprovals=(boardId:string,signal?:AbortSignal)=>
  selfhostRequest<{requests:SelfhostAttachmentRequestEvent[];results:SelfhostAttachmentResultEvent[]}>(
    "/api/v1/boards/"+encodeURIComponent(boardId)+"/attachment-requests",{signal});
export const selfhostRegisterNativeAttachment=(boardId:string,payload:Record<string,unknown>,signal?:AbortSignal)=>
  selfhostRequest<SelfhostAttachmentRequestEvent|SelfhostAttachmentResultEvent>(
    "/api/v1/boards/"+encodeURIComponent(boardId)+"/attachment-requests",
    {method:"POST",body:JSON.stringify(payload),signal});
export const selfhostDecideAttachment=(boardId:string,requestId:string,approved:boolean,position?:{x:number;y:number})=>
  selfhostRequest<{result:SelfhostAttachmentResultEvent;inserted_item?:Record<string,unknown>;version?:number}>(
    "/api/v1/boards/"+encodeURIComponent(boardId)+"/attachment-requests/"+encodeURIComponent(requestId)+"/decision",
    {method:"POST",body:JSON.stringify({approved,...position})});
export const selfhostAccess=(boardId:string)=>selfhostRequest<SelfhostAccess>(
  "/api/v1/boards/"+encodeURIComponent(boardId)+"/access"
);
export const selfhostInvite=(boardId:string,email:string,role:"editor"|"viewer",participant_role?:InvitedParticipantRole)=>
  selfhostRequest<{kind:"member"|"invite"}>(
    "/api/v1/boards/"+encodeURIComponent(boardId)+"/invitations",{
      method:"POST",body:JSON.stringify({email,role,participant_role}),
    });
export const selfhostClaimInvitations=(timeoutMs=TIMEOUT_MS)=>selfhostRequest<{claimed:number}>(
  "/api/v1/invitations/claim",{method:"POST"},timeoutMs
);

export async function selfhostMe():Promise<SelfhostUser>{
  const user=await selfhostRequest<SelfhostUser>("/api/v1/auth/me");
  const current=loadSession();
  if(current?.user.id===user.id)saveSession({...current,user});
  return user;
}
export const selfhostRequestTeacherAccess=(application:{
  phone:string;city:string;organization:string;focusArea:string;experience:string;motivation:string;
})=>selfhostRequest<SelfhostUser>("/api/v1/account/teacher-request",{
  method:"POST",body:JSON.stringify(application),
});
export const selfhostEnableTeacherRole=()=>selfhostRequest<SelfhostUser>("/api/v1/account/role/teacher",{method:"POST"});
export const selfhostSetStudentRole=()=>selfhostRequest<SelfhostUser>(
  "/api/v1/account/role/student",{method:"POST"}
);
export type SelfhostAdminUser={
  user_id:string;name:string;email:string;role:"teacher"|"student";
  teacher_status:"none"|"pending"|"approved"|"rejected";is_admin:boolean;
  subscription_plan:"free"|"pro";subscription_until:string|null;created_at:string;
};
export type SelfhostTeacherRequest={
  user_id:string;name:string;email:string;status:"pending"|"approved"|"rejected";
  requested_at:string|null;reviewed_at:string|null;
  application:{phone?:string;city?:string;organization?:string;focusArea?:string;experience?:string;motivation?:string}|null;
};
export type SelfhostAdminBoard={
  id:string;owner_id:string;title:string;owner_name:string;owner_email:string;
  member_count:number;created_at:string;updated_at:string;deleted_at:string|null;
  engine_marker?:"legacy"|"native"|"imported"|"frozen"|"unknown";
  migration_forward_paused?:boolean;
};
export type AdminMigrationPreflight={board_id:string;version:number|null;status:"candidate"|"blocked"|"prepared"|"confirmed"|"activated";reason:string;object_count?:number;asset_count?:number;sticker_count?:number;sticker_points?:number;source_digest?:string;prepared_at?:string;attachment_digest?:string|null;attachment_bytes?:number;clearance_id?:string;expires_at?:string;offline_verified?:false;activation_available?:boolean;persistent_available?:boolean;editable_objects?:boolean;epoch?:number};
// Server-side file audit and lossless replay can outlast ordinary API reads.
// A timeout does not imply a failed transaction. Never retry a write here.
const ADMIN_MIGRATION_TIMEOUT_MS=120_000;
export const selfhostAdminMigrationPreflight=(boardId:string)=>selfhostRequest<AdminMigrationPreflight>("/api/v1/admin/boards/"+encodeURIComponent(boardId)+"/migration-preflight",{},ADMIN_MIGRATION_TIMEOUT_MS);
export const selfhostAdminMigrationPrepare=(boardId:string,version:number,digest:string,attachmentDigest?:string|null)=>selfhostRequest<AdminMigrationPreflight>("/api/v1/admin/boards/"+encodeURIComponent(boardId)+"/migration-prepare",{method:"POST",body:JSON.stringify({expected_version:version,expected_digest:digest,expected_attachment_digest:attachmentDigest})},ADMIN_MIGRATION_TIMEOUT_MS);
export const selfhostAdminMigrationConfirm=(boardId:string,version:number,digest:string,attachmentDigest?:string|null)=>selfhostRequest<AdminMigrationPreflight>("/api/v1/admin/boards/"+encodeURIComponent(boardId)+"/migration-confirm",{method:"POST",body:JSON.stringify({expected_version:version,expected_digest:digest,expected_attachment_digest:attachmentDigest,pending_policy:"checked_devices_retain_offline_never_replay_v1"})},ADMIN_MIGRATION_TIMEOUT_MS);
export const selfhostAdminMigrationActivate=(boardId:string,version:number,digest:string,clearanceId:string,attachmentDigest?:string|null)=>selfhostRequest<AdminMigrationPreflight>("/api/v1/admin/boards/"+encodeURIComponent(boardId)+"/migration-activate",{method:"POST",body:JSON.stringify({expected_version:version,expected_digest:digest,expected_attachment_digest:attachmentDigest,clearance_id:clearanceId})},ADMIN_MIGRATION_TIMEOUT_MS);
export type AdminMigrationRollback={board_id:string;status:"candidate"|"blocked"|"restored";reason:string;epoch?:number;head?:number;version?:number;document_digest?:string;participant_digest?:string;offline_verified?:false;persistent?:boolean};
export const selfhostAdminRollbackPreflight=(boardId:string)=>selfhostRequest<AdminMigrationRollback>("/api/v1/admin/boards/"+encodeURIComponent(boardId)+"/migration-rollback-preflight");
export const selfhostAdminRollback=(boardId:string,evidence:AdminMigrationRollback)=>{
 if(evidence.board_id!==boardId||evidence.status!=="candidate"||!evidence.epoch||!evidence.head||!evidence.version||!evidence.document_digest||!evidence.participant_digest)throw Error("Сначала проверьте обратную миграцию");
 return selfhostRequest<AdminMigrationRollback>("/api/v1/admin/boards/"+encodeURIComponent(boardId)+"/migration-rollback",{method:"POST",body:JSON.stringify({expected_epoch:evidence.epoch,expected_head:evidence.head,expected_version:evidence.version,expected_document_digest:evidence.document_digest,expected_participant_digest:evidence.participant_digest,history_policy:"retained_in_vnext_not_legacy",pending_policy:"retain_old_queues_never_replay"})});
};
export type SelfhostProductFeedback={
  id:string;user_id:string|null;name:string;email:string;
  topic:"Предложение"|"Отзыв о сервисе"|"Сообщить о проблеме"|"Другое";
  message:string;source:"site"|"app";status:"new"|"reviewed"|"closed";created_at:string;
  notification_id?:string|null;notification_status?:SelfhostMailStatus|null;notification_error?:string|null;notification_sent_at?:string|null;
};
export type SelfhostMailStatus="pending"|"sending"|"sent"|"failed";
export type SelfhostFeedbackMail={id:string;feedback_id:string;recipient:string;recipient_name:string;subject:string;body:string;status:SelfhostMailStatus;attempts:number;last_error:string|null;created_at:string;sent_at:string|null};
export const selfhostAdminUsers=()=>selfhostRequest<SelfhostAdminUser[]>("/api/v1/admin/users");
export const selfhostAdminDeleteUser=(userId:string,email:string)=>
  selfhostRequest<{ok:boolean;files_pending:number}>("/api/v1/admin/users/"+encodeURIComponent(userId),{
    method:"DELETE",body:JSON.stringify({email}),
  });
export const selfhostAdminTeacherRequests=()=>selfhostRequest<SelfhostTeacherRequest[]>("/api/v1/admin/teacher-requests");
export const selfhostReviewTeacherRequest=(userId:string,approve:boolean)=>selfhostRequest<{ok:boolean;status:string}>(
  "/api/v1/admin/teacher-requests/"+encodeURIComponent(userId)+"/review",{
    method:"POST",body:JSON.stringify({approve}),
  }
);
export const selfhostAdminSetSubscription=(userId:string,plan:"free"|"pro",until:string|null)=>
  selfhostRequest<{ok:boolean}>("/api/v1/admin/users/"+encodeURIComponent(userId)+"/subscription",{
    method:"PATCH",body:JSON.stringify({plan,until}),
  });
export const selfhostAdminBoards=()=>selfhostRequest<SelfhostAdminBoard[]>("/api/v1/admin/boards");
export type AdminBoardPresence=Record<string,SelfhostPresenceUser[]>;
export const selfhostAdminBoardPresence=()=>selfhostRequest<AdminBoardPresence>("/api/v1/admin/board-presence");
export const selfhostVNextBoardPresence=(boardId:string)=>selfhostRequest<SelfhostPresenceUser[]>("/api/v1/boards/"+encodeURIComponent(boardId)+"/ink-vnext/presence");
export const selfhostAdminUserWorkspace=(userId:string)=>selfhostRequest<SelfhostAdminBoard[]>(
  "/api/v1/admin/users/"+encodeURIComponent(userId)+"/boards"
);
export async function selfhostSubmitProductFeedback(input:{
  name:string;email:string;topic:"Предложение"|"Отзыв о сервисе"|"Сообщить о проблеме"|"Другое";
  message:string;source:"site"|"app";
}):Promise<SelfhostProductFeedback>{
  const response=await rawRequest("/api/v1/feedback",{
    method:"POST",body:JSON.stringify(input),
  });
  if(!response.ok)throw await responseError(response);
  return response.json();
}
export const selfhostAdminFeedback=()=>selfhostRequest<SelfhostProductFeedback[]>("/api/v1/admin/feedback");
export const selfhostUpdateProductFeedbackStatus=(id:string,status:"new"|"reviewed"|"closed")=>
  selfhostRequest<SelfhostProductFeedback>("/api/v1/admin/feedback/"+encodeURIComponent(id),{
    method:"PATCH",body:JSON.stringify({status}),
  });
export const selfhostAdminFeedbackMail=()=>selfhostRequest<SelfhostFeedbackMail[]>("/api/v1/admin/feedback-mail");
export const selfhostReplyToFeedback=(id:string,requestId:string,message:string)=>selfhostRequest<{ok:boolean;id:string}>(
  `/api/v1/admin/feedback/${encodeURIComponent(id)}/reply`,{method:"POST",body:JSON.stringify({request_id:requestId,message})});
export const selfhostRetryFeedbackMail=(id:string)=>selfhostRequest<{ok:boolean}>(
  `/api/v1/admin/feedback-mail/${encodeURIComponent(id)}/retry`,{method:"POST"});
export type SelfhostTestMailKind="confirmation"|"password_reset"|"notification"|"reply";
export type SelfhostTestMailResult={email:string;results:Array<{kind:SelfhostTestMailKind;status:"sent"|"failed"}>};
export const selfhostSendTestMail=(email:string,kinds:SelfhostTestMailKind[])=>selfhostRequest<SelfhostTestMailResult>(
  "/api/v1/admin/feedback-mail/test",{method:"POST",body:JSON.stringify({email,kinds})},70000);

export async function selfhostSignup(input:{
  email:string;password:string;name:string;first_name:string;last_name:string;
  role:"teacher"|"student";
}):Promise<{ok:boolean;message:string}>{
  // Signup waits for SMTP delivery on the server; keep the default timeout
  // for ordinary API traffic, but allow the mail handshake to finish.
  let response:Response;
  try{
    response=await rawRequest("/api/v1/auth/signup",{
      method:"POST",body:JSON.stringify(input),
    },undefined,45000);
  }catch(error){
    if(error instanceof TypeError){
      // Do not automatically replay a registration: the original request may
      // already have created a pending account or mailed a verification link.
      throw new Error("Соединение с сервером прервалось. Проверьте почту. Если письма нет, посмотрите логи приложения Amvera и повторите регистрацию с прежним паролем.");
    }
    throw error;
  }
  if(!response.ok)throw await responseError(response);
  return response.json();
}
export async function selfhostVerifyEmail(token:string):Promise<SelfhostSession>{
  const response=await rawRequest("/api/v1/auth/verify-email",{
    method:"POST",body:JSON.stringify({token}),
  });
  if(!response.ok)throw await responseError(response);
  const session=normalizeSession(await response.json());
  saveSession(session);
  return session;
}

export async function selfhostRequestPasswordReset(email:string):Promise<void>{
  const response=await rawRequest("/api/v1/auth/password-reset/request",{
    method:"POST",body:JSON.stringify({email:email.trim().toLowerCase()}),
  },undefined,45000);
  if(!response.ok)throw await responseError(response);
}
export async function selfhostCompletePasswordReset(token:string,password:string):Promise<void>{
  const response=await rawRequest("/api/v1/auth/password-reset/complete",{
    method:"POST",body:JSON.stringify({token,password}),
  });
  if(!response.ok)throw await responseError(response);
  saveRememberedSession(null);
}

export type SelfhostBoardComment={
  id:string;board_id:string;author_id:string;author_name:string;parent_id:string|null;
  body:string;resolved:boolean;created_at:string;updated_at:string;
};
export const selfhostBoardComments=(boardId:string)=>
  selfhostRequest<SelfhostBoardComment[]>("/api/v1/boards/"+encodeURIComponent(boardId)+"/comments");
export const selfhostBoardCommentParticipants=(boardId:string)=>
  selfhostRequest<Array<{user_id:string;display_name:string}>>(
    "/api/v1/boards/"+encodeURIComponent(boardId)+"/comment-participants"
  );
export const selfhostCreateBoardComment=(boardId:string,body:string,parentId:string|null=null)=>
  selfhostRequest<SelfhostBoardComment>("/api/v1/boards/"+encodeURIComponent(boardId)+"/comments",{
    method:"POST",body:JSON.stringify({body,parent_id:parentId}),
  });
export const selfhostResolveBoardComment=(commentId:string,resolved:boolean)=>
  selfhostRequest<SelfhostBoardComment>("/api/v1/comments/"+encodeURIComponent(commentId),{
    method:"PATCH",body:JSON.stringify({resolved}),
  });


function connectSelfhostBoard(
  boardId:string,onRevision:(version:number,patch?:RevisionPatch)=>void,
  onStatus:(status:SelfhostRealtimeStatus)=>void,
  onLive?:(event:SelfhostLiveEvent)=>void,
  presence?:{visible:boolean;idle?:boolean},
  activity?:()=>number|null,
):SelfhostBoardChannel{
  let stopped=false,generation=0,attempt=0;
  let networkWasOffline=typeof navigator!=="undefined"&&navigator.onLine===false;
  let recoveryRetry=false;
  let socket:WebSocket|null=null;
  let retry:ReturnType<typeof setTimeout>|undefined;
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  let expiry:ReturnType<typeof setTimeout>|undefined;
  let responseDeadline:ReturnType<typeof setTimeout>|undefined;
  let lastVersion=-1;
  let idleLease=false,backgroundIdle=false,idlePaused=false;
  let lastReportedActivity:number|null|undefined;
  let rejectedAccessToken:string|undefined;
  let activityTimer:ReturnType<typeof setTimeout>|undefined;
  let ready=false;
  let healthySince:number|null=null;
  let rotationDue=false;
  let traceEnabled=false;
  let socketDiagnostics=false,bufferDiagnostics=false;
  let traceClock:JournalClockEstimate|null=null;
  let compactInk=false;
  let durableInkCommits=false,durableObjectCommits=false,inkCommitChain=false,inkMotion=false,stickerStrokeMotion=false,stickerEraseMotion=false,commitSequence=0;
  let lastInkRequestId:string|undefined;
  const pendingCommits=new Map<string,{resolve:(value:{version:number})=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
  let lastCursorSent=0;
  let pendingCursor:{clientId:string;x:number;y:number;actionAt:number}|null=null;
  let cursorTimer:ReturnType<typeof setTimeout>|undefined;
  let retryFinals:ReturnType<typeof setInterval>|undefined;
  const pendingFinals=new Map<string,{packet:SelfhostLiveInkPacket;lastSent:number;attempts:number}>();
  const queuedInk:SelfhostLiveInkPacket[]=[];
  let lastObjectSent=0;
  let pendingObject:{preview:SelfhostObjectPreview;actionAt:number}|null=null;
  let objectTimer:ReturnType<typeof setTimeout>|undefined;
  const MAX_PREVIEW_BUFFER=64*1024,MAX_PREVIEW_AGE_MS=1000;
  let lastBackpressureLog=-Infinity;
  const previewBlocked=()=>{
    if((socket?.bufferedAmount??0)<=MAX_PREVIEW_BUFFER)return false;
    const now=journalClock();
    if(now-lastBackpressureLog>=5000){lastBackpressureLog=now;logSocket("send_backpressure");}
    return true;
  };
  const logSocket=(reason:SocketDiagnosticReason,closeCode?:number)=>{
    if(!socketDiagnostics||reason==="send_backpressure"&&!bufferDiagnostics)return;
    selfhostLogBoardSync(boardId,{event:"socket_diagnostic",socket_reason:reason,
      ...(Number.isInteger(closeCode)&&closeCode!>=1000&&closeCode!<=4999?{close_code:closeCode}:{}),
      buffered_bytes:Math.min(2147483647,Math.max(0,socket?.bufferedAmount??0)),count:pendingCommits.size,
      visibility:typeof document!=="undefined"&&document.hidden?"hidden":"visible"});
  };
  const sendRaw=(frame:Record<string,unknown>,actionAt?:number,serialized?:string):boolean=>{
    if(!ready||!socket||socket.readyState!==WebSocket.OPEN)return false;
    try{
      const wire=compactInk&&(frame.type==="live_ink"||frame.type==="live_erase")&&Array.isArray(frame.points)
        ?{...frame,points:frame.points.map((point:SelfhostPoint)=>[point.x,point.y])}:frame;
      const traced=traceEnabled?prepareSyncTrace(boardId,wire,actionAt,traceClock):null;
      // Reuse the existing serialization on ordinary unsampled frames.
      // Only a selected sample gets an extra metadata serialization.
      socket.send(traced?JSON.stringify({...wire,sync_trace:traced}):wire===frame&&serialized!==undefined?serialized:JSON.stringify(wire));
      if(traced)journalTrace(boardId,{...traced,kind:String(wire.type),phase:"sent"});
      return true
    }
    catch{reconnect(false,"send_failed");return false}
  };
  const flushActivity=()=>{
    clearTimeout(activityTimer);activityTimer=undefined;
    if(!idleLease||!activity)return;
    const last=activity();
    if(sendRaw({type:"activity",idle_age_ms:Math.floor(boardIdleAge(last)),
      ...(backgroundIdle?{background:last!==null}:{})})){
      lastReportedActivity=last;
    }
  };
  const noteActivity=(expired=false)=>{
    if(stopped||!activity)return;
    if(expired||idlePaused){reconnect(true);return;}
    // Pointer/activity and duplicate foreground events do not bypass the
    // reconnect cooldown. Only a genuinely expired idle lease wakes now.
    if(retry!==undefined||!ready||!idleLease)return;
    // Send lifecycle transitions immediately, before WebView timers freeze.
    flushActivity();
  };
  const canCommitInk=()=>ready&&!rotationDue&&durableInkCommits&&socket?.readyState===WebSocket.OPEN;
  const canPipelineInk=()=>canCommitInk()&&inkCommitChain;
  const canSendInkMotion=()=>ready&&inkMotion&&socket?.readyState===WebSocket.OPEN;
  const canSendStickerStroke=()=>canSendInkMotion()&&stickerStrokeMotion;
  const canSendStickerErase=()=>canSendStickerStroke()&&stickerEraseMotion;
  const commitInk=(request:InkCommitRequest):InkCommitPromise|null=>{
    if(!canCommitInk()||(!request.ink_gesture&&!durableObjectCommits))return null;
    if(request.after_request_id!==undefined){
      if(!canPipelineInk()||request.after_request_id!==lastInkRequestId||pendingCommits.size>=MAX_INK_IN_FLIGHT)return null;
    }else if(pendingCommits.size)return null;
    if((socket?.bufferedAmount??0)>128*1024)return null;
    const request_id="ink_"+(++commitSequence);
    const wire=JSON.stringify({type:"ink_commit",request_id,...request});
    if(new TextEncoder().encode(wire).byteLength>56*1024)return null;
    // A previously queued hover must not overtake the committed ink cursor.
    clearTimeout(cursorTimer);cursorTimer=undefined;pendingCursor=null;
    lastInkRequestId=request_id;
    const promise=new Promise<{version:number}>((resolve,reject)=>{
      const timer=setTimeout(()=>{
        logSocket("commit_ack_timeout");
        pendingCommits.delete(request_id);
        reject(new SelfhostHttpError(409,"Не получено подтверждение записи. Сверяем версию."));
        reconnect();
      },8000);
      pendingCommits.set(request_id,{resolve,reject,timer});
      try{socket!.send(wire)}catch{reconnect(false,"send_failed")}
    });
    return Object.assign(promise,{requestId:request_id});
  };
  const flushCursor=()=>{
    clearTimeout(cursorTimer);cursorTimer=undefined;
    if(!pendingCursor)return;
    const current=pendingCursor;
    // Cursor positions are replaceable; never append stale hover packets
    // ahead of a permanent ink checkpoint when the transport is congested.
    if(!ready||journalClock()-current.actionAt>MAX_PREVIEW_AGE_MS){pendingCursor=null;return;}
    if(previewBlocked()){cursorTimer=setTimeout(flushCursor,100);return;}
    if(sendRaw({type:"cursor",client_id:current.clientId,x:current.x,y:current.y},current.actionAt)){
      lastCursorSent=Date.now();pendingCursor=null;
    }
  };
  const sendCursor=(clientId:string,x:number,y:number):boolean=>{
    if(!ready||!Number.isFinite(x)||!Number.isFinite(y)||
       !/^[A-Za-z0-9_-]{1,96}$/.test(clientId))return false;
    pendingCursor={clientId,x,y,actionAt:journalClock()};
    const delay=Math.max(0,50-(Date.now()-lastCursorSent));
    if(!cursorTimer)cursorTimer=setTimeout(flushCursor,delay);
    return true;
  };
  const sendInkNow=(ink:SelfhostLiveInkPacket):boolean=>{
    const sent=sendRaw(ink as unknown as Record<string,unknown>);
    if(sent&&ink.finished){
      pendingFinals.set(ink.stroke_id,{packet:ink,lastSent:Date.now(),attempts:1});
      if(pendingFinals.size>64){
        const first=pendingFinals.keys().next().value;
        if(first!==undefined)pendingFinals.delete(first);
      }
    }
    return sent;
  };
  const sendInk=(ink:SelfhostLiveInkPacket):boolean=>{
    if((ink.type!=="live_ink"&&ink.type!=="live_erase")||!Array.isArray(ink.points)||
       !ink.points.length||ink.points.length>200)return false;
    if(ready&&sendInkNow(ink))return true;
    if(queuedInk.length>=256)return false;
    queuedInk.push(ink);
    return true;
  };
  const flushObjectPreview=()=>{
    clearTimeout(objectTimer);objectTimer=undefined;
    const next=pendingObject;
    if(!next)return;
    if(!ready||journalClock()-next.actionAt>MAX_PREVIEW_AGE_MS){pendingObject=null;return;}
    if(previewBlocked()){objectTimer=setTimeout(flushObjectPreview,100);return;}
    if(sendRaw(next.preview as unknown as Record<string,unknown>,next.actionAt)){
      lastObjectSent=Date.now();pendingObject=null;
    }
  };
  const sendEvent=(event:Record<string,unknown>,actionAt?:number):boolean=>{
    if(typeof event.type!=="string"||!event.type)return false;
    if((event.type==="ink_motion"||event.type==="ink_motion_ack")&&(!canSendInkMotion()||(socket?.bufferedAmount??0)>128*1024))return false;
    let serialized="";
    try{serialized=JSON.stringify(event)}catch{return false}
    // The server caps UTF-8 bytes, not JS UTF-16 code units. A large
    // Cyrillic editor event must not close the socket with code 1009.
    // Below 40k code units even worst-case UTF-8 is within 120k.
    if(serialized.length>120_000||serialized.length>40_000&&new TextEncoder().encode(serialized).byteLength>120_000)return false;
    if(!ready||!socket||socket.readyState!==WebSocket.OPEN)return false;
    return sendRaw(event,actionAt,serialized);
  };
  const sendObjectPreview=(next:SelfhostObjectPreview):boolean=>{
    if(!ready||next.type!=="object_preview"||
       !/^[A-Za-z0-9_-]{1,128}$/.test(next.object_id)||
       !/^[A-Za-z0-9_-]{1,128}$/.test(next.client_id)||
       !/^[A-Za-z0-9_-]{1,128}$/.test(next.gesture_id)||
       !Number.isSafeInteger(next.seq)||next.seq<0||
       !Number.isSafeInteger(next.object_revision)||next.object_revision<1||
       !Number.isFinite(next.x)||!Number.isFinite(next.y)||
       next.x<0||next.y<0||next.x>1000||next.y>1000)return false;
    // Only the latest cursor-like drag preview matters; older samples can be
    // dropped. Do not send dozens of full board JSON objects per second.
    pendingObject={preview:next,actionAt:journalClock()};
    if(!objectTimer){
      const delay=Math.max(0,50-(Date.now()-lastObjectSent));
      objectTimer=setTimeout(flushObjectPreview,delay);
    }
    return true;
  };
  const clearTimers=()=>{
    clearTimeout(retry);clearInterval(heartbeat);clearTimeout(expiry);clearTimeout(responseDeadline);
    retry=heartbeat=expiry=responseDeadline=undefined;
    clearTimeout(cursorTimer);cursorTimer=undefined;pendingCursor=null;
    clearTimeout(objectTimer);objectTimer=undefined;pendingObject=null;
    lastBackpressureLog=-Infinity;
    clearInterval(retryFinals);retryFinals=undefined;
    clearTimeout(activityTimer);activityTimer=undefined;
  };
  const closeSocket=()=>{
    ready=false;healthySince=null;rotationDue=false;traceEnabled=false;socketDiagnostics=false;bufferDiagnostics=false;traceClock=null;journalBoardClocks.delete(boardId);idleLease=false;backgroundIdle=false;lastReportedActivity=undefined;
    compactInk=false;durableInkCommits=false;durableObjectCommits=false;inkCommitChain=false;inkMotion=false;stickerStrokeMotion=false;stickerEraseMotion=false;lastInkRequestId=undefined;
    for(const entry of pendingCommits.values()){
      clearTimeout(entry.timer);entry.reject(new SelfhostHttpError(409,"Соединение прервано. Сверяем версию доски."));
    }
    pendingCommits.clear();
    const old=socket;socket=null;
    if(!old)return;
    old.onopen=old.onclose=old.onmessage=old.onerror=null;
    try{old.close()}catch{/* Already closed. */}
  };
  const pauseForIdle=()=>{
    if(idlePaused)return;
    idlePaused=true;generation++;closeSocket();clearTimers();
    onStatus("offline");onLive?.({type:"idle_timeout"});
  };
  const reconnect=(immediate=false,reason?:SocketDiagnosticReason)=>{
    if(stopped)return;
    if(reason)logSocket(reason);
    if(activity&&boardIdleExpired(activity())){pauseForIdle();return;}
    // A socket that says ready and immediately closes is not recovered.
    // Reset the consecutive-failure counter only after sustained health.
    if(healthySince!==null&&journalClock()-healthySince>=20000)attempt=0;
    idlePaused=false;generation++;closeSocket();clearTimers();
    // VPN/PWA/WebView network hints are not proof that our origin is unreachable.
    onStatus("reconnecting");
    if(immediate){attempt=0;void connect();return;}
    const maxDelay=typeof document!=="undefined"&&document.hidden?30000:8000;
    let base=Math.min(maxDelay,300*2**Math.min(attempt++,6));
    // OS connectivity can recover slightly before the origin is reachable.
    // Grant one short retry after the confirmed network edge, not a reset
    // of the failure counter for a persistently failing server.
    if(recoveryRetry){
      recoveryRetry=false;
      if(navigator.onLine!==false)base=Math.min(base,600);
    }
    // Dephase a whole classroom reconnecting after the same server outage.
    // Keep the original maximum delay and avoid synchronized retry bursts.
    retry=setTimeout(()=>{retry=undefined;void connect()},Math.round(base*(.8+.2*Math.random())));
  };
  const connect=async()=>{
    if(stopped)return;
    if(activity&&boardIdleExpired(activity())){pauseForIdle();return;}
    idlePaused=false;
    const current=++generation;
    onStatus("reconnecting");
    // Bound both token refresh and socket handshake, not merely the WS upgrade.
    responseDeadline=setTimeout(()=>{if(!stopped&&current===generation)reconnect()},12000);
    try{
      const session=await selfhostSession();
      if(stopped||current!==generation)return;
      if(!session){
        clearTimeout(responseDeadline);responseDeadline=undefined;
        if(loadSession())reconnect();
        else onStatus("offline");
        return;
      }
      const socketUrl=new URL(selfhostOrigin());
      socketUrl.protocol=socketUrl.protocol==="https:"?"wss:":"ws:";
      socketUrl.pathname="/api/v1/boards/"+encodeURIComponent(boardId)+"/events";
      const ws=new WebSocket(socketUrl.toString());
      socket=ws;
      const active=()=>!stopped&&generation===current&&socket===ws;
      // "ready" without the roster is not a completed presence handshake.
      let presenceReady=!presence;
      let pingStarted:number|null=null;
      let inboundSequence=0;
      let serverClock:{at:number;serverMs:number;uncertainty:number}|null=null;
      const rotateWhenDrained=()=>{
        if(!active())return;
        rotationDue=true;
        // Refresh revokes the old server session. Do not cut an acknowledged
        // write chain in half merely because its scheduled renewal is due.
        // Never delay into the final 20 seconds of the bearer lifetime.
        if(pendingCommits.size&&session.expires_at*1000-Date.now()>20000){
          expiry=setTimeout(rotateWhenDrained,250);return;
        }
        reconnect(true,"token_rotation");
      };
      const confirmReady=()=>{
        if(!ready||!presenceReady)return;
        recoveryRetry=false;
        healthySince??=journalClock();
        clearTimeout(responseDeadline);responseDeadline=undefined;
        onStatus("online");
      };
      ws.onopen=()=>{
        if(!active())return;
        try{
          ws.send(JSON.stringify({
            type:"auth",token:session.access_token,compact_ink:true,document_patches:true,ink_point_deltas:true,durable_ink_commits:true,durable_object_commits:true,ink_commit_chain:true,disjoint_ink_rebase:true,covered_erase_ack:true,client_build:journalBuild,client_platform:Capacitor.getPlatform(),ink_motion:true,sticker_stroke_motion:true,sticker_erase_motion:true,sync_trace:true,socket_diagnostics:true,buffer_diagnostics:true,
            ...(presence?{presence:true,visible:presence.visible}:{}),
            ...(presence?.idle&&activity?{idle_age_ms:Math.floor(boardIdleAge(activity())),background_idle:true,background:activity()!==null}:{}),
          }));
        }catch{reconnect();return}
        heartbeat=setInterval(()=>{
          if(!active())return;
          if(activity&&boardIdleExpired(activity())){pauseForIdle();return;}
          // Legacy servers have an inactivity lease: renew only in foreground.
          if(idleLease&&activity&&(activity()!==lastReportedActivity||(!backgroundIdle&&activity()===null)))flushActivity();
          if(sendRaw({type:"ping",diagnostics:true})){
            pingStarted=journalClock();
            clearTimeout(responseDeadline);
            const sentAtSequence=inboundSequence;
            responseDeadline=setTimeout(()=>{
              responseDeadline=undefined;
              if(!active())return;
              if(inboundSequence!==sentAtSequence){
                // Valid traffic proves the transport is still alive even if
                // the pong was delayed by authorization or server work.
                // Discard the stale clock estimate, not the live connection.
                pingStarted=null;serverClock=null;traceClock=null;
                journalBoardClocks.delete(boardId);
                logSocket("pong_delayed");
                return;
              }
              reconnect(false,"heartbeat_timeout");
            },8000);
          }
        },20000);
        expiry=setTimeout(rotateWhenDrained,Math.max(1000,(session.expires_at-Date.now()/1000-60)*1000));
      };
      ws.onmessage=event=>{
        if(!active())return;
        const arrival=journalClock();
        const dispatch=(message:SelfhostLiveEvent)=>{
          const trace=beginSyncTrace(boardId,message,arrival,traceClock);
          onLive?.(message);
          if(trace)finishSyncTrace(boardId,message,trace,traceClock);
        };
        try{
          const message=JSON.parse(String(event.data));
          if(jsonObject(message)&&typeof message.type==="string"&&[
            "pong","ready","document_changed","ink_commit_ack","ink_ack","cursor","live_ink","live_erase",
            "ink_motion","ink_motion_ack","presence_state","presence_diff","comments_changed","object_transform",
            "editor_mutation","work_state","object_preview","focus_view","teacher_view","guided_follow",
            "attachment_request","attachment_result","event_error"
          ].includes(message.type))inboundSequence++;
          if(message?.type==="plan_limit"){notifyPlanLimit(message);closeSocket();clearTimers();onStatus("offline");return;}
          if(message?.type==="pong"&&ready&&presenceReady){
            if(pingStarted!==null){
              const now=journalClock(),rtt=Math.max(0,now-pingStarted);
              if(journalSessions.has(boardId))selfhostLogBoardSync(boardId,{event:"socket_rtt",elapsed_ms:Math.round(rtt)});
              if(Number.isSafeInteger(message.server_time_ms)&&message.server_time_ms>0&&rtt<=2000)
                serverClock={at:(pingStarted+now)/2,serverMs:message.server_time_ms,uncertainty:rtt/2};
              else serverClock=null;
              traceClock=serverClock;
              if(serverClock)journalBoardClocks.set(boardId,serverClock);else journalBoardClocks.delete(boardId);
            }
            pingStarted=null;
            clearTimeout(responseDeadline);responseDeadline=undefined;
          }
          if(message?.type==="ready"&&!ready){
            traceEnabled=message.sync_trace===true;
            socketDiagnostics=message.socket_diagnostics===true;
            bufferDiagnostics=message.buffer_diagnostics===true;
            compactInk=message.compact_ink===true;
            durableInkCommits=message.durable_ink_commits===true;
            durableObjectCommits=message.durable_object_commits===true;
            inkCommitChain=message.ink_commit_chain===true;
            inkMotion=message.ink_motion===true;
            stickerStrokeMotion=message.sticker_stroke_motion===true;
            stickerEraseMotion=message.sticker_erase_motion===true;
            idleLease=message.idle_lease===true;
            backgroundIdle=message.background_idle===true;
            ready=true;
            if(idleLease)flushActivity();
            confirmReady();
            if(traceEnabled&&sendRaw({type:"ping",diagnostics:true}))pingStarted=journalClock();
            // Final packets contain the full <=200-point stroke window in the
            // selfhost. Replay them if the socket died before the ack arrived.
            for(const item of pendingFinals.values()){
              if(sendRaw(item.packet as unknown as Record<string,unknown>)){
                item.lastSent=Date.now();item.attempts++;
              }
            }
            for(const packet of queuedInk.splice(0))sendInk(packet);
            if(!active())return;
            retryFinals=setInterval(()=>{
              if(!active()||!ready)return;
              for(const [id,item] of pendingFinals){
                if(item.attempts>=4){
                  pendingFinals.delete(id);
                  onLive?.({type:"event_error",reason:"ink_ack_timeout"});
                }else if(Date.now()-item.lastSent>1200){
                  if(sendRaw(item.packet as unknown as Record<string,unknown>)){
                    item.lastSent=Date.now();item.attempts++;
                  }
                }
              }
            },400);
          }
          if(serverClock&&journalDeliveryTypes.has(message?.type)&&Number.isSafeInteger(message.server_received_at_ms)){
            const now=journalClock();
            const estimate=selfhostEstimateDelivery(serverClock,now,message.server_received_at_ms);
            if(estimate!==null)journalLiveDelivery(boardId,message.type,estimate,serverClock.uncertainty);
          }
          if(message?.type==="ink_ack"&&typeof message.stroke_id==="string"){
            const pending=pendingFinals.get(message.stroke_id);
            if(pending&&pending.packet.client_id===message.client_id&&
              pending.packet.offset===message.offset)
              pendingFinals.delete(message.stroke_id);
            if(typeof message.client_id==="string"&&Number.isSafeInteger(message.offset)&&typeof message.finished==="boolean")
              dispatch(message as SelfhostLiveEvent);
          }
          if(message?.type==="cursor"&&typeof message.client_id==="string"&&
             typeof message.user_id==="string"&&Number.isFinite(message.x)&&
             Number.isFinite(message.y)){
            dispatch(message as SelfhostLiveEvent);
          }
          if((message?.type==="live_ink"||message?.type==="live_erase")&&typeof message.stroke_id==="string"&&
             Array.isArray(message.points)&&message.points.length<=200&&
             typeof message.user_id==="string"){
            if(message.type==="live_erase"&&(message.kind!=="eraser"||!Number.isFinite(message.weight)||message.weight<0.5||message.weight>1000))return;
            const points=message.points.map((point:unknown)=>Array.isArray(point)&&point.length===2
              ?{x:point[0],y:point[1]}:point);
            if(points.every((point:unknown)=>jsonObject(point)&&typeof point.x==="number"&&typeof point.y==="number"&&Number.isFinite(point.x)&&Number.isFinite(point.y)))
              dispatch({...message,points} as SelfhostLiveEvent);
          }
          if(message?.type==="object_preview"&&
             typeof message.object_id==="string"&&typeof message.client_id==="string"&&
             typeof message.gesture_id==="string"&&typeof message.user_id==="string"&&
             Number.isSafeInteger(message.seq)&&Number.isSafeInteger(message.object_revision)&&
             Number.isFinite(message.x)&&Number.isFinite(message.y)){
            dispatch(message as SelfhostRemoteObjectPreview);
          }
          if(message?.type==="presence_state"&&Array.isArray(message.users)){
            const users=message.users.filter((user:unknown)=>
              !!user&&typeof user==="object"&&
              typeof (user as Record<string,unknown>).user_id==="string"&&
              typeof (user as Record<string,unknown>).name==="string"&&
              ["owner","editor","viewer"].includes(String((user as Record<string,unknown>).role)));
            onLive?.({type:"presence_state",users} as SelfhostLiveEvent);
            presenceReady=true;
            confirmReady();
          }
          if(message?.type==="presence_diff"&&Array.isArray(message.joins)&&Array.isArray(message.leaves)){
            const valid=(user:unknown)=>!!user&&typeof user==="object"&&
              typeof (user as Record<string,unknown>).user_id==="string"&&
              typeof (user as Record<string,unknown>).name==="string"&&
              ["owner","editor","viewer"].includes(String((user as Record<string,unknown>).role));
            onLive?.({
              type:"presence_diff",joins:message.joins.filter(valid),
              leaves:message.leaves.filter(valid),
            } as SelfhostLiveEvent);
          }
          const relayedTypes=["work_state","editor_mutation","object_transform","ink_motion","ink_motion_ack","focus_view",
            "teacher_view","guided_follow","attachment_request","attachment_result"];
          if(relayedTypes.includes(String(message?.type))&&typeof message.user_id==="string"&&
             typeof message.name==="string"&&
             ["owner","editor","viewer"].includes(String(message.role))){
            dispatch(message as SelfhostLiveEvent);
          }
          if(message?.type==="event_error"&&typeof message.reason==="string"){
            dispatch(message as SelfhostLiveEvent);
          }
          if(!ready)return;
          if(message?.type==="ink_commit_ack"){
            const entry=pendingCommits.get(message.request_id);
            if(!entry)return;
            clearTimeout(entry.timer);pendingCommits.delete(message.request_id);
            if(Number.isSafeInteger(message.version)&&message.version>0){
              if(message.rebased===true){
                // The write committed, but our predicted document omits peer
                // revisions. Reconcile rather than caching a false ACK base.
                selfhostLogBoardSync(boardId,{event:"ink_rebased",version:message.version,transport:"socket"});
                entry.reject(new SelfhostHttpError(409,"Запись сохранена вместе с изменениями другого участника. Сверяем доску.","ink_rebased",message.version,readCoveredRoots(message.covered_roots)));
              }else entry.resolve({version:message.version});
            }else{
              const detail=message.detail;
              if(jsonObject(detail)&&detail.code==="plan_limit")notifyPlanLimit({resource:typeof detail.resource==="string"?detail.resource:undefined,message:typeof detail.message==="string"?detail.message:undefined});
              entry.reject(new SelfhostHttpError(Number.isInteger(message.status)?message.status:500,
                typeof detail==="string"?detail:typeof detail?.message==="string"?detail.message:"Ошибка записи штриха",
                jsonObject(detail)&&typeof detail.code==="string"?detail.code:undefined));
            }
            return;
          }
          if(message?.type==="comments_changed")onLive?.({type:"comments_changed"});
          if(message?.type==="ready"||message?.type==="document_changed"||message?.type==="pong"){
            const version=message.version;
            if(Number.isSafeInteger(version)&&version>=0&&version>lastVersion){
              lastVersion=version;
              const patch=message.type==="document_changed"&&message.base_version===version-1&&
                jsonObject(message.delta)&&typeof message.updated_at==="string"&&typeof message.updated_by==="string"
                ?{base_version:message.base_version,delta:message.delta as DocumentDelta,
                  updated_at:message.updated_at,updated_by:message.updated_by,
                  ...(journalUtcValue(message.committed_at_ms)?{committed_at_ms:message.committed_at_ms}:{}),
                  ...(jsonObject(message.ink_cursor)&&message.ink_cursor.type==="cursor"&&typeof message.ink_cursor.user_id==="string"&&
                    Number.isFinite(message.ink_cursor.x)&&Number.isFinite(message.ink_cursor.y)?{ink_cursor:message.ink_cursor as SelfhostCommittedCursor}:{})}:undefined;
              onRevision(version,patch);
            }
          }
        }catch{/* Ignore malformed frames. */}
      };
      ws.onerror=()=>{
        if(!active())return;
        // onclose carries the server close code, including stale auth (4401).
        if(ws.readyState!==WebSocket.CLOSING&&ws.readyState!==WebSocket.CLOSED){
          try{ws.close()}catch{reconnect()}
        }
      };
      ws.onclose=event=>{
        if(!active())return;
        logSocket("server_close",event?.code);
        if(event?.code===4410&&activity&&boardIdleExpired(activity())){pauseForIdle();return;}
        if(event?.code===4401&&rejectedAccessToken!==session.access_token){
          rejectedAccessToken=session.access_token;
          generation++;closeSocket();clearTimers();
          onStatus("reconnecting");
          const refreshGeneration=generation;
          // Treat forced refresh as part of the handshake. Browser lifecycle
          // hints must not reopen the socket with the rejected bearer while
          // a refresh (possibly waiting for another tab) is still in flight.
          responseDeadline=setTimeout(()=>{
            if(!stopped&&generation===refreshGeneration)reconnect();
          },12000);
          // The promise boundary also catches a synchronous account-switch
          // rejection from refreshAfterUnauthorized.
          void Promise.resolve().then(()=>refreshAfterUnauthorized(session)).then(next=>{
            if(stopped||generation!==refreshGeneration)return;
            clearTimeout(responseDeadline);responseDeadline=undefined;
            if(next&&next.access_token!==session.access_token){
              attempt=0;void connect();
            }else if(!next)onStatus("offline");
            else reconnect();
          }).catch(()=>{if(!stopped&&generation===refreshGeneration)reconnect()});
          return;
        }
        // A genuine idle expiry was handled above. A premature server
        // lease-close must use normal backoff rather than spin indefinitely.
        reconnect();
      };
    }catch{if(!stopped&&current===generation)reconnect()}
  };
  const networkOnline=()=>{
    if(navigator.onLine===false)return;
    const recovered=networkWasOffline;
    networkWasOffline=false;
    if(stopped||idlePaused||ready||responseDeadline!==undefined||socket!==null)return;
    // A real offline → online transition releases only the scheduled retry.
    // Duplicate lifecycle events cannot bypass backoff or interrupt auth.
    // Preserve the failure counter for genuine server outages.
    if(retry!==undefined){
      if(!recovered)return;
      clearTimeout(retry);retry=undefined;
    }
    if(recovered)recoveryRetry=true;
    void connect();
  };
  const networkOffline=()=>{
    if(navigator.onLine===false){networkWasOffline=true;recoveryRetry=false;}
    // Do not break a working socket because the OS misreported connectivity.
    if(!stopped&&!ready&&retry===undefined&&responseDeadline===undefined&&socket===null)reconnect();
  };
  const resumeHint=()=>{
    // Focus/pageshow/visibility can arrive in a burst for one WebView.
    // Preserve the scheduled retry and any handshake already in progress.
    if(stopped||idlePaused||ready||retry!==undefined||responseDeadline!==undefined||socket!==null)return;
    void connect();
  };
  const visibleHint=()=>{if(document.visibilityState==="visible")resumeHint()};
  window.addEventListener("online",networkOnline);
  window.addEventListener("offline",networkOffline);
  window.addEventListener("focus",resumeHint);
  window.addEventListener("pageshow",resumeHint);
  document.addEventListener("visibilitychange",visibleHint);
  void connect();
  const stop=()=>{
    stopped=true;generation++;clearTimers();closeSocket();
    pendingFinals.clear();queuedInk.length=0;pendingCursor=null;
    window.removeEventListener("online",networkOnline);
    window.removeEventListener("offline",networkOffline);
    window.removeEventListener("focus",resumeHint);
    window.removeEventListener("pageshow",resumeHint);
    document.removeEventListener("visibilitychange",visibleHint);
  };
  return Object.assign(stop,{canCommitInk,canPipelineInk,hasPendingCommits:()=>pendingCommits.size>0,canSendInkMotion,canSendStickerStroke,canSendStickerErase,noteActivity,commitInk,sendCursor,sendInk,sendObjectPreview,sendEvent});
}


type BoardListener={
  onRevision:(version:number,patch?:RevisionPatch)=>void;
  onStatus:(status:SelfhostRealtimeStatus)=>void;
  onLive?:(event:SelfhostLiveEvent)=>void;
  presence?:{visible:boolean;idle?:boolean};
};

class SharedSelfhostBoard {
  private listeners=new Set<BoardListener>();
  private socket?:SelfhostBoardChannel;
  private presence?:boolean;
  private idle=false;
  private hiddenSince:number|null=typeof document!=="undefined"&&document.hidden?Date.now():null;
  private version=-1;
  private foreignVersion=-1;
  private lastForeignEditAt=-Infinity;
  private status:SelfhostRealtimeStatus="reconnecting";
  private reconcileQueued=false;

  constructor(boardId:string,onEmpty:()=>void){
    this.boardId=boardId;
    this.onEmpty=onEmpty;
  }

  private readonly boardId:string;
  private readonly onEmpty:()=>void;

  private reconcile(){
    if(this.reconcileQueued)return;
    this.reconcileQueued=true;
    queueMicrotask(()=>{
      this.reconcileQueued=false;
      if(!this.listeners.size){
        this.socket?.();
        this.socket=undefined;
        this.onEmpty();
        return;
      }
      const presence=[...this.listeners].find(listener=>listener.presence)?.presence;
      if(this.socket&&this.presence===presence?.visible&&this.idle===!!presence?.idle)return;
      this.socket?.();
      this.presence=presence?.visible;this.idle=!!presence?.idle;
      this.socket=connectSelfhostBoard(this.boardId,(version,patch)=>{
        if(version<=this.version)return;
        this.version=version;
        if(patch&&patch.updated_by!==loadSession()?.user.id){
          this.foreignVersion=version;this.lastForeignEditAt=journalClock();
        }
        for(const listener of this.listeners)listener.onRevision(version,patch);
      },status=>{
        this.status=status;
        for(const listener of this.listeners)listener.onStatus(status);
      },event=>{
        // Both preview protocols can show peer ink before the first durable
        // checkpoint. Only reduce speculative writes; always dispatch live input.
        if((event.type==="ink_motion"||event.type==="live_ink"||event.type==="live_erase")&&
            typeof event.user_id==="string"&&event.user_id!==loadSession()?.user.id)
          this.lastForeignEditAt=journalClock();
        const started=journalSessions.has(this.boardId)&&journalLiveTypes.has(event.type)?journalClock():null;
        for(const listener of this.listeners)listener.onLive?.(event);
        if(started!==null)journalLiveDispatch(this.boardId,event.type,journalClock()-started);
      },presence,this.idle?()=>this.hiddenSince:undefined);
    });
  }

  setBackground(since:number|null){
    const expired=boardIdleExpired(this.hiddenSince);
    this.hiddenSince=since;
    this.socket?.noteActivity(expired&&since===null);
  }
  noteActivity(){this.socket?.noteActivity();}
  canCommitInk(){return !!this.socket?.canCommitInk()}
  canPipelineInk(){return !!this.socket?.canPipelineInk()}
  hasPendingCommits(){return !!this.socket?.hasPendingCommits()}
  latestForeignRevision(){return this.foreignVersion;}
  inkPipelineLimit(){return journalClock()-this.lastForeignEditAt<INK_CONTENTION_MS?1:MAX_INK_IN_FLIGHT;}
  canSendInkMotion(){return !!this.socket?.canSendInkMotion()}
  canSendStickerStroke(){return !!this.socket?.canSendStickerStroke()}
  canSendStickerErase(){return !!this.socket?.canSendStickerErase()}
  commitInk(request:InkCommitRequest){return this.socket?.commitInk(request)??null}
  sendCursor(cursor:InkCommitCursor){return this.socket?.sendCursor(cursor.client_id,cursor.x,cursor.y)??false}
  subscribe(listener:BoardListener):SelfhostBoardChannel{
    this.listeners.add(listener);
    this.reconcile();
    queueMicrotask(()=>{
      if(!this.listeners.has(listener))return;
      if(this.status==="online")listener.onStatus("online");
      if(this.version>=0)listener.onRevision(this.version);
    });
    const stop=()=>{
      this.listeners.delete(listener);
      this.reconcile();
    };
    return Object.assign(stop,{
      canCommitInk:()=>this.listeners.has(listener)&&this.canCommitInk(),
      canPipelineInk:()=>this.listeners.has(listener)&&this.canPipelineInk(),
      hasPendingCommits:()=>this.listeners.has(listener)&&this.hasPendingCommits(),
      canSendInkMotion:()=>this.listeners.has(listener)&&this.canSendInkMotion(),
      canSendStickerStroke:()=>this.listeners.has(listener)&&this.canSendStickerStroke(),
      canSendStickerErase:()=>this.listeners.has(listener)&&this.canSendStickerErase(),
      noteActivity:()=>{if(this.listeners.has(listener))this.noteActivity()},
      commitInk:(request:InkCommitRequest)=>this.listeners.has(listener)?this.commitInk(request):null,
      sendCursor:(id:string,x:number,y:number)=>this.listeners.has(listener)&&!!this.socket?.sendCursor(id,x,y),
      sendInk:(ink:SelfhostLiveInkPacket)=>this.listeners.has(listener)&&!!this.socket?.sendInk(ink),
      sendObjectPreview:(preview:SelfhostObjectPreview)=>this.listeners.has(listener)&&!!this.socket?.sendObjectPreview(preview),
      sendEvent:(event:Record<string,unknown>,actionAt?:number)=>this.listeners.has(listener)&&!!this.socket?.sendEvent(event,actionAt),
    });
  }
}

const selfhostBoardSockets=new Map<string,SharedSelfhostBoard>();
export function selfhostSetBoardBackground(boardId:string,since:number|null){selfhostBoardSockets.get(boardId)?.setBackground(since);}

export function selfhostSubscribeBoard(
  boardId:string,onRevision:BoardListener["onRevision"],onStatus:BoardListener["onStatus"],
  onLive?:BoardListener["onLive"],presence?:BoardListener["presence"],
):SelfhostBoardChannel{
  let shared=selfhostBoardSockets.get(boardId);
  if(!shared){
    shared=new SharedSelfhostBoard(boardId,()=>selfhostBoardSockets.delete(boardId));
    selfhostBoardSockets.set(boardId,shared);
  }
  return shared.subscribe({onRevision,onStatus,onLive,presence});
}

/** Download only the latest announced revision and retry failed reads. */

// Technical telemetry only: never include object text, images, tokens, or raw errors.
// Batch on a slow independent timer so drawing never waits for journal writes.
type SocketDiagnosticReason="token_rotation"|"server_close"|"heartbeat_timeout"|"commit_ack_timeout"|"send_failed"|"pong_delayed"|"send_backpressure";
type SyncJournalEvent={event:string;history_reset?:boolean;permission_previous_role?:"owner"|"co_teacher"|"student"|"observer";permission_reason?:import("./boardPermissionNotices").PermissionRecoveryReason;save_stage?:import("./boardPermissionNotices").BoardSaveStage;conflict_source?:"known_peer_revision"|"other_conflict";socket_reason?:SocketDiagnosticReason;close_code?:number;buffered_bytes?:number;version?:number;expected_version?:number;status?:number;elapsed_ms?:number;count?:number;added?:number;changed?:number;removed?:number;transport?:"socket"|"http";reason?:"save_in_flight"|"gesture";fingerprint?:string;local_fingerprint?:string;ack_canonical_fingerprint?:string;local_canonical_fingerprint?:string;canonical_failed?:boolean;canonical_ms?:number;raster_pixels?:number;raster_layers?:number;local_backup_valid?:boolean;local_backup_chars?:number;local_backup_write_ms?:number;local_backup_failed?:boolean;local_backup_pending?:boolean;work_phase?:"fingerprint"|"draft_serialize"|"revision_receive"|"eraser_geometry"|"eraser_frame"|"eraser_finish"|"ink_raster"|"long_task";pending?:boolean;deferred_version?:number;role?:"owner"|"co_teacher"|"student"|"observer";visibility?:"visible"|"hidden";ink?:boolean;dirty?:boolean;live_type?:string;max_ms?:number;slow_frames?:number;window_ms?:number;uncertainty_ms?:number;event_count?:number;trace_sample_skipped?:number;trace_overload_skipped?:number;traces?:JournalTraceRow[];ink_lifecycle?:InkLifecycleJournalRow[]};
type JournalWindow={started:number;count:number;max:number;last:number;firstVersion:number;version:number};
type JournalWaitReason="save_in_flight"|"gesture";
type JournalSession={inkAckSample?:JournalWindow;waitSamples:Map<JournalWaitReason,JournalWindow>;waitLoggedAt:Map<JournalWaitReason,number>;traceUrgent?:boolean;id:string;userId:string;seq:number;traceSeq:number;traceRows:JournalTraceRow[];traceTimer?:ReturnType<typeof setTimeout>;traceLastCursor:number;traceLastAction:number;traceReceiveWindow:number;traceReceiveCount:number;traceSampleSkipped:number;traceOverloadSkipped:number;traceStatsAt:number;revisionReceived:Set<number>;revisionApplied:Set<number>;framePending:Array<(hidden:boolean)=>void>;frameScheduled:boolean;started:number;dropped:number;live:Map<string,{started:number;count:number;max:number}>;delivery:Map<string,{started:number;count:number;max:number;uncertainty:number}>};
type JournalRow=SyncJournalEvent&{session_id:string;sequence:number;occurred_at_ms:number;session_elapsed_ms:number;build_id:string;platform:"web"|"android"|"ios";dropped_count:number;first_version?:number;sequence_end?:number;last_occurred_at_ms?:number;event_count?:number};
type JournalQueue={userId:string;rows:JournalRow[];timer?:ReturnType<typeof setTimeout>;timerAt?:number;sending?:Promise<void>;nextSendAt:number;failures:number;expiresAt?:number};
// Match the server's 5s actor/board limit. A busy lesson generates more
// than eight small metadata rows/s; drain larger bounded batches instead of
// issuing more requests. Byte ceiling also covers the larger trace rows.
const JOURNAL_BATCH_ROWS=120,JOURNAL_MAX_CHARS=360_000,JOURNAL_QUEUE_ROWS=480;
const syncJournalQueues=new Map<string,JournalQueue>();
const journalSessions=new Map<string,JournalSession>();
const journalBuild=String(import.meta.env.VITE_LEKTRUS_JOURNAL_BUILD||"lektrus-sync-journal-v2-2026-11-28");
const journalClock=()=>globalThis.performance?.now?.()??Date.now();
function journalSession(boardId:string,userId:string){
  let state=journalSessions.get(boardId);
  if(!state){
    const id=globalThis.crypto?.randomUUID?.()??Array.from({length:4},()=>Math.floor(Math.random()*0x100000000).toString(16).padStart(8,"0")).join("");
    state={id,userId,waitSamples:new Map(),waitLoggedAt:new Map(),seq:0,traceSeq:0,traceRows:[],traceLastCursor:-Infinity,traceLastAction:-Infinity,traceReceiveWindow:0,traceReceiveCount:0,traceSampleSkipped:0,traceOverloadSkipped:0,traceStatsAt:journalClock(),revisionReceived:new Set(),revisionApplied:new Set(),framePending:[],frameScheduled:false,started:journalClock(),dropped:0,live:new Map(),delivery:new Map()};
    journalSessions.set(boardId,state);
  }
  return state;
}
// Journals are ephemeral board-session data, not an account-wide activity log.
function discardJournalQueue(boardId:string,state:JournalQueue){
  clearTimeout(state.timer);state.timer=undefined;state.rows.length=0;
  if(syncJournalQueues.get(boardId)===state)syncJournalQueues.delete(boardId);
}
function clearBoardJournals(){
  reconcileDocumentReads.clear();
  for(const session of journalSessions.values())clearTimeout(session.traceTimer);
  journalSessions.clear();
  for(const [boardId,queue] of syncJournalQueues)discardJournalQueue(boardId,queue);
}
function trimJournal(boardId:string,state:JournalQueue){
  // Reserve the bounded queue for failures, lifecycle and convergence records
  // before routine trace samples when a burst exceeds its capacity.
  const dropped:JournalRow[]=[];
  while(state.rows.length>JOURNAL_QUEUE_ROWS){
    const routine=state.rows.findIndex(row=>["action_trace_batch","revision_applied","revision_deferred","revision_presented","live_dispatch_sample","live_delivery_sample"].includes(row.event));
    dropped.push(...state.rows.splice(routine<0?0:routine,1));
  }
  const current=journalSessions.get(boardId);
  if(current)current.dropped+=dropped.filter(row=>row.session_id===current.id).reduce((sum,row)=>sum+(row.event_count??1),0);
}
function scheduleJournal(boardId:string,state:JournalQueue){
  if(syncJournalQueues.get(boardId)!==state||state.sending)return;
  if(state.expiresAt!==undefined&&Date.now()>=state.expiresAt){discardJournalQueue(boardId,state);return;}
  // Drain a busy lesson at a bounded rate rather than overflowing the local
  // queue while the normal 15-second batching timer waits.
  const delay=Math.min(Math.max(state.rows.length>=40?5500:15000,state.nextSendAt-Date.now()),state.expiresAt===undefined?Infinity:Math.max(0,state.expiresAt-Date.now()));
  const due=Date.now()+delay;
  if(state.timer!==undefined){
    if((state.timerAt??Infinity)<=due)return;
    clearTimeout(state.timer);
  }
  state.timerAt=due;
  state.timer=setTimeout(()=>{state.timer=undefined;state.timerAt=undefined;void flushJournal(boardId,state)},delay);
  (state.timer as unknown as {unref?:()=>void})?.unref?.();
}
function flushJournal(boardId:string,state:JournalQueue):Promise<void>{
  if(state.sending)return state.sending;
  if(syncJournalQueues.get(boardId)!==state||loadSession()?.user.id!==state.userId||
     state.expiresAt!==undefined&&Date.now()>=state.expiresAt){
    discardJournalQueue(boardId,state);return Promise.resolve();
  }
  if(Date.now()<state.nextSendAt){scheduleJournal(boardId,state);return Promise.resolve();}
  if(state.timer!==undefined){clearTimeout(state.timer);state.timer=undefined;}
  if(!state.rows.length)return Promise.resolve();
  let count=0,chars=0;
  while(count<Math.min(state.rows.length,JOURNAL_BATCH_ROWS)){
    const size=JSON.stringify(state.rows[count]).length+64;
    if(count&&chars+size>JOURNAL_MAX_CHARS)break;
    chars+=size;count++;
  }
  const rows=state.rows.splice(0,count);
  const current=journalSessions.get(boardId);
  for(const row of rows)if(current?.id===row.session_id)row.dropped_count=current.dropped;
  state.sending=(async()=>{
    try{
      // Diagnostic uploads are deliberately non-authoritative. Never let a
      // journal POST rotate or revoke the live board socket bearer.
      const session=loadSession();
      if(!session||session.user.id!==state.userId||session.expires_at*1000-Date.now()<=20000||refreshInFlight)
        throw new SelfhostHttpError(503,"Journal waiting for active session");
      const response=await rawRequest("/api/v1/boards/"+encodeURIComponent(boardId)+"/sync-journal",
        {method:"POST",redirect:"error",body:JSON.stringify({events:rows})},session.access_token,8000);
      // Do not parse arbitrary error bodies or dispatch global auth/billing
      // notifications. Native HTTP already disables redirects.
      if(response.status===401)throw new SelfhostHttpError(503,"Journal waiting for token renewal");
      if(!response.ok)throw new SelfhostHttpError(response.status,"Diagnostic upload rejected");
      // A server can keep the valid rows of a partially invalid batch.
      // Account for the rejected rows without replaying successful ones.
      const result=await response.json().catch(()=>null);
      if(current&&result&&Number.isSafeInteger(result.rejected)&&result.rejected>0&&result.rejected<=rows.length)
        current.dropped+=result.rejected;
      state.failures=0;
    }
    catch(error){
      if(syncJournalQueues.get(boardId)!==state)return;
      state.failures=Math.min(4,state.failures+1);
      const retryable=!(error instanceof SelfhostHttpError)||error.status===408||error.status===429||error.status>=500;
      if(retryable){
        state.rows=[...rows,...state.rows];trimJournal(boardId,state);
      }else if(current){current.dropped+=rows.filter(row=>row.session_id===current.id).reduce((sum,row)=>sum+(row.event_count??1),0);}
    }
  })().finally(()=>{
    state.sending=undefined;
    if(syncJournalQueues.get(boardId)!==state)return;
    state.nextSendAt=Date.now()+(state.failures?Math.min(60000,5000*2**state.failures):5500);
    if(state.rows.length)scheduleJournal(boardId,state);
    else discardJournalQueue(boardId,state);
  });
  return state.sending;
}
export function selfhostLogBoardSync(boardId:string,event:SyncJournalEvent){
  const session=journalSessions.get(boardId);
  const userId=loadSession()?.user.id;
  if(!session||!userId||session.userId!==userId)return;
  let queue=syncJournalQueues.get(boardId);
  if(!queue||queue.userId!==userId||queue.expiresAt!==undefined&&Date.now()>=queue.expiresAt){
    if(queue)discardJournalQueue(boardId,queue);
    queue={userId,rows:[],nextSendAt:0,failures:0};syncJournalQueues.set(boardId,queue);
  }
  queue.expiresAt=undefined;
  const now=Date.now(),platform=Capacitor.getPlatform();
  const sequence=++session.seq;
  const previous=queue.rows[queue.rows.length-1];
  // A contiguous burst of identical revision outcomes is one bounded range.
  // Preserve both endpoints and sequence numbers, not a fabricated event time.
  if(previous&&previous.session_id===session.id&&previous.event===event.event&&
     (event.event==="revision_applied"||event.event==="revision_deferred"||event.event==="revision_presented")&&
     previous.transport===event.transport&&typeof event.version==="number"&&
     previous.version===event.version-1&&now-previous.occurred_at_ms<=5000&&
     (previous.sequence_end??previous.sequence)===sequence-1){
    previous.first_version??=previous.version;
    previous.version=event.version;
    previous.sequence_end=sequence;
    previous.last_occurred_at_ms=now;
    previous.event_count=(previous.event_count??1)+1;
  }else queue.rows.push({...event,session_id:session.id,sequence,occurred_at_ms:now,
    session_elapsed_ms:Math.max(0,Math.round(journalClock()-session.started)),build_id:journalBuild,
    platform:platform==="android"||platform==="ios"?platform:"web",dropped_count:session.dropped});
  trimJournal(boardId,queue);
  if(event.event==="network_online"&&!queue.sending){
    // Reconnected browser can deliver its offline/online pair promptly at
    // the same rate limit rather than waiting for the normal idle batch.
    const delay=Math.max(0,queue.nextSendAt-Date.now());
    if(!queue.timer||queue.timerAt===undefined||queue.timerAt>Date.now()+delay){
      clearTimeout(queue.timer);
      queue.timerAt=Date.now()+delay;
      const state=queue;
      queue.timer=setTimeout(()=>{state.timer=undefined;state.timerAt=undefined;void flushJournal(boardId,state)},delay);
    }
  }else scheduleJournal(boardId,queue);
}
const journalLiveTypes=new Set(["cursor","ink_motion","ink_motion_ack","live_ink","live_erase","object_transform","object_preview","editor_mutation"]);
function journalLiveDispatch(boardId:string,kind:string,elapsed:number){
  const session=journalSessions.get(boardId);
  if(!session||!journalLiveTypes.has(kind))return;
  const now=journalClock();
  let sample=session.live.get(kind);
  if(!sample){sample={started:now,count:0,max:0};session.live.set(kind,sample);}
  sample.count++;sample.max=Math.max(sample.max,elapsed);
  if(now-sample.started>=5000||sample.count>=2000){
    selfhostLogBoardSync(boardId,{event:"live_dispatch_sample",live_type:kind,count:sample.count,
      max_ms:Math.max(0,Math.round(sample.max)),window_ms:Math.max(0,Math.round(now-sample.started))});
    session.live.delete(kind);
  }
}
// This estimates server ingress -> receiving WebSocket callback, NOT
// sender pointer -> painted frame. Keep clock uncertainty visible.
const journalDeliveryTypes=new Set(["ink_motion","live_ink","live_erase","object_transform"]);
export function selfhostEstimateDelivery(clock:{at:number;serverMs:number;uncertainty:number},now:number,received:number){
  const age=now-clock.at;
  if(age<0||age>60000)return null;
  const estimate=clock.serverMs+age-received;
  if(!Number.isFinite(estimate)||estimate< -clock.uncertainty||estimate>60000)return null;
  return Math.max(0,Math.round(estimate));
}
function flushJournalDelivery(boardId:string,kind:string,sample:{started:number;count:number;max:number;uncertainty:number},now:number){
  selfhostLogBoardSync(boardId,{event:"live_delivery_sample",live_type:kind,count:sample.count,
    max_ms:sample.max,uncertainty_ms:Math.ceil(sample.uncertainty),window_ms:Math.max(0,Math.round(now-sample.started))});
}
function journalLiveDelivery(boardId:string,kind:string,elapsed:number,uncertainty:number){
  const session=journalSessions.get(boardId);
  if(!session)return;
  const now=journalClock();
  let sample=session.delivery.get(kind);
  if(!sample){sample={started:now,count:0,max:0,uncertainty:0};session.delivery.set(kind,sample);}
  sample.count++;sample.max=Math.max(sample.max,elapsed);sample.uncertainty=Math.max(sample.uncertainty,uncertainty);
  if(now-sample.started>=5000||sample.count>=2000){
    flushJournalDelivery(boardId,kind,sample,now);session.delivery.delete(kind);
  }
}
type InkLifecycleJournalRow={reason:string;count:number;first_at_ms:number;last_at_ms:number;version:number;motion_seq:number;motion_client_id:string;sender_id:string;clock:"server"|"device";uncertainty_ms?:number};
type JournalClockEstimate={at:number;serverMs:number;uncertainty:number};
const journalBoardClocks=new Map<string,JournalClockEstimate>();
type TraceEnvelope={trace_id:string;action_at_ms:number;sent_at_ms:number;sender_clock:"server"|"device";sender_uncertainty_ms?:number;motion_seq?:number;motion_client_id?:string};
type SyncTraceRow=TraceEnvelope&{kind:string;phase:"sent"|"received"|"frame";sender_id?:string;server_received_at_ms?:number;server_relay_at_ms?:number;received_at_ms?:number;frame_at_ms?:number;receiver_clock?:"server"|"device";receiver_uncertainty_ms?:number;frame_status?:"model_applied"|"after_dispatch"|"hidden"|"unobserved";frame_clock?:"server"|"device";frame_uncertainty_ms?:number};
type RevisionTraceRow={kind:"document_revision";trace_id:string;version:number;phase:"received"|"applied"|"frame"|"ack";sender_id?:string;server_committed_at_ms?:number;server_revision_at_ms?:number;time_ms:number;request_started_at_ms?:number;clock:"server"|"device";uncertainty_ms?:number;frame_status?:"model_applied"|"hidden"|"unobserved"};
type JournalTraceRow=SyncTraceRow|RevisionTraceRow;
const tracedKinds=new Set(["cursor","ink_motion","live_ink","live_erase","object_transform","object_preview","editor_mutation"]);
const TRACE_ACTION_INTERVAL_MS=250,TRACE_CURSOR_INTERVAL_MS=1000,TRACE_RECEIVE_LIMIT=16,TRACE_BUFFER_LIMIT=128;
function traceBacklogged(boardId:string){
  const queue=syncJournalQueues.get(boardId);
  return !!queue&&queue.rows.length>=80;
}
const traceApplied=new WeakSet<object>();
// A board handler may explicitly confirm that the remote model changed.
export function selfhostMarkBoardTraceApplied(event:object){traceApplied.add(event);}
function traceUtc(at:number,clock:JournalClockEstimate|null){
  if(clock&&Math.abs(at-clock.at)<=60000)return {ms:Math.round(clock.serverMs+at-clock.at),source:"server" as const,uncertainty:Math.ceil(clock.uncertainty)};
  return {ms:Math.round(Date.now()+at-journalClock()),source:"device" as const,uncertainty:undefined};
}
export function selfhostJournalInkLifecycle(boardId:string,samples:readonly import("./boardInkMotion").InkLifecycleSample[]){
  if(!samples.length||!journalSessions.has(boardId))return;
  const clock=journalBoardClocks.get(boardId)??null;
  const rows=samples.map(sample=>{
    const first=traceUtc(sample.firstAt,clock),last=traceUtc(sample.lastAt,clock);
    return {reason:sample.reason,count:sample.count,first_at_ms:first.ms,last_at_ms:last.ms,
      version:sample.version,motion_seq:sample.seq,motion_client_id:sample.client,sender_id:sample.user,
      clock:first.source===last.source?last.source:"device" as const,uncertainty_ms:last.uncertainty};
  });
  selfhostLogBoardSync(boardId,{event:"ink_lifecycle",ink_lifecycle:rows});
}
function prepareSyncTrace(boardId:string,frame:Record<string,unknown>,actionAt:number|undefined,clock:JournalClockEstimate|null):TraceEnvelope|null{
  const session=journalSessions.get(boardId);
  if(!session||!tracedKinds.has(String(frame.type)))return null;
  const now=journalClock();
  if(traceBacklogged(boardId)||session.traceRows.length>=TRACE_BUFFER_LIMIT){session.traceOverloadSkipped++;return null;}
  const cursor=frame.type==="cursor";
  if(now-(cursor?session.traceLastCursor:session.traceLastAction)<(cursor?TRACE_CURSOR_INTERVAL_MS:TRACE_ACTION_INTERVAL_MS)){
    session.traceSampleSkipped++;return null;
  }
  if(cursor)session.traceLastCursor=now;else session.traceLastAction=now;
  const sent=traceUtc(now,clock);
  const action=traceUtc(typeof actionAt==="number"&&Number.isFinite(actionAt)&&actionAt<=now&&now-actionAt<=60000?actionAt:now,clock);
  return {trace_id:session.id+":"+ (++session.traceSeq),action_at_ms:action.ms,sent_at_ms:sent.ms,
    sender_clock:sent.source,...(sent.uncertainty!==undefined?{sender_uncertainty_ms:sent.uncertainty}:{}),
    ...(frame.type==="ink_motion"&&typeof frame.seq==="number"&&typeof frame.client_id==="string"?{motion_seq:frame.seq,motion_client_id:frame.client_id}:{})};
}
function flushSyncTraces(boardId:string,session:JournalSession,final=false){
  const urgent=session.traceUrgent;
  clearTimeout(session.traceTimer);session.traceTimer=undefined;session.traceUrgent=false;
  if(journalSessions.get(boardId)!==session)return;
  // Admission is already bounded. Keep the metadata already collected;
  // trimJournal reserves space for important events if the queue fills.
  while(session.traceRows.length){
    const traces=session.traceRows.splice(0,32);
    selfhostLogBoardSync(boardId,{event:"action_trace_batch",traces,event_count:traces.length});
  }
  const now=journalClock();
  if((final||now-session.traceStatsAt>=15000)&&(session.traceSampleSkipped||session.traceOverloadSkipped)){
    selfhostLogBoardSync(boardId,{event:"action_trace_stats",trace_sample_skipped:session.traceSampleSkipped,
      trace_overload_skipped:session.traceOverloadSkipped});
    session.traceSampleSkipped=0;session.traceOverloadSkipped=0;session.traceStatsAt=now;
  }
  if(final||!urgent)flushJournalWindows(boardId,session);
}
function journalTrace(boardId:string,trace:JournalTraceRow){
  const session=journalSessions.get(boardId);
  if(!session)return;
  if(traceBacklogged(boardId)||session.traceRows.length>=TRACE_BUFFER_LIMIT){session.traceOverloadSkipped++;return;}
  session.traceRows.push(trace);
  // Drain a busy metadata buffer into the same bounded upload queue before
  // its 5-second timer fills up. This never sends an extra HTTP request.
  if(session.traceRows.length>=96&&!session.traceUrgent){
    clearTimeout(session.traceTimer);session.traceUrgent=true;
    session.traceTimer=setTimeout(()=>flushSyncTraces(boardId,session),0);
    (session.traceTimer as unknown as {unref?:()=>void})?.unref?.();
  }else if(session.traceTimer===undefined){
    session.traceTimer=setTimeout(()=>flushSyncTraces(boardId,session),5000);
    (session.traceTimer as unknown as {unref?:()=>void})?.unref?.();
  }
}
const journalInt=(value:unknown,min:number,max:number):value is number=>
  typeof value==="number"&&Number.isSafeInteger(value)&&value>=min&&value<=max;
const journalUtcValue=(value:unknown):value is number=>journalInt(value,0,253402300799999);
const journalActor=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f-]{36}$/.test(value);
function beginSyncTrace(boardId:string,event:SelfhostLiveEvent,arrival:number,clock:JournalClockEstimate|null):SyncTraceRow|null{
  const session=journalSessions.get(boardId);
  if(!session||!tracedKinds.has(event.type))return null;
  const raw=event as unknown as Record<string,unknown>,wire=raw.sync_trace;
  if(!jsonObject(wire)||typeof wire.trace_id!=="string"||!/^[0-9a-f-]{32,36}:[1-9][0-9]{0,15}$/.test(wire.trace_id)||
     !journalUtcValue(wire.action_at_ms)||!journalUtcValue(wire.sent_at_ms)||
     (wire.sender_clock!=="server"&&wire.sender_clock!=="device"))return null;
  // Accept only documented scalar telemetry. Never spread a network object
  // into a journal record, even when a server or older peer sends extra keys.
  const envelope:TraceEnvelope={trace_id:wire.trace_id,action_at_ms:wire.action_at_ms,sent_at_ms:wire.sent_at_ms,
    sender_clock:wire.sender_clock,
    ...(journalInt(wire.sender_uncertainty_ms,0,2000)?{sender_uncertainty_ms:wire.sender_uncertainty_ms}:{}),
    ...(journalInt(wire.motion_seq,1,Number.MAX_SAFE_INTEGER)?{motion_seq:wire.motion_seq}:{}),
    ...(typeof wire.motion_client_id==="string"&&/^[a-zA-Z0-9_-]{1,96}$/.test(wire.motion_client_id)?{motion_client_id:wire.motion_client_id}:{})};
  if(arrival-session.traceReceiveWindow>=1000){session.traceReceiveWindow=arrival;session.traceReceiveCount=0;}
  if(session.traceReceiveCount>=TRACE_RECEIVE_LIMIT||traceBacklogged(boardId)){session.traceOverloadSkipped++;return null;}
  session.traceReceiveCount++;
  const received=traceUtc(arrival,clock);
  const row:SyncTraceRow={...envelope,kind:event.type,phase:"received",
    sender_id:journalActor(raw.user_id)?raw.user_id:undefined,
    server_received_at_ms:journalUtcValue(raw.server_received_at_ms)?raw.server_received_at_ms:undefined,
    server_relay_at_ms:journalUtcValue(raw.server_relay_at_ms)?raw.server_relay_at_ms:undefined,
    received_at_ms:received.ms,receiver_clock:received.source,receiver_uncertainty_ms:received.uncertainty};
  journalTrace(boardId,row);return row;
}
function finishSyncTrace(boardId:string,event:SelfhostLiveEvent,row:SyncTraceRow,clock:JournalClockEstimate|null){
  const session=journalSessions.get(boardId);
  if(!session)return;
  // No forced repaint, layout measurement or per-packet animation loop.
  enqueueTraceFrame(boardId,session,hidden=>{
    if(hidden){journalTrace(boardId,{...row,phase:"frame",frame_status:"hidden"});return;}
    const stamp=traceUtc(journalClock(),clock);
    journalTrace(boardId,{...row,phase:"frame",frame_at_ms:stamp.ms,frame_clock:stamp.source,
      frame_uncertainty_ms:stamp.uncertainty,frame_status:traceApplied.has(event)?"model_applied":"after_dispatch"});
  });
}
function enqueueTraceFrame(boardId:string,session:JournalSession,callback:(hidden:boolean)=>void){
  if(typeof document==="undefined"||document.hidden||typeof requestAnimationFrame!=="function"){callback(true);return;}
  if(session.framePending.length>=32){session.traceOverloadSkipped++;return;}
  session.framePending.push(callback);
  if(session.frameScheduled)return;
  session.frameScheduled=true;
  // At most one pair of callbacks per board per rendering opportunity.
  requestAnimationFrame(()=>{
    const batch=session.framePending.splice(0);
    requestAnimationFrame(()=>{
      if(journalSessions.get(boardId)!==session)return;
      session.frameScheduled=false;
      for(const complete of batch)complete(document.hidden);
      // Callbacks received after the first frame belong to the next batch.
      if(session.framePending.length){
        const next=session.framePending.shift()!;
        enqueueTraceFrame(boardId,session,next);
      }
    });
  });
}
// Durable revision traces are small metadata records, not document copies.
function rememberRevision(set:Set<number>,version:number){
  if(set.has(version))return false;
  set.add(version);
  if(set.size>4096)set.delete(set.values().next().value!);
  return true;
}
type RevisionTraceDocument={version:number;updated_by?:string|null;updated_at?:string|null;committed_at_ms?:number};
function revisionTraceRow(boardId:string,row:RevisionTraceDocument,phase:RevisionTraceRow["phase"],requestStart?:number):RevisionTraceRow{
  const clock=journalBoardClocks.get(boardId)??null,now=journalClock(),stamp=traceUtc(now,clock);
  const committed=journalUtcValue(row.committed_at_ms)?row.committed_at_ms:undefined;
  const revisionStarted=row.updated_at?Date.parse(row.updated_at):NaN;
  return {kind:"document_revision",trace_id:"revision:"+row.version,version:row.version,phase,
    ...(row.updated_by?{sender_id:row.updated_by}:{}),
    ...(committed!==undefined?{server_committed_at_ms:committed}:{}),
    ...(journalUtcValue(revisionStarted)?{server_revision_at_ms:revisionStarted}:{}),
    time_ms:stamp.ms,clock:stamp.source,uncertainty_ms:stamp.uncertainty,
    ...(requestStart!==undefined?{request_started_at_ms:traceUtc(requestStart,clock).ms}:{})};
}
export function selfhostJournalRevisionReceived(boardId:string,row:RevisionTraceDocument){
  const session=journalSessions.get(boardId);
  if(session&&rememberRevision(session.revisionReceived,row.version))journalTrace(boardId,revisionTraceRow(boardId,row,"received"));
}
export function selfhostJournalRevisionApplied(boardId:string,row:RevisionTraceDocument){
  const session=journalSessions.get(boardId);
  if(!session||!rememberRevision(session.revisionApplied,row.version))return;
  journalTrace(boardId,revisionTraceRow(boardId,row,"applied"));
  if(traceBacklogged(boardId))return;
  enqueueTraceFrame(boardId,session,hidden=>{
    journalTrace(boardId,{...revisionTraceRow(boardId,row,"frame"),frame_status:hidden?"hidden":"model_applied"});
  });
}
function addJournalWindow(sample:JournalWindow|undefined,firstVersion:number,version:number,elapsed:number,now:number):JournalWindow{
  const result=sample??{started:now,count:0,max:0,last:0,firstVersion,version};
  result.count++;result.max=Math.max(result.max,elapsed);result.last=elapsed;result.version=version;
  return result;
}
function emitJournalWindow(boardId:string,event:"ink_ack_sample"|"revision_wait_sample",sample:JournalWindow,now:number,reason?:JournalWaitReason){
  selfhostLogBoardSync(boardId,{event,count:sample.count,expected_version:sample.firstVersion,version:sample.version,
    elapsed_ms:sample.last,max_ms:sample.max,window_ms:Math.max(0,Math.round(now-sample.started)),...(reason?{reason}:{})});
}
function flushJournalWindows(boardId:string,session:JournalSession){
  const now=journalClock();
  if(session.inkAckSample){emitJournalWindow(boardId,"ink_ack_sample",session.inkAckSample,now);session.inkAckSample=undefined;}
  for(const [reason,sample] of session.waitSamples)emitJournalWindow(boardId,"revision_wait_sample",sample,now,reason);
  session.waitSamples.clear();
}
export function selfhostJournalRevisionWaitStarted(boardId:string,version:number,reason:JournalWaitReason){
  const session=journalSessions.get(boardId);if(!session)return;
  const now=journalClock();
  if(now-(session.waitLoggedAt.get(reason)??-Infinity)>=5000){
    session.waitLoggedAt.set(reason,now);
    selfhostLogBoardSync(boardId,{event:"revision_waiting",version,reason});
  }
}
export function selfhostJournalRevisionWaitSettled(boardId:string,firstVersion:number,version:number,elapsed:number,reason:JournalWaitReason){
  const session=journalSessions.get(boardId);if(!session)return;
  const now=journalClock();
  const sample=addJournalWindow(session.waitSamples.get(reason),firstVersion,version,elapsed,now);
  session.waitSamples.set(reason,sample);
  // Preserve every abnormally long wait; aggregate routine own ACK echoes.
  if(elapsed>=500)selfhostLogBoardSync(boardId,{event:"revision_settled",expected_version:firstVersion,version,elapsed_ms:elapsed,reason});
  if(now-sample.started>=5000){emitJournalWindow(boardId,"revision_wait_sample",sample,now,reason);session.waitSamples.delete(reason);}
}
function journalRevisionAck(boardId:string,version:number,started:number,userId:string|undefined,ink=false){
  const session=journalSessions.get(boardId);if(!session)return;
  journalTrace(boardId,revisionTraceRow(boardId,{version,updated_by:userId},"ack",started));
  if(!ink)return;
  const now=journalClock(),elapsed=Math.max(0,Math.round(now-started));
  const sample=addJournalWindow(session.inkAckSample,version,version,elapsed,now);
  session.inkAckSample=sample;
  if(now-sample.started>=5000){emitJournalWindow(boardId,"ink_ack_sample",sample,now);session.inkAckSample=undefined;}
}
export function selfhostStartBoardJournal(boardId:string,role:SyncJournalEvent["role"]){
  const userId=loadSession()?.user.id;
  if(!userId)return ()=>{};
  const previous=journalSessions.get(boardId);
  if(previous)clearTimeout(previous.traceTimer);
  journalSessions.delete(boardId);
  const session=journalSession(boardId,userId);
  selfhostLogBoardSync(boardId,{event:"session_start",role,visibility:document.hidden?"hidden":"visible"});
  const networkOffline=()=>selfhostLogBoardSync(boardId,{event:"network_offline"});
  const networkOnline=()=>selfhostLogBoardSync(boardId,{event:"network_online"});
  window.addEventListener("offline",networkOffline);
  window.addEventListener("online",networkOnline);
  return ()=>{
    window.removeEventListener("offline",networkOffline);
    window.removeEventListener("online",networkOnline);
    if(!session||journalSessions.get(boardId)!==session)return;
    session.traceOverloadSkipped+=session.framePending.length;
    session.framePending.length=0;
    flushSyncTraces(boardId,session,true);
    flushJournalWindows(boardId,session);
    const now=journalClock();
    for(const [kind,sample] of session.delivery)flushJournalDelivery(boardId,kind,sample,now);
    selfhostLogBoardSync(boardId,{event:"session_end",visibility:document.hidden?"hidden":"visible"});
    journalSessions.delete(boardId);
    const queue=syncJournalQueues.get(boardId);
    if(queue){
      // Allow a final bounded drain but never keep retrying a closed lesson.
      queue.expiresAt=Date.now()+60000;
      clearTimeout(queue.timer);queue.timer=undefined;
      void flushJournal(boardId,queue);
    }
  };
}
export async function selfhostExportBoardSync(boardId:string){
  // Explicit admin export can wait for the local queue, without blocking
  // editing or violating the server's rate limit. Other browsers still
  // send autonomously; expose any remaining local backlog/drops honestly.
  const session=journalSessions.get(boardId);if(session){flushSyncTraces(boardId,session);flushJournalWindows(boardId,session);}
  const deadline=Date.now()+13000;
  for(let attempts=0;attempts<4;attempts++){
    const queue=syncJournalQueues.get(boardId);
    if(!queue||queue.failures||(!queue.rows.length&&!queue.sending))break;
    if(!queue.sending){
      const wait=Math.max(0,queue.nextSendAt-Date.now());
      if(Date.now()+wait>=deadline)break;
      if(wait)await new Promise<void>(resolve=>setTimeout(resolve,wait));
    }
    await flushJournal(boardId,queue);
    if(Date.now()>=deadline)break;
  }
  const queue=syncJournalQueues.get(boardId);
  const report=await selfhostRequest<unknown>("/api/v1/boards/"+encodeURIComponent(boardId)+"/sync-journal");
  return jsonObject(report)?{...report,exporting_client:{
    buffered_rows:queue?.rows.length??0,sending:!!queue?.sending,dropped_count:session?.dropped??0,
    other_clients_may_still_be_buffered:true}}:report;
}

export function selfhostWatchDocument(
  boardId:string,currentVersion:()=>number,onDocument:(row:SelfhostDocument)=>unknown,
  onStatus:(status:SelfhostRealtimeStatus)=>void,
  heldVersion:()=>number=()=>-1,
):()=>void{
  const controller=new AbortController();
  let target=-1;
  let delivered=-1;
  // Retain the last accepted receive-side snapshot. Outgoing ACKs, another
  // board read or conflict recovery may replace the writer's global cache.
  // They must not prevent this socket from applying its next exact patch.
  let receiveBase= documentBase?.boardId===boardId&&documentBase.userId===loadSession()?.user.id?documentBase:null;
  const rememberReceived=(row:SelfhostDocument)=>{
    const userId=loadSession()?.user.id;
    if(userId&&row.document&&(!receiveBase||receiveBase.userId!==userId||row.version>=receiveBase.version))
      receiveBase={boardId,userId,version:row.version,document:row.document};
  };
  let timer:ReturnType<typeof setTimeout>|undefined;
  let reading=false;
  let failures=0;
  let status:SelfhostRealtimeStatus="reconnecting";
  let pollTimer:ReturnType<typeof setTimeout>|undefined;
  let polling=false;
  let pollHintVersion:number|undefined,lastPollAt=-Infinity;
  let queuedPollHint:number|undefined;
  let accessDenied=false;
  let forceFullRead=false;
  const committedCursors=new Map<string,{version:number;cursor:SelfhostCommittedCursor}>();
  const attachCursors=(row:SelfhostDocument):SelfhostDocument=>{
    const cursors:SelfhostCommittedCursor[]=[];
    for(const entry of committedCursors.values()){if(entry.version<=row.version)cursors.push(entry.cursor)}
    return cursors.length?{...row,ink_cursors:cursors}:row;
  };
  const acknowledgeCursors=(version:number)=>{
    for(const [id,entry] of committedCursors)if(entry.version<=version)committedCursors.delete(id);
  };
  const schedule=()=>{
    if(controller.signal.aborted||accessDenied||reading||timer!==undefined||
       target<=Math.max(currentVersion(),delivered))return;
    timer=setTimeout(()=>{timer=undefined;void read()},failures?Math.min(8000,500*2**failures):0);
  };
  const read=async()=>{
    if(controller.signal.aborted||accessDenied||target<=Math.max(currentVersion(),delivered))return;
    reading=true;
    try{
      const row=forceFullRead?await selfhostReadDocument(boardId,controller.signal,false):
        await selfhostReadReconcileDocument(boardId,target,controller.signal);
      if(controller.signal.aborted||accessDenied)return;
      if(row.version>Math.max(currentVersion(),delivered)){
        selfhostJournalRevisionReceived(boardId,row);
        if(!row.document||onDocument(attachCursors(row))===false){
          selfhostLogBoardSync(boardId,{event:"revision_rejected",version:row.version,transport:"http"});
          forceFullRead=true;
          throw new Error("Board revision was not applied");
        }
      }
      rememberReceived(row);
      if(row.version>delivered)selfhostLogBoardSync(boardId,{event:currentVersion()>=row.version?"revision_applied":"revision_deferred",version:row.version,transport:"http"});
      acknowledgeCursors(row.version);
      forceFullRead=false;
      delivered=Math.max(delivered,row.version);
      failures=row.version<target?Math.min(failures+1,5):0;
      if(!failures)onStatus(status);
    }catch(error){
      if(controller.signal.aborted)return;
      if(error instanceof SelfhostHttpError&&[401,403,404].includes(error.status)){
        // Permission failure is not delivery. On a successful reconnect,
        // immediately retry the still-unapplied revision.
        forceFullRead=true;
        accessDenied=true;
        onStatus("offline");
        return;
      }
      failures=Math.min(failures+1,5);
      if(status==="online")onStatus("reconnecting");
    }finally{
      reading=false;
      schedule();
      drainPollHint();
    }
  };
  // A healthy socket can still miss a revision notice. A fixed lightweight
  // watchdog cannot be postponed indefinitely by a stream of notifications.
  // Keep at most one probe in flight, even while a full read is running.
  const knownVersion=()=>Math.max(currentVersion(),delivered,target,heldVersion());
  const visibleForPoll=()=>!accessDenied&&(typeof document==="undefined"||!document.hidden);
  const canExpeditePoll=()=>visibleForPoll()&&!reading;
  // A small gap is normal under packet loss. A distant peer claim is
  // untrusted: retain the slower abuse-resistant budget for those hints.
  const nearHint=(version:number)=>version>knownVersion()&&version-knownVersion()<=8;
  const drainPollHint=()=>{
    if(polling||reading)return;
    const hint=queuedPollHint;queuedPollHint=undefined;
    if(hint!==undefined)schedulePoll(hint);
  };
  const schedulePoll=(hintVersion?:number)=>{
    if(controller.signal.aborted)return;
    const expedite=hintVersion!==undefined;
    if(hintVersion!==undefined&&(!visibleForPoll()||hintVersion<=knownVersion()))return;
    if(polling||reading&&expedite){
      // A newer legitimate hint arriving during a GET must not vanish.
      // Ignore distant claims here so they cannot sustain a probe loop.
      if(hintVersion!==undefined&&nearHint(hintVersion))
        queuedPollHint=Math.max(queuedPollHint??-1,hintVersion);
      return;
    }
    if(pollTimer!==undefined){
      if(hintVersion===undefined)return;
      if(pollHintVersion!==undefined){
        const incomingNear=nearHint(hintVersion),pendingNear=nearHint(pollHintVersion);
        // Keep the earlier deadline for equivalent hints; a forged far
        // watermark cannot delay a real nearby committed revision.
        if(pendingNear||!incomingNear){
          if(pendingNear===incomingNear)pollHintVersion=Math.max(pollHintVersion,hintVersion);
          return;
        }
      }
      clearTimeout(pollTimer);
    }
    pollHintVersion=hintVersion;
    pollTimer=setTimeout(async()=>{
      const pendingHint=pollHintVersion;
      pollTimer=undefined;pollHintVersion=undefined;
      if(controller.signal.aborted)return;
      // The window can go into the background or an authoritative revision
      // can arrive during the cooldown. Fall back to the normal watchdog
      // instead of doing an extra read based on a now-obsolete hint.
      if(pendingHint!==undefined&&(!canExpeditePoll()||pendingHint<=knownVersion())){
        schedulePoll();
        return;
      }
      polling=true;lastPollAt=journalClock();
      try{
        const row=await selfhostReadDocumentVersion(boardId,controller.signal);
        if(controller.signal.aborted)return;
        if(Number.isSafeInteger(row.version)&&row.version>=0){
          const restored=accessDenied;
          accessDenied=false;
          target=Math.max(target,row.version);
          if(restored){
            failures=0;
            if(row.version<=currentVersion())onStatus(status);
          }else if(failures&&status==="online"&&target<=currentVersion()&&!reading){
            // A failed read can be overtaken by our own acknowledged write
            // (including the first write on an empty board). No pending
            // revision remains to trigger read() and clear the warning.
            // This successful authenticated watchdog now proves we have the
            // current durable revision AND the socket remains connected.
            failures=0;
            forceFullRead=false;
            onStatus(status);
          }
          // A delivered revision still held by the board (save/gesture) is
          // already available locally. Re-reading its full snapshot every
          // watchdog tick competes with the very save that is blocking it.
          // If the board drops/rejects that held revision, recover normally.
          if(row.version>currentVersion()&&delivered>=row.version&&heldVersion()<row.version){
            delivered=currentVersion();
            forceFullRead=true;
          }
          schedule();
        }
      }catch(error){
        if(controller.signal.aborted)return;
        if(error instanceof SelfhostHttpError&&[401,403,404].includes(error.status)){
          forceFullRead=true;accessDenied=true;onStatus("offline");
        }
      }finally{polling=false;drainPollHint();schedulePoll()}
    },expedite?Math.max(35,(nearHint(hintVersion!)?250:2000)-(journalClock()-lastPollAt)):
      typeof document!=="undefined"&&document.hidden?15000:accessDenied?5000:status==="online"?5000:2500);
  };
  const socket=selfhostSubscribeBoard(boardId,(version,patch)=>{
    if(patch&&version>Math.max(currentVersion(),delivered))selfhostJournalRevisionReceived(boardId,{version,updated_at:patch.updated_at,updated_by:patch.updated_by,committed_at_ms:patch.committed_at_ms});
    target=Math.max(target,version);
    if(patch?.ink_cursor&&version>Math.max(currentVersion(),delivered))committedCursors.set(patch.ink_cursor.user_id,{version,cursor:patch.ink_cursor});
    if(!controller.signal.aborted&&!accessDenied&&!forceFullRead&&patch&&version>Math.max(currentVersion(),delivered)){
      const userId=loadSession()?.user.id;
      const base=receiveBase?.boardId===boardId&&receiveBase.userId===userId&&receiveBase.version===patch.base_version
        ?receiveBase:documentBase;
      if(base&&base.boardId===boardId&&base.userId===userId&&base.version===patch.base_version){
        try{
          const next=applySelfhostDocumentDelta(base.document,patch.delta);
          const row:SelfhostDocument={board_id:boardId,version,document:next,
            updated_at:patch.updated_at,updated_by:patch.updated_by,committed_at_ms:patch.committed_at_ms};
          rememberDocument(boardId,userId,version,next);
          if(onDocument(attachCursors(row))===false){
            selfhostLogBoardSync(boardId,{event:"revision_rejected",version,transport:"socket"});
            forceFullRead=true;
          }else{
            rememberReceived(row);
            selfhostLogBoardSync(boardId,{event:currentVersion()>=version?"revision_applied":"revision_deferred",version,transport:"socket"});
            acknowledgeCursors(version);
            delivered=version;
            failures=0;
            forceFullRead=false;
          }
        }catch{
          // Do not build later patches on a revision the client could not apply.
          forceFullRead=true;
          selfhostLogBoardSync(boardId,{event:"revision_rejected",version,transport:"socket"});
        }
      }
    }
    schedule();
    schedulePoll();
  },next=>{
    const wasOnline=status==="online";
    const wasDenied=accessDenied;
    if(next!==status)selfhostLogBoardSync(boardId,{event:next==="online"?"socket_online":next==="offline"?"socket_offline":"socket_reconnecting"});
    status=next;
    if(next==="online")accessDenied=false;
    if((!wasOnline||wasDenied)&&next==="online"){
      failures=0;
      clearTimeout(timer);timer=undefined;
      schedule();
    }
    onStatus(accessDenied?"offline":next);
    schedulePoll();
  },event=>{
    // A peer watermark is a hint that a revision notice may have been lost.
    // Never adopt its claimed version or turn it into an unbounded read target.
    // Only the authenticated HTTP version probe may raise the target here.
    // The relay excludes the originating socket, not other tabs signed in
    // with the same account. Those tabs need the same recovery path.
    if(event.type==="ink_motion_ack"&&Number.isSafeInteger(event.version))
      schedulePoll(event.version);
  });
  schedulePoll();
  return ()=>{
    controller.abort();
    clearTimeout(timer);clearTimeout(pollTimer);
    socket();
  };
}

export const isSelfhostBackendEnabled = () => SELFHOST_BACKEND_ENABLED;
export const getCachedSelfhostSession = cachedSelfhostSession;
export const getSelfhostSession = selfhostSession;
export const selfhostRenameBoard = (boardId:string,title:string) =>
  selfhostRequest<SelfhostBoard>("/api/v1/boards/"+encodeURIComponent(boardId),{
    method:"PATCH",body:JSON.stringify({title}),
  });
export const selfhostDeleteBoard = (boardId:string) =>
  selfhostRequest<{ok:boolean}>("/api/v1/boards/"+encodeURIComponent(boardId),{method:"DELETE"});
export const selfhostChangeMemberRole = (boardId:string,memberId:string,role:"editor"|"viewer",participant_role?:InvitedParticipantRole) =>
  selfhostRequest<{ok:boolean;role:string}>(
    "/api/v1/boards/"+encodeURIComponent(boardId)+"/members/"+encodeURIComponent(memberId),{
      method:"PATCH",body:JSON.stringify({role,participant_role}),
    });
export const selfhostRemoveMember = (boardId:string,memberId:string) =>
  selfhostRequest<void>(
    "/api/v1/boards/"+encodeURIComponent(boardId)+"/members/"+encodeURIComponent(memberId),
    {method:"DELETE"});
export const selfhostRevokeInvitation = (boardId:string,inviteId:string) =>
  selfhostRequest<void>(
    "/api/v1/boards/"+encodeURIComponent(boardId)+"/invitations/"+encodeURIComponent(inviteId),
    {method:"DELETE"});


// Native education workflows: these endpoints replace the corresponding
// Supabase tables/RPCs in the standard application.
export const selfhostStudents=()=>selfhostRequest<any[]>("/api/v1/students");
export const selfhostSaveStudentProfile=(studentId:string,payload:{note?:string;tags?:string[]})=>
  selfhostRequest<{ok:boolean}>("/api/v1/students/"+encodeURIComponent(studentId)+"/profile",{
    method:"PUT",body:JSON.stringify(payload),
  });
export const selfhostStudentSessions=(studentId:string)=>
  selfhostRequest<any[]>("/api/v1/students/"+encodeURIComponent(studentId)+"/sessions");
export const selfhostSaveStudentSession=(session:{
  id:string;studentId:string;boardId:string;date:string;durationMinutes:number;
  topic:string;homework:string;result:string;
})=>selfhostRequest<{ok:boolean}>("/api/v1/student-sessions/"+encodeURIComponent(session.id),{
  method:"PUT",body:JSON.stringify({
    id:session.id,student_id:session.studentId,board_id:session.boardId||null,
    date:session.date,duration_minutes:session.durationMinutes,topic:session.topic,
    homework:session.homework,result:session.result,
  }),
});
export const selfhostDeleteStudentSession=(id:string)=>
  selfhostRequest<void>("/api/v1/student-sessions/"+encodeURIComponent(id),{method:"DELETE"});

export const selfhostAssignments=()=>selfhostRequest<any[]>("/api/v1/assignments");
export const selfhostCreateAssignment=(assignment:{
  id:string;studentId:string;boardId:string;title:string;description:string;
  dueAt:string|null;maxScore:number;
})=>selfhostRequest<{ok:boolean;id:string}>("/api/v1/assignments",{
  method:"POST",body:JSON.stringify({
    id:assignment.id,student_id:assignment.studentId,board_id:assignment.boardId||null,
    title:assignment.title,description:assignment.description,due_at:assignment.dueAt,
    max_score:assignment.maxScore,
  }),
});
export const selfhostDeleteAssignment=(id:string)=>
  selfhostRequest<void>("/api/v1/assignments/"+encodeURIComponent(id),{method:"DELETE"});
export const selfhostSubmitAssignment=(id:string,content:string)=>
  selfhostRequest<{ok:boolean}>("/api/v1/assignments/"+encodeURIComponent(id)+"/submit",{
    method:"POST",body:JSON.stringify({content}),
  });
export const selfhostReviewAssignment=(id:string,score:number|null,feedback:string)=>
  selfhostRequest<{ok:boolean}>("/api/v1/assignments/"+encodeURIComponent(id)+"/review",{
    method:"POST",body:JSON.stringify({score,feedback}),
  });

export const selfhostSchedule=()=>selfhostRequest<any[]>("/api/v1/schedule");
export const selfhostCreateSchedule=(items:Array<{
  id:string;studentId:string;boardId:string;title:string;startsAt:string;
  durationMinutes:number;recurrence:"none"|"weekly";recurrenceGroupId:string|null;note:string;
}>)=>selfhostRequest<{ok:boolean;created:number}>("/api/v1/schedule",{
  method:"POST",body:JSON.stringify({items:items.map(item=>({
    id:item.id,student_id:item.studentId,board_id:item.boardId||null,
    title:item.title,starts_at:item.startsAt,duration_minutes:item.durationMinutes,
    recurrence:item.recurrence,recurrence_group_id:item.recurrenceGroupId,note:item.note,
    status:"planned",
  }))}),
});
export const selfhostUpdateSchedule=(id:string,patch:Record<string,unknown>)=>
  selfhostRequest<{ok:boolean}>("/api/v1/schedule/"+encodeURIComponent(id),{
    method:"PATCH",body:JSON.stringify(patch),
  });
export const selfhostDeleteSchedule=(id:string,series=false,groupId:string|null=null)=>
  selfhostRequest<void>("/api/v1/schedule/"+encodeURIComponent(id)+
    (series&&groupId?"?series=true&group_id="+encodeURIComponent(groupId):""),{method:"DELETE"});
export const selfhostMarkScheduleStarted=(id:string)=>
  selfhostRequest<{ok:boolean}>("/api/v1/schedule/"+encodeURIComponent(id)+"/start",{method:"POST",body:"{}"});
export const selfhostCompleteSchedule=(id:string)=>
  selfhostRequest<{ok:boolean}>("/api/v1/schedule/"+encodeURIComponent(id)+"/complete",{method:"POST",body:"{}"});

export const selfhostActiveLesson=(boardId:string)=>
  selfhostRequest<any|null>("/api/v1/boards/"+encodeURIComponent(boardId)+"/lessons/active");
export const selfhostStartLesson=(boardId:string,studentId:string,topic:string,scheduleId?:string|null)=>
  selfhostRequest<any>("/api/v1/boards/"+encodeURIComponent(boardId)+"/lessons",{
    method:"POST",body:JSON.stringify({student_id:studentId,topic,schedule_id:scheduleId||null}),
  });
export const selfhostFinishLesson=(lessonId:string,result:string,homework:string)=>
  selfhostRequest<{ok:boolean;minutes:number}>("/api/v1/lessons/"+encodeURIComponent(lessonId)+"/finish",{
    method:"POST",body:JSON.stringify({result,homework}),
  });

export type VNextBoardMetadata={revision:number;title:string;subject:string;background:import("./boardModel").BoardBackground;backgroundShared:boolean};
export type VNextMetadataPatch=Partial<Pick<VNextBoardMetadata,"title"|"subject"|"backgroundShared">>&{background?:Partial<VNextBoardMetadata["background"]>};
export const selfhostVNextMetadata=(boardId:string,epoch:number,patch?:VNextMetadataPatch)=>selfhostRequest<VNextBoardMetadata>(`/api/v1/boards/${encodeURIComponent(boardId)}/ink-vnext/metadata?epoch=${epoch}`,patch?{method:"PATCH",body:JSON.stringify(patch)}:{});

export function replaceNativeDocument(board:string,document:import("./boardModel").DocumentData,
  expected:{epoch:number;head:number;revision:number;initial?:boolean}){
  const params=new URLSearchParams(Object.entries(expected).map(([k,v])=>[k,String(v)]));
  return selfhostRequest<{backup:{id:string;title:string}|null;sequence:number;metadata:VNextBoardMetadata}>(
    `/api/v1/boards/${encodeURIComponent(board)}/ink-vnext/replace?${params}`,
    {method:"POST",body:JSON.stringify(document)},120000);
}
