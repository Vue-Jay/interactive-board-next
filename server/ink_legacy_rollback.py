"""Read-only reverse projection from an audited, suspended imported pilot.

This is a candidate document, not a cutover. Legacy cannot represent the
vNext operation history, generation fences, receipts or unfinished strokes.
Never overwrite the original document or automatically replay old outboxes.
"""
import asyncio
import copy
import hashlib
import math
from ink_pilot_static_policy import require_pilot_static_legacy

# Absolute world-coordinate tolerance in board units, not a relative tolerance.
# Re-encoding local offsets can introduce floating-point cancellation.
ROUNDTRIP_TOLERANCE = 1e-8


def close_points(a, b):
    return len(a) == len(b) and all(
        math.isclose(x,u,rel_tol=0,abs_tol=ROUNDTRIP_TOLERANCE)
        and math.isclose(y,v,rel_tol=0,abs_tol=ROUNDTRIP_TOLERANCE)
        for (x,y),(u,v) in zip(a,b))


def legacy_stroke_body(stroke, prior=None):
    """Bake the committed world transform into an axis-aligned local body."""
    # Legacy does not understand area-cut journal geometry. Fail before
    # creating a candidate that could resurrect erased pixels.
    if stroke.style.masks:
        raise ValueError("rollback_area_mask_unsupported")
    if not stroke.finished:
        raise ValueError("rollback_unfinished_stroke")
    from ink_legacy_author import legacy_ink_author
    from ink_legacy_geometry import legacy_world_points
    from ink_operations import MAX_BOARD_POINTS, MAX_COORDINATE
    points = stroke.all_points()
    author = legacy_ink_author(stroke.author)
    if prior is not None:
        # Keep the entire original body when geometry/style/provenance match.
        original = legacy_world_points(prior,remaining_points=MAX_BOARD_POINTS,max_coordinate=MAX_COORDINATE)
        if (prior["kind"] == stroke.style.kind and prior["color"] == stroke.style.color
                and prior["weight"] == stroke.style.weight and prior.get("createdBy") == author
                and [tuple(p) for p in original] == [tuple(p) for p in points]):
            return copy.deepcopy(prior)
    left,top = min(p[0] for p in points),min(p[1] for p in points)
    right,bottom = max(p[0] for p in points),max(p[1] for p in points)
    pad = stroke.style.weight/2
    x,y = left-pad,top-pad
    body = copy.deepcopy(prior) if prior is not None else {"text":""}
    body.update(id=stroke.stroke_id,kind=stroke.style.kind,x=x,y=y,
        width=right-left+2*pad,height=bottom-top+2*pad,
        color=stroke.style.color,weight=stroke.style.weight,rotation=0,
        points=[{"x":px-x,"y":py-y} for px,py in points])
    if author is None:
        body.pop("createdBy",None)
    else:
        body["createdBy"] = author
    # Never publish a geometrically invalid or silently rounded candidate.
    restored = legacy_world_points(body,remaining_points=MAX_BOARD_POINTS,max_coordinate=MAX_COORDINATE)
    if not close_points(points,restored):
        raise ValueError("rollback_geometry_mismatch")
    return body


def project_legacy_candidate(bundle, *, allow_pdf=False):
    """Consume only a trusted audited recovery bundle; independently roundtrip."""
    from ink_legacy_backfill import encode, legacy_checkpoint
    from ink_mixed_manifest import mixed_manifest
    from ink_mixed_order import make_order_frame
    from ink_operations import InkReplay

    source = bundle["source"]
    original = source["document"]
    if hashlib.sha256(encode(original).encode("utf-8")).hexdigest() != source["sourceDigest"]:
        raise ValueError("rollback_source_mismatch")
    manifest = mixed_manifest(original)
    if list(manifest.stream_ink_ids) != source["importedInkIds"]:
        raise ValueError("rollback_source_mismatch")
    # Only an audited suspended recovery bundle can carry a raster inventory.
    # Preserve the immutable image bodies and references exactly, never convert
    # them into strokes or rewrite physical assets.
    from ink_pilot_asset_fence import require_raster_source
    if type(allow_pdf) is not bool:
        raise ValueError("invalid_pdf_pilot_opt_in")
    if bundle.get("adminRasters") is True:
        from ink_editable_import import admin_raster_view
        original=admin_raster_view(original,source["rasterAssets"])
    editable = source.get("editableImport") is True
    if editable:
        if "nativeAssets" not in bundle:
            raise ValueError("migration_asset_inventory_required")
        require_raster_source(original,source.get("rasterAssets"))
    elif allow_pdf and source.get("pdfEvidence"):
        from ink_pilot_static_policy import require_pdf_preview_static_legacy
        from ink_pilot_pdf_preflight import plan_pdf_source,require_pdf_inventory,require_pdf_evidence
        require_pdf_preview_static_legacy(manifest,reason="rollback_unsupported_source")
        plan=plan_pdf_source(original)
        assets=source["attachmentAssets"]
        require_pdf_inventory(plan,assets)
        require_pdf_evidence(plan,source["pdfEvidence"])
        require_raster_source(original,[e for e in assets if e["mime"]!="application/pdf"],reason="rollback_unsupported_source")
    else:
        require_pilot_static_legacy(manifest,reason="rollback_unsupported_source")
        if manifest.asset_ids or source.get("rasterAssets"):
            require_raster_source(original,source.get("rasterAssets"),reason="rollback_unsupported_source")
    room = InkReplay.from_snapshot(bundle["snapshot"])
    frame = bundle["order"]
    if room.sequence != bundle["head"] or frame["inkSequence"] != room.sequence or frame["legacyVersion"] != source["version"]:
        raise ValueError("rollback_head_mismatch")
    native = "nativeAssets" in bundle
    if editable:
        from ink_editable_import import project_editable_bodies
        from ink_object_motion_replay import decode_poses
        from ink_pilot_asset_fence import require_native_attachment_source
        poses=decode_poses(bundle.get("objectPoses"),room.sequence)
        if poses is None:
            raise ValueError("object_pose_source_mismatch")
        changed=project_editable_bodies(original,manifest,poses,room._strokes)
        # Keep the original stroke bodies (including historical split ink)
        # available to the lossless reverse encoder below.
        inks=[item for item in original["items"] if item["kind"] in ("pen","marker")]
        inks.extend(entry["stroke"] for entry in original.get("ink",[]))
        original=dict(original,items=[*changed.values(),*inks])
        original.pop("ink",None)
        manifest=mixed_manifest(dict(original,items=list(changed.values())))
        require_native_attachment_source(original,bundle["nativeAssets"])
    elif native:
        from ink_native_objects import projected_bodies
        from ink_object_motion_replay import decode_poses
        poses=decode_poses(bundle.get("objectPoses"),room.sequence)
        if not poses or manifest.objects or source["importedInkIds"]:
            raise ValueError("native_source_required")
        original=dict(original,items=list(projected_bodies(poses).values()))
        manifest=mixed_manifest(original)
        from ink_pilot_asset_fence import require_native_attachment_source
        require_native_attachment_source(original,bundle["nativeAssets"])
    if any(g["guard_type"] != "nonink" for g in bundle["guards"]):
        raise ValueError("rollback_unsupported_guard")
    if (len(bundle["guards"]) != len(manifest.reserved_ids)
            or {g["object_id"] for g in bundle["guards"]} != set(manifest.reserved_ids)):
        raise ValueError("rollback_guard_mismatch")
    expected = make_order_frame([e["id"] for e in frame["entries"]],room._strokes,
        manifest.reserved_ids,head=room.sequence,version=source["version"],revision=frame["revision"])
    if frame != expected:
        raise ValueError("rollback_order_mismatch")
    bodies = {item["id"]:item for item in original["items"]}
    bodies.update((e["stroke"]["id"],e["stroke"]) for e in original.get("ink",[]))
    imported = set(source["importedInkIds"])
    if "objectPoses" in bundle and not native:
        from ink_object_motion_replay import decode_poses,project_pose_bodies
        poses=decode_poses(bundle["objectPoses"],room.sequence)
        if poses is None:
            raise ValueError("object_pose_source_mismatch")
        bodies.update(project_pose_bodies(original,poses))
    items = []
    for entry in frame["entries"]:
        key = entry["id"]
        if entry["layer"] == "legacy":
            items.append(copy.deepcopy(bodies[key]))
        else:
            items.append(legacy_stroke_body(room.get(key),bodies[key] if key in imported else None))
    document = copy.deepcopy(original)
    document.pop("ink",None)
    document["items"] = items
    if "boardMetadata" in bundle:
        document.update(bundle["boardMetadata"])
    # Validate size, identities, total points and world geometry using the
    # existing forward importer, not just the reverse encoder's own math.
    check_manifest,check_room,digest = legacy_checkpoint(document)
    if ([o.id for o in check_manifest.objects] != [e["id"] for e in frame["entries"]]
            or set(check_room._strokes) != set(room._strokes) or check_room.point_count != room.point_count):
        raise ValueError("rollback_inventory_mismatch")
    # Reserved bodies must survive the reverse projection exactly, including
    # visibility, group, lock, author and all unrecognized legacy fields.
    reserved = set(manifest.reserved_ids)
    if (set(check_manifest.reserved_ids) != reserved
            or {item["id"]:item for item in document["items"] if item["id"] in reserved}
                != {key:bodies[key] for key in reserved}):
        raise ValueError("rollback_legacy_body_mismatch")
    if check_manifest.asset_ids != manifest.asset_ids:
        # Ordering of duplicate references may change, but identities may not.
        if set(check_manifest.asset_ids)!=set(manifest.asset_ids):
            raise ValueError("rollback_inventory_mismatch")
    for key,stroke in room._strokes.items():
        check = check_room.get(key)
        if (check.author != stroke.author or check.style != stroke.style
                or not close_points(stroke.all_points(),check.all_points())):
            raise ValueError("rollback_geometry_mismatch")
    return {"document":document,"documentDigest":digest,"sourceDigest":source["sourceDigest"],
        "sourceVersion":source["version"],"epoch":source["epoch"],"head":room.sequence,
        "historyPolicy":"retained_in_vnext_not_legacy","archivedStrokeCount":len(room._archive),
        "tombstoneCount":len(room._tombstones),"readyForLegacyActivation":False}


async def read_legacy_rollback_candidate(pool, board, token, *, expected_epoch, expected_head, allow_pdf=False):
    """Owner-only read; returned fence must be rechecked by any future cutover."""
    from ink_pilot_lifecycle import read_suspended_recovery
    bundle = await read_suspended_recovery(pool,board,token,
        expected_epoch=expected_epoch,expected_head=expected_head,allow_pdf=allow_pdf)
    return await asyncio.to_thread(project_legacy_candidate,bundle,allow_pdf=allow_pdf)

