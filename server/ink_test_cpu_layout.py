"""Opt-in CPU scheduling comparison for the existing 30-context H5 test.

Linux affinity is per thread. Split only the pytest/ASGI event-loop thread
from newly spawned Vite and Playwright driver/Chromium processes. Existing
Python workers and PostgreSQL are NOT isolated; this is a diagnostic layout,
not a production setting, a dedicated-core guarantee or an SLA shortcut.
"""
from contextlib import contextmanager, asynccontextmanager
import os
from pathlib import Path
from time import perf_counter_ns, process_time_ns, thread_time_ns


def _affinity():
    getter = getattr(os, "sched_getaffinity", None)
    return sorted(getter(0)) if getter else None


def _schedstat():
    try:
        values = Path("/proc/thread-self/schedstat").read_text().split()
        if len(values) != 3:
            return None
        return [int(value) for value in values]
    except (OSError, ValueError):
        return None


class H5CpuLayout:
    def __init__(self, mode):
        if mode not in ("shared", "split"):
            raise ValueError("invalid_h5_cpu_layout")
        self.mode = mode
        self.original = _affinity()
        if mode == "split" and (not self.original or len(self.original) < 2):
            raise ValueError("h5_split_requires_two_logical_cpus")
        # Keep the SAME total allowed mask. One logical CPU for the event
        # loop; the remainder for new child processes. DB is unchanged.
        self.gateway = self.original[:1] if mode == "split" else self.original
        self.children_mask = self.original[1:] if mode == "split" else self.original

    def __enter__(self):
        if self.mode == "split":
            os.sched_setaffinity(0, self.gateway)
        return self

    def __exit__(self, *exc):
        if self.mode == "split":
            os.sched_setaffinity(0, self.original)

    @contextmanager
    def children(self):
        if self.mode != "split":
            yield
            return
        previous = _affinity()
        os.sched_setaffinity(0, self.children_mask)
        try:
            yield
        finally:
            os.sched_setaffinity(0, previous)

    @asynccontextmanager
    async def playwright(self, manager):
        # The driver is launched during __aenter__; Chromium inherits its
        # mask, rather than a different browser binary or test configuration.
        with self.children():
            driver = await manager.__aenter__()
        try:
            yield driver
        finally:
            await manager.__aexit__(None, None, None)

    def metadata(self):
        return {"mode": self.mode, "original_logical_cpus": self.original,
                "event_loop_logical_cpus": _affinity(),
                "configured_child_inheritance": self.children_mask,
                "postgresql_isolated": False, "other_python_threads_isolated": False}

    def sample(self):
        return {"wall_ns": perf_counter_ns(), "thread_cpu_ns": thread_time_ns(),
                "process_cpu_ns": process_time_ns(), "schedstat": _schedstat()}

    @staticmethod
    def window(before, after):
        def delta(name):
            return round((after[name] - before[name]) / 1e6, 3)
        first, last = before["schedstat"], after["schedstat"]
        # A zero runnable wait can mean kernel accounting is disabled.
        scheduler = None
        if first is not None and last is not None and all(a >= b for a,b in zip(last, first)):
            scheduler = {"runtime_ms": round((last[0]-first[0])/1e6, 3),
                         "runnable_wait_ms": round((last[1]-first[1])/1e6, 3),
                         "timeslices": last[2]-first[2]}
        return {"wall_ms": delta("wall_ns"), "event_loop_cpu_ms": delta("thread_cpu_ns"),
                "python_process_cpu_ms": delta("process_cpu_ns"), "linux_schedstat": scheduler}
