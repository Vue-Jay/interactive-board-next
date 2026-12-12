from types import SimpleNamespace

import pytest
from ink_test_phase_trace import PhaseTrace


def test_correlates_same_operation_for_each_direction():
    trace = PhaseTrace()
    trace.ops = {"a": {"submit": 60, "append": 62, "append_return": 67},
                 "b": {"submit": 61, "append": 67, "append_return": 72}}
    trace.sequences = {101: "a", 102: "b"}
    trace.delivery = {("B", 101): (70, 72), ("A", 102): (73, 75)}
    captures = [{"x:20": {"op": "a", "pointer": 10, "wire": 20},
                 "y:20": {"sequence": 102, "received": 115, "applied": 116, "dom": 125}},
                {"y:20": {"op": "b", "pointer": 11, "wire": 21},
                 "x:20": {"sequence": 101, "received": 112, "applied": 114, "dom": 120}}]
    clocks = [{"offset": 0, "uncertainty": .2}] * 2
    result = trace.summarize(["x", "y"], ["A", "B"], [20], captures, clocks, clocks)
    assert result["phases_ms"]["wire_to_server_submit"]["p50"] == 40
    assert result["phases_ms"]["server_write_lock_wait"]["max"] == 6
    assert result["phases_ms"]["pointer_to_peer_svg_frame"]["max"] == 114
    assert result["phases_ms"]["pointer_to_peer_svg_frame"]["p99"] == 110
    rows = result["slowest_peer_samples"]
    assert [(row["writer_index"],row["peer_index"],row["point_offset"]) for row in rows] == [(1,0,20),(0,1,20)]
    for row in rows:
        phases = row["phases_ms"]
        assert sum(v for name,v in phases.items() if name!="pointer_to_peer_svg_frame") == phases["pointer_to_peer_svg_frame"]
    assert rows[0]["phases_ms"]["pointer_to_wire"] == 10
    assert rows[0]["phases_ms"]["server_write_lock_wait"] == 6
    trace.delivery[("B", 101)] = (65, 66)
    overlap = trace.summarize(["x", "y"], ["A", "B"], [20], captures, clocks, clocks)
    assert overlap["phases_ms"]["append_return_to_delivery_start_signed"]["min"] == -2
    assert overlap["slowest_peer_samples"][1]["phases_ms"]["append_return_to_delivery_start_signed"] == -2
    captures[0]["y:20"]["sequence"] = 101
    with pytest.raises(AssertionError):
        trace.summarize(["x", "y"], ["A", "B"], [20], captures, clocks, clocks)


@pytest.mark.asyncio
async def test_wrapper_records_commit_before_delivery(monkeypatch):
    trace = PhaseTrace()
    async def append(pool, board, actor, frames, **kwargs):
        return [SimpleNamespace(op_id="a", sequence=7)]
    class Room:
        async def submit(self, actor, frames, **kwargs):
            return await module.append_batch(None, None, actor, frames, **kwargs)
        async def deliver(self, actor, after, *, authorize, send, caught_up=None):
            await send(SimpleNamespace(batches=[[SimpleNamespace(sequence=7)]]))
    module = SimpleNamespace(InkRoom=Room, append_batch=append)
    trace.install(monkeypatch, module)
    trace.active = True
    room = Room()
    await room.submit("A", [{"op_id": "a"}])
    async def send(page):
        assert trace.sequences[7] == "a"
    await room.deliver("B", 0, authorize=None, send=send)
    op = trace.ops["a"]
    start, end = trace.delivery[("B", 7)]
    assert op["submit"] <= op["append"] <= op["append_return"] <= start <= end


def test_thirty_context_phase_trace_is_bounded_and_reports_every_peer():
    trace = PhaseTrace(participant_count=30)
    assert trace.delivery_limit == 4096 * 30
    assert PhaseTrace().delivery_limit == 32768
    for invalid in (True, 1, 31):
        with pytest.raises(ValueError):
            PhaseTrace(participant_count=invalid)
    actors = [str(i) for i in range(30)]
    ids = ["x", "y"]
    trace.ops = {"a": {"submit":60,"append":62,"append_return":67},
                 "b": {"submit":61,"append":67,"append_return":72}}
    trace.sequences = {101:"a",102:"b"}
    captures = [{} for _ in actors]
    for writer, stroke in enumerate(ids):
        key = stroke + ":20"
        op, seq = ("a",101) if writer == 0 else ("b",102)
        captures[writer][key] = {"op":op,"pointer":10,"wire":20}
        for peer, actor in enumerate(actors):
            if peer == writer:
                continue
            trace.delivery[(actor,seq)] = (75,76)
            captures[peer][key] = {"sequence":seq,"received":80,"applied":81,"dom":90+peer}
    clocks = [{"offset":0,"uncertainty":.2}] * 30
    result = trace.summarize(ids,actors,[20],captures,clocks,clocks)
    assert result["phases_ms"]["pointer_to_peer_svg_frame"]["n"] == 58
    rows = result["peer_svg_frame_ms_by_context"]
    assert len(rows) == 30
    assert [row["n"] for row in rows] == [1,1]+[2]*28
    assert rows[-1]["max"] == 109 and not rows[-1]["writer"]
    assert result["slowest_peer_samples"][0]["peer_index"] == 29
