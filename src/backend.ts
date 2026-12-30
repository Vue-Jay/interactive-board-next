import {NATIVE_LINK_SCHEME} from "./nativeChannel";
import { Capacitor } from "@capacitor/core";
import { LEKTRUS_LOCAL_TEST_MODE } from "./lektrusLocalTestMode";
import { SELFHOST_BACKEND_ENABLED } from "./selfhostApi";

export type BackendSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: {
    id: string;
    email?: string;
    user_metadata?: Record<string, unknown>;
    created_at?: string;
  };
};

// Optional public hosting configuration. It is loaded by index.html before Vite modules.
// Only anon/publishable client values may be supplied here, never a service_role key.
declare global { interface Window { __LEKTRUS_PUBLIC_BACKEND__?: { url?:string; anonKey?:string } } }
const runtimeBackendConfig=typeof window==="undefined"?undefined:window.__LEKTRUS_PUBLIC_BACKEND__;
const NATIVE_BACKEND_KEY = "lektrus.native.supabase.config.v1";
const buildBackendUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || runtimeBackendConfig?.url?.trim() || "";
const buildBackendKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || runtimeBackendConfig?.anonKey?.trim() || "";
const readNativeBackendConfig = (): { url: string; anonKey: string } | null => {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const value = JSON.parse(localStorage.getItem(NATIVE_BACKEND_KEY) || "null") as unknown;
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const address = typeof record.url === "string" ? record.url.trim() : "";
    const publishable = typeof record.anonKey === "string" ? record.anonKey.trim() : "";
    if (!address.startsWith("https://") || !publishable) return null;
    return { url: address, anonKey: publishable };
  } catch { return null; }
};
const legacyBackendDisabled = LEKTRUS_LOCAL_TEST_MODE || SELFHOST_BACKEND_ENABLED;
const nativeBackendConfig = legacyBackendDisabled ? null : readNativeBackendConfig();
const url = (legacyBackendDisabled ? "" : (buildBackendUrl || nativeBackendConfig?.url || "")).replace(/\/$/, "");
const anonKey = legacyBackendDisabled ? "" : buildBackendKey || nativeBackendConfig?.anonKey || "";

export const nativeBackendIsBundled = () => !legacyBackendDisabled && Boolean(buildBackendUrl && buildBackendKey);
export const clearNativeBackendConnection = (): void => {
  if (!LEKTRUS_LOCAL_TEST_MODE && Capacitor.isNativePlatform()) localStorage.removeItem(NATIVE_BACKEND_KEY);
};
export const saveNativeBackendConnection = (address: string, publishableKey: string): void => {
  if (LEKTRUS_LOCAL_TEST_MODE) throw new Error("Это автономная тестовая сборка без сервера.");
  if (!Capacitor.isNativePlatform()) throw new Error("Настройка доступна только в мобильном приложении.");
  let parsed: URL;
  try { parsed = new URL(address.trim()); }
  catch { throw new Error("Введите корректный адрес сервера, начинающийся с https://."); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Разрешён только HTTPS-адрес сервера без пароля и параметров.");
  }
  const key = publishableKey.trim();
  if (key.length < 20 || /^sb_secret_/i.test(key)) {
    throw new Error("Используйте только публичный anon/publishable ключ, не service_role или secret key.");
  }
  // The Supabase anon / publishable key is intended for client distribution.
  localStorage.setItem(NATIVE_BACKEND_KEY, JSON.stringify({ url: parsed.origin + parsed.pathname.replace(/\/$/, ""), anonKey: key }));
};
const SESSION_KEY = "lesson-board.supabase.session.v1";
const REMEMBERED_SESSION_KEY = "lesson-board.supabase.remembered-session.v1";
const NETWORK_TIMEOUT_MS = 20000;
const RETRY_DELAY_MS = 700;

let refreshInFlight: Promise<BackendSession | null> | null = null;
const getInFlight = new Map<string, Promise<unknown>>();

const wait = (ms:number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));
const isAbortLike = (error:unknown) => error instanceof DOMException && error.name === "AbortError" || error instanceof Error && /aborted|aborterror/i.test(error.message);
const fetchWithTimeout = async (input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = NETWORK_TIMEOUT_MS) => {
  const controller = new AbortController();
  const upstream = init.signal;
  const forwardAbort = () => controller.abort();
  if (upstream) {
    if (upstream.aborted) controller.abort();
    else upstream.addEventListener("abort", forwardAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (isAbortLike(error) && !upstream?.aborted) throw new Error("Сервер долго отвечает. Соединение будет повторено автоматически.");
    throw error;
  } finally {
    window.clearTimeout(timer);
    upstream?.removeEventListener("abort", forwardAbort);
  }
};

const fetchReadWithRetry = async (input: RequestInfo | URL, init: RequestInit = {}, attempts = 2) => {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { return await fetchWithTimeout(input, init); }
    catch (error) {
      lastError = error;
      if (attempt + 1 >= attempts || init.signal?.aborted) break;
      if (document.visibilityState === "hidden") {
        await new Promise<void>(resolve => {
          const wake = () => { if (document.visibilityState === "visible") { document.removeEventListener("visibilitychange", wake); resolve(); } };
          document.addEventListener("visibilitychange", wake);
          window.setTimeout(() => { document.removeEventListener("visibilitychange", wake); resolve(); }, 5000);
        });
      } else {
        await wait(RETRY_DELAY_MS * (attempt + 1));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Не удалось связаться с сервером");
};

export const isRemoteBackendEnabled = () => !LEKTRUS_LOCAL_TEST_MODE && Boolean(url && anonKey);

export const getCachedRemoteSession = (): BackendSession | null => legacyBackendDisabled ? null : loadSession();

export const isCachedRemoteSessionUsable = () => {
  if (legacyBackendDisabled) return false;
  const session = loadSession();
  return Boolean(session && session.expires_at > Math.floor(Date.now() / 1000) + 30);
};

export const getRealtimeSocketUrl = () =>
  `${url.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${encodeURIComponent(anonKey)}&vsn=1.0.0`;

const loadSession = (): BackendSession | null => {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as BackendSession;
    return value?.access_token && value?.refresh_token && value?.user?.id ? value : null;
  } catch {
    return null;
  }
};

const saveSession = (session: BackendSession | null) => {
  if (!session) localStorage.removeItem(SESSION_KEY);
  else localStorage.setItem(SESSION_KEY, JSON.stringify(session));
};
const loadRememberedSession=():BackendSession|null=>{try{const raw=localStorage.getItem(REMEMBERED_SESSION_KEY);if(!raw)return null;const value=JSON.parse(raw) as BackendSession;return value?.access_token&&value?.refresh_token&&value?.user?.id&&value?.user?.email?value:null}catch{return null}};
const saveRememberedSession=(session:BackendSession|null)=>{if(!session)localStorage.removeItem(REMEMBERED_SESSION_KEY);else localStorage.setItem(REMEMBERED_SESSION_KEY,JSON.stringify(session))};
export const getRememberedRemoteAccount=()=>{const session=loadRememberedSession();if(!session?.user?.email)return null;const meta=session.user.user_metadata||{};return{id:session.user.id,email:session.user.email,name:String(meta.display_name||meta.full_name||session.user.email.split("@")[0]||"Пользователь")}};
export const clearRememberedRemoteAccount=()=>saveRememberedSession(null);
export const resumeRememberedRemoteAccount=async():Promise<BackendSession>=>{const remembered=loadRememberedSession();if(!remembered)throw new Error("Сохранённый вход больше недоступен.");saveSession(remembered);const current=await getRemoteSession();if(!current){saveRememberedSession(null);throw new Error("Сохранённая сессия истекла. Введите пароль ещё раз.")}saveRememberedSession(current);return current};
export const leaveRemoteAccountRemembered=()=>{const session=loadSession();if(session?.user?.email)saveRememberedSession(session);saveSession(null);refreshInFlight=null;getInFlight.clear()};


const authHeaders = (token?: string) => ({
  apikey: anonKey,
  Authorization: `Bearer ${token || anonKey}`,
  "Content-Type": "application/json",
});

const errorMessage = async (response: Response) => {
  try {
    const data = await response.json();
    return data?.msg || data?.message || data?.error_description || data?.error || `Ошибка сервера ${response.status}`;
  } catch {
    return `Ошибка сервера ${response.status}`;
  }
};

const normalizeSession = (data: any): BackendSession => ({
  access_token: data.access_token,
  refresh_token: data.refresh_token,
  expires_at: Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
  user: data.user,
});

// Native WebView origins are not valid confirmation destinations. Return through
// the app's registered deep link so the email link reopens Lektrus itself.
const getEmailConfirmationRedirect = (): string | null => {
  if (Capacitor.isNativePlatform()) {
    const configured=(import.meta.env.VITE_AUTH_REDIRECT_URL as string|undefined)?.trim();
    if(configured){
      try{const parsed=new URL(configured);if(parsed.protocol===NATIVE_LINK_SCHEME+":"&&parsed.hostname==="auth"&&parsed.pathname==="/confirmed")return parsed.href}catch{/* Use the app's registered default link. */}
    }
    return NATIVE_LINK_SCHEME+"://auth/confirmed";
  }
  return `${window.location.origin}/app?email_confirmation=1`;
};

export const signUpRemote = async (email: string, password: string, name: string, details:{firstName?:string;lastName?:string;role:"teacher"|"student"} ) => {
  const response = await fetchWithTimeout(`${url}/auth/v1/signup${getEmailConfirmationRedirect() ? `?redirect_to=${encodeURIComponent(getEmailConfirmationRedirect()!)}` : ""}`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ email, password, data: { display_name: name,full_name:name,first_name:details.firstName||"",last_name:details.lastName||"",registration_role:details.role } }),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  const data = await response.json();
  if (!data.access_token) return null; // The email link returns to Lektrus to finish signing in.
  const session = normalizeSession(data);
  saveSession(session);
  return session;
};

export const completeEmailConfirmationRemote = async (callbackUrl:string):Promise<BackendSession|null>=>{
  const callback=new URL(callbackUrl);
  const fragment=new URLSearchParams(callback.hash.replace(/^#/,""));
  const query=callback.searchParams;
  const accessToken=fragment.get("access_token");
  const refreshToken=fragment.get("refresh_token");
  const authError=query.get("error_description")||fragment.get("error_description");
  if(authError)throw new Error(authError.replace(/\+/g," "));
  if(!accessToken||!refreshToken)return null;
  const response=await fetchWithTimeout(`${url}/auth/v1/user`,{method:"GET",headers:authHeaders(accessToken)});
  if(!response.ok)throw new Error(await errorMessage(response));
  const session=normalizeSession({
    access_token:accessToken,
    refresh_token:refreshToken,
    expires_in:Number(fragment.get("expires_in")||3600),
    user:await response.json(),
  });
  saveSession(session);
  if(session.user?.email)saveRememberedSession(session);
  return session;
};

export const resendSignupOtpRemote = async (email:string):Promise<void>=>{
  const redirect=getEmailConfirmationRedirect();
  const response=await fetchWithTimeout(`${url}/auth/v1/resend`,{
    method:"POST",headers:authHeaders(),body:JSON.stringify({type:"signup",email:email.trim().toLowerCase(),...(redirect?{options:{emailRedirectTo:redirect}}:{})}),
  });
  if(!response.ok)throw new Error(await errorMessage(response));
};

export const signInAnonymousRemote = async (name = "Гость") => {
  const response = await fetchWithTimeout(`${url}/auth/v1/signup`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ data: { display_name: name.trim() || "Гость", is_guest: true } }),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  const data = await response.json();
  if (!data.access_token) throw new Error("Анонимный вход отключён в настройках Supabase.");
  const session = normalizeSession(data);
  saveSession(session);
  return session;
};

export const signInRemote = async (email: string, password: string) => {
  const response = await fetchWithTimeout(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  const session = normalizeSession(await response.json());
  saveSession(session);
  if(session.user?.email)saveRememberedSession(session);
  return session;
};

const doRefreshRemoteSession = async (session: BackendSession): Promise<BackendSession | null> => {
  const response = await fetchWithTimeout(`${url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  }, 30000);
  if (!response.ok) {
    if (response.status === 400 || response.status === 401) saveSession(null);
    return null;
  }
  const next = normalizeSession(await response.json());
  saveSession(next);
  if(next.user?.email)saveRememberedSession(next);
  return next;
};

const refreshRemoteSession = async (session: BackendSession): Promise<BackendSession | null> => {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = doRefreshRemoteSession(session).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
};

export const getRemoteSession = async (): Promise<BackendSession | null> => {
  if (legacyBackendDisabled) return null;
  const session = loadSession();
  if (!session) return null;

  // The cached Supabase JWT is self-contained. Do not call /auth/v1/user before
  // every API request. Validate/refresh only when the token is actually near expiry.
  if (session.expires_at > Math.floor(Date.now() / 1000) + 60) return session;
  return refreshRemoteSession(session);
};

export const signOutRemote = async () => {
  if (legacyBackendDisabled) return;
  const session = loadSession();
  saveSession(null);
  refreshInFlight = null;
  getInFlight.clear();
  if (session) {
    try {
      await fetchWithTimeout(`${url}/auth/v1/logout`, {
        method: "POST",
        headers: authHeaders(session.access_token),
      }, 5000);
    } catch {
      // Local logout already succeeded.
    }
  }
};

const performRemoteRequest = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  let session = await getRemoteSession();
  if (!session) throw new Error("Сессия истекла. Войдите снова.");

  const send = async (token: string) => {
    const headers = new Headers(init.headers || {});
    headers.set("apikey", anonKey);
    headers.set("Authorization", `Bearer ${token}`);
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const request = { ...init, headers };
    return (init.method || "GET").toUpperCase() === "GET"
      ? fetchReadWithRetry(`${url}${path}`, request)
      : fetchWithTimeout(`${url}${path}`, request);
  };

  let response = await send(session.access_token);

  // A token can be revoked server-side before its local expiry. Refresh once only
  // after an actual 401 instead of validating it with /auth/v1/user on every call.
  if (response.status === 401) {
    const current = loadSession() || session;
    session = await refreshRemoteSession(current);
    if (!session) throw new Error("Сессия истекла. Войдите снова.");
    response = await send(session.access_token);
  }

  if (!response.ok) throw new Error(await errorMessage(response));
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
};

export const remoteRequest = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const method = (init.method || "GET").toUpperCase();

  // React screens can ask for the same GET during the same render/startup wave.
  // Share only the in-flight promise. Nothing is cached after it settles, so fresh
  // board data remains fresh while duplicate network round-trips disappear.
  if (method === "GET" && !init.body) {
    const key = path;
    const existing = getInFlight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const request = performRemoteRequest<T>(path, init).finally(() => {
      getInFlight.delete(key);
    });
    getInFlight.set(key, request);
    return request;
  }

  return performRemoteRequest<T>(path, init);
};

export const claimRemoteInvitations = async () => {
  if (!isRemoteBackendEnabled()) return;
  await remoteRequest("/rest/v1/rpc/claim_my_board_invites", { method: "POST", body: "{}" });
};

export const remoteAssetRequest = async (path: string, blob?: Blob): Promise<Blob | null> => {
  const session = await getRemoteSession();
  if (!session) throw new Error("Сессия истекла. Войдите снова.");
  const response = await fetchWithTimeout(`${url}/storage/v1/object/${blob ? "" : "authenticated/"}board-assets/${path}`, {
    method: blob ? "POST" : "GET",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      ...(blob ? { "Content-Type": blob.type, "x-upsert": "false" } : {}),
    },
    ...(blob ? { body: blob } : {}),
  });
  if (!response.ok) {
    const message = await errorMessage(response);
    // Storage inserts are independently protected by RLS. Keep the original
    // server message, but identify the policy/bucket so a valid editor can
    // distinguish a missing migrated policy from an unsupported image.
    if (blob && /row.level security|\brls\b/i.test(message)) {
      throw new Error(
        "Supabase Storage отклонил загрузку файла в board-assets (RLS). " +
        "Проверьте права владельца/редактора доски и политики Storage нового проекта. " +
        "Инструкция: supabase/lectris_fix_board_assets_rls.sql. " +
        "Ответ сервера: " + message
      );
    }
    throw new Error(message);
  }
  return blob ? null : response.blob();
};

/** Check a private board attachment without downloading the entire image/PDF.
 * Unlike GET, Storage HEAD transfers headers only, avoiding full-file egress on
 * the first autosave after a cold start. Errors are not mistaken for success.
 * A 400/404 response may represent a missing object under Storage RLS.
 */
export const remoteAssetExists = async (path: string): Promise<boolean> => {
  const session = await getRemoteSession();
  if (!session) throw new Error("Сессия истекла. Войдите снова.");
  const response = await fetchWithTimeout(`${url}/storage/v1/object/authenticated/board-assets/${path}`, {
    method: "HEAD",
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  if (response.ok) return true;
  if (response.status === 404 || response.status === 400) return false;
  // Older Storage gateways may not implement HEAD. Preserve compatibility
  // rather than treating an existing attachment as lost or overwriting it.
  if (response.status === 405 || response.status === 501) {
    return (await remoteAssetRequest(path)) !== null;
  }
  throw new Error(`Не удалось проверить вложение (HTTP ${response.status})`);
};

export type RemoteBoardDocument = {
  committed_at_ms?:number;
  ink_cursors?:import("./selfhostApi").SelfhostCommittedCursor[];
  board_id: string;
  document: unknown;
  version: number;
  updated_at: string;
  updated_by?: string | null;
};

export const getRemoteBoardDocument = async (boardId: string): Promise<RemoteBoardDocument | null> => {
  if (!isRemoteBackendEnabled()) return null;
  const rows = await remoteRequest<RemoteBoardDocument[]>(
    `/rest/v1/board_documents?board_id=eq.${encodeURIComponent(boardId)}&select=board_id,document,version,updated_at,updated_by&limit=1`,
  );
  return rows[0] ?? null;
};

/** Read only the RLS-protected revision number, not the potentially
 * multi-megabyte JSONB document. Used to ignore key-only WAL notifications
 * from thumbnail writes and unchanged reconnects. A missing/invalid version
 * must never be interpreted as an up-to-date document.
 */
export const getRemoteBoardDocumentVersion = async (boardId: string): Promise<number | null> => {
  if (!isRemoteBackendEnabled()) return null;
  const rows = await remoteRequest<Array<{ version: number }>>(
    `/rest/v1/board_documents?board_id=eq.${encodeURIComponent(boardId)}&select=version&limit=1`,
  );
  const version = rows[0]?.version;
  return Number.isSafeInteger(version) && version >= 0 ? version : null;
};

export type RemoteSaveResult = {
  ok: boolean;
  conflict: boolean;
  version: number;
  updated_at?: string;
  document?: unknown;
};

export const adminSaveRemoteBoardDocument = async (
  boardId: string,
  document: unknown,
  expectedVersion: number | null,
): Promise<RemoteSaveResult> =>
  remoteRequest<RemoteSaveResult>("/rest/v1/rpc/admin_save_board_document", {
    method: "POST",
    body: JSON.stringify({
      p_board_id: boardId, p_document: document,
      p_expected_version: expectedVersion,
    }),
  });

export const saveRemoteBoardDocument = async (
  boardId: string,
  document: unknown,
  expectedVersion: number | null,
): Promise<RemoteSaveResult> => {
  if (!isRemoteBackendEnabled()) return { ok: true, conflict: false, version: expectedVersion ?? 0 };
  return remoteRequest<RemoteSaveResult>("/rest/v1/rpc/save_board_document", {
    method: "POST",
    body: JSON.stringify({
      p_board_id: boardId,
      p_document: document,
      p_expected_version: expectedVersion,
    }),
  });
};

export const remoteStorageRequest=async(bucket:string,path:string,blob?:Blob|null,method?:string):Promise<Blob|null>=>{
 const session=await getRemoteSession();if(!session)throw new Error("Сессия истекла. Войдите снова.");
 const verb=method||(blob?"POST":"GET");const response=await fetchWithTimeout(`${url}/storage/v1/object/${verb==="GET"?"authenticated/":""}${bucket}/${path}`,{method:verb,headers:{apikey:anonKey,Authorization:`Bearer ${session.access_token}`,...(blob?{"Content-Type":blob.type||"application/octet-stream","x-upsert":"false"}:{})},...(blob?{body:blob}:{})});
 if(!response.ok)throw new Error(await errorMessage(response));return verb==="GET"?response.blob():null;
};

export type RemoteStorageObject={name:string;id?:string;metadata?:unknown};
export const listRemoteStorageObjects=async(bucket:string,prefix:string):Promise<RemoteStorageObject[]>=>{
 const session=await getRemoteSession();if(!session)throw new Error("Сессия истекла. Войдите снова.");
 const all:RemoteStorageObject[]=[];const limit=1000;
 for(let offset=0;;offset+=limit){
  const response=await fetchWithTimeout(`${url}/storage/v1/object/list/${bucket}`,{method:"POST",headers:{apikey:anonKey,Authorization:`Bearer ${session.access_token}`,"Content-Type":"application/json"},body:JSON.stringify({prefix,limit,offset,sortBy:{column:"name",order:"asc"}})});
  if(!response.ok)throw new Error(await errorMessage(response));
  const page=await response.json() as RemoteStorageObject[];all.push(...page);if(page.length<limit)break;
 }
 return all;
};

export const deleteRemoteStorageObjects=async(bucket:string,paths:string[])=>{
 if(paths.length===0)return;
 const session=await getRemoteSession();if(!session)throw new Error("Сессия истекла. Войдите снова.");
 const response=await fetchWithTimeout(`${url}/storage/v1/object/${bucket}`,{method:"DELETE",headers:{apikey:anonKey,Authorization:`Bearer ${session.access_token}`,"Content-Type":"application/json"},body:JSON.stringify({prefixes:paths})});
 if(!response.ok)throw new Error(await errorMessage(response));
};

export const remoteFunctionRequest=async<T>(functionName:string,init:RequestInit={}):Promise<T>=>{
 const session=await getRemoteSession();
 if(!session)throw new Error("Сессия истекла. Войдите снова.");
 const headers=new Headers(init.headers||{});
 headers.set("apikey",anonKey);
 headers.set("Authorization",`Bearer ${session.access_token}`);
 if(!headers.has("Content-Type"))headers.set("Content-Type","application/json");
 const response=await fetchWithTimeout(`${url}/functions/v1/${functionName}`,{...init,headers});
 if(!response.ok)throw new Error(await errorMessage(response));
 return response.json() as Promise<T>;
};
