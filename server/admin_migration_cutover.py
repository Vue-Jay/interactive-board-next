"""Atomic admin cutover on an explicitly configured isolated import stand.

Not enabled by default. Existing mixed import restrictions remain in force;
the native-created path is unchanged. No token impersonation or commits
between closing Legacy and installing the initial vNext state.
"""
import os

from ink_legacy_backfill import _install_locked_frozen_baseline
from ink_frozen_activation import _audit_locked_frozen_candidate,_activate_locked_frozen_candidate
from admin_migration_clearance import require_migration_clearance
from ink_writer_admission import read_admission_on_connection
from admin_migration_admission import forward_cutover_paused,persistent_cutover_available,persistent_import_on_connection,remember_persistent_import


def test_cutover_available(gateway,board):
    return (os.getenv("LEKTRUS_ADMIN_MIGRATION_TEST_ONLY")=="true"
        and gateway is not None and gateway.new_boards
        and board in gateway.boards and gateway.motion_enabled(board))

 
def cutover_available(gateway,board):
    return not forward_cutover_paused() and (test_cutover_available(gateway,board) or persistent_cutover_available(gateway))


async def rollback_available(conn,gateway,board):
    return test_cutover_available(gateway,board) or (gateway is not None
        and getattr(gateway,"persistent_imports",False)
        and await persistent_import_on_connection(conn,board))


async def imported_rollback_entry_available(conn,gateway,board):
    """Only explicitly admitted admin imports with their exact retained source.
    This is not a release operation or a replacement for the scoped grant audit.
    """
    if not await rollback_available(conn,gateway,board):
        return False
    return bool(await conn.fetchval("""SELECT EXISTS(
        SELECT 1 FROM board_migration_preparations p
        JOIN ink_vnext_imports i ON i.board_id=p.board_id
        JOIN ink_vnext_rollback_stages s ON s.board_id=p.board_id
        JOIN boards b ON b.id=p.board_id
        WHERE p.board_id=$1 AND NOT b.ink_vnext_native
          AND b.deleted_at IS NULL AND (s.native_assets IS NULL OR EXISTS (SELECT 1 FROM board_migration_admissions a
            WHERE a.board_id=p.board_id AND a.editable_objects))
          AND p.source_version=i.source_version AND p.source_version=s.source_version
          AND p.source_digest=i.source_digest AND p.source_digest=s.source_digest
          AND p.source_document=s.source_document
          AND s.released_epoch=b.ink_vnext_pilot_epoch)""",board))


async def activate_admin_migration(pool,board,actor,clearance_id,version,digest,attachment_digest,*,gateway,legacy_busy):
    persistent=persistent_cutover_available(gateway)
    if not cutover_available(gateway,board):
        raise ValueError("migration_activation_disabled")
    async with pool.acquire() as conn,conn.transaction():
        await conn.execute("SET LOCAL lock_timeout = '5s'")
        # Existing stream first, then board/document (common journal lock
        # order). A genuinely absent stream can be inserted under the board
        # lock; an unexpected concurrent insert aborts the transaction.
        stream=await conn.fetchrow("""SELECT writer_mode,head,checkpoint_sequence,checkpoint,
            point_count,stroke_count,archived_points,guard_count,guard_revision,
            checkpoint='{"sequence":0,"strokes":[],"tombstones":{}}'::jsonb AS empty_checkpoint
            FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""",board)
        await require_migration_clearance(conn,board,actor,clearance_id,version,digest,attachment_digest,
            legacy_busy=legacy_busy)
        if stream is not None and (stream["writer_mode"]!="legacy" or not stream["empty_checkpoint"]
                or any(stream[key]!=0 for key in ("head","checkpoint_sequence","point_count","stroke_count",
                    "archived_points","guard_count","guard_revision"))):
            raise ValueError("protocol_stream_not_pristine")
        if stream is None:
            await conn.execute("INSERT INTO ink_vnext_streams(board_id) VALUES($1)",board)
        await conn.execute("UPDATE boards SET ink_vnext_legacy_frozen=TRUE WHERE id=$1",board)
        stream=await conn.fetchrow("""UPDATE ink_vnext_streams SET writer_mode='frozen' WHERE board_id=$1
            RETURNING writer_mode,head,checkpoint_sequence,checkpoint,point_count,stroke_count,archived_points,
                guard_count,checkpoint='{"sequence":0,"strokes":[],"tombstones":{}}'::jsonb AS empty_checkpoint""",board)
        if not await _install_locked_frozen_baseline(conn,board,stream,expected_version=version):
            raise ValueError("legacy_import_mismatch")
        baseline=await conn.fetchrow("""SELECT writer_mode,head,membership_head,checkpoint_sequence,
            checkpoint,archived_points,point_count,stroke_count,guard_count,mixed_order_auto,requires_pilot_epoch
            FROM ink_vnext_streams WHERE board_id=$1""",board)
        order,manifest,reserves,_,poses=await _audit_locked_frozen_candidate(conn,board,baseline,actor,
            expected_version=version,expected_digest=digest,admin_import=persistent)
        await _activate_locked_frozen_candidate(conn,board,version,order,manifest,reserves,poses)
        if await read_admission_on_connection(conn,board)!={"state":"pilot","epoch":1,"version":version}:
            raise ValueError("migration_activation_admission")
        if legacy_busy(board):
            raise ValueError("active_legacy_sockets")
        editable=persistent and all(p.body is not None for p in poses.values()) and poses.keys()==set(manifest.reserved_ids)
        if persistent:
            await remember_persistent_import(conn,board,actor,version,digest,attachment_digest,editable=editable)
        await conn.execute("DELETE FROM board_migration_clearances WHERE board_id=$1",board)
        return {"board_id":str(board),"version":version,"status":"activated","editable_objects":editable,
            "reason":"migration_activated" if persistent else "migration_activated_test","source_digest":digest,"attachment_digest":attachment_digest,"epoch":1}
