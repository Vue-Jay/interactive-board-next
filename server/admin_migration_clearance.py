"""Version-bound administrative confirmation; no protocol or writer changes.

The eventual cutover must call require_migration_clearance on its own
transaction/connection, holding the protocol stream lock first if one exists,
then keep the board lock until the transition commits. Confirmation alone
neither freezes legacy writes nor proves absence of disconnected drafts.
"""
import asyncio
import hashlib
import json
from uuid import uuid4

from fastapi import HTTPException

from admin_board_migration import check_snapshot
from ink_frozen_assets import (attachment_requirements, audit_frozen_assets,
    checked_asset_inventory, MAX_PREPARATION_ASSET_BYTES)
from ink_pilot_asset_fence import require_exact_inventory, public_raster_inventory
from ink_editable_import import admin_raster_view

PENDING_POLICY = "checked_devices_retain_offline_never_replay_v1"


def canonical_digest(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(",",":"),
        allow_nan=False).encode("utf-8")).hexdigest()


async def audit_locked_preparation(conn,board,version,digest,attachment_digest,*,legacy_busy):
    if not conn.is_in_transaction():
        raise RuntimeError("migration_transaction_required")
    flags=await conn.fetchrow("""SELECT b.owner_id,b.is_pilot,
        to_jsonb(b)->>'ink_vnext_native' AS native,
        to_jsonb(b)->>'ink_vnext_legacy_frozen' AS frozen,
        to_jsonb(b)->>'ink_vnext_pilot_epoch' AS epoch
        FROM boards b WHERE b.id=$1 AND b.deleted_at IS NULL FOR UPDATE""",board)
    if flags is None:
        raise HTTPException(404,"Доска не найдена.")
    if (flags["is_pilot"] or flags["native"] not in (None,"false")
            or (flags["frozen"],flags["epoch"]) not in ((None,None),("false","0"))):
        raise ValueError("not_legacy")
    if flags["frozen"] is not None:
        from ink_writer_admission import read_admission_on_connection
        if (await read_admission_on_connection(conn,board,allow_empty_legacy=True))["state"]!="legacy":
            raise ValueError("not_legacy")
    if legacy_busy(board):
        raise ValueError("active_legacy_sockets")
    source=await conn.fetchrow("""SELECT version,item_order,lektrus_board_document(d) AS document
        FROM board_documents d WHERE board_id=$1 FOR UPDATE""",board)
    if source is None or source["version"]!=version:
        raise ValueError("source_changed")
    prepared=await conn.fetchrow("""SELECT p.source_version,p.source_digest,p.attachment_digest,
        p.source_document=lektrus_board_document(d) AS same_document,
        p.source_order IS NOT DISTINCT FROM d.item_order AS same_order
        FROM board_migration_preparations p JOIN board_documents d USING(board_id)
        WHERE p.board_id=$1 FOR UPDATE OF p""",board)
    if prepared is None:
        raise ValueError("migration_preparation_required")
    if (prepared["source_version"]!=version or prepared["source_digest"]!=digest
            or prepared["attachment_digest"]!=attachment_digest
            or not prepared["same_document"] or not prepared["same_order"]):
        raise ValueError("source_changed")
    document,manifest,actual_digest=await asyncio.to_thread(check_snapshot,source["document"],source["item_order"])
    if actual_digest!=digest:
        raise ValueError("source_changed")
    inventory=await audit_frozen_assets(conn,board,manifest,verify_files=False)
    # Match the source audit at preflight, activation and editor entry.
    # Only one raster is decoded at a time, with its own dimension cap.
    if inventory:
        from assets import assets_root
        from ink_frozen_assets import verify_asset_files
        await asyncio.to_thread(verify_asset_files,assets_root(),board,inventory,validate_rasters=True,expanded_raster_source=True)
    if sum(e["size"] for e in inventory)>MAX_PREPARATION_ASSET_BYTES:
        raise ValueError("attachment_backup_capacity")
    if (canonical_digest(inventory) if inventory else None)!=attachment_digest:
        raise ValueError("source_changed")
    if inventory:
        await asyncio.to_thread(admin_raster_view,document,public_raster_inventory(inventory))
    copied=await conn.fetch("""SELECT asset_id,content_type,size_bytes,sha256,storage_name,
        octet_length(payload)=size_bytes AND encode(sha256(payload),'hex')=sha256 AS valid
        FROM board_migration_preparation_assets WHERE board_id=$1""",board)
    if any(not entry["valid"] for entry in copied):
        raise ValueError("migration_backup_invalid")
    require_exact_inventory(inventory,checked_asset_inventory(attachment_requirements(manifest),copied))
    if await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM board_attachment_approvals
        WHERE board_id=$1 AND approved IS NULL)""",board):
        raise ValueError("pending_attachment_approvals")
    participants=await conn.fetch("""SELECT user_id,role,participant_role FROM board_members
        WHERE board_id=$1 ORDER BY user_id""",board)
    participant_digest=canonical_digest([str(flags["owner_id"]),
        [[str(row["user_id"]),row["role"],row["participant_role"]] for row in participants]])
    if legacy_busy(board):
        raise ValueError("active_legacy_sockets")
    return participant_digest


async def confirm_migration_clearance(pool,board,actor,version,digest,attachment_digest,policy,*,legacy_busy):
    if policy!=PENDING_POLICY:
        raise ValueError("migration_pending_policy_required")
    async with pool.acquire() as conn,conn.transaction(isolation="repeatable_read"):
        await conn.execute("SET LOCAL lock_timeout = '5s'")
        if not await conn.fetchval("SELECT is_admin FROM account_users WHERE id=$1",actor):
            raise HTTPException(403,"Недостаточно прав администратора.")
        participant_digest=await audit_locked_preparation(conn,board,version,digest,attachment_digest,
            legacy_busy=legacy_busy)
        row=await conn.fetchrow("""INSERT INTO board_migration_clearances
            (board_id,clearance_id,actor_id,source_version,source_digest,attachment_digest,
            participant_digest,policy,confirmed_at,expires_at)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp(),clock_timestamp()+interval '10 minutes')
            ON CONFLICT(board_id) DO UPDATE SET clearance_id=EXCLUDED.clearance_id,
                actor_id=EXCLUDED.actor_id,source_version=EXCLUDED.source_version,
                source_digest=EXCLUDED.source_digest,attachment_digest=EXCLUDED.attachment_digest,
                participant_digest=EXCLUDED.participant_digest,policy=EXCLUDED.policy,
                confirmed_at=EXCLUDED.confirmed_at,expires_at=EXCLUDED.expires_at
            RETURNING clearance_id,expires_at""",board,uuid4(),actor,version,digest,attachment_digest,
            participant_digest,policy)
        return {"board_id":str(board),"version":version,"status":"confirmed",
            "reason":"migration_policy_confirmed","clearance_id":str(row["clearance_id"]),
            "expires_at":row["expires_at"].isoformat(),"source_digest":digest,
            "attachment_digest":attachment_digest,"offline_verified":False}


async def require_migration_clearance(conn,board,actor,clearance_id,version,digest,attachment_digest,*,legacy_busy):
    """Fail closed in the *future cutover transaction*. Does not grant writes."""
    if not conn.is_in_transaction():
        raise RuntimeError("migration_transaction_required")
    participant_digest=await audit_locked_preparation(conn,board,version,digest,attachment_digest,
        legacy_busy=legacy_busy)
    row=await conn.fetchrow("""SELECT c.*,c.expires_at>clock_timestamp() AS current,
        coalesce(u.is_admin,false) AS administrator FROM board_migration_clearances c
        JOIN account_users u ON u.id=c.actor_id WHERE c.board_id=$1 FOR UPDATE OF c""",board)
    if (row is None or row["clearance_id"]!=clearance_id or row["actor_id"]!=actor
            or not row["administrator"] or not row["current"] or row["policy"]!=PENDING_POLICY
            or row["source_version"]!=version or row["source_digest"]!=digest
            or row["attachment_digest"]!=attachment_digest or row["participant_digest"]!=participant_digest):
        raise ValueError("migration_clearance_required")
    if legacy_busy(board):
        raise ValueError("active_legacy_sockets")
    return True
