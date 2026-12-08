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
