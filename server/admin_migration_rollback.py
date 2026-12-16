"""Administrator-reviewed atomic reverse migration for the isolated admin import stand."""
import asyncio

from admin_migration_cutover import rollback_available,imported_rollback_entry_available
from admin_migration_admission import persistent_import_on_connection
from admin_migration_clearance import canonical_digest
from ink_pilot_lifecycle import _lock_stream,require_lifecycle_state,_audited_recovery,MAX_SEQUENCE
from ink_legacy_rollback import project_legacy_candidate
from ink_legacy_rollback_stage import _stage_locked_legacy
from ink_legacy_writer_release import _release_locked_legacy,validate_release_ack
from ink_writer_admission import read_admission_on_connection
from ink_frozen_assets import checked_asset_inventory,attachment_requirements,MAX_PREPARATION_ASSET_BYTES
from ink_pilot_asset_fence import require_exact_inventory
from ink_mixed_manifest import mixed_manifest
from ink_order_slots import decode


async def _candidate(conn,board,actor_id,*,gateway,legacy_busy):
    if not await rollback_available(conn,gateway,board):
        raise ValueError("migration_rollback_disabled")
    stream=await _lock_stream(conn,board)
    flags=await conn.fetchrow("""SELECT ink_vnext_legacy_frozen AS frozen,
        ink_vnext_pilot_epoch AS epoch,owner_id,ink_vnext_native AS native
        FROM boards WHERE id=$1 AND deleted_at IS NULL FOR UPDATE""",board)
    actor=await conn.fetchrow("SELECT id,display_name FROM account_users WHERE id=$1 AND is_admin",actor_id)
    if actor is None:
        raise PermissionError("migration_admin_required")
    if flags is None or flags["native"]:
        raise ValueError("migration_rollback_import_required")
    epoch=flags["epoch"]
    if type(epoch) is not int or not 1<=epoch<=MAX_SEQUENCE-3:
        raise ValueError("invalid_pilot_lifecycle_fence")
    require_lifecycle_state(stream,flags,epoch,suspended=False)
    if legacy_busy(board) or gateway.registry.board_busy(board):
        raise ValueError("migration_rollback_active_sessions")
    admission=await read_admission_on_connection(conn,board)
    if admission["state"]!="pilot" or admission["epoch"]!=epoch:
        raise ValueError("pilot_lifecycle_state")
    prepared=await conn.fetchrow("""SELECT p.source_version,p.source_digest,p.attachment_digest,
        p.source_document=lektrus_board_document(d) AS same_source,
        p.source_order IS NOT DISTINCT FROM d.item_order AS same_order,i.asset_inventory
        FROM board_migration_preparations p JOIN ink_vnext_imports i ON i.board_id=p.board_id
        JOIN board_documents d ON d.board_id=p.board_id
        WHERE p.board_id=$1 AND p.source_version=i.source_version AND p.source_digest=i.source_digest
        AND p.source_version=d.version FOR UPDATE OF p,d""",board)
    if prepared is None or not prepared["same_source"] or not prepared["same_order"]:
        raise ValueError("migration_backup_invalid")
    if await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM board_attachment_approvals
        WHERE board_id=$1 AND approved IS NULL)""",board):
        raise ValueError("pending_attachment_approvals")
    bundle=await _audited_recovery(conn,board,stream,epoch)
    if "nativeAssets" in bundle and not bundle["source"].get("editableImport"):
        raise ValueError("migration_rollback_import_required")
    manifest=await asyncio.to_thread(mixed_manifest,bundle["source"]["document"])
    copied=await conn.fetch("""SELECT asset_id,content_type,size_bytes,sha256,storage_name,
        octet_length(payload)=size_bytes AND encode(sha256(payload),'hex')=sha256 AS valid
        FROM board_migration_preparation_assets WHERE board_id=$1 ORDER BY asset_id""",board)
    if any(not entry["valid"] for entry in copied):
        raise ValueError("migration_backup_invalid")
    inventory=checked_asset_inventory(attachment_requirements(manifest),copied,max_total=MAX_PREPARATION_ASSET_BYTES)
    require_exact_inventory(prepared["asset_inventory"],inventory)
    if (canonical_digest(inventory) if inventory else None)!=prepared["attachment_digest"]:
        raise ValueError("migration_backup_invalid")
    candidate=await asyncio.to_thread(project_legacy_candidate,bundle)
    members=await conn.fetch("""SELECT user_id,role,participant_role FROM board_members
        WHERE board_id=$1 ORDER BY user_id""",board)
    participant_digest=canonical_digest([str(flags["owner_id"]),
        [[str(row["user_id"]),row["role"],row["participant_role"]] for row in members]])
    evidence={"board_id":str(board),"status":"candidate","reason":"migration_rollback_review",
        "epoch":epoch,"head":stream["head"],"version":candidate["sourceVersion"],
        "document_digest":candidate["documentDigest"],"participant_digest":participant_digest,
        "offline_verified":False,
        "persistent":bool(getattr(gateway,"persistent_imports",False) and await persistent_import_on_connection(conn,board))}
    if legacy_busy(board) or gateway.registry.board_busy(board):
        raise ValueError("migration_rollback_active_sessions")
    return evidence,stream,flags,actor


async def admin_rollback_preflight(pool,board,actor,*,gateway,legacy_busy):
    async with pool.acquire() as conn,conn.transaction():
        await conn.execute("SET LOCAL lock_timeout = '5s'")
        evidence,_,_,_=await _candidate(conn,board,actor,gateway=gateway,legacy_busy=legacy_busy)
        return evidence


async def admin_reverse_migration(pool,board,actor,*,epoch,head,version,digest,participant_digest,
                                  history_policy,pending_policy,gateway,legacy_busy):
    validate_release_ack(history_policy,pending_policy)
    async with pool.acquire() as conn,conn.transaction():
        await conn.execute("SET LOCAL lock_timeout = '5s'")
        evidence,stream,flags,administrator=await _candidate(conn,board,actor,gateway=gateway,legacy_busy=legacy_busy)
        if (evidence["epoch"],evidence["head"],evidence["version"],evidence["document_digest"],evidence["participant_digest"]) != (
                epoch,head,version,digest,participant_digest):
            raise ValueError("migration_rollback_changed")
        await conn.execute("UPDATE ink_vnext_streams SET writer_mode='frozen' WHERE board_id=$1",board)
        await conn.execute("UPDATE boards SET ink_vnext_pilot_epoch=$2 WHERE id=$1",board,epoch+1)
        stream={**stream,"writer_mode":"frozen"}
        flags={**flags,"epoch":epoch+1}
        staged=await _stage_locked_legacy(conn,board,stream,flags,administrator,
            expected_epoch=epoch+1,expected_head=head,expected_source_version=version,
            expected_document_digest=digest)
        flags={**flags,"epoch":staged["epoch"]}
        released=await _release_locked_legacy(conn,board,stream,flags,
            expected_epoch=staged["epoch"],expected_head=head,expected_version=staged["version"],
            expected_digest=digest)
        admission=await read_admission_on_connection(conn,board)
        if (admission!={"state":"rollback_grant_required","epoch":released["epoch"],"version":released["version"]}
                or not await imported_rollback_entry_available(conn,gateway,board)):
            raise ValueError("migration_rollback_admission")
        if legacy_busy(board) or gateway.registry.board_busy(board):
            raise ValueError("migration_rollback_active_sessions")
        return {**evidence,"status":"restored","reason":"migration_rollback" if evidence["persistent"] else "migration_rollback_test",
            "epoch":released["epoch"],"version":released["version"]}
