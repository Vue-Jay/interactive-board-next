"""Actor-scoped public ink page encoding, independent of socket I/O."""
from __future__ import annotations

import json
from typing import TYPE_CHECKING
from uuid import UUID

from ink_diagnostics import SnapshotRequested

if TYPE_CHECKING:
    from ink_journal import JournalPage

MAX_WIRE_BYTES=1024*1024


RESNAPSHOT_REASONS=frozenset({"unspecified","page_requires_snapshot","missing_effect",
    "public_effect_limit","effect_mismatch","unsupported_operation","wire_limit"})


class Resnapshot(SnapshotRequested):
    def __init__(self,reason="unspecified"):
        if reason not in RESNAPSHOT_REASONS:
            raise ValueError("invalid_resnapshot_reason")
        self.reason=reason
        super().__init__(reason)


def encode(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":"),allow_nan=False)


def _public_page(page: JournalPage, actor: UUID, *, object_motion=False):
    if page.snapshot_required:
        raise Resnapshot("page_requires_snapshot")
    batches=[]
    for group in page.batches:
        effects=[]
        for record in group:
            payload=json.loads(record.payload_json)
            kind=payload["type"]
            if kind in ("restore","undo_cut","undo_cut_tree","cut_circle","cut_sweep","cut_whole","split"):
                if record.public_effect_json is None:
                    raise Resnapshot("missing_effect")
                effect=json.loads(record.public_effect_json)
                expected="restore_stroke" if kind in ("restore","undo_cut","undo_cut_tree") else "replace_fragments"
                if effect["type"]=="resnapshot":
                    raise Resnapshot("public_effect_limit")
                if not object_motion:
                    effect.pop("orderReplace",None)
                if effect["type"]!=expected:
                    raise Resnapshot("effect_mismatch")
            elif kind in ("translate","rotate") and record.public_effect_json is not None:
                effect=json.loads(record.public_effect_json)
                if effect["type"]!="transform_stroke":
                    raise Resnapshot("effect_mismatch")
            elif kind=="object_set" and object_motion:
                from ink_native_objects import parse_set, native_pose
                try:
                    op=parse_set(payload)
                    effect=public_object_pose(native_pose(op.object_id,op.x,op.y,payload["body"],op.generation+1,legacy_author=op.generation>0))
                    effect["type"]="object_pose"
                except ValueError as exc:
                    raise Resnapshot("effect_mismatch") from exc
            elif kind=="object_translate" and object_motion:
                from ink_object_motion import parse_object_translation
                try:
                    op=parse_object_translation(payload)
                except ValueError as exc:
                    raise Resnapshot("effect_mismatch") from exc
                if record.public_effect_json is not None:
                    raise Resnapshot("effect_mismatch")
                # The committed absolute position is authoritative. The
                # generation on wire is the resulting, not expected, one.
                effect={"type":"object_pose","id":op.object_id,"generation":op.generation+1,
                        "x":op.x,"y":op.y}
            elif kind=="layout" and object_motion:
                effect={"type":"layout","revision":payload["revision"],"layout":payload["layout"]}
            elif kind=="discard_undo":
                # Advance sequence, but disclose no private undo information.
                effect={"type":"noop"}
            elif kind in ("begin","append","finish","erase","translate","rotate","reshape"):
                effect={key:value for key,value in payload.items() if key!="op_id"}
                if kind=="begin":
                    effect["author"]=str(record.actor)
                    if object_motion and record.public_effect_json is not None:
                        # Optional server-generated order metadata only. The
                        # immutable operation never supplies its own fence.
                        tail=json.loads(record.public_effect_json)
                        if (isinstance(tail,dict) and tail.get("type")=="ink_tail"
                                and type(tail.get("revision")) is int and type(tail.get("legacyVersion")) is int):
                            effect["orderTail"]=[tail["revision"],tail["legacyVersion"]]
            else:
                raise Resnapshot("unsupported_operation")
            if record.actor==actor:
                effect["own_op_id"]=payload["op_id"]
            effects.append({"sequence":record.sequence,"effect":effect})
        batches.append(effects)
    packet={"type":"operations","head":page.head,"through":page.next_sequence,"batches":batches}
    encoded=encode(packet)
    if len(encoded.encode("utf-8"))>MAX_WIRE_BYTES:
        raise Resnapshot("wire_limit")
    return packet,encoded


def public_page(page: JournalPage, actor: UUID, *, object_motion=False):
    """Decoded compatibility view, with the original wire-size guard."""
    return _public_page(page,actor,object_motion=object_motion)[0]


def encoded_public_page(page: JournalPage, actor: UUID, *, object_motion=False):
    """Send the exact string that passed the size check; do not encode again."""
    return _public_page(page,actor,object_motion=object_motion)[1]


def public_object_pose(pose):
    # Source metadata/content/author/lock stays in the audited source.
    return {"id":pose.object_id,"generation":pose.generation,"x":pose.x,"y":pose.y,
            **({"body":json.loads(pose.body)} if pose.body else {})}
