"""Durable per-board admission; configuration pauses new migrations only."""
import os


def persistent_cutover_available(gateway):
    return (gateway is not None and gateway.new_boards
        and getattr(gateway,"persistent_imports",False)
        and os.getenv("LEKTRUS_ADMIN_MIGRATION_ENABLED")=="true")


async def persistent_import_on_connection(conn,board):
    """Match immutable preparation and actual import; not a writer grant."""
    return bool(await conn.fetchval("""SELECT EXISTS(
        SELECT 1 FROM board_migration_admissions a
        JOIN boards b ON b.id=a.board_id
        JOIN board_migration_preparations p ON p.board_id=a.board_id
        JOIN ink_vnext_imports i ON i.board_id=a.board_id
        WHERE a.board_id=$1 AND b.deleted_at IS NULL AND NOT b.ink_vnext_native
          AND b.ink_vnext_legacy_frozen AND b.ink_vnext_pilot_epoch>=a.initial_epoch
          AND a.source_version=p.source_version AND a.source_version=i.source_version
          AND a.source_digest=p.source_digest AND a.source_digest=i.source_digest
          AND a.attachment_digest IS NOT DISTINCT FROM p.attachment_digest)""",board))


async def remember_persistent_import(conn,board,actor,version,digest,attachment_digest):
    if not conn.is_in_transaction():
        raise RuntimeError("migration_transaction_required")
    await conn.execute("""INSERT INTO board_migration_admissions
        (board_id,activated_by,source_version,source_digest,attachment_digest,initial_epoch)
        VALUES($1,$2,$3,$4,$5,1)""",board,actor,version,digest,attachment_digest)
    if not await persistent_import_on_connection(conn,board):
        raise ValueError("migration_activation_admission")
