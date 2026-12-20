"""Recover a server-confirmed native scene into a new private board.

One repeatable-read view covers the journal, order anchors and asset metadata.
No source writers, permissions, receipts, pending requests or undo stacks move.
"""
import asyncio
import hashlib
from dataclasses import dataclass, replace
from uuid import UUID, uuid4

from fastapi import HTTPException

from assets import assets_root, file_path
from ink_board_metadata import read_metadata, save_metadata
from ink_journal import MAX_TAIL, replay_prefix
from ink_legacy_backfill import encode
from ink_membership_fence import order_is_current
from ink_native_creation import initialize_native_board
from ink_operations import MAX_PACKET_POINTS
from ink_order_slots import decode, live_order
from ink_writer_admission import read_admission_on_connection


@dataclass
class NativeSnapshot:
    poses: dict
    order: list
    strokes: list
    checkpoint: str
    point_count: int
    assets: set
    locked_ink: list

    async def seed_indexes(self, conn, board):
        if self.poses:
            await conn.execute("""INSERT INTO ink_vnext_object_guards(board_id,object_id,guard_type)
                SELECT $1,id,'nonink' FROM unnest($2::text[]) AS ids(id)""", board, list(self.poses))
        if self.locked_ink:
            await conn.execute("""INSERT INTO ink_vnext_object_guards(board_id,object_id,guard_type)
                SELECT $1,id,'locked_ink' FROM unnest($2::text[]) AS ids(id)""", board, self.locked_ink)
        if self.strokes:
            await conn.executemany("""INSERT INTO ink_vnext_strokes
                (board_id,stroke_id,generation,author,point_count,finished)
                VALUES($1,$2,1,$3,$4,true)""", [
                (board, s["id"], UUID(s["author"]), len(s["points"])) for s in self.strokes])
            await conn.executemany("""INSERT INTO ink_vnext_geometry
                (board_id,stroke_id,style,raw_bounds,translation,rotation)
                VALUES($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6)""", [
                (board, s["id"], encode({k:s[k] for k in ("kind","color","weight")}),
                 encode(s["bounds"]), encode(s["translation"]), s["rotation"]) for s in self.strokes])
            await conn.executemany("""INSERT INTO ink_vnext_chunks(board_id,stroke_id,start_offset,points)
                VALUES($1,$2,$3,$4::jsonb)""", (
                (board, s["id"], start, encode(s["points"][start:start+MAX_PACKET_POINTS]))
                for s in self.strokes for start in range(0,len(s["points"]),MAX_PACKET_POINTS)))
        await conn.execute("""UPDATE ink_vnext_streams SET guard_count=$2,guard_revision=$2::integer,
            point_count=$3,stroke_count=$4 WHERE board_id=$1""",
            board, len(self.poses) + len(self.locked_ink), self.point_count, len(self.strokes))


def build_snapshot(stream, rows, sequence, ordering, locks):
    room = replay_prefix(stream["checkpoint"], stream["checkpoint_sequence"],
                         stream["object_pose_checkpoint"], rows, sequence)
    if room.object_poses is None or any(not p.body for p in room.object_poses.values()):
        raise ValueError("native_snapshot_body")
    if any(not s.finished for s in room._strokes.values()):
        raise HTTPException(409, "В этой версии есть незавершённый штрих. Выберите другую версию.")
    slots = decode(ordering["order_slots"])
    if live_order(slots) != decode(ordering["object_order"]):
        raise ValueError("native_snapshot_order")
    # Automatic positions preserve the relative order of surviving identities.
    # An erased stroke keeps its old slot. Split or discarded anchors can
    # disappear permanently. Never guess a missing object's layer.
    identities = set(room.object_poses) | set(room._strokes)
    order = [key for key, _ in slots if key in identities]
    if sequence == stream["head"] and (order != decode(ordering["object_order"])
            or room.point_count != stream["point_count"] or len(room._strokes) != stream["stroke_count"]):
        raise ValueError("snapshot_index_mismatch")
    if len(order) != len(identities):
        raise HTTPException(409, "Порядок слоёв этой версии уже недоступен. Выберите более позднюю версию.")
    poses, assets = {}, set()
    for key, pose in room.object_poses.items():
        body = decode(pose.body)
        if body.get("hidden"):
            continue
        poses[key] = replace(pose, generation=1)
        if pose.kind in ("pdf","image"):
            assets.add(body["assetId"])
    order = [key for key in order if key in poses or key in room._strokes]
    strokes = [dict(room._snapshot_stroke(s), generation=1) for s in room._strokes.values()]
    from ink_layout import copy_layout
    checkpoint = encode({"sequence":1, "strokes":strokes, "tombstones":{}, **copy_layout(room.layout,set(order))})
    locked = [r["object_id"] for r in locks if r["object_id"] in room._strokes]
    return NativeSnapshot(poses, order, strokes, checkpoint, room.point_count, assets, locked)


def copy_file(source, target, size, digest):
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    sha = hashlib.sha256()
    with source.open("rb") as src, target.open("xb") as dst:
        while chunk := src.read(128 * 1024):
            if dst.tell() + len(chunk) > size:
                raise ValueError("snapshot_asset_size")
            sha.update(chunk)
            dst.write(chunk)
        if dst.tell() != size or sha.hexdigest() != digest:
            raise ValueError("snapshot_asset_corrupt")


async def copy_assets(conn, source, target, ids, files):
    if not ids:
        return
    root = assets_root()
    rows = await conn.fetch("""SELECT * FROM board_assets WHERE board_id=$1
        AND asset_id=ANY($2::text[]) AND native_pixels IS NOT NULL""", source, sorted(ids))
    if len(rows) != len(ids):
        raise ValueError("snapshot_asset_missing")
    for row in rows:
        key, storage = row["asset_id"], uuid4()
        await conn.execute("""INSERT INTO board_assets(board_id,asset_id,storage_name,content_type,
            size_bytes,sha256,created_by,native_pixels,native_pdf_page_pixels,native_requires_approval)
            SELECT $2,asset_id,$3,content_type,size_bytes,sha256,created_by,native_pixels,
                native_pdf_page_pixels,native_requires_approval
            FROM board_assets WHERE board_id=$1 AND asset_id=$4""", source, target, storage, key)
        if row["native_requires_approval"]:
            accepted = await conn.fetchval("""INSERT INTO board_attachment_approvals(board_id,request_id,
                student_id,asset_id,request_event,approved,result_event,created_at,resolved_at)
                SELECT $2,request_id,student_id,asset_id,request_event,approved,result_event,created_at,resolved_at
                FROM board_attachment_approvals WHERE board_id=$1 AND asset_id=$3 AND approved
                RETURNING approved""", source, target, key)
            if not accepted:
                raise ValueError("snapshot_asset_approval")
        path = file_path(root, target, storage)
        files.append(path)
        await asyncio.to_thread(copy_file, file_path(root, source, row["storage_name"]),
                                path, row["size_bytes"], row["sha256"])


async def create_snapshot(conn, source, actor, epoch, sequence, files):
    if await read_admission_on_connection(conn, source) != {"state":"pilot","epoch":epoch,"version":1}:
        raise HTTPException(409, "Режим доски изменился. Откройте её заново.")
    stream = await conn.fetchrow("""SELECT head,membership_head,point_count,stroke_count,checkpoint_sequence,checkpoint,
        object_pose_checkpoint FROM ink_vnext_streams WHERE board_id=$1""", source)
    if sequence is None:
        sequence = stream["head"]
    start = stream["checkpoint_sequence"]
    if not start <= sequence <= stream["head"] or sequence - start > MAX_TAIL:
        raise HTTPException(409, "Эта версия уже недоступна. Обновите историю.")
    ordering = await conn.fetchrow("""SELECT ink_head,membership_head,legacy_version,object_order,order_slots
        FROM ink_vnext_mixed_orders WHERE board_id=$1""", source)
    if not order_is_current(ordering, head=stream["head"], membership_head=stream["membership_head"], legacy_version=1):
        raise ValueError("snapshot_order_stale")
    # A long run of replacements of the same large sticker can dwarf the
    # final scene. Bound the raw tail before bringing it into the API process.
    tail_bytes = await conn.fetchval("""SELECT coalesce(sum(octet_length(payload::text)),0)
        FROM ink_vnext_operations WHERE board_id=$1 AND sequence>$2 AND sequence<=$3""",
        source, start, sequence)
    if tail_bytes > 32 * 1024 * 1024:
        raise HTTPException(409, "Слишком много данных для восстановления за один раз. Повторите после уплотнения журнала.")
    locks = await conn.fetch("""SELECT object_id FROM ink_vnext_object_guards
        WHERE board_id=$1 AND guard_type='locked_ink'""", source)
    rows = await conn.fetch("""SELECT sequence,actor,payload,batch_end FROM ink_vnext_operations
        WHERE board_id=$1 AND sequence>$2 AND sequence<=$3 ORDER BY sequence""", source, start, sequence)
    if rows and rows[-1]["batch_end"] != sequence:
        raise ValueError("snapshot_partial_batch")
    snapshot = await asyncio.to_thread(build_snapshot, stream, rows, sequence, ordering, locks)
    del rows, stream, ordering
    metadata = await read_metadata(conn, source)
    title = f"Копия №{sequence} · {metadata['title']}"[:160]
    target = uuid4()
    await conn.execute("INSERT INTO boards(id,owner_id,title,is_pilot) VALUES($1,$2,$3,false)", target, actor, title)
    await copy_assets(conn, source, target, snapshot.assets, files)
    await initialize_native_board(conn, target, actor, title, snapshot=snapshot)
    await save_metadata(conn, target, {k:metadata[k] for k in ("subject","background","backgroundShared")},
                        can_background=True)
    return {"id":str(target), "title":title, "sequence":sequence}
