"""Loopback measurement for five independent lessons on a disposable test DB.

The API and ten clients share one event loop. Times include authorization,
PostgreSQL and WebSocket delivery. They do not measure screen rendering or WAN.
"""
import asyncio
import json
import socket
import statistics
import time
from contextlib import AsyncExitStack
from pathlib import Path
from uuid import UUID, uuid4

import uvicorn
import websockets
from fastapi import FastAPI, WebSocket

from ink_application_gateway import create_application_gateway
from ink_journal import audit_index, compact, recover
from ink_socket import PROTOCOL
from test_api import app, sign_in, TEACHER, STUDENT
from test_ink_operations import begin, append, finish


async def run_five_pairs(client, monkeypatch, *, rounds, interval):
    pool = app.state.pool
    origin = "https://lektrus.example"
    async with pool.acquire() as conn:
        for name in ("ink_journal.sql", "ink_protocol_fence.sql"):
            await conn.execute((Path(__file__).parent / "experimental_sql" / name).read_text())
    gateway = create_application_gateway(pool, [], [origin], legacy_busy=lambda _: False, new_boards=True)
    monkeypatch.setattr(app.state, "ink_vnext_gateway", gateway)
    api = FastAPI()

    @api.websocket("/ink/{target}")
    async def route(ws: WebSocket, target: UUID):
        await gateway.serve(ws, target)

    async def new_actor(n, template):
        uid = uuid4()
        email = f"lesson-{n}-{template}@example.test"
        await pool.execute("""INSERT INTO account_users
            (id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at)
            SELECT $1,$2,password_hash,display_name,account_role,teacher_status,now()
            FROM account_users WHERE id=$3""", uid, email, template)
        return uid, await sign_in(client, email)

    boards, started, pupils = [], {}, []
    barrier = asyncio.Barrier(10)
    latencies, acknowledgments, preview_times = [], [], []

    async def participant(port, n, side):
        board, sessions = boards[n]
        uri = f"ws://127.0.0.1:{port}/ink/{board}"
        async with websockets.connect(uri, origin=origin) as ws:
            async def recv():
                return json.loads(await asyncio.wait_for(ws.recv(), 10))

            await ws.send(json.dumps(dict(type="hello", protocol=PROTOCOL, token=sessions[side]["access_token"],
                                          after=None, board_id=str(board), pilot_epoch=1, object_motion=True,
                                          cursor_exchange=True)))
            ready = await recv()
            assert ready["type"] == "ready" and ready["physical_previews"]
            while (await recv())["type"] != "caught_up":
                pass
            # Ten live clients, one simultaneous movement per sender. The
            # same diagram ID is reused in every room to detect cross-talk.
            await ws.send(json.dumps(dict(type="watch_physics")))
            await ws.send(json.dumps(dict(type="ping")))
            assert (await recv())["type"] == "pong"
            await barrier.wait()
            sample = dict(type="physical_preview",id="diagram",kind="body",part="block",
                          generation=1,position=[n*100,side*100])
            started[n,side] = time.perf_counter()
            await ws.send(json.dumps(sample))
            packet = await recv()
            assert packet == dict(type="physical_previews", samples=[dict(sample,position=[n*100,(1-side)*100])])
            preview_times.append((time.perf_counter()-started[n,1-side])*1000)
            await barrier.wait()
            start = time.perf_counter()

            async def send():
                for step in range(rounds):
                    key = f"r{n}-{side}-{step}"
                    points = [[step*10+i, side*100+n] for i in range(10)]
                    # Spread the ten pens across an interval instead of clocking them in lockstep.
                    deadline = start + (step + (2*n+side)/10) * interval
                    await asyncio.sleep(max(0, deadline - time.perf_counter()))
                    started[key] = time.perf_counter()
                    await ws.send(json.dumps(dict(type="submit", request_id=key, operations=[
                        begin(key, key+"a", points), finish(key, key+"b", 10)])))

            async def read():
                remaining = {f"r{n}-{s}-{step}" for s in (0,1) for step in range(rounds)}
                pending = {f"r{n}-{side}-{step}" for step in range(rounds)}
                while remaining or pending:
                    data = await recv()
                    now = time.perf_counter()
                    if data["type"] == "ack":
                        key = data["request_id"]
                        assert [r["op_id"] for r in data["receipts"]] == [key+"a", key+"b"]
                        pending.remove(key)
                        acknowledgments.append((now-started[key])*1000)
                    elif data["type"] == "operations":
                        for batch in data["batches"]:
                            first, last = (record["effect"] for record in batch)
                            assert (first["type"],last["type"]) == ("begin","finish")
                            key = first["stroke_id"]
                            remaining.remove(key)
                            assert key == last["stroke_id"]
                            if key.startswith(f"r{n}-{1-side}-"):
                                assert "own_op_id" not in first and "own_op_id" not in last
                                latencies.append((now-started[key])*1000)
                    else:
                        assert data["type"] == "caught_up"

            async with asyncio.TaskGroup() as group:
                group.create_task(send())
                group.create_task(read())
            await barrier.wait()

    try:
        for n in range(5):
            _, (teacher, owner) = await new_actor(n, TEACHER)
            pupil, (student, _) = await new_actor(n, STUDENT)
            result = await client.post("/api/v1/boards", headers=owner, json={"title":f"Lesson {n}"})
            assert result.status_code == 201, result.text
            board = UUID(result.json()["id"])
            await pool.execute("""INSERT INTO board_members(board_id,user_id,role,participant_role)
                VALUES($1,$2,'editor','student')""", board, pupil)
            boards.append((board, (teacher,student)))
            pupils.append((pupil,student))

        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            sock.listen(128)
            port = sock.getsockname()[1]
            server = uvicorn.Server(uvicorn.Config(api, log_level="error", lifespan="off"))
            task = asyncio.create_task(server.serve(sockets=[sock]))
            try:
                async with asyncio.timeout(30 + rounds*interval):
                    while not server.started:
                        if task.done():
                            await task
                            raise AssertionError("Server stopped before startup")
                        await asyncio.sleep(.02)
                    async with asyncio.TaskGroup() as clients:
                        for n in range(5):
                            for side in (0,1):
                                clients.create_task(participant(port,n,side))
                    # Reuse the signed-in test accounts and server after timing
                    # the five independent rooms. No extra production seats.
                    await group_reconnect(client, pool, origin, port, owner, teacher, pupils)
            finally:
                server.should_exit = True
                await task
        for n, (board, _) in enumerate(boards):
            await audit_index(pool,board)
            room = await recover(pool,board)
            assert room.sequence == 1 + 4*rounds and len(room._strokes) == 2*rounds
            for step in range(rounds):
                for side in (0,1):
                    stroke = room.get(f"r{n}-{side}-{step}")
                    assert stroke.finished and stroke.raw_points() == [(step*10+i,side*100+n) for i in range(10)]

        def measure(values, expected=10*rounds):
            assert len(values) == expected
            return dict(n=len(values), median=round(statistics.median(values),2),
                        p95=round(sorted(values)[int(len(values)*.95)-1],2), maximum=round(max(values),2))

        return dict(ack_ms=measure(acknowledgments), peer_ms=measure(latencies), preview_ms=measure(preview_times,10))
    finally:
        await gateway.aclose()


async def group_reconnect(client, pool, origin, port, owner, teacher, pupils):
    """One teacher and five pupils. Resume through a partially drawn stroke."""
    result = await client.post("/api/v1/boards",headers=owner,json={"title":"Group reconnect"})
    assert result.status_code == 201, result.text
    board = UUID(result.json()["id"])
    await pool.executemany("""INSERT INTO board_members(board_id,user_id,role,participant_role)
        VALUES($1,$2,'editor','student')""", [(board,uid) for uid,_ in pupils])
    uri = f"ws://127.0.0.1:{port}/ink/{board}"

    async def recv(ws):
        return json.loads(await asyncio.wait_for(ws.recv(),5))

    async with AsyncExitStack() as stack:
        async def join(session, after=None):
            ws = await stack.enter_async_context(websockets.connect(uri,origin=origin))
            await ws.send(json.dumps(dict(type="hello",protocol=PROTOCOL,token=session["access_token"],
                                          board_id=str(board),pilot_epoch=1,object_motion=True,after=after)))
            assert (await recv(ws))["type"]=="ready"
            return ws

        async def submit(ws, key, ops):
            await ws.send(json.dumps(dict(type="submit",request_id=key,operations=ops)))

        async def collect(ws, start, end, *, own=None, resume=False, requests=()):
            cursor=start
            pending=set(requests)
            caught=not resume
            records=[]
            while cursor<end or pending or not caught:
                packet=await recv(ws)
                if packet["type"]=="ack":
                    pending.remove(packet["request_id"])
                    assert all(not receipt["duplicate"] for receipt in packet["receipts"])
                elif packet["type"]=="caught_up":
                    assert not caught and packet["sequence"]==cursor==end
                    caught=True
                else:
                    assert packet["type"]=="operations"
                    for batch in packet["batches"]:
                        for row in batch:
                            cursor+=1
                            assert row["sequence"]==cursor
                            assert ("own_op_id" in row["effect"])==(row["effect"]["stroke_id"]==own)
                            records.append(row["effect"]["type"])
                    assert packet["through"]==cursor<=end
            return records

        sockets=[]
        for session in [teacher,*(s for _,s in pupils)]:
            ws=await join(session)
            while True:
                packet=await recv(ws)
                if packet["type"]=="caught_up":
                    assert packet["sequence"]==1
                    break
                assert packet["type"].startswith("snapshot_")
            sockets.append(ws)
        await submit(sockets[0],"start",[begin("line","line-begin")])
        assert await collect(sockets[0],1,2,own="line",requests=("start",))==["begin"]
        for ws in sockets[1:]:
            assert await collect(ws,1,2)==["begin"]
        await sockets.pop().close()
        await submit(sockets[0],"line",[append("line","line-more")])
        await submit(sockets[0],"end",[finish("line","line-end")])
        # Receive both owner acknowledgements, with no ordering assumption
        # between a journal echo and its own acknowledgement.
        assert await collect(sockets[0],2,4,own="line",requests=("line","end"))==["append","finish"]
        for ws in sockets[1:]:
            assert await collect(ws,2,4)==["append","finish"]
        last=await join(pupils[-1][1],after=2)
        assert await collect(last,2,4,resume=True)==["append","finish"]
        await submit(last,"reply",[begin("reply","reply-begin"),finish("reply","reply-end",1)])
        assert await collect(last,4,6,own="reply",requests=("reply",))==["begin","finish"]
        for ws in sockets:
            assert await collect(ws,4,6)==["begin","finish"]
        await audit_index(pool,board)
        assert await compact(pool,board)
        room=await recover(pool,board)
        assert room.sequence==6 and room.get("line").finished and room.get("reply").finished
        assert room.get("line").raw_points()==[(0,0),(2,3)]
        assert room.get("reply").author==str(pupils[-1][0])
