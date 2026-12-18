type BrowserSession = {
  user: { id: string };
  access_token: string;
  refresh_token: string;
  refreshed_from_session?: string;
};
type CredentialLocks = Pick<LockManager, "query" | "request">;
type Deadline = {
  set: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clear: (id: ReturnType<typeof setTimeout>) => void;
};

export const SELFHOST_REFRESH_LOCK = "lektrus.selfhost.refresh.v1";

// Only a continuity hint between two already-signed tokens. Fresh access
// and actual board edit rights must still come from the server.
export function accessSessionHint(token: string, account: string): string | null {
  try {
    const part = token.split(".")[1];
    if (!part || part.length > 2048) return null;
    const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return claims.sub === account && typeof claims.sid === "string" &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(claims.sid)
      ? claims.sid : null;
  } catch { return null; }
}

export function confirmedCredentialSuccessor(before: BrowserSession, current: BrowserSession | null): string | null {
  const account = before.user.id;
  const from = accessSessionHint(before.access_token, account);
  if (!from || !current || current.user.id !== account ||
      current.access_token === before.access_token || current.refresh_token === before.refresh_token ||
      current.refreshed_from_session !== from) return null;
  return accessSessionHint(current.access_token, account) ? current.access_token : null;
}

export async function observeLockedCredentialRotation(
  locks: CredentialLocks,
  readSuccessor: () => string | null,
  clock: Deadline = { set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id) },
): Promise<string | null> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>(resolve => {
    timer = clock.set(() => { abort.abort(); resolve(null); }, 1900);
  });
  const observe = (async () => {
    // Recheck because the holder may have committed between a socket refusal
    // and lock inspection. Only a locked refresh can otherwise be awaited.
    const state = await locks.query();
    if (abort.signal.aborted) return null;
    const observed = readSuccessor();
    if (observed) return observed;
    if (!state.held?.some(entry => entry.name === SELFHOST_REFRESH_LOCK)) return null;
    return await locks.request(SELFHOST_REFRESH_LOCK, { signal: abort.signal },
      () => abort.signal.aborted ? null : readSuccessor());
  })().catch(() => null);
  try { return await Promise.race([observe, expired]); }
  finally { if (timer !== undefined) clock.clear(timer); }
}
