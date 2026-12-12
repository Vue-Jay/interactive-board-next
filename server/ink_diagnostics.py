"""Bounded internal operation diagnostics, never user/payload-labelled telemetry."""
from __future__ import annotations

import asyncio
from collections import deque
from contextlib import contextmanager, asynccontextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field

CONTEXTS=frozenset({"initial","resume","live","resnapshot","maintenance"})
SCOPES=frozenset({"read","send","delivery_send","caught_up"})
PHASES=frozenset({"other","read_authorize","read_watermark","read_authorize_watermark","read_lock","read_page",
    "send_authorize","socket_lock","socket_send","read_admission","payload_admission","send_admission",*(f"{name}_{part}"
    for name in ("read","send","maintenance") for part in ("pool","held","release")),
    "snapshot_wait","snapshot_build","snapshot_recover","snapshot_total"})
REASONS=frozenset({"owner_cancelled","peer_disconnect","deadline","forbidden","error","complete",
                   "enclosing_deadline","concurrent_deadline"})


class SnapshotRequested(Exception):
    """Expected protocol control flow, distinct from an operation error."""


@dataclass
class Shutdown:
    reason: str="owner_cancelled"


@dataclass
class Context:
    lifecycle: str
    shutdown: Shutdown=field(default_factory=Shutdown)


@dataclass
class Trace:
    parent: Trace | None
    timer: asyncio.Timeout
    interrupted: str | None=None


def outcome(error):
    if isinstance(error,asyncio.CancelledError):return "cancelled"
    if isinstance(error,TimeoutError):return "timeout"
    return "error"


def timing():
    return {"count":0,"total_ms":0.0,"max_ms":0.0,"failed":0,
            "ok":0,"cancelled":0,"timeout":0,"error":0,"unknown":0}


def add(values,seconds,result):
    ms=max(0.0,seconds*1000)
    values["count"]+=1
    values["total_ms"]+=ms
    values["max_ms"]=max(values["max_ms"],ms)
    values["failed"]+=int(result!="ok")
    values[result]+=1


class InkDiagnostics:
    def __init__(self):
        self._context=ContextVar("ink_diagnostic_context",default=None)
        self._trace=ContextVar("ink_diagnostic_trace",default=None)
        self.timings={}
        self.contexts={}
        self.attempts={}
        self.events=deque(maxlen=32)
        self.overflow=0

    @contextmanager
    def context(self,lifecycle,parent=None):
        if lifecycle not in CONTEXTS:raise ValueError("invalid_diagnostic_context")
        state=Context(lifecycle,parent.shutdown if parent is not None else Shutdown())
        token=self._context.set(state)
        try:yield state
        finally:self._context.reset(token)

    @contextmanager
    def phase(self,name):
        if name not in PHASES:raise ValueError("invalid_diagnostic_phase")
        try:yield
        except BaseException:
            trace=self._trace.get()
            while trace is not None:
                if trace.interrupted is None:trace.interrupted=name
                trace=trace.parent
            raise

    def observe(self,phase,seconds,failed=False,*,error=None):
        if phase not in PHASES:raise ValueError("invalid_diagnostic_phase")
        result=outcome(error) if error is not None else ("unknown" if failed else "ok")
        add(self.timings.setdefault(phase,timing()),seconds,result)
        state=self._context.get()
        lifecycle=state.lifecycle if state is not None else "live"
        if lifecycle not in CONTEXTS:raise ValueError("invalid_diagnostic_context")
        add(self.contexts.setdefault(lifecycle,{}).setdefault(phase,timing()),seconds,result)

    @asynccontextmanager
    async def budget(self,scope,seconds):
        if scope not in SCOPES:raise ValueError("invalid_diagnostic_scope")
        clock=asyncio.get_running_loop().time
        started=clock()
        state=self._context.get()
        lifecycle=state.lifecycle if state is not None else "live"
        if lifecycle not in CONTEXTS:raise ValueError("invalid_diagnostic_context")
        timer=asyncio.timeout(seconds)
        trace=Trace(self._trace.get(),timer)
        token=self._trace.set(trace)
        result="ok"
        reason="none"
        try:
            async with timer:yield
        except SnapshotRequested:
            result="resnapshot"
            raise
        except TimeoutError:
            # A dependency/nested budget can raise TimeoutError before our own
            # deadline. Do not count it as expiry of this enclosing timer.
            result="deadline" if timer.expired() else "timeout"
            raise
        except asyncio.CancelledError:
            result="cancelled"
            parent=trace.parent
            enclosing_expired=False
            while parent is not None:
                enclosing_expired|=parent.timer.expired()
                parent=parent.parent
            if enclosing_expired:reason="enclosing_deadline"
            elif timer.expired():reason="concurrent_deadline"
            else:reason=state.shutdown.reason if state is not None else "owner_cancelled"
            if reason not in REASONS:reason="error"
            raise
        except BaseException:
            result="error"
            raise
        finally:
            self._trace.reset(token)
            elapsed=clock()-started
            stage=trace.interrupted or "other"
            key="/".join((lifecycle,scope,stage,result,reason))
            if key not in self.attempts and len(self.attempts)>=128:
                self.overflow+=1
            else:
                values=self.attempts.setdefault(key,{"count":0,"total_ms":0.0,"max_ms":0.0})
                ms=max(0.0,elapsed*1000)
                values["count"]+=1
                values["total_ms"]+=ms
                values["max_ms"]=max(values["max_ms"],ms)
            if result!="ok" or elapsed>=.25:
                self.events.append({"context":lifecycle,"scope":scope,"stage":stage,"outcome":result,
                    "cancel_reason":reason,"ms":max(0.0,elapsed*1000),
                    "deadline_overrun_ms":max(0.0,(elapsed-seconds)*1000) if timer.expired() else 0.0})

    def metrics(self):
        return {"timings":{k:dict(v) for k,v in self.timings.items()},
            "contexts":{k:{p:dict(v) for p,v in phases.items()} for k,phases in self.contexts.items()},
            "attempts":{k:dict(v) for k,v in self.attempts.items()},
            "events":[dict(event) for event in self.events],"attempt_overflow":self.overflow}
