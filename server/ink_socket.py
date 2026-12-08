"""Experimental WebSocket adapter, NOT mounted in the production API.

Only an explicit isolated route may call serve_ink_socket. The embedding
application must supply authenticated session callbacks and guarantee that
the board is not concurrently writable by the legacy document protocol.
No archive, internal tombstones, tokens or foreign operation IDs go on wire.
"""
from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass
import json
from uuid import UUID

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from ink_journal import (Authorize, AuthorizeRead, InkJournalError, JournalPage,
                         MAX_BATCH, MAX_BATCH_BYTES, recover)
from ink_operations import InvalidInkOperation, MAX_PACKET_POINTS, MAX_SEQUENCE, _identifier
from ink_room import InkRoom
from ink_room_registry import InkRoomRegistry
from ink_diagnostics import SnapshotRequested

PROTOCOL="lektrus-ink-v1"
MAX_INPUT_BYTES=MAX_BATCH_BYTES+4096
MAX_WIRE_BYTES=1024*1024
MAX_SNAPSHOT_FRAME=64*1024


@dataclass(frozen=True,slots=True)
class SocketIdentity:
    actor: UUID
    read: AuthorizeRead
    write: Authorize


class Resnapshot(SnapshotRequested):
    pass


class BadFrame(ValueError):
    pass


def encode(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":"),allow_nan=False)


def _unique_pairs(pairs):
    result={}
    for key,value in pairs:
        if key in result:
            raise BadFrame("duplicate_json_key")
        result[key]=value
    return result


async def receive_frame(ws,limit=MAX_INPUT_BYTES):
    raw=await ws.receive_text()
    if len(raw.encode("utf-8"))>limit:
        raise BadFrame("frame_too_large")
    try:
        frame=json.loads(raw,object_pairs_hook=_unique_pairs)
    except (ValueError,RecursionError) as exc:
        raise BadFrame("invalid_json") from exc
    if not isinstance(frame,dict):
        raise BadFrame("invalid_frame")
    return frame


def hello(frame):
    if (set(frame)!={"type","protocol","token","after"} or frame["type"]!="hello"
            or frame["protocol"]!=PROTOCOL or not isinstance(frame["token"],str)
            or not 1<=len(frame["token"])<=4096
            or (frame["after"] is not None and
                (type(frame["after"]) is not int or not 0<=frame["after"]<=MAX_SEQUENCE))):
        raise BadFrame("invalid_hello")
    return frame["token"],frame["after"]


def public_page(page: JournalPage, actor: UUID):
    if page.snapshot_required:
        raise Resnapshot()
    batches=[]
    for group in page.batches:
        effects=[]
        for record in group:
            payload=json.loads(record.payload_json)
            kind=payload["type"]
            if kind in ("restore","undo_cut","undo_cut_tree","cut_circle","cut_sweep","split"):
                if record.public_effect_json is None:
                    raise Resnapshot()
                effect=json.loads(record.public_effect_json)
                expected="restore_stroke" if kind in ("restore","undo_cut","undo_cut_tree") else "replace_fragments"
                if effect["type"]!=expected:
                    raise Resnapshot()
            elif kind in ("translate","rotate") and record.public_effect_json is not None:
                effect=json.loads(record.public_effect_json)
                if effect["type"]!="transform_stroke":
                    raise Resnapshot()
            elif kind=="discard_undo":
                # Advance sequence, but disclose no private undo information.
                effect={"type":"noop"}
            elif kind in ("begin","append","finish","erase","translate","rotate"):
                effect={key:value for key,value in payload.items() if key!="op_id"}
                if kind=="begin":
                    effect["author"]=str(record.actor)
            else:
                raise Resnapshot()
            if record.actor==actor:
                effect["own_op_id"]=payload["op_id"]
            effects.append({"sequence":record.sequence,"effect":effect})
        batches.append(effects)
    packet={"type":"operations","head":page.head,"through":page.next_sequence,"batches":batches}
    if len(encode(packet).encode("utf-8"))>MAX_WIRE_BYTES:
        raise Resnapshot()
    return packet


def _point_parts(stroke):
    # Walk immutable chunk references, never flatten all point coordinates.
    chunks=[]
    cursor=stroke.tail
    while cursor is not None:
        chunks.append(cursor.points)
        cursor=cursor.previous
    part=[]
    for points in reversed(chunks):
        for point in points:
            part.append(point)
            if len(part)==MAX_PACKET_POINTS:
                yield part
                part=[]
    if part:
        yield part


def snapshot_packets(room):
    """Encode each bounded live-only frame once; called outside the event loop."""
    seq=room.sequence
    yield encode({"type":"snapshot_begin","sequence":seq,"stroke_count":len(room._strokes)})
    prefix=encode({"type":"snapshot_part","sequence":seq})[:-1]+',"records":['
    suffix=']}'
    base=len(prefix.encode("utf-8"))+len(suffix)
    records=[]
    used=base
    for stroke in room._strokes.values():
        start=0
        for points in _point_parts(stroke):
            part={"id":stroke.stroke_id,"offset":start,"points":points}
            if start==0:
                part["stroke"]={"generation":stroke.generation,"author":stroke.author,
                                "kind":stroke.style.kind,"color":stroke.style.color,"weight":stroke.style.weight,
                                "count":stroke.count,"finished":stroke.finished,
                                "translation":stroke.translation,"rotation":stroke.rotation}
            encoded=encode(part)
            size=len(encoded.encode("utf-8"))
            if base+size>MAX_SNAPSHOT_FRAME:
                raise InkJournalError("oversized_snapshot_part")
            if records and (used+1+size>MAX_SNAPSHOT_FRAME or len(records)>=1024):
                yield prefix+','.join(records)+suffix
                records=[]
                used=base
            used+=size+int(bool(records))
            records.append(encoded)
            start+=len(points)
    if records:
        yield prefix+','.join(records)+suffix
    yield encode({"type":"snapshot_end","sequence":seq})


def snapshot_frames(room):
    """Decoded compatibility view for internal callers/tests, not the wire path."""
    for packet in snapshot_packets(room):
        yield json.loads(packet)


async def next_snapshot_packet(room,packets):
    """One frame in flight; hold the shared CPU slot until its thread finishes.

    Cancelling to_thread does not stop CPU work. Shield and drain the worker
    before releasing its budget or the socket's room lease, even on repeated
    cancellation. No DB connection or network send happens inside this slot.
    """
    clock=asyncio.get_running_loop().time
    queued=clock()
    async with room._snapshot_slots:
        room._observe("snapshot_wait",clock()-queued)
        started=clock()
        failure=None
        work=asyncio.create_task(asyncio.to_thread(next,packets,None))
        try:
            try:
                packet=await asyncio.shield(work)
            except asyncio.CancelledError:
                while not work.done():
                    try:
                        await asyncio.shield(work)
                    except asyncio.CancelledError:
                        continue
                    except Exception:
                        break
                if not work.cancelled():
                    work.exception() # consume a late worker error during close
                raise
            return packet
        except BaseException as error:
            failure=error
            raise
        finally:
            room._observe("snapshot_build",clock()-started,error=failure)


async def serve_ink_socket(ws: WebSocket, room: InkRoom, *,
                           allowed_origins: frozenset[str],
                           authenticate: Callable[[str],Awaitable[SocketIdentity]]):
    """Explicit test/pilot socket adapter; caller owns room lifecycle.

    There is exactly one reader, one independent journal subscription, and
    serialized bounded sends. Durable acknowledgments are emitted only
    after submit returns. A broken connection can retry the same IDs.
    """
    @asynccontextmanager
    async def borrowed_room():
        yield room
    await _serve_ink_socket(ws,pool=room.pool,board_id=room.board_id,
                            acquire_room=borrowed_room,allowed_origins=allowed_origins,
                            authenticate=authenticate)


async def _serve_ink_socket(ws,*,pool,board_id,acquire_room,allowed_origins,
                            authenticate,on_admitted=lambda:None):
    if ws.headers.get("origin") not in allowed_origins:
        await ws.close(code=4403)
        return
    await ws.accept()
    send_lock=asyncio.Lock()
    tasks=[]
    close_code=1000
    leases=AsyncExitStack()
    diagnostic=None
    try:
        token,after=hello(await asyncio.wait_for(receive_frame(ws,8192),timeout=5))
        identity=await asyncio.wait_for(authenticate(token),timeout=5)
        actor=identity.actor
        if not isinstance(actor,UUID):
            raise PermissionError("invalid_identity")
        # No room lease until fresh board access succeeds. Authentication
        # and admission do not hold a database connection across I/O.
        async with asyncio.timeout(5):
            async with pool.acquire() as conn:
                await identity.read(conn,board_id,actor)
        room=await leases.enter_async_context(acquire_room())
        diagnostic=leases.enter_context(room._diagnostics.context("initial" if after is None else "resume"))
        on_admitted()

        async def send_encoded(encoded):
            if len(encoded.encode("utf-8"))>MAX_WIRE_BYTES:
                raise InkJournalError("oversized_wire_frame")
            with room._diagnostics.phase("socket_lock"):
                await send_lock.acquire()
            try:
                # Check immediately before sending, never hold a DB
                # connection or transaction across transport backpressure.
                async with room._diagnostics.budget("send",room.send_timeout):
                    async with room._connection("send") as conn:
                        with room._diagnostics.phase("send_authorize"):
                            await identity.read(conn,room.board_id,actor)
                    with room._diagnostics.phase("socket_send"):
                        await ws.send_text(encoded)
            finally:
                send_lock.release()

        async def send(frame):
            await send_encoded(encode(frame))

        async def snapshot():
            clock=asyncio.get_running_loop().time
            started=clock()
            failure=None
            try:
                recovering=clock()
                recover_failure=None
                try:
                    state=await recover(room.pool,room.board_id,actor=actor,authorize=identity.read)
                except BaseException as error:
                    recover_failure=error
                    raise
                finally:
                    room._observe("snapshot_recover",clock()-recovering,error=recover_failure)
                packets=snapshot_packets(state)
                while True:
                    packet=await next_snapshot_packet(room,packets)
                    if packet is None:
                        break
                    await send_encoded(packet)
                return state.sequence
            except BaseException as error:
                failure=error
                raise
            finally:
                room._observe("snapshot_total",clock()-started,error=failure)

        await send({"type":"ready","protocol":PROTOCOL})
        if after is None:
            after=await snapshot()

        async def deliver_loop(cursor,state):
            while True:
                async def forward(page):
                    await send(public_page(page,actor))
                try:
                    async def caught_up(sequence):
                        await send({"type":"caught_up","sequence":sequence})
                        state.lifecycle="live"
                    await room.deliver(actor,cursor,authorize=identity.read,send=forward,caught_up=caught_up)
                    return
                except Resnapshot:
                    with room._diagnostics.context("resnapshot",diagnostic):
                        cursor=await snapshot()

        async def deliver(cursor):
            with room._diagnostics.context("resume" if diagnostic.lifecycle=="resume" else "live",
                                           diagnostic) as state:
                await deliver_loop(cursor,state)

        async def read_loop():
            while True:
                frame=await receive_frame(ws)
                if frame=={"type":"ping"}:
                    await send({"type":"pong"})
                    continue
                if (set(frame)!={"type","request_id","operations"} or frame["type"]!="submit"
                        or not _identifier(frame["request_id"])
                        or not isinstance(frame["operations"],list)
                        or not 1<=len(frame["operations"])<=MAX_BATCH):
                    raise BadFrame("invalid_submit")
                request=frame["request_id"]
                try:
                    receipts=await room.submit(actor,frame["operations"],authorize=identity.write)
                except (InvalidInkOperation,InkJournalError) as exc:
                    await send({"type":"rejected","request_id":request,"reason":str(exc)})
                    # A dependent submit may already be buffered by WebSocket.
                    # Stop at the first rejection: never bypass a failed prefix.
                    return
                except PermissionError:
                    await send({"type":"rejected","request_id":request,"reason":"forbidden"})
                    return
                await send({"type":"ack","request_id":request,"receipts":[
                    {"op_id":r.op_id,"sequence":r.sequence,"duplicate":r.duplicate} for r in receipts]})

        async def reader():
            with room._diagnostics.context("live",diagnostic):
                await read_loop()

        tasks=[asyncio.create_task(reader()),asyncio.create_task(deliver(after))]
        done,_=await asyncio.wait(tasks,return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
        diagnostic.shutdown.reason="complete"
    except WebSocketDisconnect:
        if diagnostic is not None:diagnostic.shutdown.reason="peer_disconnect"
    except (BadFrame,InvalidInkOperation):
        if diagnostic is not None:diagnostic.shutdown.reason="error"
        close_code=4400
    except (PermissionError,HTTPException):
        if diagnostic is not None:diagnostic.shutdown.reason="forbidden"
        close_code=4403
    except asyncio.TimeoutError:
        if diagnostic is not None:diagnostic.shutdown.reason="deadline"
        close_code=1013
    except InkJournalError as exc:
        if diagnostic is not None:diagnostic.shutdown.reason="error"
        close_code=1013 if str(exc).startswith("registry_") else 1011
    except Exception:
        if diagnostic is not None:diagnostic.shutdown.reason="error"
        # No private exception, token or payload in close reason.
        close_code=1011
    finally:
        for task in tasks:
            if not task.done():
                task.cancel()
        if tasks:
            await asyncio.gather(*tasks,return_exceptions=True)
        try:
            try:
                await asyncio.wait_for(ws.close(code=close_code),timeout=1)
            except (RuntimeError,WebSocketDisconnect,asyncio.TimeoutError):
                pass
        finally:
            await leases.aclose()
