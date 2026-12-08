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
