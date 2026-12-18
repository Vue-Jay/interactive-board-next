from pathlib import Path
import sys

import pytest
from ink_test_touch_dispatch import TouchDispatch
from ink_browser_ci import SHARDS, HELPERS, execute, validate_collection, verify_report
from ink_compare_profiles import COMPARISON_PROFILES, SUSTAINED_PROFILE, ComparisonRoutes


def nodes():
    return [node for entries in SHARDS.values() for node, _ in entries] + [path + '::test_helper' for path in HELPERS]


def test_exact_partition():
    actual = nodes()
    assert len(actual) == 31
    native = 'server/test_ink_browser_e2e.py::test_native_fresh_board_normal_editor_lesson'
    assert [shard for shard, entries in SHARDS.items() if any(node == native for node, _ in entries)] == ['capacity']
    native_delayed = 'server/test_ink_browser_e2e.py::test_fresh_ordinary_editors_over_delayed_network'
    assert [shard for shard, entries in SHARDS.items() if any(node == native_delayed for node, _ in entries)] == ['network']
    comparison = 'server/test_ink_browser_e2e.py::test_full_boardapp_paired_draw_comparison'
    for case, _, rtt, _ in COMPARISON_PROFILES:
        target = f'{comparison}[{case}]'
        assert [shard for shard, entries in SHARDS.items() if any(node == target for node, _ in entries)] == ['network' if rtt else 'capacity']
    mixed = 'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[mixed-1k-two]'
    assert [shard for shard, entries in SHARDS.items() if any(node == mixed for node, _ in entries)] == ['capacity']
    for case, expected in (('loaded-2700-two-1min', 'capacity'),
                           ('loaded-2700-two-rtt80-1min', 'network')):
        lesson = f'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[{case}]'
        assert [shard for shard, entries in SHARDS.items() if any(node == lesson for node, _ in entries)] == [expected]
    assert len(validate_collection(actual)) == 6
    sustained = f'{comparison}[{SUSTAINED_PROFILE[0]}]'
    assert [shard for shard, entries in SHARDS.items() if any(node == sustained for node, _ in entries)] == ['sustained']
    classroom = 'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[loaded-2700-thirty-1min]'
    assert [shard for shard, entries in SHARDS.items() if any(node == classroom for node, _ in entries)] == ['sustained']
    guarded = 'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[guarded-2700-thirty-1min]'
    assert [shard for shard, entries in SHARDS.items() if any(node == guarded for node, _ in entries)] == ['sustained']
    erase = 'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[loaded-2700-erase-five-5min]'
    assert [shard for shard, entries in SHARDS.items() if any(node == erase for node, _ in entries)] == ['erase']
    for target in ('gateway', 'browser'):
        restart = f'server/test_ink_browser_e2e.py::test_real_browser_recovers_after_gateway_process_death[{target}]'
        assert [shard for shard, entries in SHARDS.items() if any(node == restart for node, _ in entries)] == ['erase']


@pytest.mark.parametrize('change', [lambda n: n[1:], lambda n: n + [n[0]],
                                     lambda n: n + ['server/test_ws_e2e.py::test_new'], lambda n: n[:-1]])
def test_collection_drift_is_fatal(change):
    with pytest.raises(RuntimeError):
        validate_collection(change(nodes()))


@pytest.mark.parametrize('body', ['<testcase><skipped/></testcase>', '<testcase><error/></testcase>',
                                  '<testcase><failure/></testcase>', '', '<testcase/><testcase/>'])
def test_report_refuses_missing_or_nonpassing(tmp_path, body):
    path = tmp_path / 'result.xml'
    path.write_text(f'<testsuites><testsuite>{body}</testsuite></testsuites>')
    with pytest.raises(RuntimeError):
        verify_report(path, 1)


def test_actual_pytest_invocation(tmp_path):
    case = tmp_path / 'test_example.py'
    case.write_text('def test_ok():\n    assert 2 + 2 == 4\n')
    execute([str(case) + '::test_ok'], '20s', tmp_path / 'result.xml')


def test_paired_timing_summary():
    from ink_compare_browser import timing_summary
    assert timing_summary([]) is None
    assert timing_summary([4,1,3,2])=={"count":4,"median":2.5,"p95_nearest_rank":4,"max":4}
    assert timing_summary(list(range(1,101)))["p95_nearest_rank"]==95


def test_profiles_cross_order_and_network():
    assert len({p[0] for p in COMPARISON_PROFILES}) == 4
    assert {(order, rtt, jitter) for _, order, rtt, jitter in COMPARISON_PROFILES} == {
        (order, rtt, jitter)
        for order in (("legacy", "vnext"), ("vnext", "legacy"))
        for rtt, jitter in ((0, 0), (150, 15))
    }


@pytest.mark.parametrize("mode,path", [("legacy", "/api/v1/boards/b/events"), ("vnext", "/ink")])
def test_routes_require_actual_board_socket(mode, path):
    routes = ComparisonRoutes(mode, "http://127.0.0.1:8001")
    routes.observe("ws://127.0.0.1:5173/?token=dev", websocket=True)
    routes.observe("http://127.0.0.1:5173/src/BoardApp.tsx")
    with pytest.raises(AssertionError, match="no observed board WebSocket"):
        routes.verified()
    routes.observe("ws://127.0.0.1:8001" + path + "?token=secret", websocket=True)
    if mode == "legacy":
        with pytest.raises(AssertionError, match="no observed legacy HTTP"):
            routes.verified()
        routes.observe("http://127.0.0.1:8001/api/v1/boards/b/document")
    assert routes.verified() == {"http_requests": int(mode == "legacy"), "board_websockets": 1}


@pytest.mark.parametrize("url,websocket", [
    ("ws://127.0.0.1:8000/ink?token=secret", True),
    ("ws://127.0.0.1:8001/api/v1/boards/b/events", True),
    ("http://127.0.0.1:8000/api/v1/boards/b/document", False),
])
def test_routes_reject_bypass_or_wrong_writer(url, websocket):
    routes = ComparisonRoutes("vnext", "http://127.0.0.1:8001")
    routes.observe("ws://127.0.0.1:8001/ink", websocket=True)
    routes.observe(url, websocket=websocket)
    with pytest.raises(AssertionError, match="unexpected board transport") as exc:
        routes.verified()
    assert "secret" not in str(exc.value)


@pytest.mark.parametrize("mode,path", [
    ("legacy", "events"),
    ("vnext", "ink-vnext/events"),
])
def test_ordinary_comparison_rejects_another_board_on_same_origin(mode, path):
    origin = "http://127.0.0.1:8001"
    socket = "ws://127.0.0.1:8001"
    routes = ComparisonRoutes(mode, origin, paired_board="paired")
    routes.observe(f"{socket}/api/v1/boards/paired/{path}", websocket=True)
    if mode == "vnext":
        with pytest.raises(AssertionError, match="no observed native board entry"):
            routes.verified()
        routes.observe(f"{origin}/api/v1/boards/paired/ink-vnext/entry")
    else:
        routes.observe(f"{origin}/api/v1/boards/paired/document")
    assert routes.verified()["board_websockets"] == 1
    for scheme, wrong_path, websocket in [
        (socket, path, True), (origin, "document", False),
    ]:
        stale = ComparisonRoutes(mode, origin, paired_board="paired")
        stale.observe(f"{scheme}/api/v1/boards/paired-stale/{wrong_path}?token=private",
                      websocket=websocket)
        with pytest.raises(AssertionError, match="unexpected board transport") as exc:
            stale.verified()
        assert "private" not in str(exc.value)


@pytest.mark.asyncio
async def test_touch_cleanup_tracks_only_accepted_contacts():
    class StrictCDP:
        def __init__(self):
            self.calls = []
            self.reject = False

        async def send(self, method, params):
            assert method == "Input.dispatchTouchEvent"
            if self.reject:
                raise RuntimeError("rejected CDP command")
            self.calls.append(params)

    cdp = StrictCDP()
    touch = TouchDispatch(cdp)
    p1, p2 = {"id": 1, "x": 10, "y": 20}, {"id": 2, "x": 30, "y": 40}
    await touch.cancel_active()
    assert cdp.calls == []
    await touch.send("touchStart", [p1])
    await touch.send("touchStart", [p1, p2])
    await touch.send("touchEnd", [p1])
    assert touch.active == {2}
    cdp.reject = True
    with pytest.raises(RuntimeError, match="rejected CDP command"):
        await touch.cancel_active()
    assert touch.active == {2}
    cdp.reject = False
    await touch.cancel_active()
    await touch.cancel_active()
    assert not touch.active
    assert [c["type"] for c in cdp.calls] == ["touchStart", "touchStart", "touchEnd", "touchCancel"]
    await touch.send("touchStart", [p1])
    await touch.send("touchEnd", [])
    await touch.cancel_active()
    assert cdp.calls[-1]["type"] == "touchEnd"
    await touch.send("touchStart", [p1])
    await touch.send("touchCancel", [])
    await touch.cancel_active()
    assert sum(c["type"] == "touchCancel" for c in cdp.calls) == 2

@pytest.mark.asyncio
@pytest.mark.parametrize("combined", [False, True])
@pytest.mark.parametrize("active", [False, True])
async def test_phase_trace_deliver_preserves_read_policy_and_caught_up(monkeypatch, combined, active):
    from types import SimpleNamespace
    from ink_test_phase_trace import PhaseTrace
    events = []
    actor = "synthetic-peer"
    page = SimpleNamespace(batches=((SimpleNamespace(sequence=8),),))
    denied = False

    async def authorize():
        events.append("authorize")
        if denied:
            raise PermissionError("revoked")

    async def read_watermark():
        events.append("read_watermark")
        if denied:
            raise PermissionError("revoked")

    async def send(value):
        assert value is page
        events.append("send")

    async def caught_up(sequence):
        assert sequence == 8
        events.append("caught_up")

    class Room:
        async def submit(self, *args, **kwargs):
            pytest.fail("unexpected submit")

        async def deliver(self, uid, after, *, authorize, send, caught_up=None, read_watermark=None):
            assert uid == actor and after == 7
            assert authorize is policy and caught_up is notify
            assert read_watermark is (watermark if combined else None)
            await (read_watermark or authorize)()
            await send(page)
            await caught_up(8)
            return "delivered"

    policy, notify, watermark = authorize, caught_up, read_watermark
    module = SimpleNamespace(InkRoom=Room, append_batch=None)
    trace = PhaseTrace()
    trace.install(monkeypatch, module)
    trace.active = active
    options = {"read_watermark": watermark} if combined else {}
    room = Room()
    assert await room.deliver(actor, 7, authorize=policy, send=send, caught_up=notify, **options) == "delivered"
    expected = "read_watermark" if combined else "authorize"
    assert events == [expected, "send", "caught_up"]
    if active:
        start, end = trace.delivery[(actor, 8)]
        assert start <= end
        assert len(trace.delivery) == 1
    else:
        assert trace.delivery == {}
    denied = True
    events.clear()
    with pytest.raises(PermissionError, match="revoked"):
        await room.deliver(actor, 7, authorize=policy, send=send, caught_up=notify, **options)
    assert events == [expected]
