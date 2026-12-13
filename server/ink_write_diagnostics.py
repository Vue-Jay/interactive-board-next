"""Bounded internal timings for the isolated ink write path.

Never record board, actor, stroke, operation IDs, SQL text or payloads.
A ContextVar scopes the measurements to one writer task and transaction.
"""
from collections import Counter, deque
from contextlib import contextmanager
from contextvars import ContextVar
from time import perf_counter

KINDS=frozenset(("begin","append","finish","translate","rotate","cut_circle",
    "cut_sweep","split","erase","restore","undo_cut","undo_cut_tree","discard_undo","object_translate"))
PHASES=frozenset(("room_lock_wait","room_lock_release","append_total","pool_acquire",
    "pool_release","transaction_start","transaction_end","stream_lock","epoch",
    "authorize_batch","authorize","guards","cut_load","cut_compute","order_update",
    "operations_insert","stream_update","ack_send","receipt_lookup","stroke_lookup",
    "cut_persist","append_geometry","append_index","receipt_insert","queue_prefix",
    "group_transaction_start","group_commit"))
_active=ContextVar("ink_write_timing",default=None)


@contextmanager
def write_phase(name):
    if name not in PHASES:
        raise ValueError("invalid_write_timing_phase")
    trace=_active.get()
    if trace is None:
        yield
        return
    start=perf_counter()
    try:
        yield
    finally:
        elapsed=max(0.0,(perf_counter()-start)*1000)
        row=trace["phases"].setdefault(name,{"count":0,"total_ms":0.0,"max_ms":0.0})
        row["count"]+=1
        row["total_ms"]+=elapsed
        row["max_ms"]=max(row["max_ms"],elapsed)


class _TimedContext:
    def __init__(self,manager,enter,exit):
        self.manager,self.enter,self.exit=manager,enter,exit

    async def __aenter__(self):
        with write_phase(self.enter):
            return await self.manager.__aenter__()

    async def __aexit__(self,*exc):
        with write_phase(self.exit):
            return await self.manager.__aexit__(*exc)


def write_context(manager,enter,exit):
    return manager if _active.get() is None else _TimedContext(manager,enter,exit)


class InkWriteDiagnostics:
    def __init__(self):
        self.count=0
        self.max_ms=0.0
        self.slow_count=0
        self.slow=deque(maxlen=32)

    @contextmanager
    def batch(self,frames,*,kind="write"):
        if kind not in ("write","ack"):
            raise ValueError("invalid_write_timing_kind")
        counts=Counter()
        if isinstance(frames,list):
            for frame in frames[:128]:
                value=frame.get("type") if isinstance(frame,dict) else None
                counts[value if isinstance(value,str) and value in KINDS else "other"]+=1
        started=perf_counter()
        trace={"kind":kind,"counts":dict(counts),"phases":{}}
        token=_active.set(trace)
        failed=False
        try:
            yield
        except BaseException:
            failed=True
            raise
        finally:
            _active.reset(token)
            elapsed=max(0.0,(perf_counter()-started)*1000)
            self.count+=1
            self.max_ms=max(self.max_ms,elapsed)
            if failed or elapsed>=100:
                self.slow_count+=1
                self.slow.append({**trace,"started_ms":round(started*1000,2),
                                  "duration_ms":round(elapsed,2),"failed":failed})

    def metrics(self):
        return {"count":self.count,"max_ms":round(self.max_ms,2),
                "slow_count":self.slow_count,"slow":[{**row,
                    "counts":dict(row["counts"]),
                    "phases":{k:dict(v) for k,v in row["phases"].items()}}
                    for row in self.slow]}
