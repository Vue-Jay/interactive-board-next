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
