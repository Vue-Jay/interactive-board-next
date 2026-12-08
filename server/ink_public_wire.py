"""Actor-scoped public ink page encoding, independent of socket I/O."""
from __future__ import annotations

import json
from typing import TYPE_CHECKING
from uuid import UUID

from ink_diagnostics import SnapshotRequested

if TYPE_CHECKING:
    from ink_journal import JournalPage

MAX_WIRE_BYTES=1024*1024


class Resnapshot(SnapshotRequested):
    pass


def encode(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":"),allow_nan=False)


def _public_page(page: JournalPage, actor: UUID):
    if page.snapshot_required:
        raise Resnapshot()
    batches=[]
    for group in page.batches:
        effects=[]
        for record in group:
            payload=json.loads(record.payload_json)
            kind=payload["type"]
            if kind in ("restore","undo_cut","undo_cut_tree","cut_circle","cut_sweep","split"):
                if record.public_effect_json is None:
                    raise Resnapshot()
                effect=json.loads(record.public_effect_json)
                expected="restore_stroke" if kind in ("restore","undo_cut","undo_cut_tree") else "replace_fragments"
                if effect["type"]!=expected:
                    raise Resnapshot()
            elif kind in ("translate","rotate") and record.public_effect_json is not None:
                effect=json.loads(record.public_effect_json)
                if effect["type"]!="transform_stroke":
                    raise Resnapshot()
            elif kind=="discard_undo":
                # Advance sequence, but disclose no private undo information.
                effect={"type":"noop"}
            elif kind in ("begin","append","finish","erase","translate","rotate"):
                effect={key:value for key,value in payload.items() if key!="op_id"}
                if kind=="begin":
                    effect["author"]=str(record.actor)
            else:
                raise Resnapshot()
            if record.actor==actor:
                effect["own_op_id"]=payload["op_id"]
            effects.append({"sequence":record.sequence,"effect":effect})
        batches.append(effects)
    packet={"type":"operations","head":page.head,"through":page.next_sequence,"batches":batches}
    encoded=encode(packet)
    if len(encoded.encode("utf-8"))>MAX_WIRE_BYTES:
        raise Resnapshot()
    return packet,encoded


def public_page(page: JournalPage, actor: UUID):
    """Decoded compatibility view, with the original wire-size guard."""
    return _public_page(page,actor)[0]


def encoded_public_page(page: JournalPage, actor: UUID):
    """Send the exact string that passed the size check; do not encode again."""
    return _public_page(page,actor)[1]
