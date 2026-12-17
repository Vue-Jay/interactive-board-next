"""Bounded catalogue preflight and version-bound document preparation. Never grants a writer lease."""
import asyncio
import hashlib
import json
import re
from uuid import UUID
from fastapi import HTTPException

# One board at a time per API process; bounded asset and raster audit.
_preflight_lock = asyncio.Lock()


class NestedInkError(ValueError):
    """Report only aggregate counts, never sticker contents or identifiers."""
    def __init__(self, manifest):
        super().__init__("migration_nested_ink")
        counts = [o.nested_points for o in manifest.objects if o.has_nested_ink]
        self.count = len(counts)
        self.points = sum(counts)


def require_ordinary_editor_source(document, manifest):
    """Match the imported BoardApp's supported object contract.
    Raster count is not a resource bound; verify actual bytes/pixels separately.
    """
    from ink_object_pose_index import initial_object_poses
    if any(o.kind not in ("pen", "marker", "text", "shape", "image") for o in manifest.objects):
        raise ValueError("ordinary_editor_subset")
    if any(o.hidden for o in manifest.objects):
        raise ValueError("migration_hidden_objects")
    if any(o.group_id for o in manifest.objects):
        raise ValueError("migration_grouped_objects")
    if any(o.has_nested_ink for o in manifest.objects):
        raise NestedInkError(manifest)
    poses = initial_object_poses(document, manifest.reserved_ids, include_images=True)
    if set(poses) != set(manifest.reserved_ids):
        raise ValueError("migration_object_geometry")
    return poses


def check_snapshot(document, item_order, *, with_mode=False):
    data = _check_source(document,item_order,with_mode)
    return data[:4] if with_mode else data[:3]


def _check_source(document, item_order, with_mode):
    from ink_legacy_backfill import legacy_checkpoint
    manifest, replay, digest = legacy_checkpoint(document, normalized_order=item_order)
    if isinstance(document, str):
        document = json.loads(document)
    editable = _check_editor(document,manifest,replay.point_count,with_mode)
    return document, manifest, digest, editable, replay.point_count


def _check_editor(document, manifest, point_count, with_mode):
    from ink_pilot_static_policy import require_pilot_static_legacy
    from ink_pilot_budget import frozen_pilot_reserves, pilot_live_limits, pilot_encoded_upper_bound
    from ink_mixed_manifest import MAX_DOCUMENT_BYTES
    from ink_object_motion_replay import motion_coordinate_reserve
    reserved_objects, reserved_points, reserved_bytes = frozen_pilot_reserves(document, manifest)
    from ink_editable_import import editable_candidate
    if with_mode:
        if any(o.hidden for o in manifest.objects):
            raise ValueError("migration_hidden_objects")
        if any(o.group_id for o in manifest.objects):
            raise ValueError("migration_grouped_objects")
        if any(o.kind == "pdf" for o in manifest.objects):
            raise ValueError("migration_pdf_source")
    # Surface the original error for interactive objects. A static fallback
    # cannot display them and would hide the real cause of a failed import.
    needs_editable = with_mode and any(
        o.kind not in ("pen", "marker", "text", "shape", "image") for o in manifest.objects)
    try:
        editable = editable_candidate(document, manifest, reserved_bytes, point_count, explain=needs_editable)
    except ValueError as exc:
        if str(exc) == "migration_sticker_capacity":
            raise NestedInkError(manifest) from exc
        raise
    if editable is None:
        require_pilot_static_legacy(manifest)
        poses = require_ordinary_editor_source(document, manifest)
        reserved_bytes += motion_coordinate_reserve(poses)
    else:
        reserved_bytes = editable[1]
    objects, points = pilot_live_limits(reserved_objects, reserved_points)
    if len(manifest.stream_ink_ids) > objects or point_count > points:
        raise ValueError("pilot_resource_capacity")
    if pilot_encoded_upper_bound(reserved_bytes,len(manifest.stream_ink_ids),point_count)>MAX_DOCUMENT_BYTES:
        raise ValueError("pilot_encoded_capacity")
    if with_mode:
        # The ordinary editor requires a title and a finite camera before
        # rendering any imported item. Check the persisted envelope too.
        view, title, subject = document.get("view"), document.get("title"), document.get("subject")
        if (not isinstance(view, dict) or not isinstance(title, str)
                or len(title.encode("utf-16-le")) > 20000
                or (subject is not None and (not isinstance(subject,str) or len(subject.encode("utf-16-le"))>160))
                or any(type(view.get(k)) not in (int,float) or not -1e9 < view[k] < 1e9 for k in ("x","y","zoom"))
                or not .1 <= view["zoom"] <= 8):
            raise ValueError("migration_document_format")
        if (any(not isinstance(item.get("text"),str) for item in document["items"])
                or any(not isinstance(entry["stroke"].get("text"),str) for entry in document.get("ink",[]))):
            raise ValueError("migration_object_geometry")
    return editable is not None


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
                document, manifest, digest, editable, point_count = await asyncio.to_thread(
                    _check_source, row["document"], row["item_order"], True)
                # Verify stored bytes and raster geometry, not only metadata.
                # The MVCC result is preliminary; no owner impersonation,
                # source freeze or permission to write.
                from ink_frozen_assets import (audit_frozen_assets, verify_asset_files,
                    MAX_PREPARATION_ASSET_BYTES)
                from ink_pilot_asset_fence import public_raster_inventory
                from ink_editable_import import admin_raster_view
                inventory = await audit_frozen_assets(conn, board, manifest, verify_files=False)
                attachment_bytes = sum(entry["size"] for entry in inventory)
                attachment_digest = None
                captured = {}
                if inventory:
                    if attachment_bytes > MAX_PREPARATION_ASSET_BYTES:
                        raise ValueError("attachment_backup_capacity")
                    view = await asyncio.to_thread(admin_raster_view, document, public_raster_inventory(inventory))
                    if view is not document:
                        # Only raster MIME hints can change. Recompute the
                        # exact editor budget without decoding every pen
                        # stroke or rebuilding the checkpoint a second time.
                        editable = await asyncio.to_thread(_check_editor, view, manifest, point_count, True)
                    attachment_digest = hashlib.sha256(json.dumps(inventory,sort_keys=True,
                        separators=(",",":"),allow_nan=False).encode("utf-8")).hexdigest()
                    from assets import assets_root
                    captured = await asyncio.to_thread(verify_asset_files,assets_root(),board,inventory,
                        validate_rasters=True,expanded_raster_source=True,capture_bytes=preparation is not None)
                    if preparation is not None and set(captured)!={entry["id"] for entry in inventory}:
                        raise RuntimeError("migration_attachment_capture_mismatch")
            except NestedInkError as error:
                return {**result, "reason": str(error), "sticker_count": error.count,
                        "sticker_points": error.points}
            except (ValueError, TypeError, KeyError, OverflowError) as error:
                reason = str(error)
                if not re.fullmatch(r"[a-z_]{1,100}", reason):
                    reason = "invalid_legacy_document"
                return {**result, "reason": reason}
            if legacy_busy(board):
                return {**result, "reason":"active_legacy_sockets"}
            evidence = {**result, "editable_objects":editable, "source_digest":digest,"object_count": len(manifest.objects),
                        "asset_count": len(manifest.asset_ids)}
            if inventory:
                evidence.update(attachment_digest=attachment_digest,attachment_bytes=attachment_bytes)
            if preparation is None:
                return {**evidence, "status": "candidate", "reason": "preliminary_only"}
            actor, expected_version, expected_digest, expected_attachment_digest = preparation
            if digest != expected_digest or attachment_digest != expected_attachment_digest:
                return {**result, "reason": "source_changed"}
            # A different inventory under the same saved document version
            # cannot silently replace a previously prepared source.
            existing = await conn.fetchrow("""SELECT source_version,source_digest,attachment_digest
                FROM board_migration_preparations WHERE board_id=$1""",board)
            if existing and existing["source_version"] == expected_version and (
                    existing["source_digest"] != digest or existing["attachment_digest"] != attachment_digest):
                return {**result, "reason": "source_changed"}
            from ink_legacy_backfill import encode
            # Same board lock as ordinary saves. Explicit replacement only
            # for a different version/digest; same source is idempotent.
            changed = await conn.fetchval("""INSERT INTO board_migration_preparations
                (board_id,source_version,source_digest,source_document,source_order,prepared_by,attachment_digest)
                VALUES($1,$2,$3,$4::jsonb,$5,$6,$7)
                ON CONFLICT(board_id) DO UPDATE SET source_version=EXCLUDED.source_version,
                    source_digest=EXCLUDED.source_digest,source_document=EXCLUDED.source_document,
                    source_order=EXCLUDED.source_order,prepared_by=EXCLUDED.prepared_by,
                    attachment_digest=EXCLUDED.attachment_digest,prepared_at=now()
                WHERE (board_migration_preparations.source_version,board_migration_preparations.source_digest)
                    IS DISTINCT FROM (EXCLUDED.source_version,EXCLUDED.source_digest)
                RETURNING prepared_at""",
                board, expected_version, digest, encode(document), row["item_order"], actor,attachment_digest)
            if changed is not None:
                # The previous source remains intact if any part of this
                # transaction fails, including a file insert or constraint.
                await conn.execute("DELETE FROM board_migration_preparation_assets WHERE board_id=$1",board)
                for entry in inventory:
                    await conn.execute("""INSERT INTO board_migration_preparation_assets
                        (board_id,asset_id,content_type,size_bytes,sha256,storage_name,payload)
                        VALUES($1,$2,$3,$4,$5,$6,$7)""",board,entry["id"],entry["mime"],entry["size"],
                        entry["sha256"],UUID(entry["storage"]),captured[entry["id"]])
            saved = await conn.fetchrow("""SELECT source_version,source_digest,attachment_digest,prepared_at
                FROM board_migration_preparations WHERE board_id=$1""", board)
            if (saved["source_version"] != expected_version or saved["source_digest"] != digest
                    or saved["attachment_digest"] != attachment_digest):
                raise RuntimeError("migration_preparation_mismatch")
            # Verify the exact stored inventory even on an idempotent retry.
            # The SQL payload size/hash constraints attest the stored bytes.
            copied = await conn.fetch("""SELECT asset_id,content_type,size_bytes,sha256,storage_name
                FROM board_migration_preparation_assets WHERE board_id=$1 ORDER BY asset_id""",board)
            from ink_frozen_assets import attachment_requirements, checked_asset_inventory
            from ink_pilot_asset_fence import require_exact_inventory
            require_exact_inventory(inventory,checked_asset_inventory(attachment_requirements(manifest),copied))
            return {**evidence, "status":"prepared",
                    "reason":"document_and_assets_prepared" if inventory else "document_prepared_only",
                    "prepared_at":saved["prepared_at"].isoformat()}
