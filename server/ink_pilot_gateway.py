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
from ink_protocol_fence import read_pilot_epoch, require_pilot_epoch, require_unversioned_stream, read_fenced_watermark


class InkPilotGateway:
    def __init__(self,registry: InkRoomRegistry,*,boards: frozenset[UUID],
                 allowed_origins: frozenset[str],
                 authenticate: Callable[[UUID,str],Awaitable[SocketIdentity]],
                 max_handshakes: int=32, require_frozen_legacy: bool=False,object_motion_boards=frozenset(), native_board_admission=None,imported_board_admission=None,record_terminal_sweeps=True,mixed_translation_test_scope=None,allow_background_idle=False):
        if ((not boards and native_board_admission is None) or any(not isinstance(board,UUID) for board in boards)
                or not allowed_origins or any(not isinstance(origin,str) or not origin for origin in allowed_origins)
                or not callable(authenticate) or type(require_frozen_legacy) is not bool or type(record_terminal_sweeps) is not bool or type(allow_background_idle) is not bool
                or type(max_handshakes) is not int or not 1<=max_handshakes<=256):
            raise ValueError("invalid_ink_pilot_gateway")
        motion=frozenset(object_motion_boards)
        if not motion<=frozenset(boards) or (motion and not require_frozen_legacy):
            raise ValueError("invalid_gateway_motion_scope")
        if native_board_admission is not None and (not callable(native_board_admission)
                or not require_frozen_legacy or motion!=frozenset(boards)):
            raise ValueError("invalid_native_gateway_scope")
        if imported_board_admission is not None and (not callable(imported_board_admission) or native_board_admission is None):
            raise ValueError("invalid_persistent_import_scope")
        if mixed_translation_test_scope is not None and (
                not callable(mixed_translation_test_scope) or native_board_admission is None):
            raise ValueError("invalid_mixed_translation_test_scope")
        self.mixed_translation_test_scope=mixed_translation_test_scope
        self.imported_board_admission=imported_board_admission
        self.persistent_imports=imported_board_admission is not None
        self.native_board_admission=native_board_admission
        self.new_boards=native_board_admission is not None
        self.object_motion_boards=motion
        self.registry=registry
        self.boards=frozenset(boards)
        self.origins=frozenset(allowed_origins)
        self.authenticate=authenticate
        self.max_handshakes=max_handshakes
        self.require_frozen_legacy=require_frozen_legacy
        self.allow_background_idle=allow_background_idle
        self.record_terminal_sweeps=record_terminal_sweeps
        self._handshakes=0
        self._closed=False
        self._tasks:set[asyncio.Task]=set()
        self._presence={}
        self._cursors={}
        self._cursor_clients=set()
        self._focus={}

    async def board_kind(self,board_id: UUID):
        if self.native_board_admission is None:
            return "imported" if board_id in self.boards else None
        native=await self.native_board_admission(board_id)
        if board_id in self.boards:
            return None if native else "imported"
        if native:
            return "native"
        if self.imported_board_admission is not None and await self.imported_board_admission(board_id):
            return "imported"
        return None

    async def allows_board(self,board_id: UUID):
        return await self.board_kind(board_id) is not None

    def motion_enabled(self,board_id: UUID):
        return self.new_boards or board_id in self.object_motion_boards

    async def serve(self,ws: WebSocket,board_id: UUID,*,journal=None):
        if (ws.headers.get("origin") not in self.origins or (not self.new_boards and board_id not in self.boards)):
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
        presence_key=object()
        def presence(meta,visible):
            if visible:
                self._presence[presence_key]=(board_id,{key:meta[key] for key in ("user_id","name","role","participant_role")})
            else:
                self._presence.pop(presence_key,None)
                self._cursors.pop(presence_key,None)
                self._focus.pop(presence_key,None)
        def request_focus(targets,center,zoom,now):
            sender=self._presence.get(presence_key)
            if sender is None:return
            _,meta=sender
            for key,(scope,peer) in self._presence.items():
                if (scope==board_id and key in self._cursor_clients and peer['user_id'] in targets
                        and peer['user_id']!=meta['user_id']):
                    # Latest command only, live recipient only, no durable queue.
                    self._focus[key]=(now,presence_key,{'sender_id':meta['user_id'],
                        'sender_name':meta['name'],'center':center,'zoom':zoom})
        def exchange_cursor(position,now):
            if position is not None and presence_key in self._presence:
                self._cursors[presence_key]=(now,position)
            latest={}
            for key,(stamp,xy) in list(self._cursors.items()):
                if now-stamp>12 or key not in self._presence:
                    self._cursors.pop(key,None)
                    continue
                scope,meta=self._presence[key]
                if scope!=board_id:continue
                uid=meta['user_id']
                if uid not in latest or latest[uid][0]<stamp:
                    latest[uid]=(stamp,{**meta,'x':xy[0],'y':xy[1]})
            packet={'cursors':[row for _,row in sorted(latest.values(),key=lambda entry:entry[0],reverse=True)[:64]]}
            pending=self._focus.pop(presence_key,None)
            if pending is not None:
                stamp,sender,command=pending
                if now-stamp<=5 and sender in self._presence and presence_key in self._presence:
                    packet['focus']=command
            return packet
        async def authenticate(token):
            identity=await self.authenticate(board_id,token)
            if self.require_frozen_legacy:
                async with self.registry.pool.acquire() as conn:
                    epoch=await read_pilot_epoch(conn,board_id)
                async def read(conn,target,actor):
                    await identity.read(conn,target,actor)
                    await require_pilot_epoch(conn,target,epoch)
                async def authorize_batch(conn,target,actor):
                    if target!=board_id or actor!=identity.actor:
                        raise PermissionError("pilot_scope_mismatch")
                    # The journal itself checks the bound epoch while holding
                    # the stream lock, before receipts, without a second query.
                    if identity.authorize_batch is not None:
                        await identity.authorize_batch(conn,target,actor)
                async def read_watermark(conn,target,actor):
                    if identity.read_fenced is not None:
                        return await identity.read_fenced(conn,target,actor,epoch)
                    await identity.read(conn,target,actor)
                    return await read_fenced_watermark(conn,target,epoch)
                return SocketIdentity(identity.actor,read,identity.write,identity.seat_lease,authorize_batch,epoch,
                    identity.authorize_object_motion,read_watermark,authorize_retirement=identity.authorize_retirement,
                    presence_meta=identity.presence_meta)
            if identity.authorize_object_motion is not None:
                raise PermissionError("object_motion_scope_required")
            async with self.registry.pool.acquire() as conn:
                await require_unversioned_stream(conn,board_id)
            async def read_unversioned(conn,target,actor):
                await identity.read(conn,target,actor)
                await require_unversioned_stream(conn,target)
            async def read_watermark(conn,target,actor):
                if identity.read_fenced is not None:
                    return await identity.read_fenced(conn,target,actor,None)
                await identity.read(conn,target,actor)
                return await read_fenced_watermark(conn,target,None)
            return SocketIdentity(identity.actor,read_unversioned,identity.write,
                identity.seat_lease,identity.authorize_batch,read_watermark=read_watermark,
                authorize_retirement=identity.authorize_retirement,presence_meta=identity.presence_meta)
        try:
            # Only the disposable gateway supplied by the acceptance harness
            # has this hook. No runtime configuration enables it.
            mixed_test=(self.mixed_translation_test_scope is not None
                and self.mixed_translation_test_scope(board_id) is True
                and await self.board_kind(board_id)=="native")
            await _serve_ink_socket(ws,pool=self.registry.pool,board_id=board_id,
                acquire_room=lambda:self.registry.lease(board_id),
                allowed_origins=self.origins,
                authenticate=authenticate,
                on_admitted=admitted,participant_seats=self.registry.participant_seats,journal=journal,on_presence=presence,on_cursor=exchange_cursor,
                on_focus=request_focus,on_cursor_admitted=lambda:self._cursor_clients.add(presence_key),
                record_terminal_sweeps=self.record_terminal_sweeps,allow_mixed_translation=mixed_test,
                allow_background_idle=self.allow_background_idle)
        finally:
            admitted()
            self._tasks.discard(task)
            self._presence.pop(presence_key,None)
            self._cursors.pop(presence_key,None)
            self._cursor_clients.discard(presence_key)
            self._focus.pop(presence_key,None)
            for key,(_,sender,_) in list(self._focus.items()):
                if sender is presence_key:self._focus.pop(key,None)

    def board_presence(self, board):
        # Deduplicate multiple live sockets of one account and omit hidden admins.
        unique = {meta["user_id"]:dict(meta) for scope,meta in self._presence.values() if scope==board}
        return sorted(unique.values(),key=lambda m:(m["role"]!="owner",m["name"].casefold(),m["user_id"]))

    def presence_snapshot(self):
        # The same single event loop owns socket admission and cleanup.
        boards={}
        for board,meta in self._presence.values():
            boards.setdefault(board,[]).append(dict(meta))
        return boards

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
