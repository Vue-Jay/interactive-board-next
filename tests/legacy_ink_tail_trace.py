"""Bounded, test-only timing evidence for the impaired legacy raster gate."""
from time import monotonic


class LegacyInkTailTrace:
    KINDS = frozenset(("ink_commit", "ink_commit_ack", "ink_motion", "document_changed"))
    STAGES = frozenset(("outgoing", "received", "dropped", "forwarded"))

    def __init__(self, clock=monotonic, limit=96):
        self.clock = clock
        self.limit = limit
        self.active = None
        self.slowest = []

    def begin(self, round_index, writer):
        if self.active is not None:
            raise RuntimeError("legacy_trace_already_active")
        self.started = self.clock()
        self.active = {"round": round_index, "writer": writer, "events": [],
                       "omitted_events": 0, "probe_count": 0, "probe_total_ms": 0.,
                       "probe_max_ms": 0., "relay_count": 0, "relay_max_late_ms": 0.}

    def event(self, side, stage, frame):
        row = self.active
        if row is None or stage not in self.STAGES or frame.get("type") not in self.KINDS:
            return
        if len(row["events"]) >= self.limit:
            row["omitted_events"] += 1
            return
        event = {"side": side, "stage": stage, "kind": frame["type"],
                 "ms": round((self.clock() - self.started) * 1000, 2)}
        # Never retain request IDs, tokens, full frames or geometry.
        for key in ("version", "expected_version", "status"):
            if type(frame.get(key)) is int:
                event[key] = frame[key]
        row["events"].append(event)

    def probe(self, seconds):
        if self.active is not None:
            ms = seconds * 1000
            self.active["probe_count"] += 1
            self.active["probe_total_ms"] += ms
            self.active["probe_max_ms"] = max(self.active["probe_max_ms"], ms)

    def relay(self, late_seconds):
        if self.active is not None:
            self.active["relay_count"] += 1
            self.active["relay_max_late_ms"] = max(self.active["relay_max_late_ms"], max(0., late_seconds * 1000))

    def end(self, total_ms, dispatch_ms):
        row, self.active = self.active, None
        if row is None:
            raise RuntimeError("legacy_trace_not_active")
        row.update(total_ms=total_ms, dispatch_ms=dispatch_ms)
        for key in ("probe_total_ms", "probe_max_ms", "relay_max_late_ms"):
            row[key] = round(row[key], 2)
        self.slowest.append(row)
        self.slowest.sort(key=lambda value: value["total_ms"], reverse=True)
        del self.slowest[3:]
