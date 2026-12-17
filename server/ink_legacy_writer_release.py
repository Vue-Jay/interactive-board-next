"""Experimental explicit legacy writer release and per-editor grant.

No public grant/release route. Old applications never acquire a grant merely
by rereading a revision. The caller must start a clean editor and quarantine
pending local writes/history before admission. This is not a production
migration and does not prove that a client has actually quarantined its data.
"""
import asyncio
import hashlib
import secrets
from uuid import UUID

from ink_pilot_lifecycle import MAX_SEQUENCE, _locked_state
from ink_legacy_backfill import encode
from ink_order_slots import decode
from ink_pilot_asset_fence import require_imported_asset_inventory
from ink_frozen_assets import attachment_requirements

HISTORY_POLICY = "retained_in_vnext_not_legacy"
PENDING_POLICY = "retain_old_queues_never_replay"


def digest_secret(secret):
    if (not isinstance(secret,str) or len(secret)!=64
            or any(c not in "0123456789abcdef" for c in secret)):
        raise PermissionError("legacy_rollback_grant_invalid")
    return hashlib.sha256(secret.encode("ascii")).hexdigest()


def validate_release_ack(history_policy,pending_policy):
    if history_policy!=HISTORY_POLICY or pending_policy!=PENDING_POLICY:
        raise ValueError("legacy_rollback_policy_required")


def validate_revision(value):
    if type(value) is not int or not 1<=value<=MAX_SEQUENCE:
        raise ValueError("legacy_rollback_invalid_revision")


def document_digest(value):
    return hashlib.sha256(encode(value).encode("utf-8")).hexdigest()


async def audit_rollback_assets(conn,board,stage,document,*,allow_removed=False,allow_pdf=False):
    """Check immutable imported bytes before release or a fresh editor grant."""
    from ink_mixed_manifest import mixed_manifest
    source = decode(stage["source_document"])
    if await asyncio.to_thread(document_digest,source)!=stage["source_digest"]:
        raise ValueError("legacy_rollback_stage_changed")
    prior = await conn.fetchrow("""SELECT source_version,source_digest,asset_inventory
        FROM ink_vnext_imports WHERE board_id=$1""",board)
    if (prior is None or prior["source_version"]!=stage["source_version"]
            or prior["source_digest"]!=stage["source_digest"]):
        raise ValueError("legacy_rollback_stage_changed")
    if stage["native_assets"] is not None:
        from ink_pilot_asset_fence import audit_native_attachment_source,require_exact_inventory
        from admin_migration_admission import persistent_import_on_connection
        editable=await persistent_import_on_connection(conn,board,editable=True)
        if editable:
            await require_imported_asset_inventory(conn,board,mixed_manifest(source),prior["asset_inventory"],
                                                   verify_files=True,validate_rasters=True)
        elif mixed_manifest(source).objects or not await conn.fetchval("SELECT ink_vnext_native FROM boards WHERE id=$1",board):
            raise ValueError("native_source_required")
        current=await asyncio.to_thread(mixed_manifest,document)
        actual=await audit_native_attachment_source(conn,board,document,current)
        expected=decode(stage["native_assets"])
        if allow_removed:
            present=set(current.asset_ids)
            expected=[asset for asset in expected if asset["id"] in present]
        require_exact_inventory(expected,actual)
        return
    def manifests():
        original,current = mixed_manifest(source),mixed_manifest(document)
        before,after = attachment_requirements(original),attachment_requirements(current)
        if (not allow_removed and before!=after) or any(before.get(key)!=kind for key,kind in after.items()):
            raise ValueError("legacy_rollback_asset_identity")
        return original
    manifest = await asyncio.to_thread(manifests)
    if type(allow_pdf) is not bool:
        raise ValueError("invalid_pdf_pilot_opt_in")
    if allow_pdf:
        from ink_pilot_pdf_preflight import plan_pdf_source,require_pdf_evidence
        from ink_pilot_asset_fence import audit_imported_pdf_preflight
        plan=await asyncio.to_thread(plan_pdf_source,source)
        if plan:
            _,evidence=await audit_imported_pdf_preflight(conn,board,manifest,source,prior["asset_inventory"],with_inventory=True)
            require_pdf_evidence(plan,evidence)
            current=await asyncio.to_thread(plan_pdf_source,document)
            # Reverse cutover preserves exact source refs. Later clean legacy
            # grants may remove pages, but not introduce unaudited page refs.
            if any(not pages<=plan.get(key,frozenset()) for key,pages in current.items()):
                raise ValueError("legacy_rollback_pdf_page_identity")
            if not allow_removed and current!=plan:
                raise ValueError("legacy_rollback_pdf_page_identity")
            return
    actual=await require_imported_asset_inventory(conn,board,manifest,prior["asset_inventory"],verify_files=True,validate_rasters=True)
    if manifest.asset_ids:
        from ink_pilot_asset_fence import require_raster_source,public_raster_inventory
        from admin_migration_admission import persistent_import_on_connection
        from ink_editable_import import admin_raster_view
        check = admin_raster_view if await persistent_import_on_connection(conn,board) else require_raster_source
        await asyncio.to_thread(check,source,public_raster_inventory(actual))


async def release_staged_legacy(pool,board,token,*,expected_epoch,expected_head,expected_version,
                                expected_digest,history_policy,pending_policy,allow_pdf=False):
    """Owner CAS; never unfreeze the ordinary document or asset writer."""
    validate_release_ack(history_policy,pending_policy)
    for value in (expected_epoch,expected_head,expected_version):
        validate_revision(value)
    if not isinstance(board,UUID) or expected_epoch>=MAX_SEQUENCE:
        raise ValueError("legacy_rollback_invalid_revision")
    digest_secret(expected_digest)
    async with pool.acquire() as conn,conn.transaction():
        stream,flags=await _locked_state(conn,board,token)
        return await _release_locked_legacy(conn,board,stream,flags,
            expected_epoch=expected_epoch,expected_head=expected_head,expected_version=expected_version,
            expected_digest=expected_digest,allow_pdf=allow_pdf)


async def _release_locked_legacy(conn,board,stream,flags,*,expected_epoch,expected_head,
                                 expected_version,expected_digest,allow_pdf=False):
    """Internal release under authorized stream/board locks."""
    if not conn.is_in_transaction():
        raise RuntimeError("migration_transaction_required")
    from ink_journal import audit_index_on_connection
    stage=await conn.fetchrow("SELECT * FROM ink_vnext_rollback_stages WHERE board_id=$1",board)
    if (stream is None or stream["writer_mode"]!="frozen" or not stream["requires_pilot_epoch"]
            or flags["frozen"] is not True or stage is None or stage["released_epoch"] is not None):
        raise ValueError("legacy_rollback_not_staged")
    if flags["epoch"]!=expected_epoch or stage["epoch"]!=expected_epoch:
        raise PermissionError("pilot_epoch_changed")
    if stream["head"]!=expected_head or stage["ink_head"]!=expected_head:
        raise ValueError("pilot_head_changed")
    if stage["installed_version"]!=expected_version or stage["document_digest"]!=expected_digest:
        raise ValueError("legacy_rollback_stage_changed")
    row=await conn.fetchrow("""SELECT version,lektrus_board_document(d) AS document
        FROM board_documents d WHERE board_id=$1 FOR UPDATE""",board)
    if (row is None or row["version"]!=expected_version or
            await asyncio.to_thread(document_digest,decode(row["document"]))!=expected_digest):
        raise ValueError("legacy_rollback_stage_changed")
    await audit_rollback_assets(conn,board,stage,decode(row["document"]),allow_pdf=allow_pdf)
    await audit_index_on_connection(conn,board)
    epoch=expected_epoch+1
    await conn.execute("UPDATE ink_vnext_rollback_stages SET released_epoch=$2 WHERE board_id=$1",board,epoch)
    await conn.execute("UPDATE boards SET ink_vnext_pilot_epoch=$2 WHERE id=$1",board,epoch)
    return {"epoch":epoch,"version":expected_version,"head":expected_head,"state":"grant_required"}


async def issue_legacy_editor_grant(pool,board,token,*,expected_epoch,expected_version,
                                    expected_digest,history_policy,pending_policy,allow_pdf=False):
    """Explicit fresh snapshot admission; replacing a grant invalidates its predecessor."""
    validate_release_ack(history_policy,pending_policy)
    validate_revision(expected_epoch)
    validate_revision(expected_version)
    digest_secret(expected_digest)
    if not isinstance(board,UUID):
        raise ValueError("legacy_rollback_invalid_revision")
    from app import board_access,lookup_board_session_on_connection
    async with pool.acquire() as conn,conn.transaction():
        initial=await lookup_board_session_on_connection(conn,board,token)
        _,role=await board_access(conn,board,initial["id"],lock=True)
        fresh=await lookup_board_session_on_connection(conn,board,token)
        if (initial["id"]!=fresh["id"] or initial["session_id"]!=fresh["session_id"]
                or role not in ("owner","editor") or fresh["role"]!=role):
            raise PermissionError("legacy_rollback_editor_required")
        row=await conn.fetchrow("""SELECT b.ink_vnext_legacy_frozen AS frozen,b.ink_vnext_pilot_epoch AS epoch,
            s.released_epoch,s.source_version,s.source_digest,s.source_document,s.native_assets,
            d.version,lektrus_board_document(d) AS document
            FROM ink_vnext_rollback_stages s JOIN boards b ON b.id=s.board_id
            JOIN board_documents d ON d.board_id=b.id WHERE b.id=$1""",board)
        if (row is None or row["frozen"] is not True or row["epoch"]!=expected_epoch
                or row["released_epoch"]!=expected_epoch):
            raise PermissionError("legacy_rollback_not_released")
        document=decode(row["document"])
        if row["version"]!=expected_version or await asyncio.to_thread(document_digest,document)!=expected_digest:
            raise ValueError("legacy_rollback_snapshot_changed")
        await audit_rollback_assets(conn,board,row,document,allow_removed=True,allow_pdf=allow_pdf)
        secret=secrets.token_hex(32)
        await conn.execute("""INSERT INTO ink_vnext_legacy_grants(board_id,actor,session_id,epoch,base_version,secret_digest)
            VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(board_id,actor) DO UPDATE SET
            session_id=EXCLUDED.session_id,epoch=EXCLUDED.epoch,base_version=EXCLUDED.base_version,
            secret_digest=EXCLUDED.secret_digest""",
            board,fresh["id"],fresh["session_id"],expected_epoch,expected_version,digest_secret(secret))
        return {"grant":secret,"epoch":expected_epoch,"version":expected_version,"document":document}


async def permit_legacy_rollback_write(conn,board,actor,token,secret,expected_version):
    """Called under the existing board lock in the same persistence transaction."""
    digest=digest_secret(secret)
    validate_revision(expected_version)
    # A supplied grant cannot open an ordinary production database.
    if not await conn.fetchval("SELECT to_regclass('ink_vnext_legacy_grants') IS NOT NULL"):
        raise PermissionError("legacy_rollback_grant_invalid")
    from app import lookup_board_session_on_connection
    identity=await lookup_board_session_on_connection(conn,board,token)
    if identity["id"]!=actor or identity["role"] not in ("owner","editor"):
        raise PermissionError("legacy_rollback_editor_required")
    row=await conn.fetchrow("""SELECT g.epoch,g.base_version FROM ink_vnext_legacy_grants g
        JOIN boards b ON b.id=g.board_id JOIN ink_vnext_rollback_stages s ON s.board_id=b.id
        WHERE g.board_id=$1 AND g.actor=$2 AND g.session_id=$3 AND g.secret_digest=$4
        AND b.ink_vnext_legacy_frozen AND b.ink_vnext_pilot_epoch=g.epoch AND s.released_epoch=g.epoch""",
        board,actor,identity["session_id"],digest)
    if row is None or expected_version<row["base_version"]:
        raise PermissionError("legacy_rollback_grant_invalid")
    # SET LOCAL is scoped to the current transaction and never reused by a
    # pooled connection. Only the trusted server, not a wire field, sets it.
    await conn.execute("SELECT set_config('lektrus.legacy_rollback_write',$1,true)",f"{board}:{row['epoch']}")
