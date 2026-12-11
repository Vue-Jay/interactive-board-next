"""Explicit frozen-import activation for disposable pilots, never production.

Imported streams require an epoch-bound journal write. No old history
is converted into user operations, and no legacy document is rewritten.
"""
import asyncio
import json
from uuid import UUID
from ink_pilot_static_policy import require_pilot_static_legacy
from ink_pilot_asset_fence import require_imported_asset_inventory
from ink_pilot_raster_policy import validate_raster_geometry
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


async def activate_frozen_import(pool, board, token, *, expected_version, expected_digest):
    """Audit and install the initial mixed order before granting epoch 1.

    All checks and the writer-mode transition share the stream/board/document
    locks. The source remains frozen even on failure. Only isolated_test mode
    is granted, and the original source remains available for offline recovery.
    """
    validate_frozen_request(board, expected_version, expected_digest)
    from app import board_access, lookup_board_session_on_connection
    from ink_legacy_backfill import legacy_checkpoint, encode
    from ink_journal import audit_index_on_connection
    from ink_mixed_order import make_order_frame
    from ink_order_slots import decode

    async with pool.acquire() as conn, conn.transaction():
        stream = await conn.fetchrow("""SELECT writer_mode,head,membership_head,checkpoint_sequence,
            checkpoint,archived_points,point_count,stroke_count,guard_count,mixed_order_auto,requires_pilot_epoch
            FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""", board)
        initial = await lookup_board_session_on_connection(conn, board, token)
        _, role = await board_access(conn, board, initial["id"], lock=True)
        fresh = await lookup_board_session_on_connection(conn, board, token)
        if fresh["id"] != initial["id"] or not (role == fresh["role"] == fresh["participant_role"] == "owner"):
            raise PermissionError("mixed_owner_required")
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
        # Recheck the exact import inventory under the existing frozen locks.
        # An intact image is not sufficient to open the visual policy below.
        await require_imported_asset_inventory(conn,board,manifest,prior["asset_inventory"],verify_files=True,validate_rasters=True)
        if manifest.asset_ids:
            await asyncio.to_thread(validate_raster_geometry,decode(source["document"]))
        # The current actual BoardApp pilot cannot display arbitrary retained
        # legacy bodies. Do not silently drop them or grant write admission.
        require_pilot_static_legacy(manifest)
        reserved_objects,reserved_points,reserved_bytes = await asyncio.to_thread(
            frozen_pilot_reserves,source["document"],manifest)
        object_limit,point_limit=pilot_live_limits(reserved_objects,reserved_points)
        if len(manifest.stream_ink_ids)>object_limit or replay.point_count>point_limit:
            raise ValueError("pilot_resource_capacity")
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
