"""Process-local lifetime and resource limits for experimental ink rooms.

The embedding application owns one registry per process, admits a socket
only after authenticated board access, keeps its lease until all socket
tasks finish, periodically calls reap_idle(), then closes the registry
before the pool. No production route or schema migration is installed.
"""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from uuid import UUID

from ink_journal import InkJournalError
from ink_room import InkRoom
from ink_pool_admission import InkPoolAdmission
from ink_participant_seats import InkParticipantSeats


@dataclass(slots=True)
class _Entry:
    room: InkRoom
    leases: int = 0
    idle_since: float = 0.0


class InkRoomRegistry:
    def __init__(self,pool,*,max_rooms=64,max_connections=256,
                 max_room_connections=64,idle_seconds=30,
                 max_checkpoints=2,max_snapshots=2,room_options=None,object_motion_boards=None):
        if not (type(max_rooms) is int and 1<=max_rooms<=1024
                and type(max_connections) is int and 1<=max_connections<=4096
                and type(max_room_connections) is int and 1<=max_room_connections<=256
                and type(max_checkpoints) is int and 1<=max_checkpoints<=16
                and type(max_snapshots) is int and 1<=max_snapshots<=16
                and 0<=idle_seconds<=600):
            raise ValueError("invalid_registry_limits")
        self.pool=pool
        self._pool_admission=InkPoolAdmission(pool)
        self.participant_seats=InkParticipantSeats()
        self.max_rooms=max_rooms
        self.max_connections=max_connections
        self.max_room_connections=max_room_connections
        self.idle_seconds=idle_seconds
        self._slots=asyncio.Semaphore(max_checkpoints)
        self._snapshot_slots=asyncio.Semaphore(max_snapshots)
        self._room_options=dict(room_options or {})
        if any(key in self._room_options for key in ("checkpoint_slots","snapshot_slots","max_subscribers","pool_admission")):
            raise ValueError("registry_owns_room_limits")
        self._motion_boards=None if object_motion_boards is None else frozenset(object_motion_boards)
        if self._motion_boards is not None and ("object_motion" in self._room_options or
                any(not isinstance(board,UUID) for board in self._motion_boards)):
            raise ValueError("invalid_registry_motion_boards")
        self._entries: dict[UUID,_Entry]={}
        self._connections=0
        self._lock=asyncio.Lock()
        self._closed=False

    def _idle_entries(self):
        return sorted(
            ((key,entry) for key,entry in self._entries.items()
             if entry.leases==0 and entry.room.quiescent),
            key=lambda item:item[1].idle_since)

    async def _remove_idle(self,key,entry):
        # Called with the registry lock; only quiescent rooms can be removed.
        # No network or ongoing compaction is awaited under this lock.
        if self._entries.get(key) is not entry or entry.leases or not entry.room.quiescent:
            return False
        await entry.room.aclose()
        del self._entries[key]
        return True

    async def reap_idle(self):
        async with self._lock:
            now=asyncio.get_running_loop().time()
            removed=0
            for key,entry in self._idle_entries():
                if now-entry.idle_since>=self.idle_seconds:
                    removed+=int(await self._remove_idle(key,entry))
            return removed

    @asynccontextmanager
    async def lease(self,board_id: UUID) -> AsyncIterator[InkRoom]:
        if not isinstance(board_id,UUID):
            raise InkJournalError("invalid_room_board")
        async with self._lock:
            if self._closed:
                raise InkJournalError("registry_closed")
            if self._connections>=self.max_connections:
                raise InkJournalError("registry_connection_capacity")
            entry=self._entries.get(board_id)
            if entry is None:
                if len(self._entries)>=self.max_rooms:
                    for key,idle in self._idle_entries():
                        if await self._remove_idle(key,idle):
                            break
                if len(self._entries)>=self.max_rooms:
                    raise InkJournalError("registry_room_capacity")
                options=dict(self._room_options)
                if self._motion_boards is not None:
                    options["object_motion"]=board_id in self._motion_boards
                entry=_Entry(InkRoom(self.pool,board_id,
                    max_subscribers=self.max_room_connections,
                    checkpoint_slots=self._slots,snapshot_slots=self._snapshot_slots,
                    pool_admission=self._pool_admission,**options))
                self._entries[board_id]=entry
            if entry.leases>=self.max_room_connections:
                raise InkJournalError("registry_board_connection_capacity")
            entry.leases+=1
            self._connections+=1
        try:
            yield entry.room
        finally:
            # Mutate only counters/timestamp, no await needed. All operations
            # run on the owning event loop, including cancellation cleanup.
            entry.leases-=1
            self._connections-=1
            if entry.leases==0:
                entry.idle_since=asyncio.get_running_loop().time()

    def board_busy(self,board_id):
        # Called on the owning event loop; the database epoch remains the
        # authoritative fence against concurrent handshakes or delayed writes.
        entry=self._entries.get(board_id)
        return entry is not None and entry.leases>0

    def stats(self):
        return {"rooms":len(self._entries),"connections":self._connections,
                "active_rooms":sum(entry.leases>0 for entry in self._entries.values())}

    async def aclose(self):
        async with self._lock:
            if self._connections:
                raise InkJournalError("registry_has_active_leases")
            self._closed=True
            entries=tuple(self._entries.values())
            # Retain entries until shutdown succeeds so cancelled shutdown
            # can be retried, rather than orphaning a maintenance task.
        await asyncio.gather(*(entry.room.aclose() for entry in entries))
        async with self._lock:
            self._entries.clear()
