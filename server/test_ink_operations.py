"""Deterministic replay tests for the isolated vNext ink operation core."""
import math
import pytest

from ink_operations import InkReplay, InvalidInkOperation, parse_ink_operation


def begin(stroke="a", op="op1", points=None):
    return {"type":"begin","op_id":op,"stroke_id":stroke,"generation":1,
            "kind":"pen","color":"#123456","weight":3,"points":[[0,0]] if points is None else points}


def append(stroke="a", op="op2", offset=1, points=None):
    return {"type":"append","op_id":op,"stroke_id":stroke,"generation":1,
            "offset":offset,"points":[[2,3]] if points is None else points}


def finish(stroke="a", op="op3", offset=2):
    return {"type":"finish","op_id":op,"stroke_id":stroke,"generation":1,"offset":offset}


def erase(stroke="a", op="op4"):
    return {"type":"erase","op_id":op,"stroke_id":stroke,"generation":1}


def apply(room, sequence, actor, frame):
    room.apply_confirmed(sequence, actor, parse_ink_operation(frame))


def test_interleaved_authors_replay_and_bounds():
    log = [
        ("teacher",begin()),
        ("student",begin("b","b1",[[10,11]])),
        ("teacher",append(points=[[2,3],[-1,4]])),
        ("student",append("b","b2",1,[[12,13]])),
        ("teacher",finish(offset=3)),
        ("student",finish("b","b3")),
    ]
    first, second = InkReplay(), InkReplay()
    for seq,(actor,frame) in enumerate(log,1):
        apply(first,seq,actor,frame)
        apply(second,seq,actor,frame)
    assert first.snapshot() == second.snapshot()
    assert first.sequence == 6 and first.point_count == 5
    assert [s["id"] for s in first.snapshot()["strokes"]] == ["a","b"]
    assert first.get("a").all_points() == [(0,0),(2,3),(-1,4)]
    assert first.get("a").bounds == (-1,0,2,4)
    assert first.get("a").finished and first.get("b").finished


def test_reject_gap_duplicate_wrong_actor_offset_and_late_append_atomically():
    room = InkReplay()
    apply(room,1,"teacher",begin())
    before = room.snapshot()
    for seq,actor,frame in [
        (1,"teacher",append()),(3,"teacher",append()),
        (2,"student",append()),(2,"teacher",append(offset=2)),
        (2,"teacher",{**append(),"generation":2}),
        (2,"student",begin(op="different")),
    ]:
        with pytest.raises(InvalidInkOperation):
            apply(room,seq,actor,frame)
        assert room.snapshot() == before and room.point_count == 1
    apply(room,2,"teacher",append())
    apply(room,3,"teacher",finish())
    before = room.snapshot()
    with pytest.raises(InvalidInkOperation):
        apply(room,4,"teacher",append(offset=2))
    assert room.snapshot() == before
    # This represents an already-authorized cross-author erase, not a role check.
    apply(room,4,"student",erase())
    assert room.get("a") is None and room.point_count == 0
    before = room.snapshot()
    for frame in [append(offset=2),begin(op="restart"),{**begin(),"generation":2}]:
        with pytest.raises(InvalidInkOperation):
            apply(room,5,"teacher",frame)
        assert room.snapshot() == before


def test_long_stroke_reuses_immutable_prefix_and_wire_input_is_detached():
    room = InkReplay()
    raw = begin()
    parsed = parse_ink_operation(raw)
    raw["points"][0][0] = 999
    room.apply_confirmed(1,"teacher",parsed)
    count = 1
    for i in range(2,102):
        before = room.get("a")
        points = [[count+j,-count-j] for j in range(100)]
        apply(room,i,"teacher",append(op=f"op{i}",offset=count,points=points))
        count += len(points)
        after = room.get("a")
        assert after.tail.previous is before.tail
        assert before.count == count - 100
    assert room.point_count == 10001
    points = room.get("a").all_points()
    assert points[0] == (0,0) and points[-1] == (10000,-10000)
    assert room.get("a").bounds == (0,-10000,10000,0)
    tail = room.get("a").tail
    apply(room,102,"teacher",finish(offset=count))
    assert room.get("a").tail is tail


@pytest.mark.parametrize("frame",[
    {**begin(),"actor":"teacher"}, {**begin(),"sequence":1}, {**begin(),"role":"owner"},
    {**begin(),"op_id":"x/y"}, {**begin(),"generation":True},
    {**begin(),"weight":math.nan}, {**begin(),"weight":0}, {**begin(),"color":"red"},
    {**begin(),"points":[[True,0]]}, {**begin(),"points":[[math.inf,0]]},
    {**begin(),"points":[[1,2]]*201}, {**begin(),"points":[]},
    {**append(),"offset":True}, {**append(),"offset":0},
    {"type":"restore","op_id":"x","stroke_id":"a","generation":2},
])
def test_untrusted_fields_and_invalid_geometry(frame):
    with pytest.raises(InvalidInkOperation):
        parse_ink_operation(frame)
