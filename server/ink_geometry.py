"""Indexed ink geometry projection for the experimental durable journal.

The transaction owner must hold the per-board stream lock. Every update is
atomic with the operation/receipt. Replay stays independent for verification.
"""
from __future__ import annotations

import json
from uuid import UUID

from ink_operations import (MAX_PACKET_POINTS, InkStyle, InvalidInkOperation,
                            _bounds, _points, next_transform, stored_style, unpack_style)


class InkGeometryError(ValueError):
    pass


def encode(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":"),allow_nan=False)


def decode(value):
    return json.loads(value) if isinstance(value,str) else value


async def begin_stroke(conn, board, actor, op):
    """A validated begin always fits one chunk. Chain FK inserts in one round trip."""
    if op.kind != "begin" or not op.style or not 1 <= len(op.points) <= MAX_PACKET_POINTS:
        raise InkGeometryError("invalid_begin_projection")
    style = op.style
    await conn.execute(
        """WITH stroke AS (
               INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count)
               VALUES($1,$2,$3,$4,$5) RETURNING board_id,stroke_id
           ), geometry AS (
               INSERT INTO ink_vnext_geometry(board_id,stroke_id,style,raw_bounds)
               SELECT board_id,stroke_id,$6::jsonb,$7::jsonb FROM stroke
               RETURNING board_id,stroke_id
           )
           INSERT INTO ink_vnext_chunks(board_id,stroke_id,start_offset,points)
           SELECT board_id,stroke_id,0,$8::jsonb FROM geometry""",
        board, op.stroke_id, op.generation, actor, len(op.points),
        encode(stored_style(style)),
        encode(_bounds(op.points)), encode(op.points))


async def finish_stroke(conn, board, stroke_id, offset):
    # The caller already checked generation and author under the stream lock.
    # Require the matching projection in the same statement as the update.
    finished = await conn.fetchval(
        """UPDATE ink_vnext_strokes s SET finished=true
           FROM ink_vnext_geometry g
           WHERE s.board_id=$1 AND s.stroke_id=$2 AND s.point_count=$3
             AND NOT s.finished AND NOT s.erased
             AND g.board_id=s.board_id AND g.stroke_id=s.stroke_id
           RETURNING s.finished""", board, stroke_id, offset)
    if finished is not True:
        raise InkGeometryError("missing_indexed_geometry")


async def create_geometry(conn,board_id,stroke_id,style: InkStyle,points):
    await conn.execute(
        """INSERT INTO ink_vnext_geometry(board_id,stroke_id,style,raw_bounds)
           VALUES($1,$2,$3::jsonb,$4::jsonb)""",
        board_id,stroke_id,encode(stored_style(style)),
        encode(_bounds(tuple(points))))
    await conn.executemany(
        """INSERT INTO ink_vnext_chunks(board_id,stroke_id,start_offset,points)
           VALUES($1,$2,$3,$4::jsonb)""",
        [(board_id,stroke_id,start,encode(points[start:start+MAX_PACKET_POINTS]))
         for start in range(0,len(points),MAX_PACKET_POINTS)])


async def geometry_row(conn,board_id,stroke_id):
    row=await conn.fetchrow(
        """SELECT style,raw_bounds,translation,erased_by,cut_children,rotation FROM ink_vnext_geometry
           WHERE board_id=$1 AND stroke_id=$2""",board_id,stroke_id)
    if row is None:
        raise InkGeometryError("missing_indexed_geometry")
    return row


async def append_geometry(conn,board_id,stroke_id,offset,points):
    row=await geometry_row(conn,board_id,stroke_id)
    if row["erased_by"] is not None or decode(row["translation"])!=[0,0] or row["rotation"]!=0:
        raise InkGeometryError("invalid_append_projection")
    a,b,c,d=decode(row["raw_bounds"])
    x,y,z,w=_bounds(points)
    # The stream lock serializes geometry and the stroke index. Keep the
    # compare-and-set on the offset so a partial projection cannot commit.
    changed=await conn.fetchval(
        """WITH chunk AS (
               INSERT INTO ink_vnext_chunks(board_id,stroke_id,start_offset,points)
               VALUES($1,$2,$3,$4::jsonb) RETURNING board_id,stroke_id
           ), bounds AS (
               UPDATE ink_vnext_geometry g SET raw_bounds=$5::jsonb FROM chunk c
               WHERE g.board_id=c.board_id AND g.stroke_id=c.stroke_id
               RETURNING g.board_id,g.stroke_id
           )
           UPDATE ink_vnext_strokes s SET point_count=s.point_count+$6 FROM bounds b
           WHERE s.board_id=b.board_id AND s.stroke_id=b.stroke_id AND s.point_count=$3
             AND NOT s.finished AND NOT s.erased RETURNING s.point_count""",
        board_id,stroke_id,offset,encode(points),
        encode((min(a,x),min(b,y),max(c,z),max(d,w))),len(points))
    if changed!=offset+len(points):
        raise InkGeometryError("invalid_append_projection")


async def load_raw_points(conn,board_id,stroke_id,count,row):
    """Only this stroke's indexed chunks, never another stroke or the log."""
    if row.get("erased_by") is not None:
        stroke_id=decode(row["style"]).get("archiveSource",stroke_id)
    chunks=await conn.fetch(
        """SELECT start_offset,points FROM ink_vnext_chunks
           WHERE board_id=$1 AND stroke_id=$2 ORDER BY start_offset""",board_id,stroke_id)
    points=[]
    for chunk in chunks:
        if chunk["start_offset"]!=len(points):
            raise InkGeometryError("geometry_chunk_gap")
        points.extend(_points(decode(chunk["points"])))
        if len(points)>count:
            raise InkGeometryError("geometry_point_count")
    if len(points)!=count or not points:
        raise InkGeometryError("geometry_point_count")
    if tuple(decode(row["raw_bounds"]))!=_bounds(tuple(points)):
        raise InkGeometryError("geometry_bounds")
    return points


async def reshape_geometry(conn,board,op):
    # Keep identity, authorship, cut lineage, mixed slots and point budgets.
    row = await geometry_row(conn,board,op.stroke_id)
    if row["erased_by"] is not None or decode(row["style"])["kind"] != op.style.kind or bool(unpack_style(decode(row["style"])).get("masks"))!=bool(op.style.masks):
        raise InvalidInkOperation("reshape_not_allowed")
    await conn.execute("""UPDATE ink_vnext_geometry SET raw_bounds=$3,translation=$4,
        rotation=$5,style=$6 WHERE board_id=$1 AND stroke_id=$2""",board,op.stroke_id,
        encode(_bounds(op.points)),encode(op.shift),op.angle,
        encode(stored_style(op.style)))
    await conn.execute("DELETE FROM ink_vnext_chunks WHERE board_id=$1 AND stroke_id=$2",board,op.stroke_id)
    await conn.executemany("""INSERT INTO ink_vnext_chunks(board_id,stroke_id,start_offset,points)
        VALUES($1,$2,$3,$4::jsonb)""",[(board,op.stroke_id,i,encode(op.points[i:i+MAX_PACKET_POINTS]))
        for i in range(0,len(op.points),MAX_PACKET_POINTS)])


async def transform_geometry(conn,board_id,stroke_id,op):
    row=await geometry_row(conn,board_id,stroke_id)
    if row["erased_by"] is not None:
        raise InkGeometryError("invalid_translation_projection")
    shift,angle=next_transform(tuple(decode(row["raw_bounds"])),tuple(decode(row["translation"])),row["rotation"],op)
    await conn.execute(
        """UPDATE ink_vnext_geometry SET translation=$3::jsonb,rotation=$4
           WHERE board_id=$1 AND stroke_id=$2""",board_id,stroke_id,encode(shift),angle)
    return shift,angle


async def mark_erased(conn,board_id,stroke_id,actor: UUID):
    row=await geometry_row(conn,board_id,stroke_id)
    if row["erased_by"] is not None:
        raise InkGeometryError("already_erased_geometry")
    await conn.execute(
        """UPDATE ink_vnext_geometry SET erased_by=$3
           WHERE board_id=$1 AND stroke_id=$2""",board_id,stroke_id,actor)


async def restore_geometry(conn,board_id,stroke_id,actor: UUID,*,cut=False):
    # Missing geometry is intentional for split tombstones; never resurrect
    # their source while descendants remain live.
    restored=await conn.fetchval(
        """UPDATE ink_vnext_geometry SET erased_by=NULL,cut_children=NULL,style=style-'archiveSource'-'archiveHash'
           WHERE board_id=$1 AND stroke_id=$2 AND erased_by=$3
             AND (cut_children IS NOT NULL)=$4
           RETURNING stroke_id""",board_id,stroke_id,actor,cut)
    if restored is None:
        raise InvalidInkOperation("restore_not_allowed")



class CutBatch:
    """Projection local to a single, stream-locked, cut-only transaction.

    Existing chunks are checked on first use. A descendant can only come
    from this batch's exact server clip, never from a client prediction.
    Keep intermediate archives for undo, including already consumed children.
    """

    def __init__(self, rows):
        self.strokes = {row["stroke_id"]: dict(row) for row in rows}
        self.created = {}
        self.cuts = {}

    @classmethod
    async def load(cls, conn, board, operations):
        keys = {key for op in operations for key in (op.stroke_id, *op.child_ids)}
        rows = await conn.fetch("""
            SELECT stroke_id,generation,author,point_count,finished,erased
            FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id=ANY($2::text[])
        """, board, list(keys))
        return cls(rows)

    def replace(self, op, fragments, styles):
        source = self.strokes[op.stroke_id]
        source["erased"] = True
        self.cuts[op.stroke_id] = op.child_ids
        for key, run in fragments:
            self.strokes[key] = dict(generation=1,author=source["author"],
                                     point_count=len(run),finished=True,erased=False)
            self.created[key] = run, styles[key]

    async def persist(self, conn, board, actor, archive):
        if not self.cuts:
            return
        roots = [key for key in self.cuts if key not in self.created]
        # Tags are part of the original update/insert. Avoid a second
        # rewrite of every intermediate style and a second pass over chunks.
        tags = {key: archive.pending.pop(key) for key in self.cuts}
        count = await conn.fetchval("""
            WITH archived AS (
                UPDATE ink_vnext_geometry g SET erased_by=$2,cut_children=c.children::jsonb,
                    style=g.style || c.tag::jsonb
                FROM unnest($3::text[],$4::text[],$5::text[]) AS c(id,children,tag)
                WHERE g.board_id=$1 AND g.stroke_id=c.id AND g.erased_by IS NULL
                RETURNING g.stroke_id,g.style
            ), shared AS (
                DELETE FROM ink_vnext_chunks c USING archived a
                WHERE c.board_id=$1 AND c.stroke_id=a.stroke_id AND a.style ? 'archiveSource'
            ), removed AS (
                UPDATE ink_vnext_strokes s SET erased=true FROM archived a
                WHERE s.board_id=$1 AND s.stroke_id=a.stroke_id AND NOT s.erased
                RETURNING s.stroke_id
            ) SELECT count(*) FROM removed
        """,board,actor,roots,[encode(self.cuts[k]) for k in roots],[encode(tags[k]) for k in roots])
        if count != len(roots):
            raise InkGeometryError("already_erased_geometry")
        if not self.created:
            return
        await conn.executemany("""
            WITH stroke AS (
                INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count,finished,erased)
                VALUES($1,$2,1,$3,$4,true,$5::uuid IS NOT NULL) RETURNING board_id,stroke_id
            )
            INSERT INTO ink_vnext_geometry(board_id,stroke_id,erased_by,cut_children,style,raw_bounds)
            SELECT board_id,stroke_id,$5,$6::jsonb,$7::jsonb,$8::jsonb FROM stroke
        """, ((board,key,self.strokes[key]["author"],len(run),
               actor if key in self.cuts else None,
               encode(self.cuts[key]) if key in self.cuts else None,
               encode(stored_style(style) | tags.get(key,{})),encode(_bounds(tuple(run))))
              for key,(run,style) in self.created.items()))
        await conn.executemany("""
            INSERT INTO ink_vnext_chunks(board_id,stroke_id,start_offset,points)
            VALUES($1,$2,$3,$4::jsonb)
        """, ((board,key,start,encode(run[start:start+MAX_PACKET_POINTS]))
              for key,(run,_) in self.created.items()
              if "archiveSource" not in tags.get(key,{})
              for start in range(0,len(run),MAX_PACKET_POINTS)))
