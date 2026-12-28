"""Bounded experimental room, shared journal reads, independent delivery.

Cache contains trusted immutable journal pages only, never authorization.
Every subscriber is reauthorized separately before any delivery or idle
poll; the public socket also checks immediately before transport send.
The embedding application owns the room lifetime and must await aclose().
"""
from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager, nullcontext
import logging
import sys
from uuid import UUID

from ink_journal import (Authorize, AuthorizeRead, InkJournalError, JournalPage,
                         MAX_TAIL, MAX_PAGE_RECORDS, MAX_PAGE_BYTES, append_batch, compact, read_page)
from ink_operations import MAX_SEQUENCE
from ink_diagnostics import InkDiagnostics
from ink_write_diagnostics import InkWriteDiagnostics,write_context,write_phase
from ink_wakeup_watermark import CommitWakeupWatermark
from ink_pool_admission import InkPoolAdmission
from ink_snapshot_cache import InkSnapshotCache

log=logging.getLogger("lektrus.ink_room")
# A room is a trusted internal reader. This callback is never reachable from
# the public API; deliver() independently requires the real actor policy.
async def _trusted_read(conn,board_id,actor):
    pass


class SingleStatementWatermark:
    """Trusted callback reading session, fence and cursor in one SQL snapshot."""
    def __init__(self, query):
        self.query=query

    def __call__(self, conn, board, actor):
        return self.query(conn,board,actor)


class InkRoom:
    """One bounded shared page cache, no transport in the writer path.

    A slow receiver cannot hold the read lock during transport I/O. Pages
    are immutable committed prefixes, keyed by their transaction-end cursor.
    A fresh stream watermark prevents reuse across external compaction or
    newer external commits. Pages also expire on the polling interval.
    Known appends wake readers but need not discard immutable prefixes;
    unknown invalidations (including compaction) clear the cache.
    """

    def __init__(self,pool,board_id: UUID,*,max_writers=32,max_subscribers=64,
                 poll_seconds=0.25,send_timeout=2.0,cache_pages=4,
                 checkpoint_threshold=MAX_TAIL//2,checkpoint_slots: asyncio.Semaphore | None=None,
                 snapshot_slots: asyncio.Semaphore | None=None,
                 pool_admission: InkPoolAdmission | None=None,object_motion=False):
        if not (1<=max_writers<=128 and 1<=max_subscribers<=256
                and 0<poll_seconds<=10 and 0<send_timeout<=30
                and type(cache_pages) is int and 1<=cache_pages<=8
                and type(checkpoint_threshold) is int and 1<=checkpoint_threshold<MAX_TAIL):
            raise ValueError("invalid_room_limits")
        if type(object_motion) is not bool:
            raise ValueError("invalid_object_motion_mode")
        self.object_motion=object_motion
        self.pool=pool
        self._pool_admission=pool_admission if pool_admission is not None else InkPoolAdmission(pool)
        self.board_id=board_id
        self.max_writers=max_writers
        self.max_subscribers=max_subscribers
        self.poll_seconds=poll_seconds
        self.send_timeout=send_timeout
        self._writers=0
        self._wakeups: set[asyncio.Event]=set()
        # Active sockets only. Preview delivery never enters the journal.
        self.physical_previews = {}
        self._commit_wakeup=CommitWakeupWatermark()
        self._write_lock=asyncio.Lock()
        self._read_lock=asyncio.Lock()
        self._cache_pages=cache_pages
        self._pages: OrderedDict[int,tuple[float,JournalPage]]=OrderedDict()
        self._cache_epoch=0
        self._closed=False
        self._checkpoint_threshold=checkpoint_threshold
        self._checkpoint_slots=checkpoint_slots if checkpoint_slots is not None else asyncio.Semaphore(1)
        self._snapshot_slots=snapshot_slots if snapshot_slots is not None else asyncio.Semaphore(1)
        self._snapshot_cache=InkSnapshotCache()
        self._checked_head=0
        self._maintenance: asyncio.Task | None=None
        self._maintenance_requested=False
        self._retry_after=0.0
        self._counters={"authorized_reads":0,"idle_pages":0,"cache_hits":0,"page_fetches":0,
                        "covered_wakeups":0}
        self._diagnostics=InkDiagnostics()
        self._write_diagnostics=InkWriteDiagnostics()
        self._resnapshot_reasons: dict[str,int]={}

    def _observe(self,phase,seconds,failed=False,*,error=None):
        self._diagnostics.observe(phase,seconds,failed,error=error)

    async def _bounded(self,scope,work):
        async def run():
            async with self._diagnostics.budget(scope,self.send_timeout):
                return await work()
        # Retain an independently cancelled delivery child, as wait_for did.
        return await asyncio.create_task(run())

    @asynccontextmanager
    async def _delivery_slot(self,kind):
        clock=asyncio.get_running_loop().time
        started=clock()
        phase=kind+"_admission"
        async with AsyncExitStack() as stack:
            try:
                with self._diagnostics.phase(phase):
                    await stack.enter_async_context(self._pool_admission.slot(kind))
            except BaseException as error:
                self._observe(phase,clock()-started,error=error)
                raise
            self._observe(phase,clock()-started)
            yield

    @asynccontextmanager
    async def _connection(self,phase):
        # Admission covers pool acquire, authorization and release, never
        # transport I/O or waiting for the shared payload read lock.
        async with AsyncExitStack() as stack:
            if phase in ("read","send"):
                await stack.enter_async_context(self._delivery_slot(phase))
            yield await stack.enter_async_context(self._pooled_connection(phase))

    @asynccontextmanager
    async def _pooled_connection(self,phase):
        clock=asyncio.get_running_loop().time
        started=clock()
        manager=self.pool.acquire()
        try:
            with self._diagnostics.phase(phase+"_pool"):
                conn=await manager.__aenter__()
        except BaseException as error:
            self._observe(phase+"_pool",clock()-started,error=error)
            raise
        self._observe(phase+"_pool",clock()-started)
        held=clock()
        async def release(exc_info):
            releasing=clock()
            try:
                with self._diagnostics.phase(phase+"_release"):
                    result=await manager.__aexit__(*exc_info)
            except BaseException as error:
                self._observe(phase+"_release",clock()-releasing,error=error)
                raise
            self._observe(phase+"_release",clock()-releasing)
            return result
        try:
            with self._diagnostics.phase(phase+"_held"):
                yield conn
        except BaseException as error:
            self._observe(phase+"_held",clock()-held,error=error)
            if not await release(sys.exc_info()):
                raise
        else:
            self._observe(phase+"_held",clock()-held)
            await release((None,None,None))

    def metrics(self):
        """Bounded process-local diagnostics; not public wire telemetry."""
        return {**self._counters,"resnapshot_reasons":dict(self._resnapshot_reasons),"pool_admission":{"read_limit":self._pool_admission.read_limit,
            "delivery_limit":self._pool_admission.delivery_limit},**self._diagnostics.metrics()}

    def _invalidate(self,head=None):
        self._commit_wakeup.mark(head)
        if head is None:
            # Compaction/unknown invalidation can change the readable
            # prefix boundary. Do not retain or reinsert in-flight pages.
            self._cache_epoch+=1
            self._pages.clear()
        # A known append only extends the immutable journal. Each reader
        # still checks fresh actor authorization and the MVCC watermark.
        # A page with an older head cannot satisfy a newer watermark.
        for wake in tuple(self._wakeups):
            wake.set()

    async def _shared_page(self,actor,after,authorize,*,read_watermark=None):
        if (not callable(authorize) or not isinstance(actor,UUID)
                or type(after) is not int or not 0<=after<=MAX_SEQUENCE):
            raise InkJournalError("invalid_read_cursor")
        # No DB connection is held while waiting for the shared read lock.
        # Read fresh authorization and the small stream watermark together.
        # Another process can compact without invalidating our local cache.
        # A cached pre-compaction page must never mask a stale cursor.
        # A single SELECT already has one MVCC snapshot. Keep the explicit
        # transaction for all policies that may execute multiple statements.
        async with self._connection("read") as conn, (
            nullcontext() if isinstance(read_watermark,SingleStatementWatermark)
            else conn.transaction(isolation="repeatable_read",readonly=True)
        ):
            if read_watermark is None:
                with self._diagnostics.phase("read_authorize"):
                    await authorize(conn,self.board_id,actor)
                with self._diagnostics.phase("read_watermark"):
                    stream=await conn.fetchrow(
                        "SELECT head,checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",
                        self.board_id)
            else:
                # The trusted gateway callback includes actor authorization
                # and the full protocol fence. Keep the same MVCC snapshot.
                with self._diagnostics.phase("read_authorize_watermark"):
                    stream=await read_watermark(conn,self.board_id,actor)
        self._counters["authorized_reads"]+=1
        if self._closed:
            raise InkJournalError("room_closed")
        if stream is None:
            raise InkJournalError("stream_not_initialized")
        if after>stream["head"]:
            raise InkJournalError("future_read_cursor")
        if after<stream["checkpoint_sequence"]:
            return JournalPage(stream["head"],after,(),True)
        if after==stream["head"]:
            # The authenticated MVCC watermark already proves this cursor is
            # caught up. Do not acquire another connection/read the same head.
            # A racing local commit sets deliver's wake event; external commits
            # are caught by the next fresh authorization/watermark poll.
            self._counters["idle_pages"]+=1
            return JournalPage(stream["head"],after,())
        with self._diagnostics.phase("read_lock"):
            return await self._payload_page(actor,after,stream)

    def _remember_page(self,after,page):
        self._pages[after]=(asyncio.get_running_loop().time()+self.poll_seconds,page)
        self._pages.move_to_end(after)
        while len(self._pages)>self._cache_pages:
            self._pages.popitem(last=False)

    def _joined_page(self,after,head,now):
        # A burst can commit several complete groups before a reader wakes.
        # Only join a contiguous, unexpired prefix ending at its fresh head.
        batches=[]
        cursor=after
        count=size=0
        while cursor<head:
            cached=self._pages.get(cursor)
            if cached is None or cached[0]<=now:
                return None
            page=cached[1]
            if not cursor<page.next_sequence<=head or page.snapshot_required:
                return None
            for batch in page.batches:
                count+=len(batch)
                # Conservative UTF-8 upper bound. Let the ordinary SQL reader
                # handle large pages, including oversized atomic cut groups.
                size+=sum(160+4*(len(r.payload_json)+len(r.public_effect_json or "")) for r in batch)
                if count>MAX_PAGE_RECORDS or size>MAX_PAGE_BYTES:
                    return None
                batches.append(batch)
            cursor=page.next_sequence
        return JournalPage(head,cursor,tuple(batches))

    def _cached_payload(self,after,head):
        # Called only after the actor's fresh authorization and watermark.
        # No await: close/invalidation, expiry and the LRU update cannot
        # interleave with this lookup on the room's event loop.
        if self._closed:
            raise InkJournalError("room_closed")
        cached=self._pages.get(after)
        now=asyncio.get_running_loop().time()
        if cached is None or cached[0]<=now:
            return None
        page=cached[1] if cached[1].head>=head else self._joined_page(after,head,now)
        if page is not None:
            self._pages.move_to_end(after)
            self._counters["cache_hits"]+=1
        return page

    async def _payload_page(self,actor,after,stream):
        # Only misses need the shared fetch lock. An already authorized
        # reader with a sufficient immutable prefix must not queue behind
        # a fetch for another cursor or a newer watermark.
        cached=self._cached_payload(after,stream["head"])
        if cached is not None:
            return cached
        async with self._read_lock:
            # Recheck after waiting: another reader may have filled the
            # cache, or compaction/close may have invalidated it.
            cached=self._cached_payload(after,stream["head"])
            if cached is not None:
                return cached
            epoch=self._cache_epoch
            self._counters["page_fetches"]+=1
            async with self._delivery_slot("payload"):
                with self._diagnostics.phase("read_page"):
                    page=await read_page(self.pool,self.board_id,actor,after,authorize=_trusted_read)
            # A known append racing this read preserves the committed
            # prefix. Other readers with the same fresh watermark may
            # reuse it; readers observing a newer head must fetch again.
            # Unknown invalidation/compaction still prevents reinsertion.
            if epoch==self._cache_epoch and not self._closed:
                self._remember_page(after,page)
            return page

    def _request_maintenance(self,head=None,*,urgent=False):
        if self._closed:
            return
        if not urgent and (head is None or head<self._checked_head+self._checkpoint_threshold):
            return
        self._maintenance_requested=True
        if self._maintenance is None and asyncio.get_running_loop().time()>=self._retry_after:
            self._maintenance=asyncio.create_task(self._maintain())

    async def _maintain(self):
        with self._diagnostics.context("maintenance"):
            await self._maintain_loop()

    async def _maintain_loop(self):
        # Only one compactor per room. compact() uses a consistent prefix
        # and a conditional install, so another process cannot regress it.
        try:
            while self._maintenance_requested and not self._closed:
                self._maintenance_requested=False
                async with self._connection("maintenance") as conn:
                    row=await conn.fetchrow(
                        "SELECT head,checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",
                        self.board_id)
                if row is None:
                    return
                self._checked_head=row["checkpoint_sequence"]
                if row["head"]-row["checkpoint_sequence"]>=self._checkpoint_threshold:
                    async with self._checkpoint_slots:
                        if self._closed:
                            return
                        await compact(self.pool,self.board_id)
                    async with self._connection("maintenance") as conn:
                        watermark=await conn.fetchval(
                            "SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",
                            self.board_id)
                    if watermark is not None:
                        self._checked_head=watermark
                    self._invalidate()
                self._retry_after=0.0
        except asyncio.CancelledError:
            raise
        except Exception:
            # Leave durable data alone; bounded retries on subsequent writes.
            # Hard MAX_TAIL still refuses new work rather than losing it.
            self._retry_after=asyncio.get_running_loop().time()+1.0
            log.exception("Experimental ink checkpoint failed")
        finally:
            self._maintenance=None

    async def submit(self,actor: UUID,frames,*,authorize: Authorize,authorize_batch=None,pilot_epoch=None,
                     authorize_object_motion=None,request_id=None,write_phases=None):
        if authorize_object_motion is not None and not self.object_motion:
            raise InkJournalError("object_motion_not_enabled")
        if self._closed:
            raise InkJournalError("room_closed")
        if self._writers>=self.max_writers:
            raise InkJournalError("room_busy")
        self._writers+=1
        try:
            with self._write_diagnostics.batch(frames) as phases:
                async with write_context(self._write_lock,"room_lock_wait","room_lock_release"):
                    if self._closed:
                        raise InkJournalError("room_closed")
                    cache_epoch=self._cache_epoch
                    draw_pages=[]
                    try:
                        with write_phase("append_total"):
                            receipts=await append_batch(self.pool,self.board_id,actor,frames,authorize=authorize,
                                **({"_draw_pages":draw_pages} if self.object_motion and pilot_epoch is not None else {}),
                                **({"authorize_batch":authorize_batch} if authorize_batch is not None else {}),
                                **({"pilot_epoch":pilot_epoch} if pilot_epoch is not None else {}),
                                **({"authorize_object_motion":authorize_object_motion} if authorize_object_motion is not None else {}),
                                **({"request_id":request_id} if request_id is not None else {}))
                    except InkJournalError as exc:
                        if str(exc)=="checkpoint_required":
                            self._request_maintenance(urgent=True)
                        raise
                    if draw_pages and not self._closed and cache_epoch==self._cache_epoch:
                        page=draw_pages[0]
                        self._remember_page(page.batches[0][0].sequence-1,page)
                    if any(not receipt.duplicate for receipt in receipts):
                        self._invalidate(max(receipt.sequence for receipt in receipts if not receipt.duplicate))
                    self._request_maintenance(max(r.sequence for r in receipts))
                    return receipts
        finally:
            self._writers-=1
            if write_phases is not None:
                write_phases.update(phases)

    async def deliver(self,actor: UUID,after: int,*,authorize: AuthorizeRead,
                      send: Callable[[JournalPage],Awaitable[None]],
                      caught_up: Callable[[int],Awaitable[None]] | None = None,
                      read_watermark: Callable | None = None) -> None:
        if self._closed:
            raise InkJournalError("room_closed")
        if len(self._wakeups)>=self.max_subscribers:
            raise InkJournalError("room_subscriber_capacity")
        wake=asyncio.Event()
        self._wakeups.add(wake)
        try:
            while not self._closed:
                wake.clear()
                unknown_before=self._commit_wakeup.unknown_epoch
                # Bound pool, authorization, read-lock and query stalls alike.
                # The socket maps expiry to retryable 1013; no stale auth used.
                page=await self._bounded("read",lambda:self._shared_page(actor,after,authorize,
                    **({"read_watermark":read_watermark} if read_watermark is not None else {})))
                if page.snapshot_required:
                    await self._bounded("delivery_send",lambda:send(page))
                    return
                if page.batches:
                    await self._bounded("delivery_send",lambda:send(page))
                    after=page.next_sequence
                    if after<page.head:
                        continue
                if caught_up is not None:
                    await self._bounded("caught_up",lambda:caught_up(after))
                    caught_up=None
                # A local commit may have set wake while the read or send
                # was in flight, although this subscriber already received
                # that very prefix. Do not query PostgreSQL again solely
                # for that covered notification. A newer commit or unknown
                # invalidation remains pending. No await between checking
                # and clearing the event; periodic authorization is intact.
                if self._commit_wakeup.consume_covered(wake,after,unknown_before):
                    self._counters["covered_wakeups"]+=1
                try:
                    await asyncio.wait_for(wake.wait(),timeout=self.poll_seconds)
                except asyncio.TimeoutError:
                    pass
        finally:
            self._wakeups.discard(wake)

    @property
    def quiescent(self):
        return self._writers==0 and not self._wakeups and self._maintenance is None

    async def aclose(self):
        self._closed=True
        self._snapshot_cache.close()
        self._invalidate()
        # Wait for the active writer and let a running compaction finish.
        # Cancelling asyncio.to_thread cannot stop its underlying CPU work,
        # so cancellation must not release a shared checkpoint slot early.
        # The owner must close network leases before shutting down the room.
        async with self._write_lock:
            task=self._maintenance
        if task is not None:
            await asyncio.shield(task)
