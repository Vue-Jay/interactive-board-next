"""Lossless transition from a checked legacy inventory to typed journal objects."""
import json
from ink_native_objects import native_pose, projected_bodies, reserve_bytes
from ink_object_pose_index import PoseInventory
from ink_mixed_manifest import MAX_DOCUMENT_BYTES
from ink_pilot_budget import pilot_encoded_upper_bound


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
        if body.get("kind") == "text":
            body.setdefault("color", "#202124")
        poses[key] = native_pose(key, item["x"], item["y"], body, 1)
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
        if (item["kind"] == "text" and "color" not in item
                and bodies[item["id"]].get("color") == "#202124"):
            del bodies[item["id"]]["color"]
    return bodies
