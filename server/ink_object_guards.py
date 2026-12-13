"""Experimental transactional protection boundary for mixed-object IDs.

This is control-plane metadata, not a synchronized lock tool or a migration.
Protected ink is frozen until explicitly unlocked, even for teachers.
Non-ink reservations are not released until the future mixed-object engine
can prove the corresponding object is gone. Never mount this on legacy boards.
"""
from uuid import UUID

from ink_operations import MAX_SEQUENCE, _identifier

MAX_OBJECT_GUARDS = 10000
GUARD_PAGE_SIZE = 256


class InvalidGuardCursor(ValueError):
    pass


def valid_guard_cursor(revision, after):
    return ((revision is None or type(revision) is int and 0 <= revision <= MAX_SEQUENCE)
            and (after is None or revision is not None and _identifier(after)))


async def read_locked_ink_page(conn, board, actor, *, authorize, revision=None, after=None):
    """One authorized, bounded, consistent page of visible lock metadata.

    None revision starts a snapshot. A known revision with no cursor is a
    conditional refresh. Continuations must use the exact same revision;
    any effective lock or reservation change invalidates partial snapshots.
    Only locked live ink IDs are public, not internal non-ink reservations.
    The caller must not publish a partial snapshot or hold conn across send.
    """
    if (not isinstance(board, UUID) or not isinstance(actor, UUID)
            or not callable(authorize) or not valid_guard_cursor(revision, after)):
        raise InvalidGuardCursor("invalid_guard_cursor")
    async with conn.transaction(isolation="repeatable_read", readonly=True):
        await authorize(conn, board, actor)
        stream = await conn.fetchrow(
            "SELECT head,guard_revision FROM ink_vnext_streams WHERE board_id=$1", board)
        if stream is None:
            raise InvalidGuardCursor("stream_not_initialized")
        current = stream["guard_revision"]
        if revision is not None and revision > current:
            raise InvalidGuardCursor("future_guard_revision")
        result = {"revision": current, "head": stream["head"], "locked_ids": [], "next_after": None}
        if revision is not None and after is not None and revision != current:
            return {**result, "status": "restart"}
        if revision == current and after is None:
            return {**result, "status": "unchanged"}
        rows = await conn.fetch(
            """SELECT object_id FROM ink_vnext_object_guards
               WHERE board_id=$1 AND guard_type='locked_ink' AND object_id>$2
               ORDER BY object_id LIMIT $3""", board, after or "", GUARD_PAGE_SIZE + 1)
        ids = [row["object_id"] for row in rows[:GUARD_PAGE_SIZE]]
        return {**result, "status": "page", "locked_ids": ids,
                "next_after": ids[-1] if len(rows) > GUARD_PAGE_SIZE else None}


def affected_ink_ids(op):
    # Include newly allocated fragment IDs and explicitly consumed archives.
    # Implicit undo leaves are checked separately by the journal traversal.
    return list(dict.fromkeys([op.stroke_id, *op.child_ids,
                               *(key for key, _, _ in op.fragments), *op.descendants]))


async def require_unprotected(conn, board, ids):
    if await conn.fetchval(
        """SELECT EXISTS(SELECT 1 FROM ink_vnext_object_guards
           WHERE board_id=$1 AND object_id=ANY($2::text[]))""", board, ids):
        raise PermissionError("protected_object")


async def set_object_guard(pool, board, token, object_id, mode):
    """Authenticated teacher control-plane mutation, serialized with append.

    No endpoint exposes this experimental function. The caller must own
    the exclusive mixed-object boundary; no legacy dual-writer support.
    """
    if not isinstance(board, UUID) or not _identifier(object_id) or mode not in (
        "lock_ink", "unlock_ink", "reserve_nonink"
    ):
        raise ValueError("invalid_object_guard")
    from app import board_access, lookup_board_session_on_connection

    async with pool.acquire() as conn, conn.transaction():
        # Same lock order as append_batch: stream, then board access.
        stream = await conn.fetchrow(
            "SELECT guard_count,requires_pilot_epoch FROM ink_vnext_streams WHERE board_id=$1 AND writer_mode='isolated_test' FOR UPDATE", board)
        if stream is None:
            raise ValueError("stream_not_initialized")
        count=stream["guard_count"]
        initial = await lookup_board_session_on_connection(conn, board, token)
        actor = initial["id"]
        _, role = await board_access(conn, board, actor, lock=True)
        fresh = await lookup_board_session_on_connection(conn, board, token)
        if fresh["id"] != actor or not (
            role == fresh["role"] == "owner" and fresh["participant_role"] == "owner"
            or role == fresh["role"] == "editor" and fresh["participant_role"] == "co_teacher"
        ):
            raise PermissionError("teacher_guard_required")
        current = await conn.fetchrow(
            "SELECT erased FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id=$2", board, object_id)
        existing = await conn.fetchval(
            "SELECT guard_type FROM ink_vnext_object_guards WHERE board_id=$1 AND object_id=$2", board, object_id)
        if mode == "reserve_nonink":
            # Frozen source inventory cannot grow through the guard API.
            # An idempotent reservation of an existing source ID is harmless.
            if stream["requires_pilot_epoch"] and existing!="nonink":
                raise PermissionError("pilot_frozen_inventory")
            if current is not None or existing not in (None, "nonink"):
                raise PermissionError("ink_identity_reserved")
            kind = "nonink"
        else:
            if current is None or current["erased"] or existing not in (None, "locked_ink"):
                raise PermissionError("live_ink_required")
            kind = "locked_ink"
        if mode == "unlock_ink":
            if existing is None:
                return False
            await conn.execute(
                "DELETE FROM ink_vnext_object_guards WHERE board_id=$1 AND object_id=$2", board, object_id)
            change = -1
        else:
            if existing == kind:
                return False
            if count >= MAX_OBJECT_GUARDS:
                raise ValueError("object_guard_capacity")
            await conn.execute(
                "INSERT INTO ink_vnext_object_guards(board_id,object_id,guard_type) VALUES($1,$2,$3)",
                board, object_id, kind)
            change = 1
        await conn.execute(
            "UPDATE ink_vnext_streams SET guard_count=guard_count+$2,guard_revision=guard_revision+1 WHERE board_id=$1", board, change)
        return True
