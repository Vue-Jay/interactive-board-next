"""Atomic native baseline for newly created boards on an isolated vNext stand.

Never call on an existing board. The embedding create transaction owns the
unpublished new row and rolls back catalogue, source and stream together.
Reuse the existing journal, source admission and rollback formats.
"""
from ink_legacy_backfill import encode, legacy_checkpoint
from ink_object_pose_index import initial_object_poses, seed_initial_pose_index
from ink_object_motion_replay import encode_poses
from ink_pilot_budget import frozen_pilot_reserves, pilot_encoded_upper_bound
from ink_mixed_manifest import MAX_DOCUMENT_BYTES
from ink_journal import audit_index_on_connection
from ink_writer_admission import read_admission_on_connection


async def initialize_native_board(conn, board, actor, title, *, snapshot=None):
    if not conn.is_in_transaction():
        raise ValueError("native_creation_transaction_required")
    row = await conn.fetchrow("""SELECT owner_id,ink_vnext_native,ink_vnext_legacy_frozen,
        ink_vnext_pilot_epoch FROM boards WHERE id=$1 FOR UPDATE""", board)
    if row is None or row["owner_id"] != actor or row["ink_vnext_native"] or row["ink_vnext_legacy_frozen"] or row["ink_vnext_pilot_epoch"] != 0:
        raise ValueError("native_creation_not_pristine")
    # INSERT, not upsert: any previous document or stream rejects the entire
    # create transaction. No existing board is initialized by an entry GET.
    await conn.execute("""INSERT INTO board_documents(board_id,document,version,updated_by)
        VALUES($1,$2::jsonb,1,$3)""",board,encode({"version":1,"title":title,"view":{"x":0,"y":0,"zoom":1},"items":[]}),actor)
    source = await conn.fetchrow("""SELECT lektrus_board_document(d) AS document,item_order
        FROM board_documents d WHERE board_id=$1""",board)
    import json
    document = json.loads(source["document"]) if isinstance(source["document"],str) else source["document"]
    manifest,replay,digest = legacy_checkpoint(document,normalized_order=source["item_order"])
    if manifest.objects or replay.point_count:
        raise ValueError("native_creation_not_empty")
    objects,points,bytes_ = frozen_pilot_reserves(document,manifest)
    poses=initial_object_poses(document,manifest.reserved_ids)
    order=[]
    if snapshot is not None:
        from ink_native_objects import reserve_bytes, nested_point_count
        from ink_pilot_budget import pilot_live_limits
        poses, order = snapshot.poses, snapshot.order
        objects, points = len(poses), sum(map(nested_point_count, poses.values()))
        bytes_ += sum(map(reserve_bytes, poses.values()))
        max_strokes, max_points = pilot_live_limits(objects, points)
        if len(snapshot.strokes)>max_strokes or snapshot.point_count>max_points:
            raise ValueError("native_creation_capacity")
    count = snapshot.point_count if snapshot else 0
    size = len(snapshot.strokes) if snapshot else 0
    if pilot_encoded_upper_bound(bytes_,size,count)>MAX_DOCUMENT_BYTES:
        raise ValueError("native_creation_capacity")
    await conn.execute("""INSERT INTO ink_vnext_streams(board_id,head,membership_head,checkpoint_sequence,checkpoint,
        writer_mode,requires_pilot_epoch,mixed_order_auto,pilot_reserved_objects,pilot_reserved_points,pilot_reserved_bytes)
        VALUES($1,1,1,1,$2::jsonb,'isolated_test',TRUE,TRUE,$3,$4,$5)""",
        board,snapshot.checkpoint if snapshot else encode(replay.snapshot()),objects,points,bytes_)
    await conn.execute("""INSERT INTO ink_vnext_imports(board_id,source_version,source_digest,object_order,retained_ink_ids,asset_inventory)
        VALUES($1,1,$2,'[]'::jsonb,'[]'::jsonb,'[]'::jsonb)""",board,digest)
    if snapshot is not None:
        await snapshot.seed_indexes(conn, board)
    await seed_initial_pose_index(conn,board,poses)
    await conn.execute("UPDATE ink_vnext_streams SET object_pose_checkpoint=$2::jsonb WHERE board_id=$1",board,encode(encode_poses(poses)))
    await conn.execute("""INSERT INTO ink_vnext_mixed_orders(board_id,revision,ink_head,legacy_version,object_order,membership_head,order_slots)
        VALUES($1,1,1,1,$2::jsonb,1,$3::jsonb)""",board,encode(order),encode([[key,True] for key in order]))
    await conn.execute("""UPDATE boards SET ink_vnext_native=TRUE,ink_vnext_legacy_frozen=TRUE,
        ink_vnext_pilot_epoch=1 WHERE id=$1""",board)
    await audit_index_on_connection(conn,board)
    if await read_admission_on_connection(conn,board)!={"state":"pilot","epoch":1,"version":1}:
        raise ValueError("native_creation_admission")
