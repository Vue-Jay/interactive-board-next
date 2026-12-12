"""Lossless packing of complete, fresh draw batches into existing q1 evidence.

A compressed receipt still contains the ordered canonical batch digest,
exact request and final sequence. It is not safe to delete that row.
"""
from base64 import urlsafe_b64encode
import hashlib
import re
from uuid import UUID

from ink_queue_prefix import parse_queue_request

_RESERVED = re.compile(r"d2_[A-Za-z0-9_-]{110}")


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
    if (not parsed or len(ids) > 32
            or any(getattr(op, "kind", None) not in ("begin", "append", "finish") for op, _, _ in prepared)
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
    """Bound work under the stream lock. Never pack a gap, fork or partial batch."""
    writer, through = parse_queue_request(request)
    scope = board, actor, epoch or 0, writer
    rows = await conn.fetch("""SELECT ordinal,request_id,draw_count,receipt_through,batch_digest
        FROM ink_vnext_queue_batches WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4
        AND ordinal<=$5 AND receipt_through<=$6 AND draw_count IS NOT NULL AND NOT packed
        AND NOT conflicted ORDER BY ordinal LIMIT 32""", *scope, through, checkpoint)
    if not rows:
        return
    await authorize_writer(conn, board, actor)
    for row in rows:
        count = row["draw_count"]
        ids = draw_ids(board, actor, epoch, row["request_id"], count)
        end = row["receipt_through"]
        deleted = await conn.fetch("""DELETE FROM ink_vnext_receipts WHERE board_id=$1 AND actor=$2
            AND queue_bound AND op_id=ANY($3::text[]) RETURNING op_id,sequence,digest""", board, actor, ids)
        ordered = sorted(deleted, key=lambda r: r["sequence"])
        if ([(r["op_id"],r["sequence"]) for r in ordered] != list(zip(ids,range(end-count+1,end+1)))
                or hashlib.sha256("".join(r["digest"] for r in ordered).encode("ascii")).hexdigest()
                != row["batch_digest"]):
            raise ValueError("draw_receipt_mismatch")  # abort entire transaction
        await conn.execute("""UPDATE ink_vnext_queue_batches SET packed=true
            WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4 AND ordinal=$5""",
            *scope, row["ordinal"])
