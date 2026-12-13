"""Non-mutating, bounded catalogue preflight. Never grants a writer lease."""
import asyncio
import json
import re
from fastapi import HTTPException

# One board at a time per API process; no background migration or disk decoding.
_preflight_lock = asyncio.Lock()


def check_snapshot(document, item_order):
    from ink_legacy_backfill import legacy_checkpoint
    from ink_pilot_static_policy import require_pilot_static_legacy
    from ink_object_pose_index import initial_object_poses
    from ink_pilot_budget import frozen_pilot_reserves, pilot_live_limits
    manifest, replay, _ = legacy_checkpoint(document, normalized_order=item_order)
    require_pilot_static_legacy(manifest)
    if isinstance(document, str):
        document = json.loads(document)
    if (len(manifest.asset_ids) > 2 or sum(o.kind == "image" for o in manifest.objects) > 8
            or any(o.kind not in ("pen", "marker", "text", "shape", "image")
                   or o.hidden or o.group_id or o.has_nested_ink for o in manifest.objects)
            or set(initial_object_poses(document, manifest.reserved_ids, include_images=True)) != set(manifest.reserved_ids)):
        raise ValueError("ordinary_editor_subset")
    reserved_objects, reserved_points, _ = frozen_pilot_reserves(document, manifest)
    objects, points = pilot_live_limits(reserved_objects, reserved_points)
    if len(manifest.stream_ink_ids) > objects or replay.point_count > points:
        raise ValueError("pilot_resource_capacity")
    return document, manifest


async def preliminary_board_check(pool, board):
    result = {"board_id": str(board), "version": None, "status": "blocked"}
    if _preflight_lock.locked():
        raise HTTPException(429, "Уже выполняется проверка другой доски.")
    async with _preflight_lock:
        async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            flags = await conn.fetchrow("""SELECT b.is_pilot,
                to_jsonb(b)->>'ink_vnext_native' AS native,
                to_jsonb(b)->>'ink_vnext_legacy_frozen' AS frozen,
                to_jsonb(b)->>'ink_vnext_pilot_epoch' AS epoch
                FROM boards b WHERE b.id=$1 AND b.deleted_at IS NULL""", board)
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
            row = await conn.fetchrow("""SELECT version,item_order,lektrus_board_document(d) AS document
                FROM board_documents d WHERE board_id=$1""", board)
            if row is None or row["version"] < 1:
                return {**result, "reason": "no_document"}
            result["version"] = row["version"]
            try:
                document, manifest = await asyncio.to_thread(check_snapshot, row["document"], row["item_order"])
                # Only private metadata is inspected here, no file reads or
                # owner impersonation. Full audit is required on a frozen copy.
                from ink_frozen_assets import audit_frozen_assets
                from ink_pilot_asset_fence import public_raster_inventory, require_raster_source
                inventory = await audit_frozen_assets(conn, board, manifest, verify_files=False)
                if inventory:
                    await asyncio.to_thread(require_raster_source, document, public_raster_inventory(inventory))
            except (ValueError, TypeError, KeyError, OverflowError) as error:
                reason = str(error)
                if not re.fullmatch(r"[a-z_]{1,100}", reason):
                    reason = "invalid_legacy_document"
                return {**result, "reason": reason}
            return {**result, "status": "candidate", "reason": "preliminary_only",
                    "object_count": len(manifest.objects), "asset_count": len(manifest.asset_ids)}
