"""Private ordinary-object checkpoint/replay sharing the ink watermark."""
from dataclasses import asdict, replace
from ink_object_motion import seed_object_pose, project_object_motion, prepare_object_translations
from ink_operations import MAX_LIVE_STROKES, _integer


def encode_poses(poses):
    if poses is None:
        return None
    rows = [asdict(poses[key]) for key in sorted(poses)]
    for row in rows:
        if row["body"] is None:
            del row["body"]
    version = 2 if any("body" in row for row in rows) else getattr(poses, "scope_version", 1)
    if version == 2:
        return {"version": 2, "poses": rows}
    if version != 1 or any(row["kind"] in ("image", "pdf") for row in rows):
        raise ValueError("invalid_object_pose_checkpoint")
    return rows


def decode_poses(raw, sequence):
    if raw is None:
        return None
    from ink_object_pose_index import PoseInventory
    version = 1
    if isinstance(raw, dict):
        if set(raw) != {"version", "poses"} or type(raw["version"]) is not int or raw["version"] != 2:
            raise ValueError("invalid_object_pose_checkpoint")
        version, raw = 2, raw["poses"]
    if not isinstance(raw, list) or len(raw)>MAX_LIVE_STROKES or sequence<1:
        raise ValueError("invalid_object_pose_checkpoint")
    result=PoseInventory(scope_version=version)
    fields={"object_id","kind","author","locked","generation","x","y","width","height","rotation"}
    for row in raw:
        body = None
        if version == 2 and isinstance(row,dict) and "body" in row:
            import json
            if not isinstance(row["body"], str):
                raise ValueError("invalid_native_checkpoint")
            body = json.loads(row["body"])
            row = {k:v for k,v in row.items() if k != "body"}
            if not isinstance(body,dict):
                raise ValueError("invalid_native_checkpoint")
        if not isinstance(row,dict) or set(row)!=fields or (version == 1 and row["kind"] in ("image", "pdf")):
            raise ValueError("invalid_object_pose_checkpoint")
        pose=seed_object_pose({"id":row["object_id"],"kind":row["kind"],
            "createdBy":row["author"],"locked":row["locked"],"x":row["x"],
            "y":row["y"],"width":row["width"],"height":row["height"],"rotation":row["rotation"]}, checkpoint=True, native=body is not None)
        if (pose.object_id in result or not _integer(row["generation"],1,sequence)
                or pose.locked and body is None and row["generation"]!=1):
            raise ValueError("invalid_object_pose_checkpoint")
        pose=replace(pose,generation=row["generation"])
        if body is not None:
            from ink_native_objects import native_pose
            native=native_pose(pose.object_id,pose.x,pose.y,body,pose.generation,legacy_author=pose.author is None)
            if replace(native,body=None)!=pose:
                raise ValueError("invalid_native_checkpoint")
            pose=native
        result[pose.object_id]=pose
    return result


def replay_translation(poses, frame):
    if poses is None:
        raise ValueError("object_pose_checkpoint_required")
    # Replay of a confirmed operation checks geometry/generation, not the
    # participant's current role. Fresh permissions were checked at commit.
    poses.update(prepare_object_translations(poses,[frame],role="owner",participant="owner"))


def motion_coordinate_reserve(poses):
    # Each finite binary64 JSON coordinate needs at most 24 ASCII bytes.
    return 48*sum(not pose.locked for pose in poses.values())


def project_pose_bodies(original, poses):
    """Match the complete audited initial inventory; change only x/y."""
    from ink_object_pose_index import initial_object_poses
    from ink_mixed_manifest import mixed_manifest
    version = getattr(poses, "scope_version", 1)
    if version not in (1, 2):
        raise ValueError("invalid_object_pose_checkpoint")
    initial=initial_object_poses(original,mixed_manifest(original).reserved_ids,include_images=version==2)
    if set(initial)!=set(poses):
        raise ValueError("object_pose_source_mismatch")
    bodies={item["id"]:item for item in original["items"]}
    result={}
    for key,pose in poses.items():
        old=initial[key]
        if old.locked and pose!=old:
            raise ValueError("object_pose_source_mismatch")
        changed=project_object_motion(bodies[key],pose)
        result[key]=bodies[key] if pose.generation==1 else changed
    return result
