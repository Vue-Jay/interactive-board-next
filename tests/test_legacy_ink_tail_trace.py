import pytest
from legacy_ink_tail_trace import LegacyInkTailTrace


def test_trace_is_bounded_and_excludes_payload_and_unrelated_frames():
    now = [1.]
    trace = LegacyInkTailTrace(lambda: now[0], limit=2)
    trace.event(0, "outgoing", {"type": "ink_commit"})
    trace.begin(3, 1)
    trace.event(1, "outgoing", {"type": "ink_commit", "expected_version": 9, "token": "secret"})
    now[0] += .2
    trace.event(0, "received", {"type": "document_changed", "version": 10, "delta": {}})
    trace.event(0, "forwarded", {"type": "document_changed"})
    trace.event(0, "received", {"type": "cursor"})
    trace.probe(.02)
    trace.probe(.04)
    trace.relay(-.01)
    trace.relay(.03)
    trace.end(500, 70)
    row = trace.slowest[0]
    assert row["events"] == [
        {"side": 1, "stage": "outgoing", "kind": "ink_commit", "ms": 0., "expected_version": 9},
        {"side": 0, "stage": "received", "kind": "document_changed", "ms": 200., "version": 10}]
    assert row["omitted_events"] == 1
    assert (row["probe_count"], row["probe_total_ms"], row["probe_max_ms"]) == (2, 60., 40.)
    assert (row["relay_count"], row["relay_max_late_ms"]) == (2, 30.)
    assert trace.active is None


def test_only_three_slowest_samples_retained():
    trace = LegacyInkTailTrace()
    for i, duration in enumerate((90, 300, 10, 500, 200)):
        trace.begin(i, i % 2)
        trace.end(duration, 2)
    assert [row["total_ms"] for row in trace.slowest] == [500, 300, 200]
    assert [row["round"] for row in trace.slowest] == [3, 1, 4]


def test_unbalanced_trace_rejected():
    trace = LegacyInkTailTrace()
    with pytest.raises(RuntimeError, match="not_active"):
        trace.end(1, 1)
    trace.begin(0, 0)
    with pytest.raises(RuntimeError, match="already_active"):
        trace.begin(0, 1)
