"""Bounded server-side delivery for the experimental ink journal.

Trusted internal subscribers only: JournalPage contains authoritative raw
operations for a replica, NOT a public WebSocket client message. The public
adapter must send sanitized geometry effects and capability-negotiated
snapshots, and enforce production session/role checks.
"""
from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from uuid import UUID

from ink_journal import (Authorize, AuthorizeRead, InkJournalError, JournalPage,
                         append_batch, read_page)


class InkRoom:
    """No slow subscriber can delay a durable writer or another subscriber.

    Each receiver pulls bounded committed pages using its own cursor.
    Notifications are coalesced wakeups, not an unbounded operation queue;
    lost wakeups or commits in another process are recovered by polling.
    A failed send terminates the subscription; its caller reconnects using
    the last applied transaction-end cursor. A transport ACK is not assumed.
    """

    def __init__(self,pool,board_id: UUID,*,max_writers=32,max_subscribers=64,
                 poll_seconds=0.25,send_timeout=2.0):
        if not (1<=max_writers<=128 and 1<=max_subscribers<=256
                and 0<poll_seconds<=10 and 0<send_timeout<=30):
            raise ValueError("invalid_room_limits")
        self.pool=pool
        self.board_id=board_id
        self.max_writers=max_writers
        self.max_subscribers=max_subscribers
        self.poll_seconds=poll_seconds
        self.send_timeout=send_timeout
        self._writers=0
        self._wakeups: set[asyncio.Event]=set()
        self._write_lock=asyncio.Lock()

    async def submit(self,actor: UUID,frames,*,authorize: Authorize):
        # Admission is synchronous before the first await: bound the count of
        # accepted coroutines, including the active writer. Caller retains
        # its durable outbox on overload or uncertain commit outcome.
        if self._writers>=self.max_writers:
            raise InkJournalError("room_busy")
        self._writers+=1
        try:
            async with self._write_lock:
                receipts=await append_batch(self.pool,self.board_id,actor,frames,authorize=authorize)
                for wake in tuple(self._wakeups):
                    wake.set()
                return receipts
        finally:
            self._writers-=1

    async def deliver(self,actor: UUID,after: int,*,authorize: AuthorizeRead,
                      send: Callable[[JournalPage],Awaitable[None]],
                      caught_up: Callable[[int],Awaitable[None]] | None = None) -> None:
        if len(self._wakeups)>=self.max_subscribers:
            raise InkJournalError("room_subscriber_capacity")
        wake=asyncio.Event()
        self._wakeups.add(wake)
        try:
            while True:
                # Clear before reading; commits occurring during a read/send
                # set the event again. Database is the source of truth.
                wake.clear()
                page=await read_page(self.pool,self.board_id,actor,after,authorize=authorize)
                if page.snapshot_required:
                    await asyncio.wait_for(send(page),timeout=self.send_timeout)
                    return
                if page.batches:
                    await asyncio.wait_for(send(page),timeout=self.send_timeout)
                    after=page.next_sequence
                    if after<page.head:
                        continue
                if caught_up is not None:
                    await asyncio.wait_for(caught_up(after),timeout=self.send_timeout)
                    caught_up=None
                try:
                    await asyncio.wait_for(wake.wait(),timeout=self.poll_seconds)
                except asyncio.TimeoutError:
                    pass
        finally:
            self._wakeups.discard(wake)
