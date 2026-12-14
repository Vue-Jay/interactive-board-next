"""Experimental offline backfill, never a production writer or activation.

Import a frozen legacy document as one checkpoint, not fabricated user ops.
"""
import asyncio
import hashlib
import json
from uuid import UUID

from ink_mixed_manifest import mixed_manifest, INK_KINDS, MAX_DOCUMENT_BYTES
from ink_operations import (InkReplay, MAX_BOARD_POINTS, MAX_COORDINATE,
                            MAX_PACKET_POINTS, MAX_SEQUENCE, _ink_style)
from ink_legacy_geometry import legacy_world_points
from ink_legacy_author import legacy_ink_author
from ink_legacy_partition import retained_ink, ordered_baseline_entries
from ink_frozen_assets import audit_frozen_assets


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False)


def legacy_checkpoint(document, *, normalized_order=None):
    """Preserve the visible legacy path in world coordinates, without rounding.

    Absent author stays null. Hidden/grouped strokes remain in the legacy
    mixed layer with reserved identities, never duplicate live ink.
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
    # Nested sticker strokes never enter the standalone checkpoint, but
    # they share the legacy document's point cap, including hidden cards.
    # Malformed nested payloads remain inspectable offline, never admitted.
    count = sum(max(0,obj.nested_points) for obj in manifest.objects)
    if count>MAX_BOARD_POINTS:
        raise ValueError("legacy_ink_point_capacity")
    for identity in manifest.objects:
        if identity.kind not in INK_KINDS:
            continue
        item = by_id[identity.id]
        author = legacy_ink_author(identity.author)
        if identity.asset_id is not None:
            raise ValueError("legacy_ink_metadata_unsupported")
        style = _ink_style(identity.kind, item.get("color"), item.get("weight"))
        points = legacy_world_points(item, remaining_points=MAX_BOARD_POINTS-count,
                                    max_coordinate=MAX_COORDINATE)
        count += len(points)
        if retained_ink(identity.kind,identity.hidden,identity.group_id):
            # Validate and count all legacy points, but don't duplicate a
            # retained object's geometry in the standalone ink projection.
            continue
        bounds = [min(p[0] for p in points), min(p[1] for p in points),
                  max(p[0] for p in points), max(p[1] for p in points)]
        strokes.append({"id":identity.id,"generation":1,"author":author,
            "kind":style.kind,"color":style.color,"weight":style.weight,"points":points,
            "bounds":bounds,"finished":True,"translation":[0,0],"rotation":0})
    # One baseline watermark, even for an empty ink layer. No receipt is
    # manufactured, and cursor zero must request a snapshot.
    replay = InkReplay.from_snapshot({"sequence":1,"strokes":strokes,"tombstones":{}})
    return manifest, replay, hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def prepare_import(board, document, normalized_order):
    manifest, replay, digest = legacy_checkpoint(document, normalized_order=normalized_order)
    strokes, geometry, chunks = [], [], []
    for key in manifest.stream_ink_ids:
        stroke = replay.get(key)
        strokes.append((board,key,UUID(stroke.author) if stroke.author is not None else None,stroke.count))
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
        return await _install_locked_frozen_baseline(conn,board,stream,expected_version=expected_version)


async def _install_locked_frozen_baseline(conn,board,stream,*,expected_version):
    """Internal import step. Caller owns stream and board locks and authorization."""
    if not conn.is_in_transaction() or stream is None or stream["writer_mode"]!="frozen":
        raise ValueError("mixed_protocol_not_frozen")
    if not await conn.fetchval("SELECT ink_vnext_legacy_frozen FROM boards WHERE id=$1",board):
        raise ValueError("inconsistent_protocol_fence")
    source=await conn.fetchrow("""SELECT version,item_order,lektrus_board_document(d) AS document
        FROM board_documents d WHERE board_id=$1 FOR UPDATE""",board)
    if source is None or source["version"]!=expected_version:
        raise ValueError("mixed_document_changed")
    manifest,count,checkpoint,digest,strokes,geometry,chunks=await asyncio.to_thread(
        prepare_import,board,source["document"],source["item_order"])
    order=encode([item.id for item in manifest.objects])
    asset_inventory=await audit_frozen_assets(conn,board,manifest)
    guards=await conn.fetch("SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1",board)
    existing={row["object_id"]:row["guard_type"] for row in guards}
    required=set(manifest.reserved_ids)
    retained=encode(list(manifest.retained_ink_ids))
    if len(existing)!=stream["guard_count"] or not set(existing)<=required or any(v!="nonink" for v in existing.values()):
        raise ValueError("mixed_identity_collision")
    prior=await conn.fetchrow("""SELECT source_version,source_digest,object_order,retained_ink_ids,asset_inventory
        FROM ink_vnext_imports WHERE board_id=$1""",board)
    if prior is not None:
        def decode(value):
            return json.loads(value) if isinstance(value,str) else value
        if (prior["source_version"]!=expected_version or prior["source_digest"]!=digest
                or decode(prior["object_order"])!=json.loads(order)
                or decode(prior["retained_ink_ids"])!=json.loads(retained)
                or decode(prior["asset_inventory"])!=asset_inventory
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
    new=[key for key in manifest.reserved_ids if key not in existing]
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
    await conn.execute("""INSERT INTO ink_vnext_imports(board_id,source_version,source_digest,object_order,retained_ink_ids,asset_inventory)
        VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb)""",board,expected_version,digest,order,retained,encode(asset_inventory))
    await conn.execute("""UPDATE ink_vnext_streams SET head=1,membership_head=1,checkpoint_sequence=1,checkpoint=$2::jsonb,
        point_count=$3,stroke_count=$4,requires_pilot_epoch=TRUE,guard_count=guard_count+$5,
        guard_revision=guard_revision+$6 WHERE board_id=$1""",
        board,checkpoint,count,len(strokes),len(new),int(bool(new)))
    return True


async def read_frozen_mixed_projection(pool, board, token, *, expected_version):
    """Owner-only read of the imported baseline, not a live runtime endpoint.

    Refuse inconsistent provenance, ownership, or checkpoint. An independent
    index audit is still required before activation. No state is mutated.
    """
    if not isinstance(board,UUID) or type(expected_version) is not int or not 1<=expected_version<=MAX_SEQUENCE:
        raise ValueError("invalid_mixed_fence")
    from app import lookup_board_session_on_connection
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        identity=await lookup_board_session_on_connection(conn,board,token)
        if not (identity["role"]==identity["participant_role"]=="owner"):
            raise PermissionError("mixed_owner_required")
        row=await conn.fetchrow("""SELECT s.writer_mode,s.head,s.checkpoint_sequence,s.checkpoint,
            s.guard_count,s.point_count,s.stroke_count,s.archived_points,b.ink_vnext_legacy_frozen,
            d.version,d.item_order,lektrus_board_document(d) AS document,
            i.source_version,i.source_digest,i.object_order,i.retained_ink_ids,i.asset_inventory
            FROM ink_vnext_streams s JOIN boards b ON b.id=s.board_id
            JOIN board_documents d ON d.board_id=s.board_id
            JOIN ink_vnext_imports i ON i.board_id=s.board_id WHERE s.board_id=$1""",board)
        if row is None or row["writer_mode"]!="frozen" or not row["ink_vnext_legacy_frozen"]:
            raise ValueError("mixed_protocol_not_frozen")
        if row["version"]!=expected_version or row["source_version"]!=expected_version:
            raise ValueError("mixed_document_changed")
        guards=await conn.fetch("SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1",board)
        def decode(value):
            return json.loads(value) if isinstance(value,str) else value
        def project():
            document=decode(row["document"])
            manifest,replay,digest=legacy_checkpoint(document,normalized_order=row["item_order"])
            snapshot=decode(row["checkpoint"])
            if (row["head"]!=1 or row["checkpoint_sequence"]!=1 or row["archived_points"]!=0
                    or row["source_digest"]!=digest or decode(row["object_order"])!=[obj.id for obj in manifest.objects]
                    or decode(row["retained_ink_ids"])!=list(manifest.retained_ink_ids)
                    or row["point_count"]!=replay.point_count or row["stroke_count"]!=len(manifest.stream_ink_ids)
                    or row["guard_count"]!=len(guards)
                    or {g["object_id"]:g["guard_type"] for g in guards}!={key:"nonink" for key in manifest.reserved_ids}
                    or snapshot!=decode(encode(replay.snapshot()))):
                raise ValueError("legacy_import_mismatch")
            return manifest,{"source_version":expected_version,"sequence":1,"source_digest":digest,
                    "entries":ordered_baseline_entries(manifest,document,snapshot)}
        manifest,projection=await asyncio.to_thread(project)
        if await audit_frozen_assets(conn,board,manifest)!=decode(row["asset_inventory"]):
            raise ValueError("mixed_asset_inventory_changed")
        # Never disclose private physical names or grant a download capability.
        return projection
