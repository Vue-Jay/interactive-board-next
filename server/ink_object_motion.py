"""Preparation for ordinary-object motion in the single vNext journal.

Not a second writer, endpoint or enabled operation. The future transactional
caller must load poses from the authenticated frozen source/index and perform
fresh board, epoch, seat, guard, receipt and sequence checks under the existing
stream lock. Only x/y change; content and source ownership are not wire inputs.
"""
from dataclasses import dataclass, replace
from typing import Mapping

from ink_operations import MAX_COORDINATE, MAX_SEQUENCE, _identifier, _integer, _number
from ink_batch_limits import MAX_BATCH
from ink_role_policy import ink_participant_capabilities

MOTION_KINDS = frozenset(("text", "shape", "image"))


@dataclass(frozen=True, slots=True)
class ObjectPose:
    object_id: str
    kind: str
    author: str | None
    locked: bool
    generation: int
    x: float
    y: float
    width: float
    height: float
    rotation: float
    body: str | None = None


@dataclass(frozen=True, slots=True)
class ObjectTranslation:
    op_id: str
    object_id: str
    generation: int
    x: float
    y: float


def _position(x, y, width, height):
    # Bound the enclosing box conservatively even when the object is rotated.
    # This first subset deliberately excludes objects near the coordinate limit
    # rather than normalizing/clamping a user's original content.
    if not all(_number(v, -MAX_COORDINATE, MAX_COORDINATE) for v in (x, y)):
        return False
    if not all(_number(v, 0, MAX_COORDINATE) and v > 0 for v in (width, height)):
        return False
    cx, cy = x + width / 2, y + height / 2
    radius = (width + height) / 2
    return abs(cx) + radius <= MAX_COORDINATE and abs(cy) + radius <= MAX_COORDINATE


def seed_object_pose(body, *, checkpoint=False, native=False):
    """Call on a trusted source body, after source/manifest verification.

    Reject groups, hidden objects and embedded ink. Raster images require an
    independently audited attachment reference; checkpoint rows carry only
    pose fields, not source metadata. Keep locked poses so an
    admission attempt against an existing protected target fails explicitly.
    """
    if not isinstance(body, dict) or not _identifier(body.get("id")):
        raise ValueError("invalid_object_motion_identity")
    kind = body.get("kind")
    if (not isinstance(kind, str) or (kind not in MOTION_KINDS and not (kind in ("pdf","formula","sticky","table","frame","connector","cover","checklist","quiz","flashcard","graph","fraction","instrument","comment","linkmedia") and native))
            or body.get("hidden", False) is not False
            or body.get("groupId") not in (None, "")
            or body.get("stickerInk") is not None
            or (kind not in ("image", "pdf") and body.get("assetId") is not None)):
        raise ValueError("unsupported_object_motion_target")
    if kind == "image" and not checkpoint:
        import re
        key = body.get("assetId")
        if (not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,160}", key)
                or body.get("mime") not in ("image/png", "image/jpeg", "image/webp")
                or not isinstance(body.get("name"), str) or not isinstance(body.get("text"), str)
                or body.get("points") is not None):
            raise ValueError("unsupported_object_motion_target")
        from ink_pilot_raster_policy import validate_raster_geometry
        validate_raster_geometry({"items": [body]})
    if kind == "pdf" and not checkpoint:
        from ink_pilot_pdf_preflight import plan_pdf_source
        plan_pdf_source({"items": [body]})
    author, locked = body.get("createdBy"), body.get("locked", False)
    if (author is not None and (not isinstance(author, str) or not 1 <= len(author) <= 128)
            or type(locked) is not bool):
        raise ValueError("invalid_object_motion_metadata")
    x, y, width, height = (body.get(k) for k in ("x", "y", "width", "height"))
    rotation = body.get("rotation", 0)
    if not _position(x, y, width, height) or not _number(rotation, -36000, 36000):
        raise ValueError("invalid_object_motion_geometry")
    return ObjectPose(body["id"], kind, author, locked, 1, x, y, width, height, rotation)


def parse_object_translation(frame):
    if (not isinstance(frame, dict)
            or set(frame) != {"type", "op_id", "object_id", "generation", "x", "y"}
            or frame["type"] != "object_translate"):
        raise ValueError("invalid_object_motion_fields")
    if not _identifier(frame["op_id"]) or not _identifier(frame["object_id"]):
        raise ValueError("invalid_object_motion_identity")
    if not _integer(frame["generation"], 1, MAX_SEQUENCE - 1):
        raise ValueError("invalid_object_motion_generation")
    if not all(_number(frame[k], -MAX_COORDINATE, MAX_COORDINATE) for k in ("x", "y")):
        raise ValueError("invalid_object_motion_geometry")
    return ObjectTranslation(frame["op_id"], frame["object_id"], frame["generation"], frame["x"], frame["y"])


def prepare_object_translations(poses: Mapping[str, ObjectPose], frames, *, role, participant):
    """Validate an entire bounded batch before returning a sparse overlay.

    This is not receipt handling or authority: an already committed duplicate
    must be handled by the journal before this function. One target per batch
    permits atomic group motion without order-dependent repeated updates.
    Both authors and foreign unlocked objects can move; locks fail closed for
    every writer until explicit unlock. Do not copy or scan unrelated objects.
    """
    _, can_write, _ = ink_participant_capabilities(role, participant)
    if not can_write:
        raise PermissionError("read_only")
    if not isinstance(frames, list) or not 1 <= len(frames) <= MAX_BATCH:
        raise ValueError("invalid_object_motion_batch")
    updates, seen = {}, set()
    for frame in frames:
        op = parse_object_translation(frame)
        if op.op_id in seen or op.object_id in updates:
            raise ValueError("duplicate_object_motion_target")
        seen.add(op.op_id)
        old = poses.get(op.object_id)
        if old is None or old.object_id != op.object_id or (old.kind not in MOTION_KINDS and not (old.kind in ("pdf","formula","sticky","table","frame","connector","cover","checklist","quiz","flashcard","graph","fraction","instrument","comment","linkmedia") and old.body)):
            raise ValueError("unsupported_object_motion_target")
        if old.body:
            import json
            body = json.loads(old.body)
            if body.get("hidden"):
                raise ValueError("hidden_object")
            if old.kind=="sticky" and body.get("stickerInk"):
                from ink_sticker_geometry import sticker_point_count
                sticker_point_count(dict(body,x=op.x,y=op.y))
            if old.kind=="connector" and (body.get("connectorStartBinding") or body.get("connectorEndBinding")):
                raise ValueError("bound_connector_requires_endpoint_edit")
        if old.locked:
            raise PermissionError("protected_object")
        if old.generation != op.generation:
            raise ValueError("stale_object_motion_generation")
        if not _position(op.x, op.y, old.width, old.height):
            raise ValueError("invalid_object_motion_geometry")
        if (op.x, op.y) == (old.x, old.y):
            raise ValueError("empty_object_motion")
        updates[op.object_id] = replace(old, generation=old.generation + 1, x=op.x, y=op.y)
    return updates


def project_object_motion(body, pose: ObjectPose):
    """Reverse/project against the same audited source, keeping all other fields.

    Source digest/epoch and source ownership are external fences. Never call
    with a body supplied by a motion frame or use this as a generic patch API.
    """
    original = seed_object_pose(body)
    if (replace(pose, generation=1, x=original.x, y=original.y) != original
            or not _integer(pose.generation, 1, MAX_SEQUENCE)
            or not _position(pose.x, pose.y, pose.width, pose.height)
            or (pose.generation == 1 and (pose.x, pose.y) != (original.x, original.y))):
        raise ValueError("object_motion_source_mismatch")
    return {**body, "x": pose.x, "y": pose.y}
