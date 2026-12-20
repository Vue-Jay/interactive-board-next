"""Lossless packing of complete, fresh bound ink batches into q1 evidence.

D2 is the existing fixed-width operation-ID namespace. The original drawing
client is unchanged; bounded edit batches can now use the same exact proof.
A compressed receipt still contains the ordered canonical batch digest,
exact request and final sequence. It is not safe to delete that row.
"""
from base64 import urlsafe_b64encode
import hashlib
import re
from uuid import UUID

from ink_queue_prefix import parse_queue_request
from ink_object_motion import ObjectTranslation
from ink_layout import LayoutEdit

_RESERVED = re.compile(r"d2_[A-Za-z0-9_-]{110}")
_DRAW_KINDS = frozenset(("begin", "append", "finish"))
# These operations already have full transactional admission, replay and
# immutable wire semantics. No new operation kind or object-motion admission.
_EDIT_KINDS = frozenset(("translate", "erase", "restore", "cut_sweep", "cut_whole",
                         "undo_cut", "undo_cut_tree"))


def draw_ids(board, actor, epoch, request, count):
    writer, ordinal = parse_queue_request(request)
    nonce = UUID(request.rsplit("_", 1)[1])
    raw = (board.bytes + actor.bytes + writer.bytes + nonce.bytes
           + (epoch or 0).to_bytes(8, "big") + ordinal.to_bytes(8, "big"))
    return ["d2_" + urlsafe_b64encode(raw + bytes((count, i))).rstrip(b"=").decode("ascii")
            for i in range(count)]


def batch_digest(prepared):
    return hashlib.sha256("".join(item[2] for item in prepared).encode("ascii")).hexdigest()


async def resolve_draw(conn, board, actor, epoch, request, prepared):
    """Return (bound, first packed sequence). Caller holds the stream lock."""
    ids = [op.op_id for op, _, _ in prepared]
    if not any(_RESERVED.fullmatch(key) for key in ids):
        return False, None
    parsed = parse_queue_request(request)
    # The journal admits a trailing layer edit after object creation. Bind
    # every operation, including the layer revision, to the same queue entry.
    layered = (len(ids) > 1 and isinstance(prepared[-1][0], LayoutEdit)
               and all(isinstance(op, ObjectTranslation) for op, _, _ in prepared[:-1]))
    if (not parsed or len(ids) > 32
            or (not layered and any(not isinstance(op, ObjectTranslation)
                    and getattr(op, "kind", None) not in _DRAW_KINDS | _EDIT_KINDS
                    for op, _, _ in prepared))
            or ids != draw_ids(board, actor, epoch, request, len(ids))):
        # An arbitrary legacy ID could predate reservation. Only allow
        # exact, still-receipted old IDs; never create a new alias.
        legacy = await conn.fetchval("""SELECT count(*) FROM ink_vnext_receipts
            WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[]) AND NOT queue_bound""",
            board, actor, ids)
        if legacy == len(ids):
            return False, None
        raise ValueError("draw_queue_scope_mismatch")
    row = await conn.fetchrow("""SELECT request_id,draw_count,packed,receipt_through,batch_digest
        FROM ink_vnext_queue_batches WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4 AND ordinal=$5""",
        board, actor, epoch or 0, *parsed)
    if row and row["request_id"] == request and row["draw_count"] is not None:
        if row["draw_count"] != len(ids) or row["batch_digest"] != batch_digest(prepared):
            raise ValueError("operation_id_conflict")
        if row["packed"]:
            return True, row["receipt_through"] - len(ids) + 1
    return True, None


async def pack_draws(conn, board, actor, epoch, request, checkpoint, authorize_writer):
    """Pack up to 32 batches; return whether another eligible batch remains."""
    writer, through = parse_queue_request(request)
    scope = board, actor, epoch or 0, writer
    rows = await conn.fetch("""SELECT ordinal,request_id,draw_count,receipt_through,batch_digest
        FROM ink_vnext_queue_batches WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4
        AND ordinal<=$5 AND receipt_through<=$6 AND draw_count IS NOT NULL AND NOT packed
        AND NOT conflicted ORDER BY ordinal LIMIT 33""", *scope, through, checkpoint)
    if not rows:
        return False
    more = len(rows) > 32
    rows = rows[:32]
    await authorize_writer(conn, board, actor)
    await _pack_exact_rows(conn, scope, rows)
    return more


async def _pack_exact_rows(conn, scope, rows, *, historical=False):
    """Same exact receipt verification for both maintenance paths."""
    board, actor, epoch, writer = scope
    # At most 32 batches of 32 IDs. Hold the stream lock across two writes
    # regardless of window size. Journal order may differ from queue order.
    expected = {}
    for row in rows:
        ordinal = row["ordinal"]
        if parse_queue_request(row["request_id"]) != (writer, ordinal):
            raise ValueError("draw_receipt_mismatch")
        expected[ordinal] = draw_ids(board, actor, epoch, row["request_id"], row["draw_count"])
    ids = [key for batch in expected.values() for key in batch]
    deleted = await conn.fetch("""DELETE FROM ink_vnext_receipts WHERE board_id=$1 AND actor=$2
        AND queue_bound AND op_id=ANY($3::text[]) RETURNING op_id,sequence,digest""", board, actor, ids)
    by_id = {r["op_id"]: r for r in deleted}
    if len(by_id) != len(ids):
        raise ValueError("draw_receipt_mismatch")
    for row in rows:
        batch = expected[row["ordinal"]]
        start = row["receipt_through"] - len(batch) + 1
        ordered = [by_id[key] for key in batch]
        if (any(r["sequence"] != start+i for i, r in enumerate(ordered))
                or hashlib.sha256("".join(r["digest"] for r in ordered).encode("ascii")).hexdigest()
                != row["batch_digest"]):
            raise ValueError("draw_receipt_mismatch")
    packed = await conn.fetch("""UPDATE ink_vnext_queue_batches SET packed=true
        WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4 AND ordinal=ANY($5::bigint[])
        AND NOT packed
        AND (CASE WHEN $6::boolean THEN retirement_observed ELSE NOT conflicted END)
        RETURNING ordinal""", *scope, list(expected), historical)
    if {r["ordinal"] for r in packed} != expected.keys():
        raise ValueError("draw_receipt_mismatch")  # roll back the entire window


async def pack_observed_fork_draws(conn, board, checkpoint):
    """Checkpoint maintenance for directly observed D2 in a poisoned prefix.

    Unlike a new confirmation, the historic observation on this very row
    was verified before the fork. Never infer it from a later ordinal.
    Keep the conflict and batch witness; only the exact detailed receipts
    can be replaced. No user/authorization state is changed by maintenance.
    One scope and at most 32 packets per installed checkpoint.
    """
    rows = await conn.fetch("""WITH eligible_scope AS MATERIALIZED (
        SELECT q.actor,q.epoch,q.writer
        FROM ink_vnext_queue_batches q
        WHERE q.board_id=$1 AND q.receipt_through<=$2
          AND q.retirement_observed AND q.draw_count IS NOT NULL AND NOT q.packed
          AND EXISTS (SELECT 1 FROM ink_vnext_queue_batches f
            WHERE f.board_id=q.board_id AND f.actor=q.actor AND f.epoch=q.epoch
              AND f.writer=q.writer AND f.ordinal<=q.ordinal AND f.conflicted)
        ORDER BY q.actor,q.epoch,q.writer,q.ordinal LIMIT 1
    )
    SELECT q.actor,q.epoch,q.writer,q.ordinal,q.request_id,q.draw_count,
           q.receipt_through,q.batch_digest
    FROM eligible_scope e JOIN ink_vnext_queue_batches q
      ON q.board_id=$1 AND q.actor=e.actor AND q.epoch=e.epoch AND q.writer=e.writer
    WHERE q.receipt_through<=$2 AND q.retirement_observed
      AND q.draw_count IS NOT NULL AND NOT q.packed
      AND EXISTS (SELECT 1 FROM ink_vnext_queue_batches f
        WHERE f.board_id=q.board_id AND f.actor=q.actor AND f.epoch=q.epoch
          AND f.writer=q.writer AND f.ordinal<=q.ordinal AND f.conflicted)
    ORDER BY q.ordinal LIMIT 32""", board, checkpoint)
    if rows:
        first = rows[0]
        scope = board, first["actor"], first["epoch"], first["writer"]
        await _pack_exact_rows(conn, scope, rows, historical=True)


async def has_draws_awaiting_checkpoint(conn, board, actor, epoch, request, checkpoint):
    """Only matching, unpacked D2 evidence beyond this transaction's checkpoint."""
    writer, through = parse_queue_request(request)
    return await conn.fetchval("""SELECT EXISTS(
        SELECT 1 FROM ink_vnext_queue_batches WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4
        AND ordinal<=$5 AND receipt_through>$6 AND draw_count IS NOT NULL AND NOT packed
        AND NOT conflicted)""", board, actor, epoch or 0, writer, through, checkpoint)
