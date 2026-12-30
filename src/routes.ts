import {BEGET_NATIVE_APK,BEGET_WEB_ORIGIN,NATIVE_LINK_SCHEME} from "./nativeChannel";
export type AppRoute = { kind: "site" } | { kind: "tool"; tool: "atlas" | "laboratory" } | { kind: "demo" } | { kind: "home" } | { kind: "board"; boardId: string } | { kind: "join"; token: string } | { kind: "invalid" };
const PENDING_KEY = "lesson-board.pending-share.v1";
const PENDING_CROSS_TAB_KEY = "lesson-board.pending-share.v2";
const PENDING_BOARD_KEY = "lektrus.pending-board-route.v1";
const PENDING_BOARD_CROSS_TAB_KEY = "lektrus.pending-board-route.v2";
const PENDING_TTL_MS = 2 * 60 * 60 * 1000;
const TOKEN = /^[a-f0-9]{64}$/;
const PUBLIC_HOSTS = new Set(["lektrus.ru","www.lektrus.ru"]);
const TEST_HOSTS = new Set(["lectrus.ru","www.lectrus.ru"]);
/** Accept only board and invitation routes from trusted HTTPS or app links. */
export function nativeBoardPath(value:string):string|null {
  try {
    // Older embedded URL implementations differ in how they expose custom
    // scheme authorities. Match our two strictly validated routes directly.
    const prefix=NATIVE_LINK_SCHEME+"://";
    const custom=value.startsWith(prefix)?value.slice(prefix.length).match(/^(join|board)(\/[^?#]+)$/):null;
    if(custom){
      const route=parseRoute(`/${custom[1]}${custom[2]}`);
      return route.kind==="join"?`/join/${route.token}`:route.kind==="board"?`/board/${route.boardId}`:null;
    }
    const url=new URL(value);
    if(url.username||url.password||url.port||url.search||url.hash)return null;
    const path=url.protocol==="https:"&&((BEGET_NATIVE_APK||BEGET_WEB_ORIGIN)?TEST_HOSTS.has(url.hostname):PUBLIC_HOSTS.has(url.hostname))?url.pathname:"";
    const route=parseRoute(path);
    return route.kind==="join"?`/join/${route.token}`:route.kind==="board"?`/board/${route.boardId}`:null;
  } catch { return null; }
}
export function nativeBoardUrl(path:string):string|null {
  const route=parseRoute(path);
  return route.kind==="join"?`${NATIVE_LINK_SCHEME}://join/${route.token}`:route.kind==="board"?`${NATIVE_LINK_SCHEME}://board/${route.boardId}`:null;
}
/** Internal workspace navigation must never land on the public marketing root. */
export function navigateWorkspaceSection(section = "") {
  window.history.pushState({}, "", section ? "/app?section=" + encodeURIComponent(section) : "/app");
  window.dispatchEvent(new PopStateEvent("popstate"));
}
export function parseRoute(path: string): AppRoute {
  if (path === "/confirm-email" || path === "/confirm-email/") return { kind: "home" };
  if (path === "/") return { kind: "site" };
  if (path === "/app" || path === "/app/") return { kind: "home" };
  if (path === "/tools/atlas" || path === "/tools/atlas/") return {kind:"tool",tool:"atlas"};
  if (path === "/tools/laboratory" || path === "/tools/laboratory/") return {kind:"tool",tool:"laboratory"};
  if (path === "/demo/board" || path === "/demo/board/") return {kind:"demo"};
  const join = path.match(/^\/join\/([a-f0-9]{64})\/?$/);
  if (join) return { kind: "join", token: join[1] };
  const board = path.match(/^\/board\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i);
  return board ? { kind: "board", boardId: board[1] } : { kind: "invalid" };
}
export function rememberShareToken(token: string) {
  if (!TOKEN.test(token)) return;
  try { sessionStorage.setItem(PENDING_KEY, token); } catch { /* storage unavailable */ }
  // Email confirmation commonly opens a NEW tab. SessionStorage is scoped
  // to the original tab, so retain an expiring cross-tab handoff as well.
  try { localStorage.setItem(PENDING_CROSS_TAB_KEY, JSON.stringify({ token, until: Date.now() + PENDING_TTL_MS })); }
  catch { /* the original invitation URL still works */ }
}
export function pendingSharePath(): string | null {
  try {
    const token = sessionStorage.getItem(PENDING_KEY);
    if (token && TOKEN.test(token)) return `/join/${token}`;
  } catch { /* tab storage unavailable */ }
  try {
    const record = JSON.parse(localStorage.getItem(PENDING_CROSS_TAB_KEY) || "null");
    if (record && TOKEN.test(record.token) && Number.isFinite(record.until) && record.until > Date.now())
      return `/join/${record.token}`;
    localStorage.removeItem(PENDING_CROSS_TAB_KEY);
  } catch { /* corrupted or unavailable storage */ }
  return null;
}
/** Remember a direct board route until email confirmation completes, including in a new tab. */
export function rememberBoardPath(boardId: string) {
  const path="/board/"+boardId;
  if (parseRoute(path).kind !== "board") return;
  try { sessionStorage.setItem(PENDING_BOARD_KEY,path); } catch { /* storage unavailable */ }
  try { localStorage.setItem(PENDING_BOARD_CROSS_TAB_KEY,JSON.stringify({path,until:Date.now()+PENDING_TTL_MS})); }
  catch { /* local navigation remains valid */ }
}
export function pendingBoardPath(): string | null {
  try {
    const path=sessionStorage.getItem(PENDING_BOARD_KEY);
    if(path && parseRoute(path).kind==="board") return path;
  } catch { /* storage unavailable */ }
  try {
    const record=JSON.parse(localStorage.getItem(PENDING_BOARD_CROSS_TAB_KEY)||"null");
    if(record && typeof record.path==="string" && parseRoute(record.path).kind==="board" &&
       Number.isFinite(record.until) && record.until>Date.now()) return record.path;
    localStorage.removeItem(PENDING_BOARD_CROSS_TAB_KEY);
  } catch { /* malformed or inaccessible storage */ }
  return null;
}
export function clearPendingBoardPath() {
  try { sessionStorage.removeItem(PENDING_BOARD_KEY); } catch { /* storage unavailable */ }
  try { localStorage.removeItem(PENDING_BOARD_CROSS_TAB_KEY); } catch { /* storage unavailable */ }
}
export function clearPendingShare() {
  try { sessionStorage.removeItem(PENDING_KEY); } catch { /* storage unavailable */ }
  try { localStorage.removeItem(PENDING_CROSS_TAB_KEY); } catch { /* storage unavailable */ }
}
export function initialRoute(): AppRoute {
  let route = parseRoute(window.location.pathname);
  const query = new URLSearchParams(window.location.search);
  // Older invitations used ?join=TOKEN. Route them through the same password
  // prompt and authorization checks as the canonical /join/TOKEN links.
  if ((route.kind === "site" || route.kind === "home") && query.has("join")) {
    const token = query.get("join")?.trim() ?? "";
    if (!TOKEN.test(token)) return { kind: "invalid" };
    window.history.replaceState({}, "", `/join/${token}`);
    route = { kind: "join", token };
  }
  if (route.kind === "site" && (query.has("section") || query.has("email_confirmation") || query.get("source") === "pwa")) {
    window.history.replaceState({}, "", "/app" + window.location.search + window.location.hash);
    route = { kind: "home" };
  }
  if (route.kind === "join") rememberShareToken(route.token);
  if (route.kind === "board") rememberBoardPath(route.boardId);
  if (route.kind === "site" || route.kind === "home") {
    const pending = pendingSharePath();
    if (pending) return { kind: "join", token: pending.slice("/join/".length) };
  }
  return route;
}
