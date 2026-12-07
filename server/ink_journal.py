"""Isolated durable journal for ink vNext; not registered with the HTTP/WS API.

The caller supplies a trusted authenticated actor and transactional admission
callback. Never call this from the legacy writer or enable a second writer.
The experimental schema is installed explicitly by disposable integration tests.
"""
from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
import hashlib
import json
from typing import Any
from uuid import UUID

from ink_operations import (InkOperation, InkReplay, InvalidInkOperation,
                            MAX_BOARD_POINTS, MAX_LIVE_STROKES, MAX_SEQUENCE,
                            parse_ink_operation)

MAX_BATCH = 32
MAX_TAIL = 8192
MAX_BATCH_BYTES = 512 * 1024
# Mandatory authorization callback, called inside the same transaction on
# every operation (including a retry). It must reject revoked membership,
# forbidden object edits and any other applicable board policy.
Authorize = Callable[[Any, UUID, UUID, InkOperation, Any, bool], Awaitable[None]]


class InkJournalError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class InkReceipt:
    op_id: str
    sequence: int
    duplicate: bool


def _encode(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False)


def _decode(value: Any) -> Any:
    return json.loads(value) if isinstance(value, str) else value


async def append_batch(pool, board_id: UUID, actor: UUID, frames: list[dict],
                       *, authorize: Authorize) -> list[InkReceipt]:
    """Commit a bounded batch atomically; return receipts only after COMMIT.

    Simple ink operations do not materialize geometry or prune history.
    Complex operations temporarily use exact replay for correctness. Operation IDs are scoped by board + authenticated actor. A digest
    binds each ID to the canonical JSON payload (same ID/different body fails).
    Unknown commit outcome is retried using the exact same operation IDs.
    """
    if not isinstance(board_id, UUID) or not isinstance(actor, UUID) or not callable(authorize):
        raise InkJournalError("missing_trusted_context")
    if not isinstance(frames, list) or not 1 <= len(frames) <= MAX_BATCH:
        raise InkJournalError("invalid_batch")
    prepared = []
    total_bytes = 0
    for frame in frames:
        op = parse_ink_operation(frame)
        encoded = _encode(frame)
        raw = encoded.encode("utf-8")
        total_bytes += len(raw)
        if total_bytes > MAX_BATCH_BYTES:
            raise InkJournalError("batch_too_large")
        prepared.append((op, encoded, hashlib.sha256(raw).hexdigest()))
    receipts = []
    async with pool.acquire() as conn, conn.transaction():
        stream = await conn.fetchrow(
            """SELECT head,checkpoint_sequence,point_count,stroke_count,archived_points
               FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""", board_id)
        if stream is None:
            raise InkJournalError("stream_not_initialized")
        head = stream["head"]
        points, strokes = stream["point_count"], stream["stroke_count"]
        # Complex edits need exact geometry. Recover the committed prefix
        # only for such batches, under the same stream lock; subsequent
        # operations in this batch use that same replay state. This is a
        # correctness reference until the indexed geometry projection lands.
        # Ordinary begin/append/finish/erase still never replay the board.
        complex_batch = any(op.kind in ("split","translate","restore") for op,_,_ in prepared)
        room = None
        if complex_batch:
            checkpoint = await conn.fetchval(
                "SELECT checkpoint FROM ink_vnext_streams WHERE board_id=$1",board_id)
            rows = await conn.fetch(
                """SELECT sequence,actor,payload FROM ink_vnext_operations
                   WHERE board_id=$1 AND sequence>$2 AND sequence<=$3 ORDER BY sequence""",
                board_id,stream["checkpoint_sequence"],head)
            room = await asyncio.to_thread(_replay,checkpoint,head,rows,points,strokes)
        archived = stream["archived_points"]
        if room is not None and room.archived_points != archived:
            raise InkJournalError("inconsistent_archive")
        for op, encoded, digest in prepared:
            receipt = await conn.fetchrow(
                """SELECT sequence,digest FROM ink_vnext_receipts
                   WHERE board_id=$1 AND actor=$2 AND op_id=$3""",
                board_id, actor, op.op_id)
            current = await conn.fetchrow(
                """SELECT generation,author,point_count,finished,erased
                   FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id=$2""",
                board_id, op.stroke_id)
            # Authorization is not bypassed by idempotence; an old receipt
            # must not reveal a board to a revoked participant.
            await authorize(conn, board_id, actor, op, current, receipt is not None)
            if receipt is not None:
                if receipt["digest"] != digest:
                    raise InkJournalError("operation_id_conflict")
                receipts.append(InkReceipt(op.op_id, receipt["sequence"], True))
                continue
            if head >= MAX_SEQUENCE or head - stream["checkpoint_sequence"] >= MAX_TAIL:
                raise InkJournalError("checkpoint_required")
            if room is not None:
                # Validation first. Projection changes and receipt commit in
                # the same transaction, including all members of group moves.
                room.apply_confirmed(head+1,str(actor),op)
            if op.kind in ("split","translate","restore"):
                assert room is not None
                if op.kind == "split":
                    await conn.execute(
                        "UPDATE ink_vnext_strokes SET erased=true WHERE board_id=$1 AND stroke_id=$2",
                        board_id,op.stroke_id)
                    for key,_,_ in op.fragments:
                        child = room.get(key)
                        assert child is not None
                        await conn.execute(
                            """INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count,finished)
                               VALUES($1,$2,$3,$4,$5,true)""",
                            board_id,key,child.generation,UUID(child.author),child.count)
                else:
                    updated = room.get(op.stroke_id)
                    assert updated is not None
                    await conn.execute(
                        """UPDATE ink_vnext_strokes SET generation=$3,finished=true,erased=false
                           WHERE board_id=$1 AND stroke_id=$2""",
                        board_id,op.stroke_id,updated.generation)
                points,strokes,archived=room.point_count,len(room._strokes),room.archived_points
            elif op.kind == "begin":
                if current is not None or op.generation != 1:
                    raise InvalidInkOperation("stroke_identity_conflict")
                if strokes >= MAX_LIVE_STROKES or points + len(op.points) > MAX_BOARD_POINTS:
                    raise InvalidInkOperation("ink_capacity")
                await conn.execute(
                    """INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count)
                       VALUES($1,$2,$3,$4,$5)""",
                    board_id, op.stroke_id, op.generation, actor, len(op.points))
                points += len(op.points)
                strokes += 1
            else:
                if current is None or current["erased"] or current["generation"] != op.generation:
                    raise InvalidInkOperation("missing_or_stale_stroke")
                if op.kind in ("append", "finish"):
                    if current["author"] != actor:
                        raise InvalidInkOperation("wrong_stroke_author")
                    if current["finished"] or op.offset != current["point_count"]:
                        raise InvalidInkOperation("stroke_offset_or_finished")
                    if op.kind == "append":
                        if points + len(op.points) > MAX_BOARD_POINTS:
                            raise InvalidInkOperation("ink_capacity")
                        await conn.execute(
                            """UPDATE ink_vnext_strokes SET point_count=point_count+$3
                               WHERE board_id=$1 AND stroke_id=$2""",
                            board_id, op.stroke_id, len(op.points))
                        points += len(op.points)
                    else:
                        await conn.execute(
                            """UPDATE ink_vnext_strokes SET finished=true
                               WHERE board_id=$1 AND stroke_id=$2""", board_id, op.stroke_id)
                elif op.kind == "erase":
                    from ink_operations import MAX_ARCHIVED_POINTS
                    if archived + current["point_count"] > MAX_ARCHIVED_POINTS:
                        raise InvalidInkOperation("archive_capacity")
                    archived += current["point_count"]
                    await conn.execute(
                        """UPDATE ink_vnext_strokes SET erased=true
                           WHERE board_id=$1 AND stroke_id=$2""", board_id, op.stroke_id)
                    points -= current["point_count"]
                    strokes -= 1
                else:
                    raise InvalidInkOperation("unsupported_operation")
            if room is not None and (room.point_count!=points or len(room._strokes)!=strokes
                                     or room.archived_points!=archived):
                raise InkJournalError("projection_mismatch")
            head += 1
            await conn.execute(
                """INSERT INTO ink_vnext_operations(board_id,sequence,actor,payload)
                   VALUES($1,$2,$3,$4::jsonb)""", board_id, head, actor, encoded)
            await conn.execute(
                """INSERT INTO ink_vnext_receipts(board_id,actor,op_id,sequence,digest)
                   VALUES($1,$2,$3,$4,$5)""", board_id, actor, op.op_id, head, digest)
            receipts.append(InkReceipt(op.op_id, head, False))
        if head != stream["head"]:
            await conn.execute(
                """UPDATE ink_vnext_streams SET head=$2,point_count=$3,stroke_count=$4,archived_points=$5
                   WHERE board_id=$1""", board_id, head, points, strokes, archived)
    return receipts


def _replay(checkpoint, head, rows, points, strokes):
    room = InkReplay.from_snapshot(_decode(checkpoint))
    for row in rows:
        room.apply_confirmed(row["sequence"], str(row["actor"]),
                             parse_ink_operation(_decode(row["payload"])))
    if room.sequence != head or room.point_count != points or len(room._strokes) != strokes:
        raise InkJournalError("inconsistent_journal")
    return room


async def recover(pool, board_id: UUID) -> InkReplay:
    """Read one consistent checkpoint + tail, then replay off the event loop.

    Internal storage API, not an authenticated read endpoint. Refuse missing
    or corrupt sequence chains rather than silently treating them as empty.
    """
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
        stream = await conn.fetchrow(
            """SELECT head,checkpoint_sequence,checkpoint,point_count,stroke_count,archived_points
               FROM ink_vnext_streams WHERE board_id=$1""", board_id)
        if stream is None:
            raise InkJournalError("stream_not_initialized")
        if stream["head"] - stream["checkpoint_sequence"] > MAX_TAIL:
            raise InkJournalError("oversized_journal_tail")
        rows = await conn.fetch(
            """SELECT sequence,actor,payload FROM ink_vnext_operations
               WHERE board_id=$1 AND sequence>$2 AND sequence<=$3 ORDER BY sequence""",
            board_id, stream["checkpoint_sequence"], stream["head"])
    if _decode(stream["checkpoint"]).get("sequence") != stream["checkpoint_sequence"]:
        raise InkJournalError("inconsistent_checkpoint_watermark")
    room = await asyncio.to_thread(_replay, stream["checkpoint"], stream["head"],
                                   rows, stream["point_count"], stream["stroke_count"])
    if room.archived_points != stream["archived_points"]:
        raise InkJournalError("inconsistent_archive")
    return room


async def compact(pool, board_id: UUID) -> bool:
    """Build a checkpoint from a consistent committed prefix without writer lock.

    Install that prefix atomically with deletion of covered operations. New
    writes may advance head meanwhile; keep every later operation and every
    receipt. Concurrent compactors cannot regress the checkpoint watermark.
    """
    room = await recover(pool, board_id)
    if room.sequence == 0:
        return False
    encoded = await asyncio.to_thread(lambda: _encode(room.snapshot()))
    async with pool.acquire() as conn, conn.transaction():
        updated = await conn.fetchval(
            """UPDATE ink_vnext_streams SET checkpoint_sequence=$2,checkpoint=$3::jsonb
               WHERE board_id=$1 AND checkpoint_sequence<$2 AND head>=$2
               RETURNING checkpoint_sequence""", board_id, room.sequence, encoded)
        if updated is None:
            return False
        await conn.execute(
            "DELETE FROM ink_vnext_operations WHERE board_id=$1 AND sequence<=$2",
            board_id, room.sequence)
    return True
