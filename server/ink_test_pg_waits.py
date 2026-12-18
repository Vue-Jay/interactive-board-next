"""Optional disposable-test probe; reports wait categories, never SQL or PIDs."""
import asyncio
from contextlib import contextmanager
import threading
from time import perf_counter
from urllib.parse import urlparse

import asyncpg


class CommitObserver:
    def __init__(self, dsn):
        endpoint = urlparse(dsn)
        if endpoint.hostname not in {"127.0.0.1", "localhost"} or endpoint.path not in {"/postgres", "/lektrus"}:
            raise ValueError("the test observer accepts only a disposable local PostgreSQL service")
        self.dsn = dsn
        self.lock = threading.Lock()
        self.stopped = threading.Event()
        self.ready = threading.Event()
        self.pending = {}
        self.error = None
        self.coverage = {"tracked": 0, "queries": 0, "discarded": 0}
        self.thread = threading.Thread(target=self._run, name="h5-commit-observer", daemon=True)

    def start(self):
        self.thread.start()
        self.ready.wait(3)
        if not self.ready.is_set() or self.error:
            self.stop()
            raise RuntimeError("local PostgreSQL observer did not start")

    def stop(self):
        self.stopped.set()
        if self.thread.ident is not None:
            self.thread.join(3)
            if self.thread.is_alive():
                raise RuntimeError("local PostgreSQL observer did not terminate")

    def _run(self):
        try:
            asyncio.run(self._poll())
        except Exception as exc:
            self.error = type(exc).__name__
        finally:
            self.ready.set()

    async def _poll(self):
        conn = await asyncpg.connect(self.dsn, timeout=1, command_timeout=.4)
        try:
            self.ready.set()
            while not self.stopped.is_set():
                started = perf_counter()
                with self.lock:
                    current = {pid: w for pid, w in self.pending.items() if started-w[0] >= .015}
                if current:
                    rows = await conn.fetch("""SELECT pid,state,wait_event_type,wait_event,
                                 upper(rtrim(trim(query),';'))='COMMIT' AS is_commit
                       FROM pg_stat_activity WHERE pid=ANY($1::int[]) AND backend_type='client backend'""", list(current))
                    ended = perf_counter()
                    with self.lock:
                        self.coverage["queries"] += 1
                        for row in rows:
                            window = current[row["pid"]]
                            # Pool recycling or returned COMMIT means this
                            # observation cannot safely be assigned.
                            if self.pending.get(row["pid"]) is not window:
                                self.coverage["discarded"] += 1
                                continue
                            origin, samples = window
                            if len(samples) < 24:
                                samples.append({
                                    "query_begin_ms_after_commit_call": round((started-origin)*1000, 2),
                                    "query_end_ms_after_commit_call": round((ended-origin)*1000, 2),
                                    "state": row["state"], "wait_type": row["wait_event_type"],
                                    "wait": row["wait_event"], "is_commit": row["is_commit"]})
                await asyncio.sleep(.008)
        finally:
            await conn.close(timeout=1)

    @contextmanager
    def track(self, pid):
        window = (perf_counter(), [])
        with self.lock:
            if pid in self.pending:
                raise RuntimeError("overlapping transaction on the same connection")
            self.pending[pid] = window
            self.coverage["tracked"] += 1
        try:
            yield window[1]
        finally:
            with self.lock:
                self.pending.pop(pid)
