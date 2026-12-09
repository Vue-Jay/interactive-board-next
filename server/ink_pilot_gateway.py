"""Explicit isolated ink-only WebSocket gateway, never auto-mounted.

Caller must guarantee an exclusive protocol boundary for the allowlisted
boards and provide the full write policy (including any object/seat locks).
The registry and pre-authentication budget are process-local. Do not mount
this on the existing production API until migration and admission are ready.
"""
from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from uuid import UUID

from fastapi import WebSocket
from ink_socket import SocketIdentity, _serve_ink_socket
from ink_room_registry import InkRoomRegistry


class InkPilotGateway:
    def __init__(self,registry: InkRoomRegistry,*,boards: frozenset[UUID],
                 allowed_origins: frozenset[str],
                 authenticate: Callable[[UUID,str],Awaitable[SocketIdentity]],
                 max_handshakes: int=32, require_frozen_legacy: bool=False):
        if (not boards or any(not isinstance(board,UUID) for board in boards)
                or not allowed_origins or any(not isinstance(origin,str) or not origin for origin in allowed_origins)
                or not callable(authenticate) or type(require_frozen_legacy) is not bool
                or type(max_handshakes) is not int or not 1<=max_handshakes<=256):
            raise ValueError("invalid_ink_pilot_gateway")
        self.registry=registry
        self.boards=frozenset(boards)
        self.origins=frozenset(allowed_origins)
        self.authenticate=authenticate
        self.max_handshakes=max_handshakes
        self.require_frozen_legacy=require_frozen_legacy
        self._handshakes=0
        self._closed=False
        self._tasks:set[asyncio.Task]=set()

    async def serve(self,ws: WebSocket,board_id: UUID):
        if (board_id not in self.boards or ws.headers.get("origin") not in self.origins):
            await ws.close(code=4403)
            return
        if self._closed or self._handshakes>=self.max_handshakes:
            await ws.close(code=1013)
            return
        task=asyncio.current_task()
        assert task is not None
        self._tasks.add(task)
        self._handshakes+=1
        pending=True
        def admitted():
            nonlocal pending
            if pending:
                pending=False
                self._handshakes-=1
        async def authenticate(token):
            identity=await self.authenticate(board_id,token)
            if self.require_frozen_legacy:
                # The explicit disposable pilot may only admit boards whose
                # legacy writes are blocked by the experimental DB triggers.
                async with self.registry.pool.acquire() as conn:
                    frozen=await conn.fetchval("""SELECT b.ink_vnext_legacy_frozen
                        AND s.writer_mode='isolated_test' AND s.mixed_order_auto
                        FROM boards b JOIN ink_vnext_streams s ON s.board_id=b.id
                        WHERE b.id=$1""",board_id)
                if frozen is not True:
                    raise PermissionError("pilot_legacy_not_frozen")
            return identity
        try:
            await _serve_ink_socket(ws,pool=self.registry.pool,board_id=board_id,
                acquire_room=lambda:self.registry.lease(board_id),
                allowed_origins=self.origins,
                authenticate=authenticate,
                on_admitted=admitted,participant_seats=self.registry.participant_seats)
        finally:
            admitted()
            self._tasks.discard(task)

    def stats(self):
        return {**self.registry.stats(),"handshakes":self._handshakes,
                "socket_tasks":len(self._tasks)}

    async def reap_idle(self):
        return await self.registry.reap_idle()

    async def aclose(self):
        # Shutdown rejects new admission, cancels even unauthenticated
        # handshakes, waits for reader/delivery cleanup and lease release.
        self._closed=True
        caller=asyncio.current_task()
        if caller in self._tasks:
            raise RuntimeError("gateway_shutdown_from_socket")
        tasks=tuple(self._tasks)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks,return_exceptions=True)
        await self.registry.aclose()
