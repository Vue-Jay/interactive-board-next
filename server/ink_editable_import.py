"""Lossless transition from a checked legacy inventory to typed journal objects."""
import json
from ink_native_objects import native_pose, projected_bodies, reserve_bytes
from ink_object_pose_index import PoseInventory
from ink_mixed_manifest import MAX_DOCUMENT_BYTES
from ink_pilot_budget import pilot_encoded_upper_bound


# Defaults used by the ordinary editor for old, unstyled objects.
_COLORS = {"text":"#202124", "frame":"#8b8f9a", "shape":"#6064d4", "sticky":"#fff3a6", "formula":"#20242c"}


def editable_poses(document, manifest):
    """Use exactly the live schema. Never discard unknown fields or invent authors."""
    poses = PoseInventory(scope_version=2)
    reserved = set(manifest.reserved_ids)
    for obj in manifest.objects:
        if obj.hidden or obj.group_id or obj.has_nested_ink or obj.kind == "pdf":
            raise ValueError("migration_unsupported_body")
    for item in document["items"]:
        key = item["id"]
        if key not in reserved:
            continue
        body = {k: v for k, v in item.items() if k not in ("id", "x", "y")}
        if body["kind"] in _COLORS:
            body.setdefault("color", _COLORS[body["kind"]])
        if body["kind"] == "shape":
            body.setdefault("shapeType", "rounded")
        if body["kind"] == "sticky" and body.get("stickerInk") == []:
            del body["stickerInk"]
        poses[key] = native_pose(key, item["x"], item["y"], body, 1, legacy_author=True)
    if poses.keys() != reserved:
        raise ValueError("migration_incomplete_inventory")
    for pose in poses.values():
        if pose.kind == "connector":
            body = json.loads(pose.body)
            for field in ("connectorStartBinding", "connectorEndBinding"):
                if field in body:
                    target = poses.get(body[field]["itemId"])
                    if not target or target.kind not in ("text","shape","image","pdf","formula","sticky","table"):
                        raise ValueError("invalid_native_connector_target")
    return poses


def editable_candidate(document, manifest, frozen_bytes, point_count):
    # Old text/image documents can lack authors or use a wider style schema.
    # Preserve the explicitly labelled motion-only import for those boards.
    try:
        poses = editable_poses(document, manifest)
    except (ValueError, KeyError, TypeError, OverflowError):
        return None
    size = frozen_bytes + sum(reserve_bytes(pose) for pose in poses.values())
    if pilot_encoded_upper_bound(size, len(manifest.stream_ink_ids), point_count) > MAX_DOCUMENT_BYTES:
        return None
    return poses, size


def project_editable_bodies(document, manifest, poses):
    """Revalidate the complete source partition, including hidden redo slots."""
    initial = editable_poses(document, manifest)
    bodies = projected_bodies(poses)
    for key, old in initial.items():
        current = poses.get(key)
        if current is None or (current.generation == 1 and current != old):
            raise ValueError("object_pose_source_mismatch")
        prior, body = json.loads(old.body), bodies[key]
        if any(prior.get(k) != body.get(k) for k in ("kind","createdBy","assetId","mime")):
            raise ValueError("immutable_native_identity")
    for item in document["items"]:
        if (item["kind"] in _COLORS and "color" not in item
                and bodies[item["id"]].get("color") == _COLORS[item["kind"]]):
            del bodies[item["id"]]["color"]
        if (item["kind"] == "shape" and "shapeType" not in item
                and bodies[item["id"]].get("shapeType") == "rounded"):
            del bodies[item["id"]]["shapeType"]
        if item["kind"] == "sticky" and item.get("stickerInk") == []:
            bodies[item["id"]]["stickerInk"] = []
    return bodies


def admin_raster_view(document, inventory):
    """Render a retained Legacy source with the audited file format.

    Only for administrative imports. The source digest and preparation
    always bind the original document. No file conversion, ID substitution
    or inference from a filename. Decoder/hash validation remains mandatory
    at preparation, activation and recovery.
    """
    from ink_pilot_asset_fence import RASTER_MIMES, require_raster_source
    mime_by_id = {entry["id"]:entry["mime"] for entry in inventory}
    hints = {}
    items = None
    for i, item in enumerate(document["items"]):
        if item.get("kind") != "image":
            continue
        key, hint = item.get("assetId"), item.get("mime")
        if (not isinstance(key, str) or not isinstance(hint, str)
                or hint not in RASTER_MIMES or hints.setdefault(key, hint) != hint
                or mime_by_id.get(key) not in RASTER_MIMES):
            raise ValueError("pilot_raster_source_mismatch")
        if hint != mime_by_id[key]:
            if items is None:
                items = document["items"].copy()
            items[i] = dict(item, mime=mime_by_id[key])
    view = document if items is None else dict(document, items=items)
    require_raster_source(view, inventory)
    return view
