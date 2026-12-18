"""Processed q1 evidence. Only bound D2 rows can replace detailed receipts."""
import hashlib
import re
from uuid import UUID

MAX_SEQUENCE = (1 << 53) - 1
_UUID4 = r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
_Q1 = re.compile(r"q1_(" + _UUID4 + r")_([1-9][0-9]{0,15})_(" + _UUID4 + r")")


def parse_queue_request(request_id):
    match = _Q1.fullmatch(request_id) if isinstance(request_id, str) else None
    if match is None or int(match[2]) > MAX_SEQUENCE:
        return None
    return UUID(match[1]), int(match[2])


def confirmed_watermark(row, ordinal, claimed):
    # One row per positive ordinal. Exactly N non-conflicted rows in 1..N
    # proves there is no gap; the last request and ACK must also match.
    if (row["total"] == ordinal and row["conflicts"] == 0
            and row["last_watermark"] == claimed):
        return row["last_watermark"]
    return None


async def record_processed_batch(conn, board, actor, epoch, request_id, prepared, receipts, *, bound=False):
    parsed = parse_queue_request(request_id)
    if parsed is None:
        return
    writer, ordinal = parsed
    # Bind the ordered canonical operation digests, not untrusted ACK data.
    digest = hashlib.sha256("".join(item[2] for item in prepared).encode("ascii")).hexdigest()
    if bound and not any(r.duplicate for r in receipts):
        # Only a completely fresh batch has an uninterrupted sequence range.
        await conn.execute("""INSERT INTO ink_vnext_queue_batches AS q
            (board_id,actor,epoch,writer,ordinal,request_id,batch_digest,receipt_through,draw_count)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
            ON CONFLICT(board_id,actor,epoch,writer,ordinal) DO UPDATE SET conflicted=true""",
            board, actor, epoch or 0, writer, ordinal, request_id, digest, receipts[-1].sequence, len(receipts))
        return
    await conn.execute("""INSERT INTO ink_vnext_queue_batches AS q
        (board_id,actor,epoch,writer,ordinal,request_id,batch_digest,receipt_through,conflicted)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT(board_id,actor,epoch,writer,ordinal) DO UPDATE SET conflicted=true
        WHERE NOT q.conflicted AND (EXCLUDED.conflicted OR q.request_id<>EXCLUDED.request_id
            OR q.batch_digest<>EXCLUDED.batch_digest OR q.receipt_through<>EXCLUDED.receipt_through)""",
        board, actor, epoch or 0, writer, ordinal, request_id, digest,
        max(r.sequence for r in receipts), len({r.op_id for r in receipts}) != len(receipts))


async def record_rejected_sweep(conn, board, actor, epoch, request_id, prepared, observed_head):
    """Record an exact negative outcome, not a geometry commit or an ACK.

    Call only while holding the stream lock, after fresh authorization and
    proving the unreceipted atomic sweep intent for partitioned sources.
    A restored writer which forked the slot must retain its failed intent.
    """
    parsed = parse_queue_request(request_id)
    if parsed is None or not 1<=len(prepared)<=32 or observed_head < 1:
        return False
    writer, ordinal = parsed
    digest = hashlib.sha256("".join(item[2] for item in prepared).encode("ascii")).hexdigest()
    saved = await conn.fetchval("""INSERT INTO ink_vnext_queue_batches
        (board_id,actor,epoch,writer,ordinal,request_id,batch_digest,receipt_through,rejected_sweep,rejected_observed_head)
        VALUES($1,$2,$3,$4,$5,$6,$7,0,true,$8)
        ON CONFLICT(board_id,actor,epoch,writer,ordinal) DO NOTHING RETURNING ordinal""",
        board, actor, epoch or 0, writer, ordinal, request_id, digest, observed_head)
    return saved == ordinal


async def read_processed_prefix(conn, board, actor, epoch, request_id, claimed):
    parsed = parse_queue_request(request_id)
    if parsed is None or type(claimed) is not int or not 1 <= claimed <= MAX_SEQUENCE:
        raise ValueError("invalid_queue_confirmation")
    writer, ordinal = parsed
    # First reject an incorrect terminal ID/watermark or any fork in the
    # claimed range using indexed existence probes. Never trust a historical
    # retirement observation as proof that the underlying prefix still exists.
    # CASE short-circuit means a bad or conflicted claim does not count an
    # arbitrarily long prefix while holding the shared stream lock.
    return await conn.fetchval("""SELECT CASE
        WHEN NOT EXISTS (SELECT 1 FROM ink_vnext_queue_batches
            WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4
            AND ordinal=$5 AND request_id=$6 AND receipt_through=$7 AND NOT rejected_sweep)
        THEN NULL
        WHEN EXISTS (SELECT 1 FROM ink_vnext_queue_batches
            WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4
            AND ordinal<=$5 AND conflicted)
        THEN NULL
        WHEN (SELECT count(*) FROM ink_vnext_queue_batches
            WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4 AND ordinal<=$5)=$5
        THEN $7::bigint ELSE NULL END""",
        board, actor, epoch or 0, writer, ordinal, request_id, claimed)


async def observe_retirement(conn, board, actor, epoch, request_id):
    """Call only after read_processed_prefix succeeds under the stream lock."""
    writer, ordinal = parse_queue_request(request_id)
    await conn.execute("""UPDATE ink_vnext_queue_batches SET retirement_observed=true
        WHERE board_id=$1 AND actor=$2 AND epoch=$3 AND writer=$4 AND ordinal=$5
        AND request_id=$6 AND NOT conflicted AND NOT retirement_observed""",
        board, actor, epoch or 0, writer, ordinal, request_id)


async def prune_observed_fork_suffix(conn, board, checkpoint):
    """Remove redundant *q1 evidence*, never operation receipts or identities.

    Caller holds the stream row lock in the checkpoint transaction. A retained
    earlier conflict permanently prevents confirmation of every later ordinal
    in the same board/actor/epoch/writer scope. A previously observed, covered
    row with no D2 witness cannot restore that proof and is not consulted for
    exact operation replay. Keep every conflict anchor, every D2 witness and
    every unobserved row. The old writer may recreate a removed q1 row on retry;
    the retained conflict still poisons the prefix. No new storage format.
    """
    await conn.execute("""WITH first_forks AS MATERIALIZED (
        SELECT actor,epoch,writer,min(ordinal) AS first_fork
        FROM ink_vnext_queue_batches WHERE board_id=$1 AND conflicted
        GROUP BY actor,epoch,writer
    ), removable AS (
        SELECT q.actor,q.epoch,q.writer,q.ordinal
        FROM first_forks f JOIN ink_vnext_queue_batches q
          ON q.board_id=$1 AND q.actor=f.actor AND q.epoch=f.epoch AND q.writer=f.writer
        WHERE q.ordinal>f.first_fork AND q.retirement_observed
          AND q.receipt_through<=$2 AND q.draw_count IS NULL
          AND NOT q.packed AND NOT q.conflicted AND NOT q.rejected_sweep
        ORDER BY q.actor,q.epoch,q.writer,q.ordinal LIMIT 32
    )
    DELETE FROM ink_vnext_queue_batches q USING removable r
    WHERE q.board_id=$1 AND q.actor=r.actor AND q.epoch=r.epoch
      AND q.writer=r.writer AND q.ordinal=r.ordinal""", board, checkpoint)
