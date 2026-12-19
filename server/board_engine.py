"""Verify every restorable board before retiring document and pilot writers."""
import asyncio
import json
import os
from contextlib import aclosing

from ink_writer_admission import writer_admission


def unified_only():
    value = os.getenv("LEKTRUS_UNIFIED_BOARD_ONLY","false")
    if value not in ("true","false"):
        raise ValueError("invalid_unified_board_setting")
    return value=="true"


async def inventory(conn):
    """Stream admission facts only. Never fetch drawings, account details or files."""
    async with conn.transaction(isolation="repeatable_read",readonly=True):
        async for row in conn.cursor("""SELECT b.id,b.is_pilot,b.deleted_at IS NOT NULL AS trashed,
                b.ink_vnext_native AS native,b.ink_vnext_legacy_frozen AS frozen,
                b.ink_vnext_pilot_epoch AS epoch,d.version,s.writer_mode AS mode,s.head,
                s.requires_pilot_epoch AS required,s.mixed_order_auto AS automatic,
                i.board_id IS NOT NULL AS imported,o.board_id IS NOT NULL AS ordered,
                r.board_id IS NOT NULL AS staged,r.epoch AS stage_epoch,r.released_epoch,
                r.ink_head AS stage_head,r.installed_version,
                i.object_pose_index_ready AND s.object_pose_checkpoint IS NOT NULL AS indexed,
                i.source_version=d.version AND o.legacy_version=d.version AS source_matches,
                a.editable_objects AND a.source_version=i.source_version AND a.source_version=p.source_version
                  AND a.source_digest=p.source_digest AND a.source_digest=i.source_digest
                  AND a.attachment_digest IS NOT DISTINCT FROM p.attachment_digest
                  AND b.ink_vnext_pilot_epoch>=a.initial_epoch AS editable
            FROM boards b LEFT JOIN board_documents d ON d.board_id=b.id
            LEFT JOIN ink_vnext_streams s ON s.board_id=b.id
            LEFT JOIN ink_vnext_imports i ON i.board_id=b.id
            LEFT JOIN ink_vnext_mixed_orders o ON o.board_id=b.id
            LEFT JOIN ink_vnext_rollback_stages r ON r.board_id=b.id
            LEFT JOIN board_migration_admissions a ON a.board_id=b.id
            LEFT JOIN board_migration_preparations p ON p.board_id=b.id
            ORDER BY b.id""",prefetch=256):
            state = writer_admission(row,allow_empty_legacy=True)["state"]
            if row["is_pilot"]:
                reason = "pilot_board"
            elif state!="pilot":
                reason = state
            elif not row["indexed"] or not row["source_matches"]:
                reason = "inconsistent_source"
            elif not row["native"] and not row["editable"]:
                reason = "import_not_editable"
            else:
                reason = None
            yield {"board":str(row["id"]),"trashed":row["trashed"],"reason":reason}


async def require_unified(conn):
    async with aclosing(inventory(conn)) as rows:
        async for entry in rows:
            if entry["reason"]:
                raise RuntimeError("unified_board_not_ready: "+entry["reason"]+" (run python board_engine.py)")


async def main():
    import asyncpg
    conn = await asyncpg.connect(os.environ["DATABASE_URL"])
    total = blocked = 0
    try:
        async for item in inventory(conn):
            total += 1
            if item["reason"]:
                blocked += 1
                print(json.dumps(item))
    finally:
        await conn.close()
    print(json.dumps({"boards":total,"blocked":blocked}))
    return int(blocked>0)


if __name__=="__main__":
    raise SystemExit(asyncio.run(main()))
