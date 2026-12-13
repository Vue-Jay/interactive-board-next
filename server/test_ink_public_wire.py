"""Isolated public wire encoding, including size and per-actor privacy."""
from types import SimpleNamespace
from uuid import UUID
import json

import pytest
import ink_public_wire as wire
from ink_diagnostics import SnapshotRequested

A=UUID(int=1)
B=UUID(int=2)


def record(sequence,actor,payload,effect=None):
    return SimpleNamespace(sequence=sequence,actor=actor,payload_json=json.dumps(payload),
                           public_effect_json=json.dumps(effect) if effect is not None else None)


def page(*groups,snapshot_required=False):
    head=sum(map(len,groups))
    return SimpleNamespace(head=head,next_sequence=head,batches=groups,snapshot_required=snapshot_required)


def test_encoded_page_once_and_actor_privacy(monkeypatch):
    data=page((record(1,A,{"type":"begin","stroke_id":"a","op_id":"private_a","points":[[0,0]]}),
               record(2,A,{"type":"append","stroke_id":"a","op_id":"private_append","offset":1,"points":[[2,3]]})),
              (record(3,B,{"type":"discard_undo","stroke_id":"old","op_id":"private_b"}),),
              (record(4,B,{"type":"rotate","op_id":"rotate_b"},{"type":"transform_stroke","stroke_id":"b","rotation":90000}),))
    expected={actor:wire.encode(wire.public_page(data,actor)) for actor in (A,B)}
    real=wire.encode
    calls=[]
    def counted(value):
        calls.append(value)
        return real(value)
    monkeypatch.setattr(wire,"encode",counted)
    for actor in (A,B):
        before=len(calls)
        encoded=wire.encoded_public_page(data,actor)
        assert len(calls)==before+1
        assert encoded==expected[actor]
        packet=json.loads(encoded)
        assert packet["head"]==packet["through"]==4
        assert [len(batch) for batch in packet["batches"]]==[2,1,1]
        effects=[row["effect"] for batch in packet["batches"] for row in batch]
        assert effects[0]["author"]==str(A)
        assert effects[1]["points"]==[[2,3]]
        assert all("op_id" not in effect for effect in effects)
        if actor==A:
            assert effects[0]["own_op_id"]=="private_a"
            assert effects[1]["own_op_id"]=="private_append"
            assert effects[2]=={"type":"noop"}
            assert "private_b" not in encoded and "rotate_b" not in encoded
        else:
            assert "private_a" not in encoded and "private_append" not in encoded
            assert effects[2]=={"type":"noop","own_op_id":"private_b"}
            assert effects[3]["own_op_id"]=="rotate_b"
        assert effects[3]["rotation"]==90000
    # Repeat the first actor after the second: no actor-scoped data may leak
    # across recipients via reuse of a mutable packet or encoded string.
    assert wire.encoded_public_page(data,A)==expected[A]


def test_exact_utf8_cap_and_oversize_resnapshot(monkeypatch):
    # Synthetic stored public effect with multibyte text exercises the byte
    # guard independently of the current ink schema's ASCII identifiers.
    data=page((record(1,A,{"type":"cut_sweep","op_id":"cut"},
                      {"type":"replace_fragments","label":"éёж"}),))
    encoded=wire.encoded_public_page(data,B)
    size=len(encoded.encode("utf-8"))
    assert size>len(encoded)
    monkeypatch.setattr(wire,"MAX_WIRE_BYTES",size)
    assert wire.encoded_public_page(data,B)==encoded
    assert wire.public_page(data,B)==json.loads(encoded)
    monkeypatch.setattr(wire,"MAX_WIRE_BYTES",size-1)
    for convert in (wire.public_page,wire.encoded_public_page):
        with pytest.raises(SnapshotRequested):
            convert(data,B)


@pytest.mark.parametrize("data",[
    page(snapshot_required=True),
    page((record(1,A,{"type":"restore","op_id":"r"}),)),
    page((record(1,A,{"type":"cut_circle","op_id":"r"},{"type":"restore_stroke"}),)),
    page((record(1,A,{"type":"translate","op_id":"t"},{"type":"replace_fragments"}),)),
    page((record(1,A,{"type":"unsupported","op_id":"u"}),)),
])
def test_both_views_preserve_resnapshot(data):
    for convert in (wire.public_page,wire.encoded_public_page):
        with pytest.raises(wire.Resnapshot):
            convert(data,B)


@pytest.mark.parametrize("data,reason",[
    (page(snapshot_required=True),"page_requires_snapshot"),
    (page((record(1,A,{"type":"restore","op_id":"private"}),)),"missing_effect"),
    (page((record(1,A,{"type":"undo_cut_tree","op_id":"private"},{"type":"resnapshot"}),)),"public_effect_limit"),
    (page((record(1,A,{"type":"cut_sweep","op_id":"private"},{"type":"resnapshot"}),)),"public_effect_limit"),
    (page((record(1,A,{"type":"cut_circle","op_id":"private"},{"type":"restore_stroke"}),)),"effect_mismatch"),
    (page((record(1,A,{"type":"translate","op_id":"private"},{"type":"replace_fragments"}),)),"effect_mismatch"),
    (page((record(1,A,{"type":"unsupported","op_id":"private"}),)),"unsupported_operation"),
])
def test_resnapshot_reason_has_bounded_internal_label(data,reason):
    for convert in (wire.public_page,wire.encoded_public_page):
        with pytest.raises(wire.Resnapshot) as exc:
            convert(data,B)
        assert exc.value.reason==reason
        assert reason in wire.RESNAPSHOT_REASONS
        assert "private" not in str(exc.value)


def test_wire_size_reason_and_unknown_label_rejected(monkeypatch):
    data=page((record(1,A,{"type":"begin","op_id":"private","stroke_id":"a"}),))
    monkeypatch.setattr(wire,"MAX_WIRE_BYTES",1)
    with pytest.raises(wire.Resnapshot) as exc:
        wire.encoded_public_page(data,B)
    assert exc.value.reason=="wire_limit"
    with pytest.raises(ValueError,match="invalid_resnapshot_reason"):
        wire.Resnapshot("private")


def test_whole_cut_public_effect_has_no_private_geometry():
    data=page((record(1,A,{"type":"cut_whole","op_id":"whole","stroke_id":"a",
                          "x":10,"y":20,"end_x":15,"end_y":25,"radius":2},
                      {"type":"replace_fragments","stroke_id":"a","children":[]}),))
    expected={"type":"replace_fragments","stroke_id":"a","children":[]}
    assert wire.public_page(data,B)["batches"][0][0]["effect"]==expected
    assert wire.public_page(data,A)["batches"][0][0]["effect"]=={**expected,"own_op_id":"whole"}


def test_object_motion_public_page_is_opt_in_authoritative_and_private():
    frame={"type":"object_translate","op_id":"private_move","object_id":"note",
           "generation":3,"x":12.5,"y":-99}
    data=page((record(1,A,frame),record(2,A,{**frame,"op_id":"private_move2","object_id":"shape"})))
    with pytest.raises(wire.Resnapshot,match="unsupported_operation"):
        wire.public_page(data,B)
    expected={"type":"object_pose","id":"note","generation":4,"x":12.5,"y":-99}
    for actor in (A,B):
        packet=wire.public_page(data,actor,object_motion=True)
        assert len(packet["batches"])==1 and len(packet["batches"][0])==2
        effect=packet["batches"][0][0]["effect"]
        assert effect==({**expected,"own_op_id":"private_move"} if actor==A else expected)
        encoded=wire.encoded_public_page(data,actor,object_motion=True)
        assert json.loads(encoded)==packet
        if actor==B:
            assert "private_move" not in encoded


@pytest.mark.parametrize("patch",[
    {"generation":True},{"x":float("inf")},{"author":"spoof"},{"object_id":"bad:id"}])
def test_bad_committed_object_payload_fails_closed(patch):
    frame={"type":"object_translate","op_id":"private","object_id":"note","generation":1,"x":1,"y":2}
    with pytest.raises(wire.Resnapshot,match="effect_mismatch"):
        wire.public_page(page((record(1,A,{**frame,**patch}),)),B,object_motion=True)
