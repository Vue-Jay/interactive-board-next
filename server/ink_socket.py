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
import math
from uuid import UUID

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from ink_journal import (Authorize, AuthorizeRead, InkJournalError,
                         MAX_BATCH_BYTES, recover, confirm_queue_prefix)
from ink_queue_prefix import parse_queue_request
from ink_batch_limits import valid_batch_shape
from ink_operations import InvalidInkOperation, MAX_PACKET_POINTS, MAX_SEQUENCE, _identifier, style_payload
from ink_object_guards import InvalidGuardCursor, read_locked_ink_page, valid_guard_cursor
from ink_mixed_order import read_mixed_wire_order
from ink_room import InkRoom, SingleStatementWatermark
from ink_role_policy import ink_participant_capabilities
from ink_write_diagnostics import write_phase
from ink_room_registry import InkRoomRegistry
from ink_socket_scope import scoped_hello
from ink_snapshot_cache import finish_started, pack_snapshot
from ink_public_wire import MAX_WIRE_BYTES, Resnapshot, encode, public_page, encoded_public_page, public_object_pose

PROTOCOL="lektrus-ink-v1"
MAX_INPUT_BYTES=MAX_BATCH_BYTES+4096
MAX_SNAPSHOT_FRAME=64*1024


@dataclass(frozen=True,slots=True)
class SocketIdentity:
    actor: UUID
    read: AuthorizeRead
    write: Authorize
    seat_lease: Callable | None = None
    authorize_batch: Callable | None = None
    pilot_epoch: int | None = None
    authorize_object_motion: Callable | None = None
    # Internal gateway callback: fresh identity and fence plus watermark
    # in one MVCC snapshot. Not wire input.
    read_watermark: Callable | None = None
    # Optional identity-specific fresh session+fence+watermark statement.
    # Only the trusted gateway supplies the bound epoch to this callback.
    read_fenced: Callable | None = None
    authorize_retirement: Callable | None = None
    presence_meta: dict | None = None  # server-authenticated display data, never wire input
    # Journal-only policy, after require_stream_epoch has locked the board.
    write_epoch_locked: Authorize | None = None


class BadFrame(ValueError):
    pass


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


def negotiated_hello(frame):
    # Keep the existing unversioned protocol parser strict; the isolated
    # pilot explicitly supplies an extra positive epoch.
    frame = dict(frame)
    supplied = "pilot_epoch" in frame
    epoch = frame.pop("pilot_epoch", None)
    if supplied and (type(epoch) is not int or not 1 <= epoch <= MAX_SEQUENCE):
        raise BadFrame("invalid_pilot_epoch")
    token, after = hello(frame)
    return token, after, epoch


def motion_hello(frame):
    """Preserve the strict original parser; negotiate an explicit capability."""
    if "object_motion" not in frame:
        return frame,False
    if frame["object_motion"] is not True:
        raise BadFrame("invalid_object_motion_capability")
    return {key:value for key,value in frame.items() if key!="object_motion"},True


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


def snapshot_packets(room, *, object_motion=False):
    """Encode each bounded live-only frame once; called outside the event loop."""
    seq=room.sequence
    poses=getattr(room,"object_poses",None)
    if object_motion and poses is None:
        raise InkJournalError("object_pose_checkpoint_required")
    if not object_motion and poses is not None and any(p.generation>1 or p.body for p in poses.values()):
        raise InkJournalError("object_motion_delivery_not_enabled")
    yield encode({"type":"snapshot_begin","sequence":seq,"stroke_count":len(room._strokes),
                  **({"layout":room.layout} if object_motion and getattr(room,"layout",None) else {}),
                  **({"object_count":len(poses)} if object_motion else {})})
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
                                **style_payload(stroke.style),
                                "count":stroke.count,"finished":stroke.finished,
                                "translation":stroke.translation,"rotation":stroke.rotation}
            if start==0 and len(stroke.style.masks)>256:
                # Preserve the snapshot frame budget. A truncated group cannot
                # install, and older clients fail closed on missing points.
                if records:
                    yield prefix+','.join(records)+suffix
                    records=[]
                    used=base
                masks=part["stroke"].pop("masks")
                for i in range(0,len(masks),256):
                    yield prefix+encode({"id":stroke.stroke_id,"maskOffset":i,"capsules":masks[i:i+256]})+suffix
                part["stroke"]["maskCount"]=len(masks)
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
    if object_motion:
        # Count actual UTF-8 bytes before adding the next public pose.
        # Keep ordinary poses in 64 KiB pages. A larger validated sticky
        # drawing gets a dedicated bounded record in the same snapshot.
        prefix=encode({"type":"object_pose_part","sequence":seq})[:-1]+',"records":['
        base=len(prefix.encode("utf-8"))+len(suffix)
        records=[]
        used=base
        for pose in poses.values():
            encoded=encode(public_object_pose(pose))
            size=len(encoded.encode("utf-8"))
            if base+size>MAX_SNAPSHOT_FRAME:
                if pose.kind not in ("sticky","graph") or base+size>min(MAX_INPUT_BYTES,MAX_WIRE_BYTES):
                    raise InkJournalError("oversized_snapshot_part")
                if records:
                    yield prefix+','.join(records)+suffix
                    records=[]
                    used=base
                yield prefix+encoded+suffix
                continue
            if records and (used+1+size>MAX_SNAPSHOT_FRAME or len(records)>=128):
                yield prefix+','.join(records)+suffix
                records=[]
                used=base
            used+=size+int(bool(records))
            records.append(encoded)
        if records:
            yield prefix+','.join(records)+suffix
    yield encode({"type":"snapshot_end","sequence":seq})


def snapshot_frames(room, *, object_motion=False):
    """Decoded compatibility view for internal callers/tests, not the wire path."""
    for packet in snapshot_packets(room,object_motion=object_motion):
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


async def shared_snapshot(room, actor, authorize):
    """Fresh per-recipient authorization, single preparation per board head.

    Global snapshot and pool admission bounds also cover recover(), not just
    per-frame encoding. No DB connection or preparation lock spans a send.
    """
    clock=asyncio.get_running_loop().time

    async def authorized_head():
        async with room._diagnostics.budget("read",room.send_timeout):
            async with room._connection("read") as conn, conn.transaction(isolation="repeatable_read",readonly=True):
                with room._diagnostics.phase("read_authorize"):
                    await authorize(conn,room.board_id,actor)
                with room._diagnostics.phase("read_watermark"):
                    head=await conn.fetchval("SELECT head FROM ink_vnext_streams WHERE board_id=$1",room.board_id)
        if head is None:
            raise InkJournalError("stream_not_initialized")
        return head

    async def build():
        queued=clock()
        async with room._snapshot_slots:
            room._observe("snapshot_wait",clock()-queued)

            async def prepare():
                recovering=clock()
                failure=None
                try:
                    async with room._delivery_slot("payload"):
                        state=await recover(room.pool,room.board_id,actor=actor,authorize=authorize)
                except BaseException as error:
                    failure=error
                    raise
                finally:
                    room._observe("snapshot_recover",clock()-recovering,error=failure)
                started=clock()
                failure=None
                try:
                    if room.object_motion:
                        return await asyncio.to_thread(pack_snapshot,state,
                            lambda view:snapshot_packets(view,object_motion=True),include_object_poses=True)
                    return await asyncio.to_thread(pack_snapshot,state,snapshot_packets)
                except BaseException as error:
                    failure=error
                    raise
                finally:
                    room._observe("snapshot_build",clock()-started,error=failure)

            return await finish_started(prepare())

    return await room._snapshot_cache.get(authorized_head,build)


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
                            authenticate,on_admitted=lambda:None,participant_seats=None,journal=None,on_presence=None,on_cursor=None,on_focus=None,on_cursor_admitted=None):
    if ws.headers.get("origin") not in allowed_origins:
        await ws.close(code=4403)
        return
    await ws.accept()
    send_lock=asyncio.Lock()
    tasks=[]
    close_code=1000
    leases=AsyncExitStack()
    diagnostic=None
    journal_actor=None
    journal_epoch=None
    def log(event, **fields):
        if journal is not None and journal_actor is not None:
            journal.submit(board_id,journal_actor,{"event":event,"engine":"vnext","epoch":journal_epoch,"transport":"socket",**fields})
    try:
        raw_hello=await asyncio.wait_for(receive_frame(ws,8192),timeout=5)
        visible=True
        if on_presence is not None and "presence_visible" in raw_hello:
            visible=raw_hello.pop("presence_visible")
            if type(visible) is not bool:
                raise BadFrame("invalid_presence_visibility")
        requested_cursors=False
        if on_cursor is not None and "cursor_exchange" in raw_hello:
            requested_cursors=raw_hello.pop("cursor_exchange")
            if requested_cursors is not True:
                raise BadFrame("invalid_cursor_capability")
        bound_hello,board_bound=scoped_hello(raw_hello,board_id)
        bound_hello,requested_motion=motion_hello(bound_hello)
        token,after,requested_epoch=negotiated_hello(bound_hello)
        identity=await asyncio.wait_for(authenticate(token),timeout=5)
        if requested_epoch != identity.pilot_epoch:
            raise PermissionError("pilot_epoch_mismatch")
        if requested_motion != callable(identity.authorize_object_motion):
            raise PermissionError("object_motion_capability_mismatch")
        if requested_motion and (not board_bound or requested_epoch is None):
            raise PermissionError("object_motion_scope_required")
        actor=identity.actor
        if not isinstance(actor,UUID):
            raise PermissionError("invalid_identity")
        # No room lease until fresh board access succeeds. Authentication
        # and admission do not hold a database connection across I/O.
        async with asyncio.timeout(5):
            async with pool.acquire() as conn:
                if participant_seats is None:
                    await identity.read(conn,board_id,actor)
                else:
                    if identity.seat_lease is None:
                        raise PermissionError("seat_policy_required")
                    await leases.enter_async_context(identity.seat_lease(conn,participant_seats))
                draw_bound = board_bound and identity.authorize_retirement is not None and await conn.fetchval("""
                    SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('ink_vnext_queue_batches')
                        AND attname='packed' AND NOT attisdropped) AND EXISTS(
                        SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('ink_vnext_receipts')
                        AND conname='ink_vnext_bound_draw')""")
        room=await leases.enter_async_context(acquire_room())
        if room.object_motion != requested_motion:
            raise PermissionError("object_motion_room_mismatch")
        diagnostic=leases.enter_context(room._diagnostics.context("initial" if after is None else "resume"))
        on_admitted()
        meta=identity.presence_meta
        cursor_enabled=requested_cursors and on_cursor is not None and meta is not None
        if cursor_enabled and on_cursor_admitted is not None:
            on_cursor_admitted()
        if on_presence is not None and meta is not None:
            on_presence(meta, visible or not meta["is_admin"])
        physics_enabled = cursor_enabled and requested_motion
        visible = visible or meta is None or not meta["is_admin"]
        preview_ready = asyncio.Event()
        previews = {}

        async def deliver_previews():
            # A slow client retains at most one position per active sender.
            # Coalesce simultaneous drags into one authorized send per tick.
            while True:
                await preview_ready.wait()
                preview_ready.clear()
                now=asyncio.get_running_loop().time()
                samples=[sample for stamp,sample in previews.values() if now-stamp<.4][:64]
                previews.clear()
                if samples and not send_lock.locked():
                    await send({"type":"physical_previews","samples":samples})
                await asyncio.sleep(.04)

        def offer_preview(sender,stamp,sample):
            if sender!=actor and (len(previews)<64 or sender in previews):
                previews[sender]=(stamp,sample)
                preview_ready.set()

        journal_actor, journal_epoch = actor, identity.pilot_epoch
        log("vnext_socket_online", resumed=after is not None)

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
                            # Run a NEW session + fence query after taking the
                            # socket lock, even for an already authorized page.
                            if isinstance(identity.read_watermark, SingleStatementWatermark):
                                await identity.read_watermark(conn,room.board_id,actor)
                            else:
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
                bundle=await shared_snapshot(room,actor,identity.read)
                if bundle.frames is not None:
                    for packet in bundle.frames:
                        await send_encoded(packet)
                else:
                    # Large boards share the live-only immutable view but
                    # keep frame encoding bounded rather than caching bytes.
                    packets=snapshot_packets(bundle.view,object_motion=requested_motion)
                    while True:
                        packet=await next_snapshot_packet(room,packets)
                        if packet is None:
                            break
                        await send_encoded(packet)
                return bundle.sequence
            except BaseException as error:
                failure=error
                raise
            finally:
                room._observe("snapshot_total",clock()-started,error=failure)

        await send({"type":"ready","protocol":PROTOCOL,"queue_retirement_observation":True,
                    **({"cursor_exchange":True,"focus_view":True} if cursor_enabled and on_focus is not None else {"cursor_exchange":True} if cursor_enabled else {}),
                    **({"physical_previews":True} if physics_enabled else {}),
                    **({"draw_receipts":2,"edit_receipts":2} if draw_bound else {}),
                    **({"object_receipts":2,"layered_receipts":2} if draw_bound and requested_motion else {}),
                    **({"pilot_epoch":identity.pilot_epoch} if identity.pilot_epoch is not None else {}),
                    **({"board_id":str(board_id)} if board_bound else {}),
                    **({"object_motion":True} if requested_motion else {})})
        if after is None:
            after=await snapshot()

        async def deliver_loop(cursor,state):
            while True:
                async def forward(page):
                    await send_encoded(encoded_public_page(page,actor,object_motion=requested_motion))
                try:
                    async def caught_up(sequence):
                        await send({"type":"caught_up","sequence":sequence})
                        state.lifecycle="live"
                    await room.deliver(actor,cursor,authorize=identity.read,send=forward,caught_up=caught_up,
                        **({"read_watermark":identity.read_watermark} if identity.read_watermark is not None else {}))
                    return
                except Resnapshot as exc:
                    # Fixed internal reason labels only, no object or actor IDs.
                    room._resnapshot_reasons[exc.reason]=room._resnapshot_reasons.get(exc.reason,0)+1
                    log("vnext_resnapshot", reason=exc.reason)
                    with room._diagnostics.context("resnapshot",diagnostic):
                        cursor=await snapshot()

        async def deliver(cursor):
            with room._diagnostics.context("resume" if diagnostic.lifecycle=="resume" else "live",
                                           diagnostic) as state:
                await deliver_loop(cursor,state)

        async def read_loop():
            nonlocal visible
            last_cursor_query=last_focus_query=last_preview=-1.0
            preview_active=False
            while True:
                frame=await receive_frame(ws)
                if frame=={"type":"ping"}:
                    await send({"type":"pong"})
                    continue
                if frame.get("type")=="presence_visibility" and on_presence is not None and meta is not None:
                    if set(frame)!={"type","visible"} or type(frame["visible"]) is not bool:
                        raise BadFrame("invalid_presence_visibility")
                    # An ordinary member cannot suppress authenticated presence.
                    # This is an explicit setting change, not a per-ink lookup.
                    async with room._diagnostics.budget("read",room.send_timeout):
                        async with room._connection("read") as conn:
                            await identity.read(conn,board_id,actor)
                            is_admin=await conn.fetchval("SELECT is_admin FROM account_users WHERE id=$1",actor)
                    visible=frame["visible"] or not is_admin
                    on_presence(meta,visible)
                    continue
                if physics_enabled and frame=={"type":"watch_physics"}:
                    # No unsolicited messages to an older cursor client.
                    if preview_ready not in room.physical_previews:
                        room.physical_previews[preview_ready]=(identity.pilot_epoch,offer_preview)
                        leases.callback(room.physical_previews.pop,preview_ready,None)
                    continue
                if physics_enabled and frame.get("type")=="physical_preview":
                    xy=frame.get("position")
                    if (set(frame)!={"type","id","generation","kind","part","position"} or
                        not _identifier(frame["id"]) or not _identifier(frame["part"]) or
                        type(frame["generation"]) is not int or not 1<=frame["generation"]<=MAX_SEQUENCE or
                        frame["kind"] not in ("body","support","force","optical","component","junction") or
                        (xy is not None and (not isinstance(xy,list) or len(xy)!=2 or
                            any(type(v) not in (int,float) or not -1e5<=v<=1e5 for v in xy)))):
                        raise BadFrame("invalid_physical_preview")
                    now=asyncio.get_running_loop().time()
                    if (not visible or not ink_participant_capabilities(meta["role"],meta["participant_role"])[1]
                            or (xy is not None and now-last_preview<.035)
                            or preview_ready not in room.physical_previews or len(room.physical_previews)<2):
                        continue
                    if xy is None and not preview_active:
                        continue
                    async with room._diagnostics.budget("read",room.send_timeout):
                        async with room._connection("read") as conn:
                            await identity.read(conn,board_id,actor)
                    last_preview=now
                    preview_active=xy is not None
                    for key,(epoch,offer) in room.physical_previews.items():
                        if key is not preview_ready and epoch==identity.pilot_epoch:
                            offer(actor,now,frame)
                    continue
                if frame.get("type")=="focus_view" and cursor_enabled and on_focus is not None:
                    targets,center,zoom=frame.get("targets"),frame.get("center"),frame.get("zoom")
                    if (set(frame)!={"type","targets","center","zoom"} or not isinstance(targets,list) or
                        not 1<=len(targets)<=64 or any(not isinstance(v,str) or len(v)!=36 for v in targets) or
                        not isinstance(center,list) or len(center)!=2 or
                        any(type(v) not in (int,float) or not -1e8<=v<=1e8 or not math.isfinite(v) for v in center) or
                        type(zoom) not in (int,float) or not .1<=zoom<=8 or not math.isfinite(zoom)):
                        raise BadFrame("invalid_focus_view")
                    try:
                        targets={str(UUID(v)) for v in targets}
                    except ValueError:
                        raise BadFrame("invalid_focus_target")
                    now=asyncio.get_running_loop().time()
                    if now-last_focus_query<.15:
                        continue
                    last_focus_query=now
                    async with room._diagnostics.budget("read",room.send_timeout):
                        async with room._connection("read") as conn:
                            await identity.read(conn,board_id,actor)
                            allowed=await conn.fetchval("""SELECT b.owner_id=$2 AND b.deleted_at IS NULL
                                AND (u.is_admin OR NOT billing_readonly(b.id))
                                FROM boards b JOIN account_users u ON u.id=$2 WHERE b.id=$1""",board_id,actor)
                    if allowed:
                        on_focus(targets,center,zoom,now)
                    continue
                if frame.get("type")=="cursor_exchange" and cursor_enabled:
                    position=frame.get("position")
                    if (set(frame)!={"type","position"} or position is not None and
                        (not isinstance(position,list) or len(position)!=2 or
                         any(type(v) not in (int,float) or not -1e8<=v<=1e8 or not math.isfinite(v) for v in position))):
                        raise BadFrame("invalid_cursor_exchange")
                    now=asyncio.get_running_loop().time()
                    if now-last_cursor_query<.15:
                        continue # bounded ephemeral input, never queue it
                    last_cursor_query=now
                    # Revalidate access before either publishing or reading presence.
                    # No durable operation, journal append or extra socket.
                    async with send_lock:
                        async with room._diagnostics.budget("send",room.send_timeout):
                            async with room._connection("send") as conn:
                                await identity.read(conn,board_id,actor)
                            await ws.send_text(encode({"type":"cursor_exchange",**on_cursor(position,now)}))
                    continue
                # Explicit pull only: old v1 clients never receive unsolicited
                # metadata and ordinary journal delivery gets no extra lookup.
                if frame.get("type")=="mixed_order":
                    if set(frame)!={"type","request_id"} or not _identifier(frame["request_id"]):
                        raise BadFrame("invalid_mixed_order_query")
                    async with room._diagnostics.budget("read",room.send_timeout):
                        async with room._connection("read") as conn:
                            order=await read_mixed_wire_order(conn,board_id,actor,authorize=identity.read)
                    packet={"type":"mixed_order","request_id":frame["request_id"],**order}
                    encoded=encode(packet)
                    if len(encoded.encode("utf-8"))>MAX_WIRE_BYTES:
                        encoded=encode({"type":"mixed_order","request_id":frame["request_id"],
                                        "status":"unavailable","order":None})
                    await send_encoded(encoded)
                    continue
                if frame.get("type") in ("queue_confirm","queue_retire"):
                    observe=frame["type"]=="queue_retire"
                    async def authorize_writer(conn,target,uid):
                        if identity.authorize_batch is not None:
                            await identity.authorize_batch(conn,target,uid)
                        await identity.authorize_retirement(conn,target,uid)
                    if (set(frame)!={"type","request_id","receipt_through"}
                            or parse_queue_request(frame["request_id"]) is None
                            or type(frame["receipt_through"]) is not int
                            or not 1<=frame["receipt_through"]<=MAX_SEQUENCE):
                        raise BadFrame("invalid_queue_confirmation")
                    async with room._diagnostics.budget("read",room.send_timeout):
                        async with room._connection("read") as conn:
                            watermark,more,waiting=await confirm_queue_prefix(conn,board_id,actor,
                                frame["request_id"],frame["receipt_through"],
                                authorize=identity.read,pilot_epoch=identity.pilot_epoch,observe=observe,
                                authorize_writer=authorize_writer if draw_bound else None,report_packing=True)
                    # Observation is committed before the response; a lost
                    # response can be replayed. Never reinterpret an old ACK.
                    await send({"type":"queue_retirement_observed" if observe else "queue_confirmed",
                                "request_id":frame["request_id"],
                                "confirmed":watermark is not None,"receipt_through":watermark,
                                **({"more_packable":True} if more else {}),
                                **({"awaiting_checkpoint":True} if waiting else {})})
                    continue
                if frame.get("type")=="guard_page":
                    if (set(frame)!={"type","request_id","revision","after"}
                            or not _identifier(frame["request_id"])
                            or not valid_guard_cursor(frame["revision"],frame["after"])):
                        raise BadFrame("invalid_guard_query")
                    try:
                        async with room._diagnostics.budget("read",room.send_timeout):
                            async with room._connection("read") as conn:
                                page=await read_locked_ink_page(
                                    conn,board_id,actor,authorize=identity.read,
                                    revision=frame["revision"],after=frame["after"])
                    except InvalidGuardCursor as exc:
                        raise BadFrame("invalid_guard_query") from exc
                    # Reauthorize via send() after the read lease is released.
                    await send({"type":"guard_page","request_id":frame["request_id"],**page})
                    continue
                if (set(frame)!={"type","request_id","operations"} or frame["type"]!="submit"
                        or not _identifier(frame["request_id"])
                        or not valid_batch_shape(frame["operations"])):
                    raise BadFrame("invalid_submit")
                request=frame["request_id"]
                started=asyncio.get_running_loop().time() if journal is not None else 0
                phases = {} if journal is not None else None
                try:
                    receipts=await room.submit(actor,frame["operations"],authorize=identity.write,
                        **({"write_phases":phases} if phases is not None else {}),
                        **({"authorize_batch":identity.authorize_batch} if identity.authorize_batch is not None else {}),
                        **({"pilot_epoch":identity.pilot_epoch} if identity.pilot_epoch is not None else {}),
                        **({"authorize_object_motion":identity.authorize_object_motion} if requested_motion else {}),
                        **({"request_id":request} if parse_queue_request(request) is not None else {}))
                except (InvalidInkOperation,InkJournalError) as exc:
                    log("vnext_submit_rejected", status=409)
                    await send({"type":"rejected","request_id":request,"reason":str(exc)})
                    # A dependent submit may already be buffered by WebSocket.
                    # Stop at the first rejection: never bypass a failed prefix.
                    return
                except PermissionError:
                    log("vnext_submit_rejected", status=403)
                    await send({"type":"rejected","request_id":request,"reason":"forbidden"})
                    return
                if journal is not None:
                    journal.record_vnext_batch(board_id,actor,identity.pilot_epoch,frame["operations"],receipts,
                        round((asyncio.get_running_loop().time()-started)*1000),phases=phases)
                with room._write_diagnostics.batch(frame["operations"],kind="ack") as ack_phases:
                    with write_phase("ack_send"):
                        await send({"type":"ack","request_id":request,"receipts":[
                            {"op_id":r.op_id,"sequence":r.sequence,"duplicate":r.duplicate} for r in receipts]})
                if journal is not None:
                    journal.record_vnext_phases(board_id,actor,identity.pilot_epoch,ack_phases)

        async def reader():
            with room._diagnostics.context("live",diagnostic):
                await read_loop()

        tasks=[asyncio.create_task(reader()),asyncio.create_task(deliver(after))]
        if physics_enabled:
            tasks.append(asyncio.create_task(deliver_previews()))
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
        if journal is not None and journal_actor is not None:
            journal.flush_vnext(board_id)
            log("vnext_socket_offline", close_code=close_code)
        try:
            try:
                await asyncio.wait_for(ws.close(code=close_code),timeout=1)
            except (RuntimeError,WebSocketDisconnect,asyncio.TimeoutError):
                pass
        finally:
            await leases.aclose()

