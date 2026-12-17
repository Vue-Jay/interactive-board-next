"""Explicit frozen-import activation for disposable pilots, never production.

Imported streams require an epoch-bound journal write. No old history
is converted into user operations, and no legacy document is rewritten.
"""
import asyncio
import json
from uuid import UUID
from ink_pilot_static_policy import require_pilot_static_legacy
from ink_pilot_asset_fence import require_imported_asset_inventory, public_raster_inventory, require_raster_source
from ink_pilot_budget import frozen_pilot_reserves, pilot_live_limits, pilot_encoded_upper_bound
from ink_mixed_manifest import MAX_DOCUMENT_BYTES

MAX_SEQUENCE = (1 << 53) - 1


def validate_frozen_request(board, version, digest):
    if (not isinstance(board, UUID) or type(version) is not int
            or not 1 <= version <= MAX_SEQUENCE or not isinstance(digest, str)
            or len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest)):
        raise ValueError("invalid_frozen_activation_fence")


def require_frozen_baseline(stream, frozen, epoch):
    if stream is None or stream["writer_mode"] != "frozen" or frozen is not True or type(epoch) is not int or epoch != 0:
        raise ValueError("mixed_protocol_not_frozen")
    if (stream["head"] != 1 or stream["membership_head"] != 1
            or stream["checkpoint_sequence"] != 1 or stream["archived_points"] != 0
            or stream["mixed_order_auto"]):
        raise ValueError("legacy_import_mismatch")


async def _audit_frozen_candidate(conn, board, token, *, expected_version, expected_digest, pdf_preview=False):
    """Common locked baseline audit; no state writes in either branch."""
    from app import board_access, lookup_board_session_on_connection

    stream = await conn.fetchrow("""SELECT writer_mode,head,membership_head,checkpoint_sequence,
        checkpoint,archived_points,point_count,stroke_count,guard_count,mixed_order_auto,requires_pilot_epoch
        FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""", board)
    initial = await lookup_board_session_on_connection(conn, board, token)
    _, role = await board_access(conn, board, initial["id"], lock=True)
    fresh = await lookup_board_session_on_connection(conn, board, token)
    if fresh["id"] != initial["id"] or not (role == fresh["role"] == fresh["participant_role"] == "owner"):
        raise PermissionError("mixed_owner_required")
    return await _audit_locked_frozen_candidate(conn,board,stream,fresh["id"],
        expected_version=expected_version,expected_digest=expected_digest,pdf_preview=pdf_preview)


async def _audit_locked_frozen_candidate(conn,board,stream,author,*,expected_version,expected_digest,pdf_preview=False,admin_import=False):
    """Internal audit under stream/board locks, after authorization."""
    from ink_legacy_backfill import legacy_checkpoint, encode
    from ink_journal import audit_index_on_connection
    from ink_order_slots import decode
    if not conn.is_in_transaction():
        raise ValueError("migration_transaction_required")
    flags = await conn.fetchrow("""SELECT ink_vnext_legacy_frozen AS frozen,
        ink_vnext_pilot_epoch AS epoch FROM boards WHERE id=$1 FOR UPDATE""", board)
    require_frozen_baseline(stream, flags["frozen"], flags["epoch"])
    if stream["requires_pilot_epoch"] is not True:
        raise ValueError("pilot_epoch_required")
    source = await conn.fetchrow("""SELECT version,item_order,lektrus_board_document(d) AS document
        FROM board_documents d WHERE board_id=$1 FOR UPDATE""", board)
    if source is None or source["version"] != expected_version:
        raise ValueError("mixed_document_changed")
    manifest, replay, digest = await asyncio.to_thread(
        legacy_checkpoint, source["document"], normalized_order=source["item_order"])
    prior = await conn.fetchrow("""SELECT source_version,source_digest,object_order,retained_ink_ids,asset_inventory
        FROM ink_vnext_imports WHERE board_id=$1""", board)
    order = [o.id for o in manifest.objects]
    if (prior is None or digest != expected_digest or prior["source_digest"] != digest
            or prior["source_version"] != expected_version or decode(prior["object_order"]) != order
            or decode(prior["retained_ink_ids"]) != list(manifest.retained_ink_ids)
            or decode(stream["checkpoint"]) != json.loads(encode(replay.snapshot()))
            or stream["point_count"] != replay.point_count
            or stream["stroke_count"] != len(manifest.stream_ink_ids)):
        raise ValueError("legacy_import_mismatch")
    # Recheck the exact import inventory, actual bytes and decoder under
    # the frozen locks before admitting the bounded immutable raster subset.
    document=decode(source["document"])
    preview=None
    editable=None
    if admin_import and pdf_preview:
        raise ValueError("invalid_pdf_pilot_opt_in")
    if pdf_preview:
        from ink_pilot_static_policy import require_pdf_preview_static_legacy
        from ink_pilot_asset_fence import audit_imported_pdf_preflight
        from ink_pilot_pdf_preflight import plan_pdf_source
        from ink_writer_admission import read_admission_on_connection
        require_pdf_preview_static_legacy(manifest)
        if not plan_pdf_source(document):
            raise ValueError("pilot_pdf_required")
        admission=await read_admission_on_connection(conn,board)
        if admission!={"state":"preparing","epoch":0,"version":expected_version}:
            raise ValueError("pilot_pdf_preview_state")
        public,evidence=await audit_imported_pdf_preflight(conn,board,manifest,document,
            prior["asset_inventory"],with_inventory=True)
        preview={"state":"preparing","epoch":0,"canWrite":False,"document":document,
            "candidate":{"board":str(board),"author":str(author),"pilotEpoch":1,
                         "legacyVersion":expected_version,"sourceDigest":digest,
                         "assets":public,"pdfEvidence":evidence}}
    else:
        actual = await require_imported_asset_inventory(conn,board,manifest,prior["asset_inventory"],verify_files=True,validate_rasters=True)
        if admin_import:
            from ink_editable_import import editable_candidate, admin_raster_view
            if manifest.asset_ids:
                document = await asyncio.to_thread(admin_raster_view, document, public_raster_inventory(actual))
            reserved_objects,reserved_points,reserved_bytes = await asyncio.to_thread(
                frozen_pilot_reserves,document,manifest)
            editable = await asyncio.to_thread(editable_candidate,document,manifest,reserved_bytes,replay.point_count)
        if editable is None:
            require_pilot_static_legacy(manifest)
        if manifest.asset_ids and not admin_import:
            await asyncio.to_thread(require_raster_source,document,public_raster_inventory(actual))
    if not admin_import:
        reserved_objects,reserved_points,reserved_bytes = await asyncio.to_thread(
            frozen_pilot_reserves,document,manifest)
    object_limit,point_limit=pilot_live_limits(reserved_objects,reserved_points)
    if len(manifest.stream_ink_ids)>object_limit or replay.point_count>point_limit:
        raise ValueError("pilot_resource_capacity")
    from ink_object_pose_index import initial_object_poses
    from ink_object_motion_replay import motion_coordinate_reserve
    # Only raster-only boards opt in here; the PDF mixed path retains its
    # existing scope. Keep original v1 checkpoints for boards without a
    # promotable image, including their exact reserve and reverse audit.
    if editable is None:
        poses = await asyncio.to_thread(initial_object_poses, document, manifest.reserved_ids,
                                       include_images=not any(o.kind=="pdf" for o in manifest.objects))
        if not any(pose.kind=="image" for pose in poses.values()):
            poses.scope_version = 1
        reserved_bytes += motion_coordinate_reserve(poses)
    else:
        poses,reserved_bytes=editable
    if pilot_encoded_upper_bound(reserved_bytes,len(manifest.stream_ink_ids),replay.point_count)>MAX_DOCUMENT_BYTES:
        raise ValueError("pilot_encoded_capacity")
    guards = await conn.fetch("SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1", board)
    if (len(guards) != stream["guard_count"] or {g["object_id"]:g["guard_type"] for g in guards}
            != {key:"nonink" for key in manifest.reserved_ids}):
        raise ValueError("mixed_order_guard_mismatch")
    if await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM ink_vnext_operations WHERE board_id=$1)
        OR EXISTS(SELECT 1 FROM ink_vnext_receipts WHERE board_id=$1)
        OR EXISTS(SELECT 1 FROM ink_vnext_mixed_orders WHERE board_id=$1)""", board):
        raise ValueError("legacy_import_mismatch")
    await audit_index_on_connection(conn, board)
    return order,manifest,(reserved_objects,reserved_points,reserved_bytes),preview,poses


async def read_frozen_pdf_preview_candidate(pool, board, token, *, expected_version, expected_digest):
    """Owner-only offline evidence for epoch 1, while both writers remain closed.

    The nested candidate has the client loader's expected shape, but is NOT
    a live source grant. No route, epoch activation or writer lease exists.
    """
    validate_frozen_request(board,expected_version,expected_digest)
    async with pool.acquire() as conn, conn.transaction():
        _,_,_,preview,_=await _audit_frozen_candidate(conn,board,token,
            expected_version=expected_version,expected_digest=expected_digest,pdf_preview=True)
        return preview


async def activate_frozen_import(pool, board, token, *, expected_version, expected_digest, allow_pdf=False):
    """Audit and install the initial mixed order before granting epoch 1.

    All checks and the writer-mode transition share the stream/board/document
    locks. The source remains frozen even on failure. Only isolated_test mode
    is granted, and the original source remains available for offline recovery.
    """
    validate_frozen_request(board, expected_version, expected_digest)
    if type(allow_pdf) is not bool:
        raise ValueError("invalid_pdf_pilot_opt_in")

    async with pool.acquire() as conn, conn.transaction():
        order,manifest,reserves,_,poses=await _audit_frozen_candidate(conn,board,token,
            expected_version=expected_version,expected_digest=expected_digest,pdf_preview=allow_pdf)
        return await _activate_locked_frozen_candidate(conn,board,expected_version,order,manifest,reserves,poses)


async def _activate_locked_frozen_candidate(conn,board,expected_version,order,manifest,reserves,poses):
    """Internal activation step after the common locked audit."""
    from ink_legacy_backfill import encode
    from ink_mixed_order import make_order_frame
    if not conn.is_in_transaction():
        raise ValueError("migration_transaction_required")
    reserved_objects,reserved_points,reserved_bytes=reserves
    from ink_object_pose_index import seed_initial_pose_index
    await seed_initial_pose_index(conn, board, poses)
    from ink_object_motion_replay import encode_poses
    await conn.execute("UPDATE ink_vnext_streams SET object_pose_checkpoint=$2::jsonb WHERE board_id=$1",
                       board, encode(encode_poses(poses)))
    frame = make_order_frame(order, manifest.stream_ink_ids, manifest.reserved_ids,
                             head=1, version=expected_version, revision=1)
    await conn.execute("""INSERT INTO ink_vnext_mixed_orders(board_id,revision,ink_head,legacy_version,
        object_order,membership_head,order_slots) VALUES($1,1,1,$2,$3::jsonb,1,$4::jsonb)""",
        board, expected_version, encode(order), encode([[key,True] for key in order]))
    await conn.execute("""UPDATE ink_vnext_streams SET writer_mode='isolated_test',mixed_order_auto=TRUE,
        pilot_reserved_objects=$2,pilot_reserved_points=$3,pilot_reserved_bytes=$4 WHERE board_id=$1""",
        board,reserved_objects,reserved_points,reserved_bytes)
    await conn.execute("UPDATE boards SET ink_vnext_pilot_epoch=1 WHERE id=$1", board)
    return {"epoch":1,"order":frame}


async def ensure_frozen_import(pool, board, token, *, expected_version):
    """Retry the offline import after interruption, including a lost last reply.

    Only the original epoch is an idempotent success. Suspension, rollback or
    an explicit later resume must never be undone by rerunning the import.
    """
    from ink_protocol_fence import set_legacy_freeze
    from ink_legacy_backfill import backfill_frozen_ink, read_frozen_mixed_projection
    from ink_pilot_lifecycle import _locked_state, require_lifecycle_state, _audited_recovery
    from ink_application_gateway import require_application_motion_state

    if (not isinstance(board, UUID) or type(expected_version) is not int
            or not 1 <= expected_version <= MAX_SEQUENCE):
        raise ValueError("invalid_frozen_activation_fence")
    async with pool.acquire() as conn, conn.transaction():
        stream, flags = await _locked_state(conn, board, token)
        if stream is None or flags is None or stream["rollback_staged"]:
            raise ValueError("pilot_lifecycle_state")
        if stream["writer_mode"] == "isolated_test":
            require_lifecycle_state(stream, flags, 1, suspended=False)
            await require_application_motion_state(conn, board, True)
            # Verify the original bytes, order, guards and replay including
            # any committed edits. Never reseed a live pose or reset a head.
            bundle = await _audited_recovery(conn, board, stream, 1)
            if bundle["source"]["version"] != expected_version:
                raise ValueError("mixed_document_changed")
            return False
        if flags["epoch"] != 0:
            raise ValueError("pilot_lifecycle_state")
    # Each step owns its original transaction and revalidates the fences.
    await set_legacy_freeze(pool, board, token, expected_version=expected_version, freeze=True)
    await backfill_frozen_ink(pool, board, token, expected_version=expected_version)
    projection = await read_frozen_mixed_projection(pool, board, token, expected_version=expected_version)
    await activate_frozen_import(pool, board, token, expected_version=expected_version,
                                 expected_digest=projection["source_digest"])
    return True
