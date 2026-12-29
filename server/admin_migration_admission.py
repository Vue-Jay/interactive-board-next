"""Durable per-board admission; configuration pauses new migrations only."""
import os


def forward_cutover_paused():
    # The same opt-out as ordinary native creation. Never use this for
    # already admitted boards or reverse migration.
    return os.getenv("LEKTRUS_INK_VNEXT_PAUSE_NEW_BOARDS")=="true"


def persistent_cutover_available(gateway):
    return (not forward_cutover_paused() and gateway is not None and gateway.new_boards
        and getattr(gateway,"persistent_imports",False)
        and os.getenv("LEKTRUS_ADMIN_MIGRATION_ENABLED")=="true")


async def persistent_import_on_connection(conn,board, *, editable=False):
    """Match immutable preparation and actual import; not a writer grant."""
    return bool(await conn.fetchval("""SELECT EXISTS(
        SELECT 1 FROM board_migration_admissions a
        JOIN boards b ON b.id=a.board_id
        JOIN board_migration_preparations p ON p.board_id=a.board_id
        JOIN ink_vnext_imports i ON i.board_id=a.board_id
        WHERE a.board_id=$1 AND (NOT $2::boolean OR a.editable_objects) AND b.deleted_at IS NULL AND NOT b.ink_vnext_native
          AND b.ink_vnext_legacy_frozen AND b.ink_vnext_pilot_epoch>=a.initial_epoch
          AND a.source_version=p.source_version AND a.source_version=i.source_version
          AND a.source_digest=p.source_digest AND a.source_digest=i.source_digest
          AND a.attachment_digest IS NOT DISTINCT FROM p.attachment_digest)""",board,editable))


async def remember_persistent_import(conn,board,actor,version,digest,attachment_digest,*,editable=False):
    if not conn.is_in_transaction():
        raise RuntimeError("migration_transaction_required")
    await conn.execute("""INSERT INTO board_migration_admissions
        (board_id,activated_by,source_version,source_digest,attachment_digest,initial_epoch,editable_objects)
        VALUES($1,$2,$3,$4,$5,1,$6)""",board,actor,version,digest,attachment_digest,editable)
    if not await persistent_import_on_connection(conn,board):
        raise ValueError("migration_activation_admission")
