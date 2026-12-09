"""Experimental offline backfill, never a production writer or activation.

Import a frozen legacy document as one checkpoint, not fabricated user ops.
"""
import asyncio
import hashlib
import json
import math
from uuid import UUID

from ink_mixed_manifest import mixed_manifest, INK_KINDS, MAX_DOCUMENT_BYTES
from ink_operations import (InkReplay, MAX_BOARD_POINTS, MAX_COORDINATE,
                            MAX_PACKET_POINTS, MAX_SEQUENCE, _ink_style, _number)


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False)


def legacy_checkpoint(document, *, normalized_order=None):
    """Preserve the visible legacy path in world coordinates, without rounding.

    The current renderer cannot represent hidden/grouped ink or unknown
    authors. Refuse these rather than silently alter the drawing or ownership.
    """
    if isinstance(document, str):
        if len(document.encode("utf-8")) > MAX_DOCUMENT_BYTES:
            raise ValueError("mixed_document_capacity")
        document = json.loads(document)
    encoded = encode(document)
    if len(encoded.encode("utf-8")) > MAX_DOCUMENT_BYTES:
        raise ValueError("mixed_document_capacity")
    manifest = mixed_manifest(document, normalized_order=normalized_order)
    by_id = {i["id"]: i for i in document["items"]}
    by_id.update((entry["stroke"]["id"], entry["stroke"]) for entry in document.get("ink", []))
    strokes = []
    count = 0
    for identity in manifest.objects:
        if identity.kind not in INK_KINDS:
            continue
        item = by_id[identity.id]
        try:
            if identity.author is None or str(UUID(identity.author)) != identity.author:
                raise ValueError("noncanonical author")
        except (ValueError, AttributeError) as exc:
            raise ValueError("legacy_ink_author_unresolved") from exc
        if item.get("hidden", False) is not False or item.get("groupId") not in (None, "") or identity.asset_id is not None:
            raise ValueError("legacy_ink_metadata_unsupported")
        style = _ink_style(identity.kind, item.get("color"), item.get("weight"))
        x, y, width, height = (item.get(k) for k in ("x", "y", "width", "height"))
        if (not all(_number(v, -1e9, 1e9) for v in (x,y,width,height))
                or width <= 0 or height <= 0):
            raise ValueError("invalid_legacy_ink_box")
        angle = item.get("rotation", 0)
        if not _number(angle, -36000, 36000):
            raise ValueError("invalid_legacy_ink_rotation")
        raw = item.get("points")
        if not isinstance(raw, list) or not raw or len(raw) > MAX_BOARD_POINTS - count:
            raise ValueError("legacy_ink_point_capacity")
        cx, cy = x + width/2, y + height/2
        if angle:
            radians = angle * math.pi / 180
            c, s = math.cos(radians), math.sin(radians)
        points = []
        for point in raw:
            if not isinstance(point, dict) or not all(_number(point.get(k), -1e9, 1e9) for k in ("x","y")):
                raise ValueError("invalid_legacy_ink_point")
            px, py = x + point["x"], y + point["y"]
            if angle:
                dx, dy = px-cx, py-cy
                px, py = cx+dx*c-dy*s, cy+dx*s+dy*c
            if not all(_number(v, -MAX_COORDINATE, MAX_COORDINATE) for v in (px,py)):
                raise ValueError("legacy_ink_world_bounds")
            points.append([px,py])
        count += len(points)
        bounds = [min(p[0] for p in points), min(p[1] for p in points),
                  max(p[0] for p in points), max(p[1] for p in points)]
        strokes.append({"id":identity.id,"generation":1,"author":identity.author,
            "kind":style.kind,"color":style.color,"weight":style.weight,"points":points,
            "bounds":bounds,"finished":True,"translation":[0,0],"rotation":0})
    # One baseline watermark, even for an empty ink layer. No receipt is
    # manufactured, and cursor zero must request a snapshot.
    replay = InkReplay.from_snapshot({"sequence":1,"strokes":strokes,"tombstones":{}})
    return manifest, replay, hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def prepare_import(board, document, normalized_order):
    manifest, replay, digest = legacy_checkpoint(document, normalized_order=normalized_order)
    strokes, geometry, chunks = [], [], []
    for key in manifest.ink_ids:
        stroke = replay.get(key)
        strokes.append((board,key,UUID(stroke.author),stroke.count))
        geometry.append((board,key,encode({"kind":stroke.style.kind,"color":stroke.style.color,
                        "weight":stroke.style.weight}),encode(stroke.bounds)))
        points=stroke.raw_points()
        chunks.extend((board,key,start,encode(points[start:start+MAX_PACKET_POINTS]))
                      for start in range(0,len(points),MAX_PACKET_POINTS))
    return manifest,replay.point_count,encode(replay.snapshot()),digest,strokes,geometry,chunks


async def backfill_frozen_ink(pool, board, token, *, expected_version):
    """Owner-only atomic baseline import. Both protocols stay closed.

    The original document and assets remain intact. Failure leaves no partial
    baseline; retry can identify an already installed matching source.
    """
    if not isinstance(board, UUID) or type(expected_version) is not int or not 1 <= expected_version <= MAX_SEQUENCE:
        raise ValueError("invalid_mixed_fence")
    from app import board_access, lookup_board_session_on_connection
    async with pool.acquire() as conn, conn.transaction():
        stream=await conn.fetchrow("""SELECT writer_mode,head,checkpoint_sequence,checkpoint,
            point_count,stroke_count,archived_points,guard_count,
            checkpoint='{"sequence":0,"strokes":[],"tombstones":{}}'::jsonb AS empty_checkpoint
            FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""",board)
        if stream is None or stream["writer_mode"]!="frozen":
            raise ValueError("mixed_protocol_not_frozen")
        initial=await lookup_board_session_on_connection(conn,board,token)
        _,role=await board_access(conn,board,initial["id"],lock=True)
        fresh=await lookup_board_session_on_connection(conn,board,token)
        if fresh["id"]!=initial["id"] or not (role==fresh["role"]=="owner" and fresh["participant_role"]=="owner"):
            raise PermissionError("mixed_owner_required")
        if not await conn.fetchval("SELECT ink_vnext_legacy_frozen FROM boards WHERE id=$1",board):
            raise ValueError("inconsistent_protocol_fence")
        source=await conn.fetchrow("""SELECT version,item_order,lektrus_board_document(d) AS document
            FROM board_documents d WHERE board_id=$1 FOR UPDATE""",board)
        if source is None or source["version"]!=expected_version:
            raise ValueError("mixed_document_changed")
        manifest,count,checkpoint,digest,strokes,geometry,chunks=await asyncio.to_thread(
            prepare_import,board,source["document"],source["item_order"])
        order=encode([item.id for item in manifest.objects])
        assets=list(manifest.asset_ids)
        if assets:
            rows=await conn.fetch("SELECT asset_id FROM board_assets WHERE board_id=$1 AND asset_id=ANY($2::text[])",board,assets)
            if {r["asset_id"] for r in rows}!=set(assets):
                raise ValueError("mixed_asset_missing")
        guards=await conn.fetch("SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1",board)
        existing={row["object_id"]:row["guard_type"] for row in guards}
        required=set(manifest.nonink_ids)
        if len(existing)!=stream["guard_count"] or not set(existing)<=required or any(v!="nonink" for v in existing.values()):
            raise ValueError("mixed_identity_collision")
        prior=await conn.fetchrow("""SELECT source_version,source_digest,object_order
            FROM ink_vnext_imports WHERE board_id=$1""",board)
        if prior is not None:
            def decode(value):
                return json.loads(value) if isinstance(value,str) else value
            if (prior["source_version"]!=expected_version or prior["source_digest"]!=digest
                    or decode(prior["object_order"])!=json.loads(order)
                    or stream["head"]!=1 or stream["checkpoint_sequence"]!=1
                    or stream["point_count"]!=count or stream["stroke_count"]!=len(strokes)
                    or stream["archived_points"]!=0 or set(existing)!=required
                    or decode(stream["checkpoint"])!=json.loads(checkpoint)):
                raise ValueError("legacy_import_mismatch")
            # Verify projection independently with audit_index before activation.
            return False
        if (not stream["empty_checkpoint"] or any(stream[key]!=0 for key in
            ("head","checkpoint_sequence","point_count","stroke_count","archived_points"))
            or await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM ink_vnext_strokes WHERE board_id=$1)
                OR EXISTS(SELECT 1 FROM ink_vnext_operations WHERE board_id=$1)
                OR EXISTS(SELECT 1 FROM ink_vnext_receipts WHERE board_id=$1)""",board)):
            raise ValueError("protocol_stream_not_pristine")
        new=[key for key in manifest.nonink_ids if key not in existing]
        if new:
            await conn.execute("""INSERT INTO ink_vnext_object_guards(board_id,object_id,guard_type)
                SELECT $1,id,'nonink' FROM unnest($2::text[]) AS ids(id)""",board,new)
        if strokes:
            await conn.executemany("""INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count,finished)
                VALUES($1,$2,1,$3,$4,true)""",strokes)
            await conn.executemany("""INSERT INTO ink_vnext_geometry(board_id,stroke_id,style,raw_bounds)
                VALUES($1,$2,$3::jsonb,$4::jsonb)""",geometry)
            await conn.executemany("""INSERT INTO ink_vnext_chunks(board_id,stroke_id,start_offset,points)
                VALUES($1,$2,$3,$4::jsonb)""",chunks)
        await conn.execute("""INSERT INTO ink_vnext_imports(board_id,source_version,source_digest,object_order)
            VALUES($1,$2,$3,$4::jsonb)""",board,expected_version,digest,order)
        await conn.execute("""UPDATE ink_vnext_streams SET head=1,checkpoint_sequence=1,checkpoint=$2::jsonb,
            point_count=$3,stroke_count=$4,guard_count=guard_count+$5,
            guard_revision=guard_revision+$6 WHERE board_id=$1""",
            board,checkpoint,count,len(strokes),len(new),int(bool(new)))
        return True
