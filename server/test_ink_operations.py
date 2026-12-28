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


def checkpoint_with_points(points):
    return {"sequence":2,"strokes":[{
        "id":"a","generation":1,"author":"teacher","kind":"pen","color":"#123456","weight":3,
        "points":points,"bounds":[min(p[0] for p in points),min(p[1] for p in points),
                                   max(p[0] for p in points),max(p[1] for p in points)],"finished":True}],
        "tombstones":{},"archive":{},"cut_children":{}}


@pytest.mark.parametrize("bad",[True,float("nan"),float("inf"),-float("inf"),10_000_001,"1",None,
                                [],[1],[1,2,3],[True,1],(1,"x")])
@pytest.mark.parametrize("archived",[False,True])
def test_checkpoint_rejects_bad_late_points_in_live_and_archived_strokes(bad,archived):
    points=[[i,-i] for i in range(401)]
    checkpoint=checkpoint_with_points(points)
    # Position after the first packet catches accidentally validating only
    # the prefix while restoring long or archived point chains.
    points[350]=[bad,1] if not isinstance(bad,(list,tuple)) else bad
    if archived:
        checkpoint["archive"]={"a":{"actor":"student","stroke":checkpoint["strokes"][0]}}
        checkpoint["strokes"]=[]
        checkpoint["tombstones"]={"a":1}
    with pytest.raises(InvalidInkOperation,match="invalid_point"):
        InkReplay.from_snapshot(checkpoint)


@pytest.mark.parametrize("points",[
    [[-0.0,0],[0.0,-0.0],[0,0.0]],
    [[10_000_000.0,-10_000_000],[10_000_000,-10_000_000.0]],
    [[i/8,-i/16] for i in range(601)],
])
def test_checkpoint_preserves_exact_bounds_tuple_compatibility_and_input_isolation(points):
    import json
    points=[list(point) for point in points]
    checkpoint=checkpoint_with_points(points)
    expected_points=[tuple(point) for point in points]
    expected_bounds=json.dumps(checkpoint["strokes"][0]["bounds"])
    points[-1]=tuple(points[-1]) # in-memory checkpoints historically contain tuples
    room=InkReplay.from_snapshot(checkpoint)
    stroke=room.get("a")
    assert stroke.raw_points()==expected_points
    assert json.dumps(list(stroke.bounds))==expected_bounds
    points[0][0]=123
    assert stroke.raw_points()==expected_points
    # Tuple compatibility belongs to stored checkpoints, never the wire.
    with pytest.raises(InvalidInkOperation,match="invalid_point"):
        parse_ink_operation(begin(points=[(1,2)]))


@pytest.mark.parametrize("field,value",[("kind","graph"),("color","red"),("color",None),
                                       ("weight",True),("weight",0),("weight",100.1),("weight",float("nan"))])
def test_checkpoint_and_wire_share_strict_style_validation(field,value):
    checkpoint=checkpoint_with_points([[1,2]])
    checkpoint["strokes"][0][field]=value
    with pytest.raises(InvalidInkOperation,match="invalid_style"):
        InkReplay.from_snapshot(checkpoint)
    operation=begin(points=[[1,2]])
    operation[field]=value
    with pytest.raises(InvalidInkOperation,match="invalid_style"):
        parse_ink_operation(operation)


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



def split(stroke="a", op="cut", generation=1, count=5):
    return {"type":"split","op_id":op,"stroke_id":stroke,"generation":generation,
            "offset":count,"fragments":[{"id":"left","start":0,"end":2},
                                         {"id":"right","start":3,"end":5}]}


def translate(stroke="a", op="move", generation=1, dx=10, dy=-4):
    return {"type":"translate","op_id":op,"stroke_id":stroke,"generation":generation,"dx":dx,"dy":dy}


def restore(stroke="a",op="restore",generation=2):
    return {"type":"restore","op_id":op,"stroke_id":stroke,"generation":generation,
            "erased_generation":generation-1}


def test_split_restore_and_translation_generations():
    import json
    room=InkReplay()
    apply(room,1,"teacher",begin(points=[[i,i] for i in range(5)]))
    apply(room,2,"teacher",finish(offset=5))
    tail=room.get("a").tail
    apply(room,3,"student",translate(dx=0.1,dy=-0.2))
    assert room.get("a").tail is tail and room.get("a").generation==2
    before=room.snapshot()
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        apply(room,4,"teacher",erase())
    with pytest.raises(InvalidInkOperation,match="translation_out_of_bounds"):
        apply(room,4,"student",translate(generation=2,dx=10_000_000))
    assert room.snapshot()==before
    room=InkReplay.from_snapshot(json.loads(json.dumps(before)))
    expected=room.get("a").all_points()
    apply(room,4,"student",split(generation=2))
    assert room.get("a") is None and room.point_count==4
    assert room.get("left").all_points()==expected[:2]
    assert room.get("right").all_points()==expected[3:]
    assert room.get("left").author=="teacher"
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        apply(room,5,"student",restore(generation=3))
    apply(room,5,"student",erase("left","erase-left"))
    assert room.archived_points==2
    room=InkReplay.from_snapshot(json.loads(json.dumps(room.snapshot())))
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        apply(room,6,"teacher",restore("left"))
    apply(room,6,"student",restore("left"))
    assert room.get("left").generation==2 and room.archived_points==0
    assert room.get("left").all_points()==expected[:2]
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        apply(room,7,"student",erase("left","late-erase"))


def test_cut_rejects_stale_offset_and_duplicate_children_atomically():
    room=InkReplay()
    apply(room,1,"teacher",begin(points=[[i,i] for i in range(6)]))
    before=room.snapshot()
    with pytest.raises(InvalidInkOperation,match="stroke_offset_or_finished"):
        apply(room,2,"student",split())
    assert room.snapshot()==before
    apply(room,2,"student",begin("left","occupied"))
    before=room.snapshot()
    with pytest.raises(InvalidInkOperation,match="stroke_identity_conflict"):
        apply(room,3,"student",split(count=6))
    assert room.snapshot()==before



def cut_circle(stroke="a",op="cut-circle",generation=1,offset=2,children=None,x=0,y=0,radius=2):
    return {"type":"cut_circle","op_id":op,"stroke_id":stroke,"generation":generation,
            "offset":offset,"x":x,"y":y,"radius":radius,
            "children":["left","right"] if children is None else children}


def undo_cut(stroke="a",op="undo-cut",generation=2):
    return {"type":"undo_cut","op_id":op,"stroke_id":stroke,"generation":generation,
            "erased_generation":generation-1}


def test_circle_clipping_sparse_segment_and_tangency():
    from ink_clipping import clip_circle
    assert clip_circle([(-10,0),(10,0)],(0,0),2)==[[(-10,0),(-2,0)],[(2,0),(10,0)]]
    assert clip_circle([(-10,2),(10,2)],(0,0),2) is None
    assert clip_circle([(0,0)],(0,0),2)==[]
    assert clip_circle([(-1,0),(1,0)],(0,0),2)==[]
    assert clip_circle([(-10,0),(0,0),(10,0)],(0,0),2)==[[(-10,0),(-2,0)],[(2,0),(10,0)]]
    assert clip_circle([(-10,0),(-10,0),(10,0)],(0,0),2)==[[(-10,0),(-2,0)],[(2,0),(10,0)]]


def test_circle_cut_undo_and_concurrent_edit():
    import json
    room=InkReplay()
    apply(room,1,"teacher",begin(points=[[-10,0],[10,0]]))
    apply(room,2,"teacher",finish())
    apply(room,3,"student",cut_circle())
    assert room.get("left").all_points()==[(-10,0),(-3.5,0)]
    assert room.get("right").all_points()==[(3.5,0),(10,0)]
    assert room.point_count==4 and room.archived_points==2
    room=InkReplay.from_snapshot(json.loads(json.dumps(room.snapshot())))
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        apply(room,4,"teacher",undo_cut())
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        apply(room,4,"student",restore())
    apply(room,4,"student",undo_cut())
    assert room.get("a").all_points()==[(-10,0),(10,0)] and room.get("a").generation==2
    assert room.point_count==2 and room.archived_points==0
    assert room.get("left") is None
    apply(room,5,"student",cut_circle(generation=2,op="cut2",children=["l2","r2"]))
    apply(room,6,"teacher",translate("l2","move-fragment"))
    before=room.snapshot()
    with pytest.raises(InvalidInkOperation,match="cut_descendant_changed"):
        apply(room,7,"student",undo_cut(generation=3))
    assert room.snapshot()==before


def cut_sweep(stroke="a",op="sweep",generation=1,offset=2,children=None,x=0,y=-100,end_x=0,end_y=100,radius=2):
    return {"type":"cut_sweep","op_id":op,"stroke_id":stroke,"generation":generation,
            "offset":offset,"x":x,"y":y,"end_x":end_x,"end_y":end_y,"radius":radius,
            "children":["left","right"] if children is None else children}


def rotate(stroke="a",op="rotate",generation=1,x=0,y=0,millidegrees=90000):
    return {"type":"rotate","op_id":op,"stroke_id":stroke,"generation":generation,
            "x":x,"y":y,"millidegrees":millidegrees}


def test_sweep_capsule_crosses_sparse_ink_even_with_distant_endpoints():
    from ink_clipping import clip_capsule
    assert clip_capsule([(-10,0),(10,0)],(0,-100),(0,100),2)==[[(-10,0),(-2,0)],[(2,0),(10,0)]]
    assert clip_capsule([(-10,0),(10,0)],(-5,0),(5,0),2)==[[(-10,0),(-7,0)],[(7,0),(10,0)]]
    assert clip_capsule([(-5,2),(5,2)],(-10,0),(10,0),2) is None
    assert clip_capsule([(0,0)],(-100,0),(100,0),2)==[]
    assert clip_capsule([(-10,0),(10,0)],(0,0),(0,0),2)==[[(-10,0),(-2,0)],[(2,0),(10,0)]]


def test_rotation_sweep_undo_preserves_original_point_chain():
    import json
    room=InkReplay()
    apply(room,1,"teacher",begin(points=[[0,-10],[0,10]]))
    apply(room,2,"teacher",finish())
    tail=room.get("a").tail
    apply(room,3,"teacher",rotate())
    assert room.get("a").tail is tail
    assert room.get("a").all_points()==[(10,0),(-10,0)]
    apply(room,4,"teacher",translate(generation=2,dx=1,dy=0))
    assert room.get("a").all_points()==[(11,0),(-9,0)]
    room=InkReplay.from_snapshot(json.loads(json.dumps(room.snapshot())))
    apply(room,5,"student",cut_sweep(generation=3))
    assert room.get("left").all_points()==[(11,0),(3.5,0)]
    assert room.get("right").all_points()==[(-3.5,0),(-9,0)]
    apply(room,6,"student",undo_cut(generation=4))
    assert room.get("a").all_points()==[(11,0),(-9,0)]
    assert room.get("a").rotation==90000
    apply(room,7,"teacher",rotate(generation=4,millidegrees=-90000))
    assert room.get("a").all_points()==[(0,-11),(0,9)]


def test_discard_undo_only_releases_own_archive_and_keeps_tombstone():
    import json
    room=InkReplay()
    apply(room,1,"teacher",begin(points=[[-10,0],[10,0]]))
    apply(room,2,"teacher",finish())
    apply(room,3,"student",cut_circle())
    discard={"type":"discard_undo","op_id":"discard","stroke_id":"a","generation":1}
    before=room.snapshot()
    with pytest.raises(InvalidInkOperation,match="discard_not_allowed"):
        apply(room,4,"teacher",discard)
    assert room.snapshot()==before
    apply(room,4,"student",discard)
    assert room.archived_points==0 and room.point_count==4
    room=InkReplay.from_snapshot(json.loads(json.dumps(room.snapshot())))
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        apply(room,5,"student",undo_cut())
    with pytest.raises(InvalidInkOperation,match="stroke_identity_conflict"):
        apply(room,5,"teacher",begin(op="old"))
    assert room.get("left") is not None and room.get("right") is not None


def test_shared_client_server_swept_disk_fixtures():
    import json
    from pathlib import Path
    from ink_clipping import clip_capsule
    cases=json.loads((Path(__file__).parent.parent/"tests/fixtures/ink-vnext-clipping.json").read_text())
    for case in cases:
        actual=clip_capsule([tuple(p) for p in case["points"]],tuple(case["start"]),
                            tuple(case["end"]),case["radius"])
        assert json.loads(json.dumps(actual))==case["expected"]


def undo_cut_tree(stroke="a",op="undo-tree",generation=2,descendants=None):
    return {**undo_cut(stroke,op,generation),"type":"undo_cut_tree",
            "descendants":["right"] if descendants is None else descendants}


def test_nested_cut_tree_undo_exact_closure_and_tombstones():
    import json
    room=InkReplay()
    apply(room,1,"teacher",begin(points=[[-20,0],[20,0]]))
    apply(room,2,"teacher",finish())
    apply(room,3,"student",cut_circle())
    apply(room,4,"student",cut_circle("right","nested",children=["r1","r2"],x=10))
    apply(room,5,"student",cut_circle("r2","nested2",children=[],x=17,radius=10))
    room=InkReplay.from_snapshot(json.loads(json.dumps(room.snapshot())))
    before=room.snapshot()
    for actor,command in [
        ("student",undo_cut()),
        ("student",undo_cut_tree()),
        ("student",undo_cut_tree(descendants=["right","r2","missing"])),
        ("teacher",undo_cut_tree(descendants=["right","r2"])),
    ]:
        with pytest.raises(InvalidInkOperation):
            apply(room,6,actor,command)
        assert room.snapshot()==before
    apply(room,6,"student",undo_cut_tree(descendants=["right","r2"]))
    assert room.get("a").generation==2
    assert room.get("a").all_points()==[(-20,0),(20,0)]
    assert room.archived_points==0 and room.point_count==2
    assert set(room._tombstones)=={"left","right","r1","r2"}
    assert not room._archive and not room._cut_children
    for command in [begin("r2","late-begin"),restore("right","late-restore"),undo_cut("right","late-undo")]:
        with pytest.raises(InvalidInkOperation):
            apply(room,7,"student",command)


def test_nested_cut_tree_rejects_foreign_branch_or_changed_leaf():
    for nested_actor,edit_leaf in [("teacher",False),("student",True)]:
        room=InkReplay()
        apply(room,1,"teacher",begin(points=[[-20,0],[20,0]]))
        apply(room,2,"teacher",finish())
        apply(room,3,"student",cut_circle())
        apply(room,4,nested_actor,cut_circle("right","nested",children=["r1","r2"],x=10))
        if edit_leaf:
            apply(room,5,"teacher",translate("r1","foreign-move"))
        before=room.snapshot()
        with pytest.raises(InvalidInkOperation,match="cut_descendant_changed"):
            apply(room,room.sequence+1,"student",undo_cut_tree())
        assert room.snapshot()==before
    for descendants in [[],["a"],["right","right"],["x"]*128]:
        with pytest.raises(InvalidInkOperation,match="invalid_undo_tree"):
            parse_ink_operation(undo_cut_tree(descendants=descendants))


@pytest.mark.parametrize("kind,count,expected",[
    ("append",32,True),("append",33,False),("cut_sweep",128,True),
    ("cut_sweep",129,False),("undo_cut",128,True),("undo_cut_tree",128,True)])
def test_bounded_extended_cut_history_batch_shape(kind,count,expected):
    from ink_batch_limits import valid_batch_shape
    assert valid_batch_shape([{"type":kind} for _ in range(count)]) is expected


def test_extended_cut_history_rejects_mixed_and_malformed():
    from ink_batch_limits import valid_batch_shape
    assert valid_batch_shape([{"type":"undo_cut"}]*64+[{"type":"undo_cut_tree"}]*64)
    assert not valid_batch_shape([{"type":"cut_sweep"}]*32+[{"type":"undo_cut"}])
    assert not valid_batch_shape([{"type":"cut_sweep"}]*32+[None])
    assert not valid_batch_shape([])


def test_finished_unowned_ink_preserves_provenance_and_undo_actor():
    checkpoint=checkpoint_with_points([[-10,0],[10,0]])
    checkpoint["strokes"][0]["author"]=None
    room=InkReplay.from_snapshot(checkpoint)
    assert room.get("a").author is None
    with pytest.raises(InvalidInkOperation,match="invalid_trusted_actor"):
        apply(room,3,None,begin("bad","bad-b"))
    with pytest.raises(InvalidInkOperation,match="wrong_stroke_author"):
        apply(room,3,"teacher",append(offset=2))
    apply(room,3,"student",cut_circle())
    assert room.get("left").author is None and room.get("right").author is None
    assert room._archive["a"][0]=="student"
    room=InkReplay.from_snapshot(room.snapshot())
    before=room.snapshot()
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        apply(room,4,"teacher",undo_cut())
    assert room.snapshot()==before
    apply(room,4,"student",undo_cut())
    assert room.get("a").author is None and room.get("a").generation==2
    assert room.get("a").raw_points()==[(-10,0),(10,0)]
    apply(room,5,"teacher",{**erase(),"generation":2})
    apply(room,6,"teacher",restore(generation=3))
    assert room.get("a").author is None
    apply(room,7,"teacher",begin("new","new-b"))
    assert room.get("new").author=="teacher"


@pytest.mark.parametrize("author,finished", [(None,False),("",True),(1,True),([],True)])
def test_invalid_or_unfinished_unowned_checkpoint_refused(author,finished):
    checkpoint=checkpoint_with_points([[0,0]])
    checkpoint["strokes"][0].update(author=author,finished=finished)
    with pytest.raises(InvalidInkOperation,match="invalid_snapshot_stroke"):
        InkReplay.from_snapshot(checkpoint)


@pytest.mark.asyncio
@pytest.mark.parametrize("swept",[False,True])
async def test_cut_execution_paths_preserve_exact_fragments(monkeypatch,swept):
    import ink_cut_compute as scheduler
    from ink_operations import InkStyle,circle_children,world_points
    raw=[(-64+i,0) for i in range(128)]
    # Rotate then translate the line so the authoritative geometry path
    # exercises more than trivial untransformed coordinates.
    translation=(5,10)
    rotation=90000
    style=InkStyle(kind="pen",color="#123456",weight=3)
    frame=(cut_sweep(offset=len(raw),x=-20,y=10,end_x=20,end_y=10,radius=2)
           if swept else cut_circle(offset=len(raw),x=5,y=10,radius=2))
    op=parse_ink_operation(frame)
    def calculate(points):
        return circle_children(world_points(points,translation,rotation),style,op)
    expected=calculate(raw)
    assert len(expected)==2
    assert [key for key,_ in expected]==["left","right"]
    assert await scheduler.compute_cut(raw,calculate)==expected
    # Force exactly the same geometry through the executor as well.
    monkeypatch.setattr(scheduler,"INLINE_CUT_POINTS",0)
    assert await scheduler.compute_cut(raw,calculate)==expected


def whole_cut(stroke="a",op="whole",generation=1,offset=2,x=0,y=0,end_x=0,end_y=0,radius=2):
    return {"type":"cut_whole","stroke_id":stroke,"op_id":op,"generation":generation,
            "offset":offset,"x":x,"y":y,"end_x":end_x,"end_y":end_y,"radius":radius,"children":[]}


def test_whole_cut_replay_hit_and_personal_restore():
    room=InkReplay()
    apply(room,1,"teacher",begin(points=[[-100,0],[100,0]]))
    with pytest.raises(InvalidInkOperation,match="stroke_offset_or_finished"):
        apply(room,2,"student",whole_cut())
    apply(room,2,"teacher",finish())
    before=room.snapshot()
    with pytest.raises(InvalidInkOperation,match="empty_cut"):
        apply(room,3,"student",whole_cut(y=50,end_y=50))
    assert room.snapshot()==before
    apply(room,3,"student",whole_cut())
    assert room.get("a") is None and room.point_count==0 and room.archived_points==2
    assert room.snapshot()["cut_children"]["a"]==[]
    room=InkReplay.from_snapshot(room.snapshot())
    undo={"type":"undo_cut","op_id":"undo-whole","stroke_id":"a","generation":2,"erased_generation":1}
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        apply(room,4,"teacher",undo)
    apply(room,4,"student",undo)
    assert room.get("a").author=="teacher" and room.get("a").generation==2
    assert room.get("a").all_points()==[(-100,0),(100,0)]
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        apply(room,5,"student",whole_cut(op="stale"))
    apply(room,5,"student",whole_cut(op="redo-whole",generation=2))
    assert room.get("a") is None


def test_whole_cut_rejects_children():
    frame=whole_cut()
    frame["children"]=["unexpected"]
    with pytest.raises(InvalidInkOperation,match="invalid_whole_children"):
        parse_ink_operation(frame)


@pytest.mark.parametrize("start,end,radius",[
    ((0,0),(0,0),2),((0,-10),(0,10),2),((20,20),(25,25),1),
    ((0,2),(0,2),2),((0,2),(10,2),2),((2,0),(8,0),.1)])
@pytest.mark.parametrize("points",[
    [(-10,0),(10,0)],[(0,0)],[(0,0),(0,0)],[(0,0),(1,1),(3,-1),(10,0)]])
def test_whole_hit_agrees_with_partial_geometry(points,start,end,radius):
    from ink_clipping import clip_capsule,hits_capsule
    assert hits_capsule(points,start,end,radius)==(clip_capsule(points,start,end,radius) is not None)


def test_whole_hit_does_not_allocate_unbounded_fragments():
    from ink_clipping import hits_capsule,clip_capsule
    points=[((-1 if i%2 else 1)*10,i/100) for i in range(100)]
    with pytest.raises(ValueError,match="cut_fragment_capacity"):
        clip_capsule(points,(0,-1),(0,2),1)
    assert hits_capsule(points,(0,-1),(0,2),1)


def test_extended_whole_cut_batch_limits():
    from ink_batch_limits import valid_batch_shape
    assert valid_batch_shape([{"type":"cut_whole"}]*128)
    assert valid_batch_shape([{"type":"cut_whole"}]*64+[{"type":"cut_sweep"}]*64)
    assert not valid_batch_shape([{"type":"cut_whole"}]*129)
    assert not valid_batch_shape([{"type":"cut_whole"}]*32+[{"type":"erase"}])


def test_whole_hit_exact_tangent_endpoint_regressions():
    from ink_clipping import hits_capsule
    assert not hits_capsule([(10,-29),(4,-16),(-19,0),(-28,-20),(-27,-28),(-20,5)],
                            (-20,10),(-20,10),5)
    assert not hits_capsule([(-15,-6),(-3,-13),(5,-7),(30,-29)],(11,1),(11,1),10)
    for base in (0.,1e7,-1e7):
        for eps in (-1e-6,0,1e-6):
            points=[(base-10,base+5+eps),(base+10,base+5+eps)]
            assert hits_capsule(points,(base,base),(base,base),5)==(eps<0)
    # Interior segment crossing even though all four endpoints are distant.
    assert hits_capsule([(-100,0),(100,0)],(0,-100),(0,100),.1)


def test_area_cut_preserves_thick_stroke_edge_and_replays_undo_and_move():
    """An edge-only cut must preserve the untouched brush interior."""
    room=InkReplay()
    apply(room,1,"teacher",{**begin(points=[[0,0],[100,0]]),"weight":20})
    apply(room,2,"teacher",finish())
    cut={"type":"cut_sweep","area":True,"op_id":"edge","stroke_id":"a",
         "generation":1,"offset":2,"x":30,"y":8,"end_x":60,"end_y":8,
         "radius":4,"children":["b"]}
    apply(room,3,"student",cut)
    child=room.get("b")
    assert child.raw_points()==[(0,0),(100,0)]
    assert child.style.masks==((30,8,60,8,4),)
    room=InkReplay.from_snapshot(room.snapshot())
    apply(room,4,"student",{"type":"undo_cut","op_id":"undo-edge","stroke_id":"a","generation":2,"erased_generation":1})
    assert room.get("a").style.masks==()
    apply(room,5,"student",{**cut,"op_id":"redo-edge","generation":2,"children":["b2"]})
    apply(room,6,"teacher",{"type":"translate","op_id":"move-mask","stroke_id":"b2","generation":1,"dx":10,"dy":20})
    apply(room,7,"student",{**cut,"op_id":"next-edge","stroke_id":"b2","generation":2,
          "x":70,"y":28,"end_x":80,"end_y":28,"children":["c"]})
    assert room.get("c").style.masks==((40,28,80,28,4),)
    assert InkReplay.from_snapshot(room.snapshot()).get("c").style==room.get("c").style


def test_area_cut_collinear_drag_does_not_accumulate_hundreds_of_capsules():
    room=InkReplay()
    apply(room,1,"teacher",{**begin(points=[[0,0],[500,0]]),"weight":20})
    apply(room,2,"teacher",finish())
    key="a"
    for i in range(350):
        child=f"edge-{i}"
        apply(room,3+i,"student",{"type":"cut_sweep","area":True,"op_id":f"cut-{i}",
            "stroke_id":key,"generation":1,"offset":2,"x":20+i,"y":8,"end_x":21+i,
            "end_y":8,"radius":4,"children":[child]})
        assert len(room.get(child).style.masks)==1
        key=child
    assert room.get(key).style.masks==((20,8,370,8,4),)
