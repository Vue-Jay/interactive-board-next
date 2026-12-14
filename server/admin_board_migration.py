"""Bounded catalogue preflight and version-bound document preparation. Never grants a writer lease."""
import asyncio
import json
import re
from fastapi import HTTPException

# One board at a time per API process; bounded asset and raster audit.
_preflight_lock = asyncio.Lock()


def check_snapshot(document, item_order):
    from ink_legacy_backfill import legacy_checkpoint
    from ink_pilot_static_policy import require_pilot_static_legacy
    from ink_object_pose_index import initial_object_poses
    from ink_pilot_budget import frozen_pilot_reserves, pilot_live_limits, pilot_encoded_upper_bound
    from ink_mixed_manifest import MAX_DOCUMENT_BYTES
    from ink_object_motion_replay import motion_coordinate_reserve
    manifest, replay, digest = legacy_checkpoint(document, normalized_order=item_order)
    require_pilot_static_legacy(manifest)
    if isinstance(document, str):
        document = json.loads(document)
    if (len(manifest.asset_ids) > 2 or sum(o.kind == "image" for o in manifest.objects) > 8
            or any(o.kind not in ("pen", "marker", "text", "shape", "image")
                   or o.hidden or o.group_id or o.has_nested_ink for o in manifest.objects)
            or set(initial_object_poses(document, manifest.reserved_ids, include_images=True)) != set(manifest.reserved_ids)):
        raise ValueError("ordinary_editor_subset")
    reserved_objects, reserved_points, reserved_bytes = frozen_pilot_reserves(document, manifest)
    poses = initial_object_poses(document,manifest.reserved_ids,include_images=True)
    reserved_bytes += motion_coordinate_reserve(poses)
    objects, points = pilot_live_limits(reserved_objects, reserved_points)
    if len(manifest.stream_ink_ids) > objects or replay.point_count > points:
        raise ValueError("pilot_resource_capacity")
    if pilot_encoded_upper_bound(reserved_bytes,len(manifest.stream_ink_ids),replay.point_count)>MAX_DOCUMENT_BYTES:
        raise ValueError("pilot_encoded_capacity")
    return document, manifest, digest


async def preliminary_board_check(pool, board, *, legacy_busy=lambda _board:False, preparation=None):
    result = {"board_id": str(board), "version": None, "status": "blocked"}
    if _preflight_lock.locked():
        raise HTTPException(429, "Уже выполняется проверка другой доски.")
    async with _preflight_lock:
        async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=preparation is None):
            if preparation is not None:
                await conn.execute("SET LOCAL lock_timeout = '5s'")
            lock = " FOR UPDATE" if preparation is not None else ""
            flags = await conn.fetchrow("""SELECT b.is_pilot,
                to_jsonb(b)->>'ink_vnext_native' AS native,
                to_jsonb(b)->>'ink_vnext_legacy_frozen' AS frozen,
                to_jsonb(b)->>'ink_vnext_pilot_epoch' AS epoch
                FROM boards b WHERE b.id=$1 AND b.deleted_at IS NULL""" + lock, board)
            if flags is None:
                raise HTTPException(404, "Доска не найдена.")
            if (flags["is_pilot"] or flags["native"] not in (None, "false")
                    or (flags["frozen"], flags["epoch"]) not in ((None, None), ("false", "0"))):
                return {**result, "reason": "not_legacy"}
            # Check the writer admission as well when the schema is present.
            if flags["frozen"] is not None:
                from ink_writer_admission import read_admission_on_connection
                if (await read_admission_on_connection(conn, board, allow_empty_legacy=True))["state"] != "legacy":
                    return {**result, "reason": "not_legacy"}
            if legacy_busy(board):
                return {**result, "reason":"active_legacy_sockets"}
            row = await conn.fetchrow("""SELECT version,item_order,lektrus_board_document(d) AS document
                FROM board_documents d WHERE board_id=$1""" + lock, board)
            if row is None or row["version"] < 1:
                return {**result, "reason": "no_document"}
            result["version"] = row["version"]
            if preparation is not None and row["version"] != preparation[1]:
                return {**result, "reason": "source_changed"}
            try:
                document, manifest, digest = await asyncio.to_thread(check_snapshot, row["document"], row["item_order"])
                # Verify stored bytes and raster geometry, not only metadata.
                # The MVCC result is preliminary; no owner impersonation,
                # source freeze or permission to write.
                from ink_frozen_assets import audit_frozen_assets
                from ink_pilot_asset_fence import public_raster_inventory, require_raster_source
                inventory = await audit_frozen_assets(conn, board, manifest, verify_files=True, validate_rasters=True)
                if inventory:
                    await asyncio.to_thread(require_raster_source, document, public_raster_inventory(inventory))
            except (ValueError, TypeError, KeyError, OverflowError) as error:
                reason = str(error)
                if not re.fullmatch(r"[a-z_]{1,100}", reason):
                    reason = "invalid_legacy_document"
                return {**result, "reason": reason}
            if legacy_busy(board):
                return {**result, "reason":"active_legacy_sockets"}
            evidence = {**result, "source_digest":digest,"object_count": len(manifest.objects),
                        "asset_count": len(manifest.asset_ids)}
            if preparation is None:
                return {**evidence, "status": "candidate", "reason": "preliminary_only"}
            actor, expected_version, expected_digest = preparation
            if digest != expected_digest:
                return {**result, "reason": "source_changed"}
            # This is a document copy, not a backup of external file bytes.
            # Do not advertise a recoverable preparation for attached files
            # until a separate immutable attachment copy is implemented.
            if inventory:
                return {**result, "reason": "attachment_backup_required"}
            from ink_legacy_backfill import encode
            # Same board lock as ordinary saves. Explicit replacement only
            # for a different version/digest; same source is idempotent.
            await conn.execute("""INSERT INTO board_migration_preparations
                (board_id,source_version,source_digest,source_document,source_order,prepared_by)
                VALUES($1,$2,$3,$4::jsonb,$5,$6)
                ON CONFLICT(board_id) DO UPDATE SET source_version=EXCLUDED.source_version,
                    source_digest=EXCLUDED.source_digest,source_document=EXCLUDED.source_document,
                    source_order=EXCLUDED.source_order,prepared_by=EXCLUDED.prepared_by,prepared_at=now()
                WHERE (board_migration_preparations.source_version,board_migration_preparations.source_digest)
                    IS DISTINCT FROM (EXCLUDED.source_version,EXCLUDED.source_digest)""",
                board, expected_version, digest, encode(document), row["item_order"], actor)
            saved = await conn.fetchrow("""SELECT source_version,source_digest,prepared_at
                FROM board_migration_preparations WHERE board_id=$1""", board)
            if saved["source_version"] != expected_version or saved["source_digest"] != digest:
                raise RuntimeError("migration_preparation_mismatch")
            return {**evidence, "status":"prepared", "reason":"document_prepared_only",
                    "prepared_at":saved["prepared_at"].isoformat()}
