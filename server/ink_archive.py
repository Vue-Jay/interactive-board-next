"""Lossless archived point sharing. Call only under the journal stream lock.

Only immutable, erased geometry may own shared chunks. References never
cross boards, never chain and are not client fields. A live stroke always
has private writable chunks. Styles, transforms, generations and lineage
remain per identity. An old board is packed on its next archive mutation.
"""
import asyncio
import hashlib
from struct import pack

from ink_geometry import encode, decode, load_raw_points, InkGeometryError
from ink_operations import InvalidInkOperation, MAX_ARCHIVED_POINTS, _bounds, _points


def fingerprint(raw):
    # All accepted coordinates are exactly representable as doubles, including
    # integer JSON values. Normalize signed zero just as replay equality does.
    return hashlib.sha256(b"".join(pack(">dd", x or 0, y or 0) for x,y in raw)).hexdigest()


def _group_legacy(rows,chunks):
    # Compare complete original chunk encodings before parsing. On the old
    # 536-point case this validates one chain rather than 901 identical ones.
    grouped={}
    for c in chunks:
        grouped.setdefault(c["stroke_id"],[]).append((c["start_offset"],c["body"]))
    shared={}
    for row in rows:
        key=row["stroke_id"]
        parts=tuple(grouped.get(key,()))
        if parts not in shared:
            run=[]
            for offset,body in parts:
                if offset!=len(run):
                    raise InkGeometryError("geometry_chunk_gap")
                run.extend(_points(decode(body)))
            if not run:
                raise InkGeometryError("geometry_point_count")
            shared[parts]=(run,_bounds(run),[])
        run,bounds,keys=shared[parts]
        if len(run)!=row["point_count"] or bounds!=tuple(decode(row["bounds"])):
            raise InkGeometryError("geometry_point_count")
        keys.append(key)
    return list(shared.values())


class Archive:
    def __init__(self, conn, board, count):
        self.conn, self.board, self.count = conn, board, count
        self.owners = None
        self.pending = {}
        self.verified = {}

    async def open(self):
        if self.owners is not None:
            return
        self.owners = {}
        if not self.count:
            return
        rows = await self.conn.fetch("""
            SELECT g.stroke_id,s.point_count,g.style->>'archiveHash' AS digest,
                   CASE WHEN NOT g.style ? 'archiveHash' THEN g.raw_bounds END AS bounds
            FROM ink_vnext_geometry g JOIN ink_vnext_strokes s USING(board_id,stroke_id)
            WHERE g.board_id=$1 AND g.erased_by IS NOT NULL AND NOT g.style ? 'archiveSource'
        """, self.board)
        if sum(row["point_count"] for row in rows) != self.count:
            raise InkGeometryError("inconsistent_archive")
        legacy = []
        for row in rows:
            if row["digest"] is None:
                legacy.append(row)
            else:
                self.owners[row["digest"]] = row["stroke_id"]
        if legacy:
            # One bounded read even when the previous build left thousands
            # of identical copies. Validate offsets, counts and bounds first.
            chunks = await self.conn.fetch("""
                SELECT stroke_id,start_offset,points::text AS body FROM ink_vnext_chunks
                WHERE board_id=$1 AND stroke_id=ANY($2::text[])
                ORDER BY stroke_id,start_offset
            """, self.board, [r["stroke_id"] for r in legacy])
            groups=await asyncio.to_thread(_group_legacy,legacy,chunks)
            self.count-=sum(r["point_count"] for r in legacy)
            for run,_,keys in groups:
                await self.add(keys[0],run)
                owner=self.pending[keys[0]].get("archiveSource",keys[0])
                for key in keys[1:]:
                    self.pending[key]={"archiveSource":owner}
            await self.flush()

    async def add(self, key, raw, *, indexed=False):
        await self.open()
        digest = fingerprint(raw)
        owner = self.owners.get(digest)
        if owner is None:
            if self.count+len(raw)>MAX_ARCHIVED_POINTS:
                raise InvalidInkOperation("archive_capacity")
            self.count += len(raw)
            self.owners[digest] = key
            self.verified[digest] = raw
            self.pending[key] = {"archiveHash":digest}
        else:
            if indexed and digest not in self.verified:
                # The cut writer already decoded and checked this live root
                # under the stream lock. Compare its entire ordered chunk set
                # in PostgreSQL. Differently chunked strokes take the normal
                # point comparison path below.
                equal = await self.conn.fetchval("""
                    SELECT a.raw_bounds=b.raw_bounds AND
                       NOT EXISTS (
                           SELECT 1 FROM
                             (SELECT start_offset,points FROM ink_vnext_chunks
                               WHERE board_id=$1 AND stroke_id=$2) l
                           FULL JOIN
                             (SELECT start_offset,points FROM ink_vnext_chunks
                               WHERE board_id=$1 AND stroke_id=$3) r USING(start_offset)
                           WHERE l.points IS DISTINCT FROM r.points
                       )
                    FROM ink_vnext_geometry a JOIN ink_vnext_geometry b USING(board_id)
                    WHERE a.board_id=$1 AND a.stroke_id=$2 AND b.stroke_id=$3
                      AND a.erased_by IS NULL AND b.erased_by IS NOT NULL
                """,self.board,key,owner)
                if equal:
                    self.verified[digest] = raw
            if digest not in self.verified:
                row = await self.conn.fetchrow("""
                    SELECT raw_bounds,style FROM ink_vnext_geometry
                    WHERE board_id=$1 AND stroke_id=$2 AND erased_by IS NOT NULL
                """,self.board,owner)
                self.verified[digest] = await load_raw_points(self.conn,self.board,owner,len(raw),row)
            if list(raw)!=list(self.verified[digest]):
                raise InkGeometryError("archive_geometry_mismatch")
            self.pending[key] = {"archiveSource":owner}

    async def flush(self):
        if not self.pending:
            return
        changed = await self.conn.fetchval("""
            WITH tagged AS (
                UPDATE ink_vnext_geometry g SET style=g.style || m.tag::jsonb
                FROM unnest($2::text[], $3::text[]) m(id,tag)
                WHERE board_id=$1 AND stroke_id=m.id AND erased_by IS NOT NULL
                RETURNING stroke_id,style
            ), removed AS (
                DELETE FROM ink_vnext_chunks c USING tagged t WHERE c.board_id=$1
                AND c.stroke_id=t.stroke_id AND t.style ? 'archiveSource'
            ) SELECT count(*) FROM tagged
        """,self.board,list(self.pending),[encode(v) for v in self.pending.values()])
        if changed != len(self.pending):
            raise InkGeometryError("missing_indexed_geometry")
        self.pending.clear()

    async def release(self, keys, restore=None):
        """Detach a whole validated undo closure before deleting any owner."""
        await self.open()
        await self.flush()
        rows = await self.conn.fetch("""
            SELECT g.stroke_id, g.style->>'archiveHash' AS digest,
                   g.style->>'archiveSource' AS source,s.point_count
            FROM ink_vnext_geometry g JOIN ink_vnext_strokes s USING(board_id,stroke_id)
            WHERE g.board_id=$1 AND g.erased_by IS NOT NULL
              AND (g.stroke_id=ANY($2::text[]) OR g.style->>'archiveSource'=ANY($2::text[]))
        """, self.board,list(keys))
        by_id = {r["stroke_id"]:r for r in rows}
        if not keys <= by_id.keys():
            raise InvalidInkOperation("discard_not_allowed" if restore is None else "restore_not_allowed")
        survivors = {}
        for key,row in by_id.items():
            if key not in keys:
                survivors.setdefault(row["source"],[]).append(key)
        async def copy(source,target):
            await self.conn.execute("""
                INSERT INTO ink_vnext_chunks(board_id,stroke_id,start_offset,points)
                SELECT board_id,$3,start_offset,points FROM ink_vnext_chunks
                WHERE board_id=$1 AND stroke_id=$2
            """, self.board,source,target)
        if restore and by_id[restore]["source"]:
            await copy(by_id[restore]["source"],restore)
        for key in keys:
            row = by_id[key]
            digest = row["digest"]
            if not digest:
                continue
            if key not in survivors:
                self.count -= row["point_count"]
                del self.owners[digest]
                self.verified.pop(digest,None)
                continue
            new = survivors[key][0]
            await copy(key,new)
            await self.conn.execute("""
                UPDATE ink_vnext_geometry SET style=(style-'archiveSource') ||
                    CASE WHEN stroke_id=$2 THEN jsonb_build_object('archiveHash',$3::text)
                    ELSE jsonb_build_object('archiveSource',$2::text) END
                WHERE board_id=$1 AND stroke_id=ANY($4::text[])
            """,self.board,new,digest,survivors[key])
            self.owners[digest] = new
