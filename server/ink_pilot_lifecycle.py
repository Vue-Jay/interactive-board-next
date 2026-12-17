"""Owner-only suspension and recovery of an imported disposable pilot.

Both writers remain closed while suspended. Nothing is deleted or rewritten.
The exported recovery projection is not a legacy document or restore API.
"""
import asyncio
from uuid import UUID

MAX_SEQUENCE = (1 << 53) - 1


def validate_lifecycle_request(board, epoch, head=None):
    if (not isinstance(board, UUID) or type(epoch) is not int or not 1 <= epoch < MAX_SEQUENCE
            or (head is not None and (type(head) is not int or not 1 <= head <= MAX_SEQUENCE))):
        raise ValueError("invalid_pilot_lifecycle_fence")


def require_lifecycle_state(stream, flags, expected_epoch, *, suspended):
    mode = "frozen" if suspended else "isolated_test"
    if (stream is None or flags is None or stream["writer_mode"] != mode
            or stream["requires_pilot_epoch"] is not True or stream["mixed_order_auto"] is not True
            or flags["frozen"] is not True or stream.get("rollback_staged",False)):
        raise ValueError("pilot_lifecycle_state")
    if type(flags["epoch"]) is not int or flags["epoch"] != expected_epoch:
        raise PermissionError("pilot_epoch_changed")


async def _lock_stream(conn, board):
    stream = await conn.fetchrow("""SELECT s.writer_mode,s.head,s.membership_head,s.mixed_order_auto,
        s.requires_pilot_epoch,s.guard_count,s.pilot_reserved_objects,s.pilot_reserved_points,s.pilot_reserved_bytes
        FROM ink_vnext_streams s WHERE s.board_id=$1 FOR UPDATE""", board)
    if stream is not None:
        # Separate statement after acquiring the row lock: a concurrent stage
        # can commit while the locking SELECT is waiting.
        stream = dict(stream)
        stream["rollback_staged"] = await conn.fetchval(
            "SELECT EXISTS(SELECT 1 FROM ink_vnext_rollback_stages WHERE board_id=$1)",board)
    return stream


async def _locked_state(conn, board, token):
    from app import board_access, lookup_board_session_on_connection
    stream = await _lock_stream(conn,board)
    initial = await lookup_board_session_on_connection(conn, board, token)
    _, role = await board_access(conn, board, initial["id"], lock=True)
    fresh = await lookup_board_session_on_connection(conn, board, token)
    if initial["id"] != fresh["id"] or not (role == fresh["role"] == fresh["participant_role"] == "owner"):
        raise PermissionError("protocol_owner_required")
    flags = await conn.fetchrow("""SELECT ink_vnext_legacy_frozen AS frozen,
        ink_vnext_pilot_epoch AS epoch,owner_id FROM boards WHERE id=$1 FOR UPDATE""", board)
    return stream, flags


async def suspend_imported_pilot(pool, board, token, *, expected_epoch):
    """Stop admission after the last committed batch, even if order is stale."""
    validate_lifecycle_request(board, expected_epoch)
    async with pool.acquire() as conn, conn.transaction():
        stream, flags = await _locked_state(conn, board, token)
        require_lifecycle_state(stream, flags, expected_epoch, suspended=False)
        await conn.execute("UPDATE ink_vnext_streams SET writer_mode='frozen' WHERE board_id=$1", board)
        await conn.execute("UPDATE boards SET ink_vnext_pilot_epoch=$2 WHERE id=$1", board, expected_epoch+1)
        return {"epoch":expected_epoch+1,"head":stream["head"]}


async def _audited_recovery(conn, board, stream, epoch, *, allow_pdf=False):
    from ink_pilot_source_grant import read_checked_source_config
    from ink_journal import audit_index_on_connection
    from ink_membership_fence import order_is_current
    from ink_order_slots import decode, live_order
    from ink_mixed_order import make_order_frame

    source = await conn.fetchrow("""SELECT d.version,d.item_order,lektrus_board_document(d) AS document,
        i.source_version,i.source_digest,i.object_order,i.retained_ink_ids,i.asset_inventory,s.requires_pilot_epoch
        FROM ink_vnext_imports i JOIN board_documents d ON d.board_id=i.board_id
        JOIN ink_vnext_streams s ON s.board_id=i.board_id WHERE i.board_id=$1 FOR UPDATE OF d""", board)
    if source is None:
        raise ValueError("pilot_import_required")
    from admin_migration_admission import persistent_import_on_connection
    editable=await persistent_import_on_connection(conn,board,editable=True)
    admin_import=editable or (bool(decode(source["asset_inventory"])) and await persistent_import_on_connection(conn,board))
    config = await read_checked_source_config(conn,board,dict(source,editable_objects=editable,admin_import=admin_import),epoch,
                                               verify_files=True,allow_pdf=allow_pdf)
    room = await audit_index_on_connection(conn,board)
    row = await conn.fetchrow("""SELECT revision,ink_head,membership_head,legacy_version,object_order,order_slots
        FROM ink_vnext_mixed_orders WHERE board_id=$1""", board)
    if not order_is_current(row,head=stream["head"],membership_head=stream["membership_head"],legacy_version=config["version"]):
        raise ValueError("mixed_order_stale")
    slots = decode(row["order_slots"])
    order = decode(row["object_order"])
    if live_order(slots) != order or {key for key,visible in slots if not visible} != set(room._archive):
        raise ValueError("mixed_order_slots_corrupt")
    guards = await conn.fetch("SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1 ORDER BY object_id", board)
    legacy = [g["object_id"] for g in guards if g["guard_type"]=="nonink"]
    original = {item["id"] for item in config["document"]["items"]}
    original.update(e["stroke"]["id"] for e in config["document"].get("ink",[]))
    native = bool(room.object_poses and any(p.body for p in room.object_poses.values()))
    if editable:
        from ink_editable_import import project_editable_bodies
        from ink_mixed_manifest import mixed_manifest
        from ink_pilot_asset_fence import audit_native_attachment_source
        if room.object_poses is None:
            raise ValueError("object_pose_checkpoint_required")
        manifest=await asyncio.to_thread(mixed_manifest,config["document"])
        from ink_editable_import import admin_raster_view
        view=await asyncio.to_thread(admin_raster_view,config["document"],config["rasterAssets"])
        bodies=await asyncio.to_thread(project_editable_bodies,view,manifest,room.object_poses,room._strokes)
        original.update(bodies)
        document=dict(config["document"],items=list(bodies.values()),ink=[])
        assets=await audit_native_attachment_source(conn,board,document,await asyncio.to_thread(mixed_manifest,document))
    elif native:
        from ink_native_objects import projected_bodies
        from ink_mixed_manifest import mixed_manifest
        from ink_pilot_asset_fence import audit_native_attachment_source
        if original or not await conn.fetchval("SELECT ink_vnext_native FROM boards WHERE id=$1", board):
            raise ValueError("native_source_required")
        bodies=await asyncio.to_thread(projected_bodies,room.object_poses)
        original.update(bodies)
        document=dict(config["document"],items=list(bodies.values()))
        manifest=await asyncio.to_thread(mixed_manifest,document)
        assets=await audit_native_attachment_source(conn,board,document,manifest)
    if set(legacy) != original-set(config["importedInkIds"]):
        raise ValueError("mixed_order_guard_mismatch")
    frame = make_order_frame(order,room._strokes,legacy,head=room.sequence,
                             version=config["version"],revision=row["revision"])
    bundle={"source":config,"head":room.sequence,"order":frame,"slots":slots,
            "guards":[dict(g) for g in guards],"snapshot":await asyncio.to_thread(room.snapshot)}
    if admin_import and config.get("rasterAssets"):
        bundle["adminRasters"]=True
    if room.object_poses is not None:
        from ink_object_motion_replay import encode_poses,project_pose_bodies
        if native or editable:
            bundle["nativeAssets"]=assets
        else:
            await asyncio.to_thread(project_pose_bodies,config["document"],room.object_poses)
        bundle["objectPoses"]=await asyncio.to_thread(encode_poses,room.object_poses)
    # Metadata is a separate overlay; the frozen source digest stays unchanged.
    metadata=await conn.fetchval("SELECT value FROM ink_vnext_board_metadata WHERE board_id=$1",board)
    if metadata is not None:bundle["boardMetadata"]=decode(metadata)
    return bundle


async def read_suspended_recovery(pool, board, token, *, expected_epoch, expected_head, allow_pdf=False):
    """Exact owner-only recovery projection; keep receipts and journal in DB."""
    validate_lifecycle_request(board,expected_epoch,expected_head)
    if expected_head is None:
        raise ValueError("invalid_pilot_lifecycle_fence")
    async with pool.acquire() as conn, conn.transaction():
        stream, flags = await _locked_state(conn,board,token)
        require_lifecycle_state(stream,flags,expected_epoch,suspended=True)
        if stream["head"] != expected_head:
            raise ValueError("pilot_head_changed")
        return await _audited_recovery(conn,board,stream,expected_epoch,allow_pdf=allow_pdf)


async def resume_imported_pilot(pool, board, token, *, expected_epoch, expected_head, allow_pdf=False, object_motion=False):
    """Audit the preserved state before granting a fresh epoch. Never unfreeze legacy."""
    if type(object_motion) is not bool:
        raise ValueError("invalid_object_motion_capability")
    validate_lifecycle_request(board,expected_epoch,expected_head)
    if expected_head is None:
        raise ValueError("invalid_pilot_lifecycle_fence")
    async with pool.acquire() as conn, conn.transaction():
        stream, flags = await _locked_state(conn,board,token)
        require_lifecycle_state(stream,flags,expected_epoch,suspended=True)
        if stream["head"] != expected_head:
            raise ValueError("pilot_head_changed")
        bundle=await _audited_recovery(conn,board,stream,expected_epoch,allow_pdf=allow_pdf)
        from ink_mixed_manifest import mixed_manifest,MAX_DOCUMENT_BYTES
        from ink_pilot_budget import frozen_pilot_reserves,pilot_live_limits,pilot_encoded_upper_bound
        def verify_reserve():
            document=bundle["source"]["document"]
            manifest=mixed_manifest(document)
            expected=frozen_pilot_reserves(document,manifest)
            if "objectPoses" in bundle:
                from ink_object_pose_index import initial_object_poses
                from ink_object_motion_replay import motion_coordinate_reserve, decode_poses
                poses=decode_poses(bundle["objectPoses"],bundle["head"])
                if poses is None:
                    raise ValueError("object_pose_checkpoint_required")
                if not bundle["source"].get("editableImport"):
                    expected=(*expected[:2],expected[2]+motion_coordinate_reserve(
                        initial_object_poses(document,manifest.reserved_ids,include_images=poses.scope_version==2)))
                if "nativeAssets" in bundle:
                    from ink_native_objects import reserve_bytes, nested_point_count
                    # Nested strokes live on the current sticky bodies, not on
                    # both the frozen baseline and its editable projection.
                    nested = sum(map(nested_point_count,poses.values()))
                    expected=(len(poses),nested,expected[2]+sum(map(reserve_bytes,poses.values())))
                if not object_motion and any(p.body or p.generation>1 for p in poses.values()):
                    raise ValueError("object_motion_delivery_not_enabled")
            elif object_motion:
                raise ValueError("object_pose_checkpoint_required")
            stored=(stream["pilot_reserved_objects"],stream["pilot_reserved_points"],stream["pilot_reserved_bytes"])
            # Missing/changed reservations cannot open a writer. Read-only
            # export remains available even for a pre-reservation pilot.
            if expected!=stored:
                raise ValueError("pilot_resource_reserve_mismatch")
            objects,points=pilot_live_limits(*stored[:2])
            live=bundle["snapshot"]["strokes"]
            live_points=sum(len(s["points"]) for s in live)
            if len(live)>objects or live_points>points:
                raise ValueError("pilot_resource_capacity")
            if pilot_encoded_upper_bound(stored[2],len(live),live_points)>MAX_DOCUMENT_BYTES:
                raise ValueError("pilot_encoded_capacity")
        await asyncio.to_thread(verify_reserve)
        await conn.execute("UPDATE ink_vnext_streams SET writer_mode='isolated_test' WHERE board_id=$1",board)
        await conn.execute("UPDATE boards SET ink_vnext_pilot_epoch=$2 WHERE id=$1",board,expected_epoch+1)
        return {"epoch":expected_epoch+1,"head":expected_head}
