"""Durable deltas with periodic checkpoints; large checkpoint assembly is off the save path."""
import asyncio
import json
import logging
import time
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from document_delta import apply_delta, encode, item_map

HISTORY_LIMIT = 100
FREE_HISTORY_LIMIT = 25
CHECKPOINT_INTERVAL = 10
# Bound restore work even if the compactor is down. Small boards keep the
# existing synchronous checkpoints; large normalized boards normally need
# only their validated delta in the save transaction.
MAX_HISTORY_REPLAY = 80
DEFER_CHECKPOINT_ITEMS = 1000
DEFER_CHECKPOINT_BYTES = 512 * 1024
DEFER_CHECKPOINT_INTERVAL = 30
# Background pruning applies only to validated continuous-ink history. Keep a
# finite in-process backlog and fall back to the original synchronous path when
# a worker cannot keep up. No schema change or TTL-based history deletion.
MAX_DEFERRED_PRUNE_BOARDS = 128
MAX_DEFERRED_PRUNE_REVISIONS = 100
MAX_DEFERRED_HISTORY_ROWS = HISTORY_LIMIT * MAX_HISTORY_REPLAY + MAX_DEFERRED_PRUNE_REVISIONS


class HistoryPruneQueue:
    def __init__(self):
        self.pending = {}

    def can_defer(self, board, version):
        entry = self.pending.get(board)
        return (version - entry[0] < MAX_DEFERRED_PRUNE_REVISIONS if entry else
                len(self.pending) < MAX_DEFERRED_PRUNE_BOARDS)

    def enqueue(self, board, version):
        first, last = self.pending.get(board, (version, version))
        self.pending[board] = (min(first, version), max(last, version))

    def next(self):
        return next(((board, row[1]) for board, row in self.pending.items()), None)

    def completed(self, board, version):
        entry = self.pending.get(board)
        if entry is not None:
            if entry[1] <= version:
                self.pending.pop(board)
            else:
                # A save committed while the background query was running.
                self.pending[board] = (max(entry[0], version + 1), entry[1])

    def retry(self, board):
        # Rotate a failing board so it cannot starve the rest.
        entry = self.pending.pop(board, None)
        if entry is not None:
            self.pending[board] = entry



def decode(value):
    return json.loads(value) if isinstance(value, str) else value


async def ensure_baseline(conn, board_id, version):
    if version and not await conn.fetchval(
        "SELECT EXISTS(SELECT 1 FROM board_history WHERE board_id=$1 AND version=$2)", board_id, version
    ):
        # Existing boards start with their current durable revision, without
        # a migration that copies every existing document at once.
        await conn.execute("""INSERT INTO board_history(board_id,version,checkpoint,saved_at,saved_by,
                    saved_by_name,title,item_count,ink_count)
            SELECT d.board_id,d.version,doc.value,d.updated_at,d.updated_by,
                   COALESCE(u.display_name,'Участник'),COALESCE(doc.value->>'title','Доска'),
                   COALESCE(jsonb_array_length(doc.value->'items'),0),COALESCE(jsonb_array_length(doc.value->'ink'),0)
            FROM board_documents d LEFT JOIN account_users u ON u.id=d.updated_by
            CROSS JOIN LATERAL (SELECT lektrus_board_document(d) AS value) doc
            WHERE d.board_id=$1 AND d.version=$2 ON CONFLICT DO NOTHING""", board_id, version)


def counts(base, document, delta):
    try:
        old = item_map(base.get("items", [])) if base else {}
        new = item_map(document["items"])
    except ValueError:
        return 0, 0, 0
    changed_ids = ({i["id"] for i in delta.get("items", {}).get("upsert", [])}
                   if delta is not None else {key for key in old.keys() & new.keys() if old[key] != new[key]})
    return len(new.keys()-old.keys()), len(changed_ids & old.keys() & new.keys()), len(old.keys()-new.keys())


async def ink_history_group(conn, board_id, user, base, document, delta, gesture):
    """Group validated incremental drawing and eraser updates as one gesture."""
    if not gesture or not 1 <= len(gesture) <= 128:
        return None
    if base is None:
        items = document.get("items", [])
        if len(items)==1 and items[0].get("id")==gesture and items[0].get("kind") in ("pen","marker") and items[0].get("createdBy")==str(user["id"]):
            return str(user["id"])+":"+gesture
        return None
    try:
        old = item_map(base["items"])
        new = item_map(document["items"])
        # A continuously swept eraser can remove several strokes or replace
        # them with fragments. Group only changes confined to ink, never
        # ordinary object properties or unrelated document metadata.
        if gesture.startswith("erase:"):
            UUID(gesture[6:])
            if delta is not None:
                if set(delta.get("set", {})) - {"view", "preview"} or delta.get("remove"):
                    return None
                changes = delta.get("items", {})
                upserts = changes.get("upsert", [])
                removed = set(changes.get("remove", []))
            else:
                if {k:v for k,v in base.items() if k not in ("items","view","preview")} != {k:v for k,v in document.items() if k not in ("items","view","preview")}:
                    return None
                upserts = [v for k,v in new.items() if old.get(k)!=v]
                removed = old.keys()-new.keys()
            if not removed and not upserts:
                return None
            affected = removed | {item["id"] for item in upserts}
            # Preserve the relative order of all unaffected ordinary objects.
            if [k for k in old if k not in affected] != [k for k in new if k not in affected]:
                return None
            # One batched lookup instead of a query per erased stroke.
            placeholders = [key for key in affected if old.get(key) == {"id":key}]
            prior_rows = await conn.fetch(
                "SELECT item_id,item FROM board_document_items WHERE board_id=$1 AND item_id=ANY($2::text[])",
                board_id, placeholders) if placeholders else []
            loaded = {row["item_id"]:decode(row["item"]) for row in prior_rows}
            def prior(key):
                value = old.get(key)
                return loaded.get(key) if value == {"id":key} else value
            sources = []
            for key in removed:
                previous = prior(key)
                if not previous or previous.get("kind") not in ("pen","marker"):
                    return None
                sources.append(previous)
            # Large sweeps may split hundreds of strokes. Index their visual
            # signatures once instead of rescanning every removed stroke for
            # every fragment while holding the board's transaction lock.
            def style(item):
                return tuple(item.get(k) for k in ("kind","color","weight"))
            try:
                source_styles = {style(source) for source in sources}
            except TypeError:
                # Keep the existing equality semantics for unusual legacy
                # JSON values (e.g. arrays instead of a scalar color).
                source_styles = None
            def matches_source(item):
                if source_styles is not None:
                    try:
                        return style(item) in source_styles
                    except TypeError:
                        pass
                return any(all(item.get(k)==source.get(k) for k in ("kind","color","weight")) for source in sources)
            for item in upserts:
                previous = prior(item["id"])
                if item.get("kind") in ("pen","marker"):
                    # New fragment IDs belong to the erasing actor; visual
                    # properties must agree with the removed shared ink.
                    if previous is not None or item.get("createdBy")!=str(user["id"]) or not matches_source(item):
                        return None
                elif item.get("kind")=="sticky" and previous is not None:
                    if {k:v for k,v in previous.items() if k!="stickerInk"} != {k:v for k,v in item.items() if k!="stickerInk"}:
                        return None
                else:
                    return None
            return str(user["id"])+":"+gesture
        if delta is not None:
            if set(delta.get("set", {})) - {"view", "preview"} or delta.get("remove"):
                return None
            changes = delta.get("items", {})
            upserts = changes.get("upsert", [])
            if changes.get("remove") or len(upserts) != 1:
                return None
            item = upserts[0]
        else:
            if {k:v for k,v in base.items() if k not in ("items","view","preview")} != {k:v for k,v in document.items() if k not in ("items","view","preview")}:
                return None
            changed = [v for k,v in new.items() if old.get(k)!=v]
            if len(changed)!=1 or old.keys()-new.keys():
                return None
            item = changed[0]
        key = item["id"]
        if list(new) != list(old) + ([key] if key not in old else []):
            return None
        previous = old.get(key)
        if previous == {"id":key}:
            previous = decode(await conn.fetchval("SELECT item FROM board_document_items WHERE board_id=$1 AND item_id=$2",board_id,key))
        if item.get("kind") in ("pen","marker") and key==gesture and item.get("createdBy")==str(user["id"]):
            if previous is not None:
                geometry={"x","y","width","height","points"}
                if {k:v for k,v in previous.items() if k not in geometry}!={k:v for k,v in item.items() if k not in geometry}:
                    return None
        elif item.get("kind")=="sticky" and previous is not None:
            if {k:v for k,v in previous.items() if k!="stickerInk"}!={k:v for k,v in item.items() if k!="stickerInk"}:
                return None
            a=item_map(previous.get("stickerInk",[]))
            b=item_map(item.get("stickerInk",[]))
            if list(b)!=list(a)+([gesture] if gesture not in a else []) or gesture not in b:
                return None
            if any(a[k]!=v for k,v in b.items() if k!=gesture):
                return None
        else:
            return None
        return str(user["id"])+":"+gesture
    except (KeyError,TypeError,ValueError,AttributeError):
        return None


async def retained_history_versions(conn,board_id,limit):
    return await conn.fetchval("""SELECT min(version) FROM (
        SELECT max(version) AS version FROM board_history WHERE board_id=$1
        GROUP BY COALESCE(ink_gesture,'revision:'||version::text)
        ORDER BY max(version) DESC LIMIT $2
    ) recent""",board_id,limit)


async def record_revision(conn, board_id, revision, user, base, document, delta, ink_gesture=None, *, complete_document=False, wire_delta=None, timings=None, item_bytes=0, defer_ink_prune=False):
    phase_started = time.monotonic()
    def mark(phase):
        nonlocal phase_started
        now = time.monotonic()
        if timings is not None:
            timings[phase] = round((now-phase_started)*1000)
        phase_started = now
    version = revision["version"]
    added, changed, removed = counts(base, document, delta)
    mark("history_counts_ms")
    checkpoint = delta is None or version % CHECKPOINT_INTERVAL == 0
    pending = False
    if checkpoint and delta is not None and not complete_document and (
            len(document["items"]) >= DEFER_CHECKPOINT_ITEMS or (item_bytes or 0) >= DEFER_CHECKPOINT_BYTES):
        last = await conn.fetchval(
            "SELECT max(version) FROM board_history WHERE board_id=$1 AND checkpoint IS NOT NULL", board_id)
        # A durable backlog survives restart. In the exceptional case where
        # the worker cannot keep up, synchronously checkpoint before the
        # replay chain becomes unbounded. Never sacrifice restorable history.
        if last is not None and version - last < MAX_HISTORY_REPLAY - CHECKPOINT_INTERVAL:
            checkpoint = False
            pending = version % DEFER_CHECKPOINT_INTERVAL == 0
    mark("history_checkpoint_plan_ms")
    # The full path already has a validated complete candidate. The normalized
    # path has placeholders, but persistence has just written the authoritative
    # revision under the same board lock and in this transaction. Materialize
    # it in PostgreSQL at the exact revision instead of transferring an old
    # checkpoint, replaying up to nine deltas in Python, and encoding it again.
    # The checkpoint/delta XOR constraint makes a missing current row fail the
    # entire save, rather than silently storing an incomplete snapshot.
    read_current = checkpoint and delta is not None and not complete_document
    value = document if checkpoint and not read_current else None
    await conn.execute("""INSERT INTO board_history(board_id,version,checkpoint,delta,saved_at,saved_by,
        saved_by_name,title,item_count,ink_count,added_count,changed_count,removed_count,ink_gesture,checkpoint_pending)
        VALUES($1,$2,CASE WHEN $15::boolean THEN (
            SELECT lektrus_board_document(d) FROM board_documents d
            WHERE d.board_id=$1 AND d.version=$2
        ) ELSE $3::jsonb END,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$16)""",
        board_id, version, encode(value) if value is not None else None,
        # Validated compact suffixes replay losslessly with apply_delta;
        # store them between checkpoints rather than rewriting the entire
        # growing stroke for every sample.
        None if checkpoint else encode(wire_delta if wire_delta is not None else delta), revision["updated_at"], user["id"], user["display_name"],
        str(document.get("title") or "Доска")[:160], len(document["items"]), len(document.get("ink", [])),
        added, changed, removed, ink_gesture, read_current, pending)
    mark("history_insert_ms")
    # Keep exactly the previous retention coverage. For validated ink gestures
    # the expensive deletion can happen after this transaction commits; the
    # history list and restore access continue to enforce the same quota.
    if version > FREE_HISTORY_LIMIT and (ink_gesture is None or version % CHECKPOINT_INTERVAL == 0):
        if ink_gesture is not None and defer_ink_prune:
            # Even repeated process restarts cannot accumulate an unlimited
            # deferred backlog: count only as far as the conservative hard cap.
            over_limit = version > MAX_DEFERRED_HISTORY_ROWS and await conn.fetchval(
                """SELECT count(*)>$2 FROM (SELECT 1 FROM board_history
                WHERE board_id=$1 LIMIT $3) AS bounded""",
                board_id, MAX_DEFERRED_HISTORY_ROWS, MAX_DEFERRED_HISTORY_ROWS + 1)
            if not over_limit:
                mark("history_prune_ms")
                return "defer"
        await prune_history(conn,board_id,version)
        mark("history_prune_ms")
        return "pruned"
    mark("history_prune_ms")
    return None


async def prune_history(conn, board_id, version):
    limit = await conn.fetchval("SELECT CASE WHEN billing_unlimited(owner_id) THEN $2::int ELSE $3::int END FROM boards WHERE id=$1",board_id,HISTORY_LIMIT,FREE_HISTORY_LIMIT)
    if limit is None or version <= limit:
        return
    await conn.execute("""WITH retained AS (
        SELECT max(version) AS target FROM board_history WHERE board_id=$1
        GROUP BY COALESCE(ink_gesture,'revision:'||version::text)
        ORDER BY max(version) DESC LIMIT $2
    ), spans AS (
        SELECT target,(SELECT max(version) FROM board_history
            WHERE board_id=$1 AND checkpoint IS NOT NULL AND version<=target) AS start
        FROM retained
    ), coverage AS (
        SELECT COALESCE(range_agg(int8range(start,target,'[]')) FILTER (WHERE start IS NOT NULL),'{}'::int8multirange) AS versions
        FROM spans
    )
    , victims AS (
        SELECT h.board_id,h.version FROM board_history h CROSS JOIN coverage c
        WHERE h.board_id=$1 AND NOT (c.versions @> h.version)
        FOR UPDATE OF h SKIP LOCKED
    )
    DELETE FROM board_history h USING victims v
    WHERE h.board_id=v.board_id AND h.version=v.version
    """,board_id,limit)


async def prune_pending_history(pool, queue):
    task = queue.next()
    if task is None:
        return False
    board, version = task
    try:
        async with pool.acquire(timeout=1) as conn, conn.transaction():
            await conn.execute("SET LOCAL lock_timeout = '250ms'")
            await conn.execute("SET LOCAL statement_timeout = '2s'")
            # The original SQL sees an atomic committed history snapshot. New
            # append-only versions can only extend the newest retained chain;
            # they cannot make a previously expired target necessary again.
            # No board writer lock is held, and locked history victims are
            # skipped, as in the original synchronous pruning statement.
            await prune_history(conn,board,version)
    except asyncio.CancelledError:
        raise
    except Exception:
        queue.retry(board)
        logging.getLogger("lektrus.history").warning("Deferred history prune retry",exc_info=True)
        return False
    queue.completed(board,version)
    return True


async def read_history_chain(conn, board_id, version):
    # One statement sees an atomic chain even while a worker compacts it.
    return await conn.fetch("""SELECT version,checkpoint,delta FROM board_history
        WHERE board_id=$1 AND version BETWEEN (SELECT max(version) FROM board_history
             WHERE board_id=$1 AND version<=$2 AND checkpoint IS NOT NULL) AND $2 ORDER BY version""", board_id, version)


def replay_history_chain(rows, version):
    if not rows or rows[-1]["version"] != version or rows[0]["checkpoint"] is None or len(rows)>MAX_HISTORY_REPLAY:
        raise HTTPException(404, "Версия не найдена.")
    document = decode(rows[0]["checkpoint"])
    for index, row in enumerate(rows[1:],1):
        if row["version"] != rows[0]["version"]+index or row["delta"] is None:
            raise HTTPException(404, "Версия не найдена.")
        document = apply_delta(document, decode(row["delta"]))
    return document


async def load_history_document(conn, board_id, version):
    rows = await read_history_chain(conn, board_id, version)
    return await asyncio.to_thread(replay_history_chain, rows, version)


async def load_small_cut_base(conn, board_id, version, byte_limit):
    """Bound stale-erase reconstruction before transferring history rows.
    Dense boards defer checkpoints every 30 revisions; the old 16-row cap
    would reject even an intact, modest history between those checkpoints.
    Bound by one checkpoint interval plus two rows AND the byte envelope;
    missing/oversized/noncontiguous history still retains CAS recovery.
    """
    rows = await conn.fetch("""WITH candidate AS MATERIALIZED (
        SELECT version,checkpoint,delta FROM board_history
        WHERE board_id=$1 AND version BETWEEN (
            SELECT max(version) FROM board_history WHERE board_id=$1
            AND version<=$2 AND checkpoint IS NOT NULL) AND $2
        ORDER BY version LIMIT $4
    )
    SELECT version,checkpoint,delta FROM candidate
    WHERE (SELECT COALESCE(sum(octet_length(COALESCE(checkpoint::text,delta::text,''))),0)
           FROM candidate)<=$3
    ORDER BY version""",board_id,version,byte_limit,min(MAX_HISTORY_REPLAY,DEFER_CHECKPOINT_INTERVAL+2))
    try:
        return await asyncio.to_thread(replay_history_chain,rows,version)
    except (HTTPException,ValueError,TypeError):
        return None


def encode_history_checkpoint(rows, version):
    return encode(replay_history_chain(rows, version))


async def compact_history_checkpoint(pool, board_id, version):
    # Reconstruct only from already committed history, never from a newer
    # live board. Do not retain a pool connection during CPU work, acquire
    # the board writer lock, or change the current document/version.
    async with pool.acquire(timeout=1) as conn:
        rows = await read_history_chain(conn, board_id, version)
    if not rows or rows[-1]["version"] != version or rows[-1]["checkpoint"] is not None:
        return False
    try:
        checkpoint = await asyncio.to_thread(encode_history_checkpoint, rows, version)
    except HTTPException as exc:
        # A pruning transaction can remove a now-unneeded target between
        # selection and reading. Never invent a missing checkpoint.
        if exc.status_code == 404:
            return False
        raise
    async with pool.acquire(timeout=1) as conn, conn.transaction():
        await conn.execute("SET LOCAL lock_timeout = '250ms'")
        result = await conn.execute("""UPDATE board_history
            SET checkpoint=$3::jsonb,delta=NULL,checkpoint_pending=FALSE
            WHERE board_id=$1 AND version=$2 AND checkpoint_pending AND checkpoint IS NULL""",
            board_id,version,checkpoint)
    return result == "UPDATE 1"


async def run_history_compactor(pool, prune_queue=None):
    # One low-concurrency worker per API instance. Selection is durable;
    # after a restart the same pending rows are visible. Conditional UPDATE
    # makes overlapping workers harmless, and pruning skips locked victims.
    while True:
        try:
            async with pool.acquire(timeout=1) as conn:
                pending = await conn.fetch("""SELECT board_id,version FROM board_history
                    WHERE checkpoint_pending ORDER BY saved_at,board_id,version LIMIT 4""")
            for row in pending:
                try:
                    await compact_history_checkpoint(pool,row["board_id"],row["version"])
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logging.getLogger("lektrus.history").warning("Deferred checkpoint retry",exc_info=True)
                await asyncio.sleep(.25)
            pruned = await prune_pending_history(pool, prune_queue) if prune_queue is not None else False
            await asyncio.sleep(.5 if pending or pruned else 2)
        except asyncio.CancelledError:
            raise
        except Exception:
            logging.getLogger("lektrus.history").warning("History worker retry",exc_info=True)
            await asyncio.sleep(5)


def make_history_router(current_user, board_access):
    router = APIRouter(prefix="/api/v1")

    @router.get("/boards/{board_id}/history")
    async def list_history(board_id: UUID, request: Request, limit: int = Query(30, ge=1, le=100),
                           user=Depends(current_user)):
        async with request.app.state.pool.acquire() as conn:
            await board_access(conn, board_id, user["id"])
            # A board which has not been edited since migration still shows
            # the current revision, without creating a history row on reads.
            rows = await conn.fetch("""WITH current AS (
                SELECT d.version,d.updated_at,d.updated_by,d.document_metadata,d.document,d.item_order
                FROM board_documents d WHERE board_id=$1
            ), revisions AS (
                SELECT version,saved_at,saved_by,saved_by_name,title,item_count,ink_count,
                       added_count,changed_count,removed_count,ink_gesture FROM board_history WHERE board_id=$1
                UNION ALL
                SELECT d.version,d.updated_at,d.updated_by,COALESCE(u.display_name,'Участник'),
                    COALESCE(d.document_metadata->>'title',d.document->>'title','Доска'),
                    COALESCE(cardinality(d.item_order),jsonb_array_length(d.document->'items'),0),
                    COALESCE(jsonb_array_length(COALESCE(d.document_metadata,d.document)->'ink'),0),0,0,0,NULL
                FROM current d LEFT JOIN account_users u ON u.id=d.updated_by
                WHERE NOT EXISTS(SELECT 1 FROM board_history h WHERE h.board_id=$1 AND h.version=d.version)
            ), grouped AS (
              SELECT *,row_number() OVER(PARTITION BY COALESCE(ink_gesture,'revision:'||version::text) ORDER BY version DESC) AS position
              FROM revisions
            ) SELECT version,saved_at,saved_by,saved_by_name,title,item_count,ink_count,
                     added_count,changed_count,removed_count FROM grouped WHERE position=1
              ORDER BY version DESC LIMIT LEAST($2,CASE WHEN billing_unlimited((SELECT owner_id FROM boards WHERE id=$1)) THEN 100 ELSE 25 END)""", board_id, limit)
        return [{**dict(row), "id": row["version"]} for row in rows]

    @router.get("/boards/{board_id}/ink-vnext/history")
    async def list_vnext_history(board_id: UUID, request: Request, limit: int = Query(30, ge=1, le=100),
                                 user=Depends(current_user)):
        from ink_protocol_fence import read_pilot_epoch
        from fastapi.responses import JSONResponse
        # This is a bounded activity summary, not a document snapshot or the
        # private technical journal. No client events or retry-only batches.
        async with request.app.state.pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            board, role = await board_access(conn, board_id, user["id"], entry_protocol=True)
            try:
                epoch = await read_pilot_epoch(conn, board_id)
            except PermissionError:
                raise HTTPException(409, "Новый режим синхронизации недоступен.")
            rows = await recent_commits(conn, board_id, epoch, limit)
            checkpoint = None
            if can_create_snapshot(request) and role == "owner" and board["native_ink"]:
                checkpoint = await conn.fetchval(
                    "SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1", board_id)
        entries=[]
        for row in rows:
            count,first,last=(decode(row[key]) for key in ("count","first_sequence","last_sequence"))
            if not all(type(v) is int for v in (count,first,last)) or not 1<=first<=last<=2**53-1 or not 1<=count<=last-first+1:
                continue
            entries.append({"id":row["id"],"recorded_at":row["created_at"].isoformat(),"author":row["author"],
                "operation_count":count,"first_sequence":first,"last_sequence":last})
        response = {"entries":entries,"retention_days":7,"complete":False}
        if checkpoint is not None:
            response["snapshot"] = {"epoch":epoch, "checkpoint":checkpoint}
        return JSONResponse(response,headers={"Cache-Control":"no-store"})

    def can_create_snapshot(request):
        gateway = getattr(request.app.state, "ink_vnext_gateway", None)
        return gateway is not None and gateway.new_boards and not request.app.state.ink_vnext_creation_paused

    async def recent_commits(conn, board_id, epoch, limit):
        return await conn.fetch("""SELECT j.id,j.created_at,COALESCE(u.display_name,'Участник') AS author,
                    j.event->'count' AS count,j.event->'first_ink_sequence' AS first_sequence,
                    j.event->'last_ink_sequence' AS last_sequence
                FROM board_sync_journal j LEFT JOIN account_users u ON u.id=j.actor_id
                WHERE j.board_id=$1 AND j.source='server' AND j.created_at>=now()-interval '7 days'
                    AND j.event @> jsonb_build_object('event','vnext_commit_batch','engine','vnext','epoch',$2::bigint)
                    AND jsonb_typeof(j.event->'count')='number' AND j.event->'count'>'0'::jsonb
                ORDER BY j.id DESC LIMIT LEAST($3,CASE WHEN billing_unlimited((SELECT owner_id FROM boards WHERE id=$1)) THEN 100 ELSE 25 END)""",
                board_id, epoch, limit)

    @router.post("/boards/{board_id}/ink-vnext/replace")
    async def replace_vnext_board(board_id: UUID, request: Request,
                                  epoch: int = Query(ge=1,le=2**53-1), head: int = Query(ge=1,le=2**53-1),
                                  revision: int = Query(ge=0,le=2**53-1), initial: bool = False, user=Depends(current_user)):
        from ink_native_replace import replace_document, MAX_DOCUMENT_BYTES
        import asyncpg
        if not can_create_snapshot(request):
            raise HTTPException(409,"Импорт временно недоступен.")
        async with request.app.state.pool.acquire() as conn:
            board,role = await board_access(conn,board_id,user["id"],entry_protocol=True)
            if role!="owner":
                raise HTTPException(403,"Импорт доступен только владельцу.")
            if not board["native_ink"]:
                raise HTTPException(409,"Для этой доски импорт недоступен.")
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw)+len(chunk)>MAX_DOCUMENT_BYTES:
                raise HTTPException(413,"Документ превышает допустимый размер.")
            raw.extend(chunk)
        files = []
        committed = False
        try:
            async with request.app.state.pool.acquire() as conn, conn.transaction():
                result = await replace_document(conn,board_id,user["id"],epoch,head,revision,raw,files,board_access,
                                                initial=initial,admin=user["is_admin"])
            committed = True
            return result
        except (asyncpg.LockNotAvailableError, asyncpg.DeadlockDetectedError) as exc:
            raise HTTPException(409,"Доска занята. Повторите импорт.") from exc
        except (ValueError, KeyError, TypeError, RecursionError, OverflowError, PermissionError, OSError) as exc:
            logging.getLogger(__name__).info("Native import refused for board %s (%s)",board_id,type(exc).__name__)
            raise HTTPException(409,"Не удалось проверить документ, права или вложения. Доска сохранена без изменений.") from exc
        finally:
            if not committed:
                for path in files:
                    path.unlink(missing_ok=True)

    @router.post("/boards/{board_id}/ink-vnext/snapshot", status_code=201)
    async def copy_vnext_snapshot(board_id: UUID, request: Request, epoch: int = Query(ge=1,le=2**53-1),
                                  entry: int | None = Query(None,ge=1,le=2**53-1), user=Depends(current_user)):
        from ink_native_snapshot import create_snapshot
        files = []
        committed = False
        try:
            async with request.app.state.pool.acquire() as conn, conn.transaction(isolation="repeatable_read"):
                board, role = await board_access(conn, board_id, user["id"], entry_protocol=True)
                if role != "owner":
                    raise HTTPException(403, "Восстанавливать доску может только владелец.")
                if not board["native_ink"] or not can_create_snapshot(request):
                    raise HTTPException(409, "Создание копии в новом режиме недоступно.")
                # Limit memory use on small instances. No lock on the live source stream.
                if not await conn.fetchval("SELECT pg_try_advisory_xact_lock(hashtext('lektrus.native.snapshot'))"):
                    raise HTTPException(409, "Уже создаётся копия. Повторите через минуту.")
                sequence = None
                if entry is not None:
                    rows = await recent_commits(conn, board_id, epoch, 100)
                    selected = next((r for r in rows if r["id"] == entry), None)
                    if selected is None:
                        raise HTTPException(409, "Запись уже недоступна. Обновите историю.")
                    sequence = decode(selected["last_sequence"])
                    if type(sequence) is not int or not 1 <= sequence <= 2**53-1:
                        raise HTTPException(409, "Версия недоступна.")
                result = await create_snapshot(conn, board_id, user["id"], epoch, sequence, files)
            committed = True
            return result
        except (ValueError, KeyError, OSError) as exc:
            logging.getLogger(__name__).exception("Native snapshot refused for board %s", board_id)
            raise HTTPException(409, "Не удалось проверить все данные версии. Копия не создана.") from exc
        finally:
            if not committed:
                for path in files:
                    path.unlink(missing_ok=True)

    @router.get("/boards/{board_id}/history/{version}")
    async def get_version(board_id: UUID, version: int, request: Request, user=Depends(current_user)):
        async with request.app.state.pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            _, role = await board_access(conn, board_id, user["id"])
            if role != "owner" and not user["is_admin"] and not (
                role == "editor" and user["account_role"] == "teacher" and user["teacher_status"] == "approved"
                and await conn.fetchval("SELECT participant_role FROM board_members WHERE board_id=$1 AND user_id=$2",board_id,user["id"]) == "co_teacher"
            ):
                raise HTTPException(403, "Восстановление версии доступно преподавателю.")
            current = await conn.fetchval("SELECT version FROM board_documents WHERE board_id=$1", board_id)
            if current is None or not 1 <= version <= current:
                raise HTTPException(404, "Версия не найдена.")
            if version == current:
                return decode(await conn.fetchval("SELECT lektrus_board_document(d) FROM board_documents d WHERE board_id=$1", board_id))
            unlimited = await conn.fetchval("SELECT billing_unlimited(owner_id) FROM boards WHERE id=$1",board_id)
            first = await retained_history_versions(conn,board_id,HISTORY_LIMIT if unlimited else FREE_HISTORY_LIMIT)
            if first is None or version < first:
                if not unlimited and version >= max(1,current-HISTORY_LIMIT+1):
                    from billing import limit_detail
                    raise HTTPException(409, limit_detail("history"))
                raise HTTPException(404, "Версия не найдена.")
            return await load_history_document(conn,board_id,version)

    return router
