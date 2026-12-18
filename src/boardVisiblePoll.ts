type Visibility = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;
type PollClock = Pick<typeof globalThis, "setTimeout" | "clearTimeout">;

/** Optional board metadata: cancel a read on hide, fetch immediately on
 * return, and reject late results. Does not control the operation socket. */
export function startVisibleBoardPoll(
  visibility: Visibility, read: (signal: AbortSignal, isCurrent: () => boolean) => Promise<void>,
  interval = 3000, clock: PollClock = globalThis,
): () => void {
  let stopped = false, hidden = visibility.hidden;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | undefined;
  const cancel = () => {
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = undefined;
    const previous = active;
    active = undefined;
    previous?.abort();
  };
  const poll = () => {
    timer = undefined;
    if (stopped || visibility.hidden || active) return;
    const current = new AbortController();
    active = current;
    const isCurrent = () => !stopped && !visibility.hidden && active === current && !current.signal.aborted;
    void Promise.resolve().then(() => isCurrent() ? read(current.signal, isCurrent) : undefined)
      .catch(() => { /* The owning editor handles current request failures. */ })
      .finally(() => {
        if (active !== current) return;
        active = undefined;
        if (!stopped && !visibility.hidden) timer = clock.setTimeout(poll, interval);
      });
  };
  const onVisibility = () => {
    if (hidden === visibility.hidden) return;
    hidden = visibility.hidden;
    cancel();
    if (!hidden) poll();
  };
  visibility.addEventListener("visibilitychange", onVisibility);
  poll();
  return () => {
    stopped = true;
    visibility.removeEventListener("visibilitychange", onVisibility);
    cancel();
  };
}
