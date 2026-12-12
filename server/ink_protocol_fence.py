"""Offline experimental protocol fence. No production activation or backfill.

Install experimental_sql/ink_protocol_fence.sql explicitly after ink_journal.sql.
The stream is locked before the board, as in the journal. Both gates close in
one transaction; rollback to legacy is allowed only before any import work.
"""
from uuid import UUID

MAX_SEQUENCE = (1 << 53) - 1


def require_experimental_writer(mode):
    # The only writable mode today is an explicitly isolated test stream.
    # No production vNext mode exists until backfill and cutover are ready.
    if mode != "isolated_test":
        raise ValueError("ink_protocol_write_disabled")


def freeze_transition(mode, legacy_frozen, freeze):
    if type(legacy_frozen) is not bool or type(freeze) is not bool:
        raise ValueError("invalid_protocol_fence")
    if mode not in ("legacy", "frozen"):
        raise ValueError("protocol_mode_not_migratable")
    if (mode == "frozen") != legacy_frozen:
        raise ValueError("inconsistent_protocol_fence")
    return mode != ("frozen" if freeze else "legacy")


async def set_legacy_freeze(pool, board, token, *, expected_version, freeze):
    """Owner-only fence on an empty candidate stream; never enable writes.

    This is a preparatory transition, not an online migration. The separate
    database trigger protects legacy persisted documents and asset rows even
    if an old HTTP/WS writer does not know about the protocol fence.
    """
    if (not isinstance(board, UUID) or type(expected_version) is not int
            or not 1 <= expected_version <= MAX_SEQUENCE or type(freeze) is not bool):
        raise ValueError("invalid_protocol_fence")
    from app import board_access, lookup_board_session_on_connection

    async with pool.acquire() as conn, conn.transaction():
        stream = await conn.fetchrow("""SELECT writer_mode, head, checkpoint_sequence,
            point_count, stroke_count, archived_points, guard_count, guard_revision,
            checkpoint='{"sequence":0,"strokes":[],"tombstones":{}}'::jsonb AS empty_checkpoint
            FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""", board)
        if stream is None:
            raise ValueError("stream_not_initialized")
        initial = await lookup_board_session_on_connection(conn, board, token)
        _, role = await board_access(conn, board, initial["id"], lock=True)
        fresh = await lookup_board_session_on_connection(conn, board, token)
        if (fresh["id"] != initial["id"] or not (role == fresh["role"] == "owner"
                and fresh["participant_role"] == "owner")):
            raise PermissionError("protocol_owner_required")
        # Missing experimental schema fails closed before changing either gate.
        flag = await conn.fetchval("SELECT ink_vnext_legacy_frozen FROM boards WHERE id=$1", board)
        changed = freeze_transition(stream["writer_mode"], flag, freeze)
        version = await conn.fetchval("SELECT version FROM board_documents WHERE board_id=$1 FOR UPDATE", board)
        if version != expected_version:
            raise ValueError("mixed_document_changed")
        if await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_rollback_stages WHERE board_id=$1)",board):
            raise ValueError("pilot_rollback_staged")
        if not changed:
            return False
        # Never roll a partially imported or previously used stream back to
        # legacy. Preserve all original data for a future explicit recovery.
        if (not stream["empty_checkpoint"] or any(stream[key] != 0 for key in (
                "head", "checkpoint_sequence", "point_count", "stroke_count",
                "archived_points", "guard_count", "guard_revision")) or await conn.fetchval("""
                SELECT EXISTS(SELECT 1 FROM ink_vnext_strokes WHERE board_id=$1)
                    OR EXISTS(SELECT 1 FROM ink_vnext_operations WHERE board_id=$1)
                    OR EXISTS(SELECT 1 FROM ink_vnext_receipts WHERE board_id=$1)
                    OR EXISTS(SELECT 1 FROM ink_vnext_object_guards WHERE board_id=$1)""", board)):
            raise ValueError("protocol_stream_not_pristine")
        await conn.execute("UPDATE boards SET ink_vnext_legacy_frozen=$2 WHERE id=$1", board, freeze)
        await conn.execute("UPDATE ink_vnext_streams SET writer_mode=$2 WHERE board_id=$1",
                           board, "frozen" if freeze else "legacy")
        return True


_PILOT_STREAM_FROM = """FROM boards b
        JOIN ink_vnext_streams s ON s.board_id=b.id
        WHERE b.id=$1 AND b.ink_vnext_legacy_frozen
        AND s.writer_mode='isolated_test' AND s.mixed_order_auto
        AND b.ink_vnext_pilot_epoch>0"""


def fenced_watermark_sql(epoch):
    # Both the generic and session-specific paths use exactly these predicates.
    if epoch is None:
        return """SELECT head,checkpoint_sequence,requires_pilot_epoch
            FROM ink_vnext_streams WHERE board_id=$1"""
    return "SELECT b.ink_vnext_pilot_epoch,s.head,s.checkpoint_sequence " + _PILOT_STREAM_FROM


def validate_fenced_watermark(row, epoch):
    if epoch is None:
        if row is None or row["requires_pilot_epoch"] is not False:
            raise PermissionError("pilot_epoch_required")
        return row
    current = None if row is None else row["ink_vnext_pilot_epoch"]
    if type(current) is not int or not 1 <= current <= MAX_SEQUENCE:
        raise PermissionError("pilot_legacy_not_frozen")
    if current != epoch:
        raise PermissionError("pilot_epoch_changed")
    return row


async def read_fenced_watermark(conn, board, epoch):
    """Same fence as the socket read policy, plus its journal watermark.

    Call only after fresh actor authorization in the room's repeatable-read
    transaction. Never cache this result or reuse it for pre-send auth.
    """
    return validate_fenced_watermark(
        await conn.fetchrow(fenced_watermark_sql(epoch), board), epoch)


async def lookup_fenced_board_session(conn, board, token, epoch):
    """One fresh statement, using the existing session and fence SQL verbatim.

    LEFT JOIN preserves session/membership denial before fence denial,
    including an absent stream. Caller must still check bound actor, role
    and seat before validating the fence. No session or watermark cache.
    """
    from app import BOARD_SESSION_AUTH_SQL, jwt_claims, require_board_session
    claims = jwt_claims(token)
    query = ("WITH authenticated AS MATERIALIZED (" + BOARD_SESSION_AUTH_SQL
             + "), watermark AS MATERIALIZED (" + fenced_watermark_sql(epoch)
             + ") SELECT authenticated.*,watermark.* FROM authenticated LEFT JOIN watermark ON TRUE")
    rows = await conn.fetch(query, board, [UUID(claims["sub"])], [UUID(claims["sid"])], False)
    return require_board_session({token: rows[0]} if rows else {}, token)


async def read_pilot_epoch(conn, board, *, lock=False):
    """Only a frozen, explicitly enabled disposable pilot has a positive epoch.

    The caller of lock=True already holds the stream lock. The board lock
    serializes epoch rotation and legacy writes with the complete ink batch.
    """
    query = "SELECT b.ink_vnext_pilot_epoch " + _PILOT_STREAM_FROM
    if lock:
        query += " FOR UPDATE OF b"
    epoch = await conn.fetchval(query, board)
    if type(epoch) is not int or not 1 <= epoch <= MAX_SEQUENCE:
        raise PermissionError("pilot_legacy_not_frozen")
    return epoch


async def require_pilot_epoch(conn, board, expected, *, lock=False):
    if await read_pilot_epoch(conn, board, lock=lock) != expected:
        raise PermissionError("pilot_epoch_changed")


async def rotate_pilot_epoch(pool, board, token, *, expected_epoch):
    """Owner-only CAS invalidation of admitted test sockets; never unfreeze."""
    if not isinstance(board, UUID) or type(expected_epoch) is not int or not 1 <= expected_epoch < MAX_SEQUENCE:
        raise ValueError("invalid_pilot_epoch")
    from app import board_access, lookup_board_session_on_connection
    async with pool.acquire() as conn, conn.transaction():
        stream = await conn.fetchval("SELECT writer_mode FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE", board)
        if stream != "isolated_test":
            raise ValueError("protocol_mode_not_migratable")
        initial = await lookup_board_session_on_connection(conn, board, token)
        _, role = await board_access(conn, board, initial["id"], lock=True)
        fresh = await lookup_board_session_on_connection(conn, board, token)
        if fresh["id"] != initial["id"] or not (role == fresh["role"] == "owner" and fresh["participant_role"] == "owner"):
            raise PermissionError("protocol_owner_required")
        await require_pilot_epoch(conn, board, expected_epoch, lock=True)
        await conn.execute("UPDATE boards SET ink_vnext_pilot_epoch=$2 WHERE id=$1", board, expected_epoch+1)
        return expected_epoch+1


async def require_unversioned_stream(conn, board):
    """Ordinary test sockets must never access a managed imported stream."""
    required = await conn.fetchval(
        "SELECT requires_pilot_epoch FROM ink_vnext_streams WHERE board_id=$1", board)
    if required is not False:
        raise PermissionError("pilot_epoch_required")


async def require_stream_epoch(conn, board, required, epoch):
    """Called under the journal stream lock, before even receipt replay."""
    if epoch is None:
        if required is not False:
            raise PermissionError("pilot_epoch_required")
        return
    if type(epoch) is not int or not 1 <= epoch <= MAX_SEQUENCE:
        raise PermissionError("invalid_pilot_epoch")
    await require_pilot_epoch(conn, board, epoch, lock=True)
