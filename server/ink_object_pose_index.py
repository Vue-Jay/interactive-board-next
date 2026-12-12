"""Indexed poses for audited frozen ordinary objects, not a live writer.

Activation seeds generation one; only the shared journal updates poses.
Neither this index nor its readiness flag grants admission. Future motion
must commit its receipt, sequence, replay payload and index delta atomically.
"""
from ink_batch_limits import MAX_BATCH
from ink_object_motion import ObjectPose, seed_object_pose
from ink_operations import _identifier

_FIELDS = "object_id,kind,author,locked,generation,x,y,width,height,rotation"


def initial_object_poses(document, reserved_ids):
    """Select the narrow supported subset from an already audited source.

    Unsupported legacy bodies remain read-only, not silently normalized.
    No ink, attachments, grouped or hidden objects are promoted.
    """
    reserved = set(reserved_ids)
    poses = {}
    for body in document["items"]:
        try:
            pose = seed_object_pose(body)
        except ValueError:
            continue
        if pose.object_id not in reserved or pose.object_id in poses:
            raise ValueError("object_pose_source_mismatch")
        poses[pose.object_id] = pose
    return poses


async def read_object_poses(conn, board, ids):
    """Sparse internal lookup, not an authorization or public read API."""
    if (not isinstance(ids, (list, tuple)) or not 1 <= len(ids) <= MAX_BATCH
            or not all(_identifier(key) for key in ids) or len(set(ids)) != len(ids)):
        raise ValueError("invalid_object_pose_lookup")
    rows = await conn.fetch(f"SELECT {_FIELDS} FROM ink_vnext_object_poses "
                            "WHERE board_id=$1 AND object_id=ANY($2::text[])", board, list(ids))
    return {row["object_id"]: ObjectPose(**dict(row)) for row in rows}


async def audit_initial_pose_index(conn, board, expected):
    """Offline pose audit; caller holds source and stream locks."""
    rows = await conn.fetch(f"SELECT {_FIELDS} FROM ink_vnext_object_poses WHERE board_id=$1", board)
    actual = {row["object_id"]: ObjectPose(**dict(row)) for row in rows}
    if actual != expected:
        raise ValueError("object_pose_index_mismatch")


async def seed_initial_pose_index(conn, board, poses):
    """Caller owns the existing activation transaction and its frozen locks."""
    ready = await conn.fetchval("SELECT object_pose_index_ready FROM ink_vnext_imports WHERE board_id=$1", board)
    if ready is not False or await conn.fetchval(
            "SELECT EXISTS(SELECT 1 FROM ink_vnext_object_poses WHERE board_id=$1)", board):
        raise ValueError("object_pose_index_not_pristine")
    if any(key != pose.object_id or pose.generation != 1 for key, pose in poses.items()):
        raise ValueError("invalid_initial_object_pose")
    if poses:
        await conn.executemany(f"INSERT INTO ink_vnext_object_poses(board_id,{_FIELDS}) "
                               "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
                               [(board, p.object_id, p.kind, p.author, p.locked, p.generation,
                                 p.x, p.y, p.width, p.height, p.rotation) for p in poses.values()])
    await audit_initial_pose_index(conn, board, poses)
    marked = await conn.fetchval("UPDATE ink_vnext_imports SET object_pose_index_ready=TRUE "
                                 "WHERE board_id=$1 AND NOT object_pose_index_ready "
                                 "RETURNING object_pose_index_ready", board)
    if marked is not True:
        raise ValueError("object_pose_index_not_pristine")


async def apply_indexed_translation(conn, board, old, updated):
    """Internal journal-only CAS; caller holds stream lock and transaction."""
    generation=await conn.fetchval("""UPDATE ink_vnext_object_poses
        SET generation=$4,x=$5,y=$6 WHERE board_id=$1 AND object_id=$2
        AND generation=$3 AND NOT locked RETURNING generation""",
        board,old.object_id,old.generation,updated.generation,updated.x,updated.y)
    if generation!=updated.generation:
        raise ValueError("object_pose_index_mismatch")
