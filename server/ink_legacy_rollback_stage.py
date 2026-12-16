"""Atomic offline installation of an audited reverse document.

Both protocols stay frozen. This is deliberately not a public route or a
legacy writer release. A separate client-session/outbox policy is required
before opening writes. Original source and complete vNext storage remain.
"""
import asyncio
import hashlib

from ink_pilot_lifecycle import (
    MAX_SEQUENCE, validate_lifecycle_request, _locked_state,
    require_lifecycle_state, _audited_recovery,
)
from ink_legacy_rollback import project_legacy_candidate
from ink_legacy_backfill import encode
from ink_order_slots import decode


def validate_stage_request(board, epoch, head, version, digest):
    validate_lifecycle_request(board,epoch,head)
    if (head is None or type(version) is not int or not 1<=version<MAX_SEQUENCE
            or not isinstance(digest,str) or len(digest)!=64
            or any(c not in "0123456789abcdef" for c in digest)):
        raise ValueError("invalid_rollback_stage_fence")


async def stage_legacy_rollback(pool, board, token, *, expected_epoch, expected_head,
                                expected_source_version, expected_document_digest, allow_pdf=False):
    """Owner CAS against the reviewed candidate; install without enabling either writer."""
    validate_stage_request(board,expected_epoch,expected_head,
                           expected_source_version,expected_document_digest)
    async with pool.acquire() as conn, conn.transaction():
        stream, flags = await _locked_state(conn,board,token)
        actor = await conn.fetchrow("SELECT id,display_name FROM account_users WHERE id=$1",flags["owner_id"])
        return await _stage_locked_legacy(conn,board,stream,flags,actor,
            expected_epoch=expected_epoch,expected_head=expected_head,
            expected_source_version=expected_source_version,expected_document_digest=expected_document_digest,
            allow_pdf=allow_pdf)


async def _stage_locked_legacy(conn,board,stream,flags,actor,*,expected_epoch,expected_head,
                               expected_source_version,expected_document_digest,allow_pdf=False):
    """Internal shared stage; caller authorizes actor and holds stream/board locks."""
    validate_stage_request(board,expected_epoch,expected_head,expected_source_version,expected_document_digest)
    if not conn.is_in_transaction():
        raise RuntimeError("migration_transaction_required")
    from app import serialize_document
    from board_history import ensure_baseline, record_revision
    require_lifecycle_state(stream,flags,expected_epoch,suspended=True)
    if stream["head"]!=expected_head:
        raise ValueError("pilot_head_changed")
    bundle = await _audited_recovery(conn,board,stream,expected_epoch,allow_pdf=allow_pdf)
    candidate = await asyncio.to_thread(project_legacy_candidate,bundle,allow_pdf=allow_pdf)
    if candidate["sourceVersion"]!=expected_source_version:
        raise ValueError("mixed_document_changed")
    if candidate["documentDigest"]!=expected_document_digest:
        raise ValueError("rollback_candidate_changed")
    original = bundle["source"]["document"]
    document = candidate["document"]
    serialized = await asyncio.to_thread(serialize_document,document)
    if actor is None:
        raise PermissionError("protocol_owner_required")
    await ensure_baseline(conn,board,expected_source_version)
    # This marker is durable only if every subsequent write commits.
    # Save the original source independently of normal history retention.
    await conn.execute("""INSERT INTO ink_vnext_rollback_stages(board_id,source_version,installed_version,
        source_digest,document_digest,epoch,ink_head,source_document,staged_by,native_assets)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb)""",
        board,expected_source_version,expected_source_version+1,candidate["sourceDigest"],
        expected_document_digest,expected_epoch+1,expected_head,encode(original),actor["id"],
        encode(bundle["nativeAssets"]) if "nativeAssets" in bundle else None)
    # The existing row fence is temporarily relaxed ONLY inside this
    # transaction holding the stream, board and document locks. Other
    # transactions cannot observe a committed unfrozen state. A trigger
    # waiting on the board lock will see the restored true flag.
    await conn.execute("UPDATE boards SET ink_vnext_legacy_frozen=false WHERE id=$1",board)
    revision = await conn.fetchrow("""UPDATE board_documents SET document=$2::jsonb,
        document_metadata=NULL,item_order=NULL,item_bytes=NULL,version=version+1,
        updated_by=$3,updated_at=now() WHERE board_id=$1 AND version=$4
        RETURNING version,updated_at""",board,serialized,actor["id"],expected_source_version)
    if revision is None:
        raise ValueError("mixed_document_changed")
    await conn.execute("DELETE FROM board_document_items WHERE board_id=$1",board)
    await conn.execute("""UPDATE boards SET ink_vnext_legacy_frozen=true,
        ink_vnext_pilot_epoch=$2,updated_at=now() WHERE id=$1""",board,expected_epoch+1)
    persisted = decode(await conn.fetchval("SELECT lektrus_board_document(d) FROM board_documents d WHERE board_id=$1",board))
    actual_digest = await asyncio.to_thread(lambda:hashlib.sha256(encode(persisted).encode("utf-8")).hexdigest())
    if actual_digest!=expected_document_digest:
        raise ValueError("rollback_persisted_digest_mismatch")
    # Full checkpoint, not a synthesized incremental edit. The old
    # in-memory delta cache gets no bridge across this version.
    await record_revision(conn,board,revision,actor,original,persisted,None,complete_document=True)
    await conn.execute("DELETE FROM ink_vnext_board_metadata WHERE board_id=$1",board)
    return {"version":revision["version"],"epoch":expected_epoch+1,"head":expected_head,
            "documentDigest":actual_digest,"state":"staged","readyForLegacyActivation":False}
