"""Integration checks against a disposable PostgreSQL instance only.

No connection to real Lectrus/Supabase data is used by these tests.
"""
import asyncio
import json
import os
from time import perf_counter
from types import SimpleNamespace
from uuid import UUID

import asyncpg
import bcrypt
import httpx
import pytest
import pytest_asyncio

from app import app, _login_attempts
from admin import _feedback_attempts
from document_delta import apply_delta, encoded_bytes
from schema import apply_schema


@pytest.mark.asyncio
async def test_regional_readiness_fails_closed(monkeypatch, tmp_path):
    class Pool:
        writable = True
        broken = False

        def acquire(self, *, timeout):
            assert timeout == 2
            return self

        async def __aenter__(self):
            if self.broken:
                raise asyncpg.CannotConnectNowError("private diagnostic")
            return self

        async def __aexit__(self, *_args):
            pass

        async def fetchval(self, sql):
            assert "pg_is_in_recovery()" in sql and "transaction_read_only" in sql
            return self.writable

    pool = Pool()
    monkeypatch.setattr(app.state, "pool", pool, raising=False)
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR", str(tmp_path))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
        async def check(status):
            reply = await client.get("/api/v1/ready")
            assert reply.status_code == status
            assert reply.json() == {"ok": status == 200, "service": "lektrus-selfhost"}
            assert reply.headers["Cache-Control"] == "no-store"
        await check(200)
        pool.writable = False
        await check(503)
        pool.writable = True
        pool.broken = True
        await check(503)
        pool.broken = False
        monkeypatch.setenv("LEKTRUS_ASSETS_DIR", str(tmp_path / "missing"))
        await check(503)
        monkeypatch.setenv("LEKTRUS_ASSETS_DIR", str(tmp_path))
        await check(200)


@pytest.mark.asyncio
async def test_db_refusal_is_retryable_and_does_not_bypass_maintenance(monkeypatch):
    from app import connect_database

    class Pool:
        async def fetchrow(self, _sql):
            return {"starts_at": None, "ends_at": None, "notice": "", "allowed_accounts": []}

        def acquire(self):
            return self

        async def __aenter__(self):
            if unavailable:
                await connect_database(dsn="private-test-dsn")
            return self

        async def __aexit__(self, *_args):
            pass

    async def refused(*_args, **_kwargs):
        raise ConnectionRefusedError(111, "private database address")

    monkeypatch.setattr(asyncpg, "connect", refused)
    monkeypatch.setattr(app.state, "pool", Pool(), raising=False)
    unavailable = True
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
        for response in (
            await client.get("/api/v1/maintenance", headers={"Origin": "https://localhost"}),
            await client.patch("/api/v1/boards/00000000-0000-4000-8000-000000000091/document"),
        ):
            assert response.status_code == 503
            assert response.json()["code"] == "database_unavailable"
            assert response.headers["Retry-After"] == "2"
            assert response.headers["Cache-Control"] == "no-store"
            assert "private" not in response.text
        assert (await client.get("/api/v1/maintenance", headers={"Origin": "https://localhost"})).headers[
            "Access-Control-Allow-Origin"] == "https://localhost"
        unavailable = False
        assert (await client.get("/api/v1/maintenance")).status_code == 200

    class StartingPool(Pool):
        async def __aenter__(self):
            raise asyncpg.CannotConnectNowError("private startup message")

    monkeypatch.setattr(app.state, "pool", StartingPool())
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/maintenance")
        assert response.status_code == 503 and "private" not in response.text

    class UnrelatedPool(Pool):
        async def __aenter__(self):
            raise RuntimeError("unrelated application regression")

    monkeypatch.setattr(app.state, "pool", UnrelatedPool())
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
                                 base_url="http://testserver") as client:
        assert (await client.get("/api/v1/maintenance")).status_code == 500


def test_db_refusal_in_live_authorization_and_worker(monkeypatch):
    import app as api
    from starlette.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    board_id = UUID("00000000-0000-4000-8000-000000000091")
    owner_id = UUID("00000000-0000-4000-8000-000000000092")
    user = {"role": "owner", "version": 1, "id": owner_id, "owner_id": owner_id,
            "unlimited": True, "is_pilot": False, "display_name": "Test", "participant_role": "owner"}
    fail_on = set()
    calls = 0

    async def lookup(*_args, **_kwargs):
        nonlocal calls
        calls += 1
        if calls in fail_on:
            raise api.DatabaseUnavailable("private database address")
        return user

    monkeypatch.setattr(app.state, "pool", object(), raising=False)
    monkeypatch.setattr(api, "jwt_claims", lambda _token: {"exp": 4_000_000_000})
    monkeypatch.setattr(api, "lookup_board_session", lookup)
    async def persist(*_args, **_kwargs):
        return {"version": 2}

    monkeypatch.setattr(api, "persist_document", persist)
    client = TestClient(app)
    url = f"/api/v1/boards/{board_id}/events"
    auth = {"type": "auth", "token": "test-token", "ink_motion": True, "durable_ink_commits": True}

    # Fail closed during the initial auth, but do not claim a revoked token.
    fail_on.add(1)
    with client.websocket_connect(url, headers={"Origin": "https://localhost"}) as ws:
        ws.send_json(auth)
        with pytest.raises(WebSocketDisconnect) as error:
            ws.receive_json()
        assert error.value.code == 1013

    fail_on.add(3)
    with client.websocket_connect(url, headers={"Origin": "https://localhost"}) as ws:
        ws.send_json(auth)
        assert ws.receive_json()["type"] == "ready"
        ws.send_json({"type": "ink_commit", "request_id": "db-outage", "expected_version": 1,
                      "ink_gesture": "stroke-1", "delta": {}})
        result = ws.receive_json()
        assert result["type"] == "ink_commit_ack" and result["status"] == 503
        assert result["request_id"] == "db-outage" and "private" not in result["detail"]
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong", "version": 1}
        ws.send_json({"type": "ink_commit", "request_id": "db-restored", "expected_version": 1,
                      "ink_gesture": "stroke-1", "delta": {}})
        assert ws.receive_json() == {"type": "ink_commit_ack", "request_id": "db-restored", "version": 2}
        # If live frame authorization is no longer available, close without
        # implying the session expired or rotating the user's token.
        fail_on.add(calls + 1)
        ws.send_json({"type": "ping"})
        with pytest.raises(WebSocketDisconnect) as error:
            ws.receive_json()
        assert error.value.code == 1013

def test_negotiated_ink_chain_uses_real_predecessor_after_disjoint_rebase(monkeypatch):
    import app as api
    from starlette.testclient import TestClient
    board_id=UUID("00000000-0000-4000-8000-000000000091")
    owner_id=UUID("00000000-0000-4000-8000-000000000092")
    user={"role":"owner","version":8,"id":owner_id,"owner_id":owner_id,
          "unlimited":True,"is_pilot":False,"display_name":"Test","participant_role":"owner"}
    monkeypatch.setattr(app.state,"pool",object(),raising=False)
    monkeypatch.setattr(api,"jwt_claims",lambda _token:{"exp":4_000_000_000})
    async def lookup(*args,**kwargs):
        return user
    monkeypatch.setattr(api,"lookup_board_session",lookup)
    committed=[]
    async def persist(board,base,request,actor,version_only,**kwargs):
        committed.append((base,kwargs))
        if base==8:
            return {"version":10,"rebased":True}
        return {"version":base+1}
    monkeypatch.setattr(api,"persist_document",persist)
    client=TestClient(app)
    auth={"type":"auth","token":"test","ink_motion":True,"durable_ink_commits":True,
          "ink_commit_chain":True,"disjoint_ink_rebase":True}
    with client.websocket_connect(f"/api/v1/boards/{board_id}/events",headers={"Origin":"https://localhost"}) as ws:
        ws.send_json(auth)
        assert ws.receive_json()["disjoint_ink_rebase"] is True
        def send(key,version,gesture,previous=None):
            message={"type":"ink_commit","request_id":key,"expected_version":version,
                     "ink_gesture":gesture,"delta":{"items":{"upsert":[{"id":gesture,"kind":"pen"}]}}}
            if previous:
                message["after_request_id"]=previous
            ws.send_json(message)
            return ws.receive_json()
        assert send("first",8,"a")=={"type":"ink_commit_ack","request_id":"first","version":10,"rebased":True}
        assert send("next",9,"a","first")=={"type":"ink_commit_ack","request_id":"next","version":11,"rebased":True}
        assert committed[0][0]==8 and committed[1][0]==10
        assert all(kwargs["allow_disjoint_rebase"] for _,kwargs in committed)
        assert send("wrong-target",10,"b","next")["status"]==409
        assert send("broken-chain",11,"a","wrong-target")["status"]==409
        assert len(committed)==2


def test_stalled_live_authorization_closes_retryably_without_using_stale_permissions(monkeypatch):
    import app as api
    from starlette.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    board_id = UUID("00000000-0000-4000-8000-000000000091")
    owner_id = UUID("00000000-0000-4000-8000-000000000092")
    session_id = UUID("00000000-0000-4000-8000-000000000093")
    row = {"role": "owner", "version": 1, "id": owner_id, "owner_id": owner_id, "session_id": session_id,
           "unlimited": True, "is_pilot": False, "display_name": "Test", "participant_role": "owner"}
    state = {"stall": "acquire", "entered": 0, "released": 0}

    class Pool:
        def acquire(self, *, timeout):
            assert timeout == 0.05
            return self

        async def __aenter__(self):
            if state["stall"] == "acquire":
                await asyncio.Future()
            state["entered"] += 1
            return self

        async def __aexit__(self, *_args):
            state["released"] += 1

        async def fetch(self, *_args):
            if state["stall"] == "query":
                await asyncio.Future()
            return [] if state["stall"] == "revoked" else [row]

    monkeypatch.setattr(api, "LIVE_AUTHORIZATION_TIMEOUT_SECONDS", 0.05)
    monkeypatch.setattr(app.state, "pool", Pool(), raising=False)
    monkeypatch.setattr(api, "jwt_claims", lambda _token: {"exp": 4_000_000_000,
                        "sub": str(owner_id), "sid": str(session_id)})
    client = TestClient(app)
    url = f"/api/v1/boards/{board_id}/events"
    auth = {"type": "auth", "token": "test-token"}
    headers = {"Origin": "https://localhost"}

    with client.websocket_connect(url, headers=headers) as ws:
        ws.send_json(auth)
        with pytest.raises(WebSocketDisconnect) as error:
            ws.receive_json()
        assert error.value.code == 1013

    state["stall"] = None
    with client.websocket_connect(url, headers=headers) as ws:
        ws.send_json(auth)
        assert ws.receive_json()["type"] == "ready"
        state["stall"] = "query"
        ws.send_json({"type": "cursor", "client_id": "test", "x": 1, "y": 2})
        with pytest.raises(WebSocketDisconnect) as error:
            ws.receive_json()
        assert error.value.code == 1013
    assert (state["entered"], state["released"]) == (2, 2)

    # Reconnect rechecks access with the same bearer; a real revocation is
    # still distinguishable from either transport or server contention.
    state["stall"] = None
    with client.websocket_connect(url, headers=headers) as ws:
        ws.send_json(auth)
        assert ws.receive_json()["type"] == "ready"
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong", "version": 1}
        state["stall"] = "revoked"
        ws.send_json({"type": "ping"})
        with pytest.raises(WebSocketDisconnect) as error:
            ws.receive_json()
        assert error.value.code == 4401


def test_websocket_cursor_burst_does_not_queue_fifteen_permission_reads(monkeypatch):
    import app as api
    from starlette.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    board_id = UUID("00000000-0000-4000-8000-000000000091")
    owner_id = UUID("00000000-0000-4000-8000-000000000092")
    session_id = UUID("00000000-0000-4000-8000-000000000093")
    row = {"role": "owner", "version": 1, "id": owner_id, "owner_id": owner_id, "session_id": session_id,
           "unlimited": True, "is_pilot": False, "display_name": "Test", "participant_role": "owner"}
    queries = 0
    relayed = []
    revoked = False

    class Pool:
        def acquire(self, *, timeout):
            return self

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            pass

        async def fetch(self, *_args):
            nonlocal queries
            queries += 1
            await asyncio.sleep(.06)
            return [] if revoked else [row]

    async def capture(_board_id, event, _pool, _peers, *, authorized, transport_closes):
        assert authorized["test-token"]["id"] == owner_id
        relayed.append(event)

    monkeypatch.setattr(app.state, "pool", Pool(), raising=False)
    monkeypatch.setattr(api, "jwt_claims", lambda _token: {"exp": 4_000_000_000,
                        "sub": str(owner_id), "sid": str(session_id)})
    monkeypatch.setattr(api, "broadcast_checked", capture)
    client = TestClient(app)
    url = f"/api/v1/boards/{board_id}/events"
    cursor_frame = {"type": "cursor", "client_id": "test", "x": 0, "y": 1}
    with client.websocket_connect(url, headers={"Origin": "https://localhost"}) as ws:
        ws.send_json({"type": "auth", "token": "test-token"})
        assert ws.receive_json()["type"] == "ready"
        for x in range(15):
            ws.send_json({**cursor_frame, "x": x})
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong", "version": 1}
        assert relayed[-1]["x"] == 14  # the latest position precedes the FIFO ping
        assert queries == len(relayed) + 2  # one fresh query per relay, plus auth and ping
        assert queries <= 6  # previously 17; use work count, not timing, for CI

        revoked = True
        ws.send_json({**cursor_frame, "x": 15})
        with pytest.raises(WebSocketDisconnect) as error:
            ws.receive_json()
        assert error.value.code == 4401
        assert relayed[-1]["x"] == 14  # no cursor can bypass the fresh permission read


@pytest.mark.asyncio
async def test_live_socket_does_not_wait_for_detached_peer_close(monkeypatch):
    from uuid import uuid4
    import app as api

    board_id, owner_id = uuid4(), uuid4()
    path = f"/api/v1/boards/{board_id}/events"
    tasks = set()
    close_started, release_close, close_finished = (asyncio.Event() for _ in range(3))
    write = []
    users = {
        token: {"role": "owner" if token == "sender" else "viewer",
                "participant_role": "owner" if token == "sender" else "observer",
                "version": 1, "id": owner_id if token == "sender" else uuid4(),
                "owner_id": owner_id, "unlimited": True, "is_pilot": False,
                "display_name": token}
        for token in ("sender", "fast", "slow")
    }

    async def lookup(_pool, checked_board_id, tokens, include_version=False):
        assert checked_board_id == board_id
        return {token: users[token] for token in tokens}

    async def persist(*_args, **kwargs):
        write.append((kwargs["ink_gesture"], close_finished.is_set()))
        return {"version": 2}

    monkeypatch.setattr(api, "lookup_board_sessions", lookup)
    monkeypatch.setattr(api, "jwt_claims", lambda _token: {"exp": 4_000_000_000})
    monkeypatch.setattr(api, "persist_document", persist)
    monkeypatch.setattr(api, "server_sync_journal",
                        lambda _app: SimpleNamespace(submit=lambda *_args: None))
    monkeypatch.setattr(app.state, "pool", object(), raising=False)
    monkeypatch.setattr(app.state, "live_transport_closes", tasks, raising=False)

    class Peer:
        async def open(self, token):
            self.input, self.output = asyncio.Queue(), asyncio.Queue()

            async def send(message):
                if token == "slow":
                    if message["type"] == "websocket.send" and json.loads(message["text"])["type"] == "cursor":
                        await asyncio.Event().wait()  # Stall the ASGI transport until the bounded send times out.
                    if message["type"] == "websocket.close":
                        assert message["code"] == 1011
                        close_started.set()
                        try:
                            await release_close.wait()
                        finally:
                            close_finished.set()
                await self.output.put(message)

            scope = {"type": "websocket", "path": path, "root_path": "", "query_string": b"",
                     "headers": [(b"origin", b"https://localhost")], "scheme": "ws",
                     "client": ("127.0.0.1", 1), "server": ("local", 8000), "subprotocols": []}
            self.task = asyncio.create_task(app(scope, self.input.get, send))
            self.input.put_nowait({"type": "websocket.connect"})
            self.send(type="auth", token=token, ink_motion=True, durable_ink_commits=True)
            assert (await asyncio.wait_for(self.output.get(), 2))["type"] == "websocket.accept"
            assert (await self.receive())["type"] == "ready"

        def send(self, **frame):
            self.input.put_nowait({"type": "websocket.receive", "text": json.dumps(frame)})

        async def receive(self):
            return json.loads((await asyncio.wait_for(self.output.get(), 2))["text"])

    sender, fast, slow = peers = [Peer() for _ in range(3)]
    try:
        for peer, token in zip(peers, users):
            await peer.open(token)
        sender.send(type="cursor", client_id="drawer", x=1, y=1)
        assert (await fast.receive())["type"] == "cursor"
        await asyncio.wait_for(close_started.wait(), 3)
        assert set(api._subscribers[board_id].values()) == {"sender", "fast"}

        sender.send(type="live_ink", client_id="drawer", stroke_id="first", kind="pen", color="#123456",
                    weight=3, offset=0, points=[{"x": 1, "y": 1}], finished=True)
        sender.send(type="ink_commit", request_id="save-a", expected_version=1,
                    ink_gesture="first", delta={})
        assert (await fast.receive())["type"] == "live_ink"
        assert (await sender.receive())["type"] == "ink_ack"
        assert await sender.receive() == {"type": "ink_commit_ack", "request_id": "save-a", "version": 2}
        assert write == [("first", False)]
        assert len(tasks) == 1 and not close_finished.is_set()
        release_close.set()
        await asyncio.wait_for(close_finished.wait(), 2)
        async def drained():
            while tasks:
                await asyncio.sleep(0)
        await asyncio.wait_for(drained(), 2)
    finally:
        release_close.set()
        for peer in peers:
            if hasattr(peer, "task"):
                if peer is not slow:
                    # Use its normal cancellation path rather than synthetic
                    # disconnect followed by a second, mocked close frame.
                    peer.task.cancel()
                else:
                    peer.input.put_nowait({"type": "websocket.disconnect", "code": 1011})
        await asyncio.gather(*(peer.task for peer in peers if hasattr(peer, "task")),
                             return_exceptions=True)


@pytest.mark.asyncio
async def test_native_auth_and_material_cors_use_exact_origins():
    from app import allowed_origins
    assert "https://localhost" in allowed_origins()
    assert "capacitor://localhost" in allowed_origins()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
        for origin in ("https://localhost", "capacitor://localhost", "https://localhost.evil.test", "capacitor://localhost.evil.test"):
            for route, headers in (
                ("/api/v1/auth/login", "content-type"),
                ("/api/v1/materials", "authorization,content-type,x-file-name,x-material-title,x-material-folder"),
            ):
                response = await client.options(route, headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": headers,
                })
                if origin.endswith(".evil.test"):
                    assert response.status_code == 400
                    assert "access-control-allow-origin" not in response.headers
                else:
                    assert response.status_code == 200
                    assert response.headers["access-control-allow-origin"] == origin
                    assert "access-control-allow-credentials" not in response.headers


@pytest.mark.asyncio
async def test_slow_http_logging_uses_route_pattern_not_private_request_path(caplog):
    from app import SlowRequestLogger

    async def fake_api(scope, _receive, send):
        scope["route"] = SimpleNamespace(
            path="/api/v1/boards/{board_id}/document"
        )
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    path = "/api/v1/boards/123-private-id/document"
    scope = {
        "type": "http",
        "method": "PUT",
        "path": path,
        "query_string": b"token=private-token",
        "headers": [(b"authorization", b"Bearer private-token")],
    }
    captured = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        captured.append(message)

    with caplog.at_level("WARNING", logger="lektrus.slow_http"):
        await SlowRequestLogger(fake_api, threshold_ms=0)(
            scope, receive, send
        )
    assert captured[0]["status"] == 200
    assert captured[1]["body"] == b"ok"
    assert "Slow HTTP PUT /api/v1/boards/{board_id}/document status=200" in caplog.text
    assert path not in caplog.text
    assert "private-token" not in caplog.text

    caplog.clear()
    with caplog.at_level("WARNING", logger="lektrus.slow_http"):
        await SlowRequestLogger(fake_api, threshold_ms=9999999)(
            dict(scope), receive, send
        )
    assert "Slow HTTP" not in caplog.text

    # WebSocket events must bypass HTTP instrumentation entirely.
    async def fake_ws(scope, _receive, _send):
        assert scope["type"] == "websocket"

    caplog.clear()
    await SlowRequestLogger(fake_ws, threshold_ms=0)(
        {"type": "websocket"}, receive, send
    )
    assert "Slow HTTP" not in caplog.text


TEACHER = UUID("00000000-0000-4000-8000-000000000001")
STUDENT = UUID("00000000-0000-4000-8000-000000000002")
OUTSIDER = UUID("00000000-0000-4000-8000-000000000003")
PASSWORD = "integration-test-password"

@pytest_asyncio.fixture
async def client():
    # Each integration scenario starts with a clean login-rate-limit window.
    # Production rate limiting remains enabled and unchanged.
    _login_attempts.clear()
    _feedback_attempts.clear()
    connection = await asyncpg.connect(os.environ["DATABASE_URL"])
    await apply_schema(connection)
    await connection.execute("UPDATE service_maintenance SET starts_at=NULL,ends_at=NULL,notice=\'\',allowed_accounts=\'{}\' WHERE singleton")
    await connection.execute(
        "TRUNCATE account_sessions,board_documents,board_members,boards,account_users,global_interface_layout CASCADE"
    )
    hashed = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
    for user_id, email, role in [
        (TEACHER, "teacher@example.test", "teacher"),
        (STUDENT, "student@example.test", "student"),
        (OUTSIDER, "outsider@example.test", "student"),
    ]:
        await connection.execute(
            """INSERT INTO account_users
               (id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at)
               VALUES ($1,$2,$3,$4,$5,$6,now())""",
            user_id, email, hashed, role, role,
            "approved" if role == "teacher" else "none",
        )
    await connection.close()
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as instance:
            yield instance

async def sign_in(client: httpx.AsyncClient, email: str):
    response = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": PASSWORD}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    return body, {"Authorization": "Bearer " + body["access_token"]}


@pytest.mark.asyncio
async def test_native_document_deltas_preserve_concurrent_edits_and_fallback(client):
    _, owner = await sign_in(client, "teacher@example.test")
    _, editor = await sign_in(client, "student@example.test")
    _, outsider = await sign_in(client, "outsider@example.test")
    board_id = (await client.post("/api/v1/boards", headers=owner, json={"title": "Дельты"})).json()["id"]
    url = f"/api/v1/boards/{board_id}/document"
    async with app.state.pool.acquire() as conn:
        await conn.execute("INSERT INTO board_members(board_id,user_id,role) VALUES($1,$2,'viewer')", UUID(board_id), STUDENT)
    old = {"version": 1, "title": "Дельты", "items": [{"id": "a", "kind": "text", "text": "x"*20000}, {"id": "b", "kind": "pen"}], "subject":"math"}
    assert (await client.put(url, headers=owner, json={"expected_version": 0, "document": old})).status_code == 200
    stroke = {"id":"c", "kind":"pen", "points":[{"x":1,"y":2}]}
    patch1 = {"items":{"upsert":[stroke],"remove":["b"]}}
    request1 = {"expected_version":1,"delta":patch1}
    assert (await client.patch(url, headers=editor, json=request1)).status_code == 403
    assert (await client.patch(url, headers=outsider, json=request1)).status_code == 404
    assert (await client.get(url+"?since_version=1", headers=outsider)).status_code == 404
    assert (await client.patch(url,headers=owner,json={"expected_version":2**63,"delta":patch1})).status_code==409
    async with app.state.pool.acquire() as conn:
        await conn.execute("UPDATE board_members SET role='editor' WHERE board_id=$1 AND user_id=$2", UUID(board_id), STUDENT)
    # Simultaneous writes to the same revision: exactly one wins, one conflicts.
    patch2 = {"items":{"upsert":[{"id":"d","kind":"text","text":"student"}]}}
    request2 = {"expected_version":1,"delta":patch2}
    results = await asyncio.gather(client.patch(url+"?version_only=true",headers=owner,json=request1),client.patch(url+"?version_only=true",headers=editor,json=request2))
    assert sorted(r.status_code for r in results)==[200,409]
    winner, loser = (patch1,patch2) if results[0].status_code==200 else (patch2,patch1)
    first = (await client.get(url+"?since_version=1", headers=editor)).json()
    assert first["patches"]==[winner] and first["base_version"]==1 and first["version"]==2
    assert first["document"] is None
    assert (await client.patch(url, headers=editor, json={"expected_version":2,"delta":loser})).status_code==200
    reorder = {"remove":["subject"],"set":{"title":"Новый"},"items":{"order":["d","a","c"]}}
    assert (await client.patch(url,headers=owner,json={"expected_version":3,"delta":reorder})).status_code==200
    chain = await client.get(url+"?since_version=1",headers=editor)
    assert chain.json()["patches"]==[winner,loser,reorder]
    full = await client.get(url,headers=editor)
    unchanged = (await client.get(url+"?since_version=4",headers=editor)).json()
    assert unchanged["document"] is None and unchanged["patches"]==[] and unchanged["version"]==4
    assert full.json()["document"]=={"version":1,"title":"Новый","items":[{"id":"d","kind":"text","text":"student"},old["items"][0],stroke]}
    assert len(chain.content)<len(full.content)/10
    for invalid in ({"items":{"order":["a"]}}, {"set":{"items":[]}}, {"items":{"remove":["unknown"]}}):
        assert (await client.patch(url,headers=owner,json={"expected_version":4,"delta":invalid})).status_code==422
    assert (await client.get(url+"?version_only=true",headers=owner)).json()["version"]==4
    async with app.state.pool.acquire() as conn:
        rows = await conn.fetch("SELECT item_id,xmin::text AS revision FROM board_document_items WHERE board_id=$1", UUID(board_id))
        assert {r["item_id"] for r in rows} == {"a","c","d"}
        old_rows = {r["item_id"]: r["revision"] for r in rows}
        assert json.loads(await conn.fetchval("SELECT document FROM board_documents WHERE board_id=$1", UUID(board_id))) == old
    # A second change to one item must not write any of the unchanged rows.
    edited = {**stroke, "points":[{"x":5,"y":6}]}
    assert (await client.patch(url,headers=owner,json={"expected_version":4,"delta":{"items":{"upsert":[edited]}}})).status_code==200
    async with app.state.pool.acquire() as conn:
        rows = await conn.fetch("SELECT item_id,xmin::text AS revision FROM board_document_items WHERE board_id=$1", UUID(board_id))
        new_rows = {r["item_id"]: r["revision"] for r in rows}
        assert new_rows["a"]==old_rows["a"] and new_rows["d"]==old_rows["d"]
        assert new_rows["c"]!=old_rows["c"]
        # Materializing for an older backend preserves the latest document and revision.
        assert await conn.fetchval("SELECT lektrus_materialize_board_documents()") == 1
        assert await conn.fetchval("SELECT count(*) FROM board_document_items") == 0
        materialized = json.loads(await conn.fetchval("SELECT document FROM board_documents WHERE board_id=$1", UUID(board_id)))
        assert materialized["items"][-1] == edited
        assert materialized == (await client.get(url,headers=owner)).json()["document"]
    # Normalize again, then exercise full-save compatibility/cleanup.
    assert (await client.patch(url,headers=owner,json={"expected_version":5,"delta":{"set":{"title":"Final"}}})).status_code==200
    # A legacy/full save interrupts the chain; the old client still works.
    assert (await client.put(url,headers=owner,json={"expected_version":6,"document":old})).status_code==200
    fallback = (await client.get(url+"?since_version=6",headers=editor)).json()
    assert fallback["document"]==old and "patches" not in fallback
    assert fallback["version"]==7
    async with app.state.pool.acquire() as conn:
        assert await conn.fetchval("SELECT count(*) FROM board_document_items") == 0
        assert await conn.fetchval("SELECT item_bytes FROM board_documents WHERE board_id=$1", UUID(board_id)) is None


@pytest.mark.asyncio
async def test_disjoint_ink_commits_keep_permissions_order_and_erasure(client):
    _, owner = await sign_in(client,"teacher@example.test")
    _, pupil = await sign_in(client,"student@example.test")
    board_id = (await client.post("/api/v1/boards",headers=owner,json={"title":"Concurrent permanent ink"})).json()["id"]
    url = f"/api/v1/boards/{board_id}/document"
    assert (await client.post(f"/api/v1/boards/{board_id}/invitations",headers=owner,
        json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    document={"version":1,"title":"Concurrent permanent ink","items":[]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":document})).status_code==200
    assert (await client.patch(url+"?version_only=true",headers=owner,json={"expected_version":1,"delta":{"set":{"preview":"current"}}})).json()=={"version":2}
    def stroke(key,actor):
        return {"id":key,"kind":"pen","createdBy":str(actor),"x":0,"y":0,"width":10,"height":10,"points":[{"x":0,"y":0},{"x":1,"y":1}]}
    a=stroke("teacher-ink",TEACHER)
    b=stroke("student-ink",STUDENT)
    async def patch(headers,version,gesture,changes,opt=True):
        return await client.patch(url+"?version_only=true&ink_gesture="+gesture+("&disjoint_ink_rebase=true" if opt else ""),
                                  headers=headers,json={"expected_version":version,"delta":changes})
    assert (await patch(owner,2,a["id"],{"items":{"upsert":[a]}})).json()=={"version":3}
    delta={"set":{"preview":"old"},"items":{"upsert":[b]}}
    assert (await patch(pupil,2,b["id"],delta,False)).status_code==409
    accepted=await patch(pupil,2,b["id"],delta)
    assert accepted.status_code==200,accepted.text
    assert accepted.json()=={"version":4,"rebased":True}
    row=(await client.get(url,headers=owner)).json()
    assert row["document"]["items"]==[a,b] and row["document"]["preview"]=="current"
    suffix={"items":{"point_edits":[{"id":a["id"],"count":2,"keep":2,"geometry":{"x":0,"y":0,"width":10,"height":10},"points":[{"x":2,"y":2}]}]}}
    accepted=await patch(owner,3,a["id"],suffix)
    assert accepted.status_code==200,accepted.text
    assert accepted.json()=={"version":5,"rebased":True}
    assert (await patch(pupil,4,"erase:pupil",{"items":{"remove":[a["id"]]}})).status_code==409
    assert (await patch(pupil,5,"erase:pupil",{"items":{"remove":[a["id"]]}})).status_code==200
    assert (await patch(owner,5,a["id"],{"items":{"upsert":[a]}})).status_code==409
    forged=stroke("foreign",TEACHER)
    assert (await patch(pupil,5,"foreign",{"items":{"upsert":[forged]}})).status_code==403
    row=(await client.get(url,headers=owner)).json()
    assert row["version"]==6 and row["document"]["items"]==[b]



@pytest.mark.asyncio
async def test_offline_independent_marker_over_ten_committed_revisions(client):
    _, owner=await sign_in(client,"teacher@example.test")
    _, pupil=await sign_in(client,"student@example.test")
    root="/api/v1/boards/"+(await client.post("/api/v1/boards",headers=owner,json={"title":"Offline independent marker"})).json()["id"]
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    url=root+"/document?version_only=true"
    def stroke(key,actor,kind="pen"):
        return {"id":key,"kind":kind,"createdBy":str(actor),"x":0,"y":0,"width":10,"height":10,"points":[{"x":0,"y":0},{"x":1,"y":1}]}
    async def patch(headers,version,item,opt=True):
        return await client.patch(url+"&ink_gesture="+item["id"]+("&disjoint_ink_rebase=true" if opt else ""),
             headers=headers,json={"expected_version":version,"delta":{"items":{"upsert":[item]}}})
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":{"version":1,"items":[]}})).status_code==200
    assert (await client.patch(url,headers=owner,json={"expected_version":1,"delta":{"set":{"preview":"current"}}})).status_code==200
    teacher_items=[stroke("teacher-"+str(i),TEACHER) for i in range(10)]
    for i,item in enumerate(teacher_items):
        assert (await patch(owner,2+i,item)).json()=={"version":3+i}
    marker=stroke("guest-marker",STUDENT,"marker")
    assert (await patch(pupil,2,marker,False)).status_code==409
    # The ordinary wire recovery protocol must retain its eight-part limit.
    assert "patches" not in (await client.get(root+"/document?since_version=2",headers=pupil)).json()
    accepted=await patch(pupil,2,marker)
    assert accepted.status_code==200,accepted.text
    assert accepted.json()=={"version":13,"rebased":True}
    # A stale conflicting or forged write cannot bypass provenance and rights.
    assert (await patch(pupil,2,teacher_items[0])).status_code==409
    forged=stroke("forged-marker",TEACHER,"marker")
    assert (await patch(pupil,2,forged)).status_code==403
    row=(await client.get(root+"/document",headers=owner)).json()
    assert row["version"]==13 and row["document"]["items"]==teacher_items+[marker]


@pytest.mark.asyncio
async def test_committed_ink_cache_visible_before_pool_release(client, monkeypatch):
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    root = "/api/v1/boards/" + (await client.post("/api/v1/boards", headers=owner,
        json={"title": "Commit cache ordering"})).json()["id"]
    board_id = UUID(root.rsplit("/", 1)[1])
    url = root + "/document?version_only=true"
    assert (await client.post(root+"/invitations", headers=owner, json={
        "email":"student@example.test","role":"editor","participant_role":"student"})).status_code == 200
    assert (await client.put(url,headers=owner,json={"expected_version":0,
        "document":{"version":1,"items":[]}})).status_code == 200
    assert (await client.patch(url,headers=owner,json={"expected_version":1,
        "delta":{"set":{"preview":""}}})).status_code == 200
    original_release = asyncpg.Pool.release
    observed = []
    async def probe_release(pool, connection, *args, **kwargs):
        if pool is app.state.pool and not connection.is_in_transaction():
            version = await connection.fetchval("SELECT version FROM board_documents WHERE board_id=$1",board_id)
            if version == 3:
                observed.append(app.state.document_deltas.chain(board_id,2,3,True))
        return await original_release(pool,connection,*args,**kwargs)
    def stroke(key, actor):
        return {"id":key,"kind":"pen","createdBy":str(actor),"x":0,"y":0,
                "width":10,"height":10,"points":[{"x":0,"y":0},{"x":1,"y":1}]}
    first=stroke("owner-stroke",TEACHER)
    delta={"items":{"upsert":[first]}}
    with monkeypatch.context() as scoped:
        scoped.setattr(asyncpg.Pool,"release",probe_release)
        result=await client.patch(url+"&ink_gesture=owner-stroke&disjoint_ink_rebase=true",
            headers=owner,json={"expected_version":2,"delta":delta})
        assert result.json()=={"version":3}
    assert observed and all(chain == [delta] for chain in observed), observed
    # A peer using the immediately preceding base must not hit a cache gap.
    second=stroke("pupil-stroke",STUDENT)
    result=await client.patch(url+"&ink_gesture=pupil-stroke&disjoint_ink_rebase=true",
        headers=pupil,json={"expected_version":2,"delta":{"items":{"upsert":[second]}}})
    assert result.json()=={"version":4,"rebased":True}
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"]==[first,second]


@pytest.mark.asyncio
async def test_ordered_partial_erase_rebases_without_reordering_peer(client):
    _, owner=await sign_in(client,"teacher@example.test")
    _, pupil=await sign_in(client,"student@example.test")
    root="/api/v1/boards/"+(await client.post("/api/v1/boards",headers=owner,json={"title":"Ordered erase"})).json()["id"]
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    url=root+"/document?version_only=true"
    def stroke(key,actor):
        return {"id":key,"kind":"pen","createdBy":str(actor),"x":0,"y":0,"width":10,"height":10,"color":"#000000","weight":2,"points":[{"x":0,"y":0},{"x":1,"y":1}]}
    a,old,b=[stroke(key,TEACHER) for key in ("a","old","b")]
    peer=stroke("peer",STUDENT)
    fragment=stroke("fragment",TEACHER)
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":{"version":1,"title":"Ordered erase","items":[a,old,b]}})).status_code==200
    assert (await client.patch(url,headers=owner,json={"expected_version":1,"delta":{"set":{"preview":""}}})).status_code==200
    assert (await client.patch(url+"&ink_gesture=peer",headers=pupil,json={"expected_version":2,"delta":{"items":{"upsert":[peer]}}})).status_code==200
    result=await client.patch(url+"&ink_gesture=erase:00000000-0000-4000-8000-000000000091&disjoint_ink_rebase=true",headers=owner,
        json={"expected_version":2,"delta":{"items":{"remove":["old"],"upsert":[fragment],"order":["a","fragment","b"]}}})
    assert result.status_code==200,result.text
    assert result.json()=={"version":4,"rebased":True}
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"]==[a,fragment,b,peer]


@pytest.mark.asyncio
async def test_server_journal_tags_deployed_artifact_without_changing_client_rows(tmp_path,monkeypatch):
    import board_sync_journal as journal
    manifest=tmp_path/"web-build.json"
    assert journal.deployed_web_build(manifest) is None
    manifest.write_text('{"build":"invalid"}')
    assert journal.deployed_web_build(manifest) is None
    build="00000000-0000-4000-8000-000000000091"
    manifest.write_text(json.dumps({"build":build}))
    assert journal.deployed_web_build(manifest)==build
    monkeypatch.setattr(journal,"deployed_web_build",lambda:build)
    stored=[]
    async def write(_pool,board,actor,source,events):
        stored.extend(events)
        assert source=="server"
        return True
    monkeypatch.setattr(journal,"write_sync_events",write)
    writer=journal.ServerSyncJournal(object())
    event={"event":"save_ack","version":1}
    writer.submit(UUID(build),TEACHER,event)
    await writer.drain()
    assert stored==[{**event,"server_build_id":build}]
    assert "server_build_id" not in event
    assert writer.metadata()["server_build_id"]==build


@pytest.mark.asyncio
async def test_partial_journal_batch_preserves_pupil_rows(client):
    _, owner=await sign_in(client,"teacher@example.test")
    _, pupil=await sign_in(client,"student@example.test")
    root="/api/v1/boards/"+(await client.post("/api/v1/boards",headers=owner,json={"title":"Journal"})).json()["id"]
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    result=await client.post(root+"/sync-journal",headers=pupil,json={"events":[
        {"event":"session_start","role":"student"},{"event":"unrecognized","arbitrary":"DO NOT STORE"},
        {"event":"board_startup_performance","count":120,"slow_frames":0,"max_ms":16,"window_ms":30000},
        {"event":"state_checkpoint","version":5,"fingerprint":"1111111111111111",
         "local_fingerprint":"2222222222222222","ack_canonical_fingerprint":"3333333333333333",
         "local_canonical_fingerprint":"3333333333333333","canonical_ms":4,"pending":False,
         "raster_pixels":16770000,"raster_layers":12,"local_backup_valid":False,
         "local_backup_chars":6000000,"local_backup_write_ms":12,"local_backup_failed":True,"local_backup_pending":False},
        {"event":"board_work_sample","version":5,"work_phase":"revision_receive","count":3,"max_ms":121,"elapsed_ms":200},
        {"event":"board_work_sample","version":5,"work_phase":"eraser_geometry","count":2,"max_ms":35,"elapsed_ms":55},
        {"event":"board_work_sample","version":5,"work_phase":"eraser_frame","count":2,"max_ms":48,"elapsed_ms":73},
        {"event":"board_work_sample","version":5,"work_phase":"eraser_finish","count":1,"max_ms":42,"elapsed_ms":42},
        {"event":"board_work_sample","version":5,"work_phase":"ink_raster","count":1,"max_ms":28,"elapsed_ms":28},
        {"event":"action_trace_batch","traces":[{"kind":"document_revision","trace_id":"revision:5","version":5,
         "phase":"received","server_revision_at_ms":1000,"server_committed_at_ms":1200,"time_ms":1300,"clock":"server"}]},
        {"event":"board_active_performance","version":5,"count":210,"slow_frames":3,"max_ms":81,"window_ms":4000}]})
    assert result.status_code==200,result.text
    assert result.json()=={"ok":True,"rejected":1}
    async with app.state.pool.acquire() as conn:
        rows=await conn.fetch("SELECT event FROM board_sync_journal WHERE board_id=$1 AND source='client'",UUID(root.rsplit("/",1)[1]))
    events=[json.loads(row["event"]) for row in rows]
    assert {event["event"] for event in events}=={"session_start","board_startup_performance","state_checkpoint","board_active_performance","board_work_sample","action_trace_batch"}
    checkpoint=next(event for event in events if event["event"]=="state_checkpoint")
    assert checkpoint["ack_canonical_fingerprint"]==checkpoint["local_canonical_fingerprint"]=="3333333333333333"
    assert checkpoint["canonical_ms"]==4
    assert checkpoint["raster_pixels"]==16770000 and checkpoint["raster_layers"]==12
    assert checkpoint["local_backup_chars"]==6000000 and checkpoint["local_backup_failed"] is True
    assert checkpoint["local_backup_valid"] is False and checkpoint["local_backup_pending"] is False
    work={event["work_phase"]:event["max_ms"] for event in events if event["event"]=="board_work_sample"}
    assert work=={"revision_receive":121,"eraser_geometry":35,"eraser_frame":48,"eraser_finish":42,"ink_raster":28}
    trace=next(event for event in events if event["event"]=="action_trace_batch")["traces"][0]
    assert trace["server_committed_at_ms"]-trace["server_revision_at_ms"]==200
    active=next(event for event in events if event["event"]=="board_active_performance")
    assert active["window_ms"]==4000 and active["count"]==210 and active["slow_frames"]==3
    assert all("DO NOT STORE" not in row["event"] for row in rows)


@pytest.mark.asyncio
async def test_large_normalized_board_fast_patch_and_concurrent_editors(client, monkeypatch):
    _, owner = await sign_in(client, "teacher@example.test")
    _, editor = await sign_in(client, "student@example.test")
    _, second = await sign_in(client, "outsider@example.test")
    board_id = (await client.post("/api/v1/boards", headers=owner, json={"title": "Large"})).json()["id"]
    board_uuid = UUID(board_id)
    url = f"/api/v1/boards/{board_id}/document"
    fast_url = url + "?version_only=true"
    async with app.state.pool.acquire() as conn:
        await conn.executemany("INSERT INTO board_members(board_id,user_id,role) VALUES($1,$2,'editor')",
                               [(board_uuid, STUDENT), (board_uuid, OUTSIDER)])
    document = {"version": 1, "ink": [], "items": [
        {"id": f"big-{i}", "text": "я" * 2048, "number": 1e20} for i in range(400)
    ]}
    assert (await client.put(url, headers=owner, json={"expected_version": 0, "document": document})).status_code == 200

    async def save(headers, version, delta):
        return await client.patch(fast_url, headers=headers, json={"expected_version": version, "delta": delta})

    assert (await save(owner, 1, {"set": {"title": "Normalized"}})).status_code == 200
    # Simulate a board normalized before migration 019; sizes initialize lazily.
    async with app.state.pool.acquire() as conn:
        await conn.execute("UPDATE board_documents SET item_bytes=NULL WHERE board_id=$1", board_uuid)
        await conn.execute("UPDATE board_document_items SET byte_size=NULL WHERE board_id=$1", board_uuid)
    assert (await save(owner, 2, {"set": {"title": "Initialized"}})).status_code == 200
    base = (await client.get(url, headers=owner)).json()["document"]
    async with app.state.pool.acquire() as conn:
        summary = await conn.fetchval("SELECT item_bytes FROM board_documents WHERE board_id=$1", board_uuid)
        assert summary == sum(encoded_bytes(item) for item in base["items"])
        definition = await conn.fetchval("SELECT pg_get_functiondef('lektrus_board_document(board_documents)'::regprocedure)")
        # Guard all full reads except materialization of a new durable checkpoint.
        # A read of the previous revision (including an existing checkpoint)
        # remains forbidden; regular deltas must never reconstruct the board.
        from board_history import CHECKPOINT_INTERVAL
        await conn.execute(definition.replace("lektrus_board_document(", "qa_checkpoint_document(", 1))
        await conn.execute(f"""CREATE OR REPLACE FUNCTION lektrus_board_document(d board_documents)
            RETURNS jsonb LANGUAGE plpgsql STABLE AS $guard$
            BEGIN
                IF d.version % {CHECKPOINT_INTERVAL} = 0 AND NOT EXISTS (
                    SELECT 1 FROM board_history h WHERE h.board_id=d.board_id AND h.version=d.version
                ) THEN
                    RETURN qa_checkpoint_document(d);
                END IF;
                RAISE EXCEPTION 'Unexpected full document read outside new checkpoint';
            END; $guard$""")
    try:
        patch = {"items": {"upsert": [{"id": "big-0", "text": "новое"}], "remove": ["big-1"]}, "set": {"title": "Updated"}}
        updated = apply_delta(base, patch)
        with monkeypatch.context() as scoped:
            scoped.setattr("app.MAX_DOCUMENT_BYTES", encoded_bytes(updated))
            assert (await save(owner, 3, patch)).json() == {"version": 4}
            too_large = await save(owner, 4, {"set": {"title": "Updated!"}})
            assert too_large.status_code == 413, too_large.text
        assert (await save(owner, 3, patch)).status_code == 409
        assert (await save(owner, 4, {"items": {"order": ["big-0"]}})).status_code == 422
        assert (await save(owner, 4, {"items": {"order": [item["id"] for item in reversed(updated["items"])]}})).json() == {"version": 5}

        async def edit_many(index, headers):
            version = 5
            conflicts = 0
            for step in range(8):
                delta = {"items": {"upsert": [{"id": f"editor-{index}-{step}", "text": "данные"}]}}
                for _ in range(60):
                    response = await save(headers, version, delta)
                    if response.status_code == 200:
                        version = response.json()["version"]
                        break
                    assert response.status_code == 409, response.text
                    conflicts += 1
                    version = (await client.get(fast_url, headers=headers)).json()["version"]
                else:
                    pytest.fail("Concurrent edit never succeeded")
            return conflicts

        start = perf_counter()
        conflicts = await asyncio.gather(*(edit_many(i, headers) for i, headers in enumerate([owner, editor, second])))
        print(f"Normalized board: {encoded_bytes(base):,} bytes, 24 concurrent saves, {sum(conflicts)} retries, {perf_counter()-start:.3f}s; zero full reads outside new checkpoints")
    finally:
        async with app.state.pool.acquire() as conn:
            await conn.execute(definition)
            await conn.execute("DROP FUNCTION qa_checkpoint_document(board_documents)")
    full = (await client.get(url, headers=owner)).json()
    assert full["version"] == 29
    assert full["document"]["items"][:399] == list(reversed(updated["items"]))
    assert {item["id"] for item in full["document"]["items"][399:]} == {
        f"editor-{i}-{j}" for i in range(3) for j in range(8)
    }
    async with app.state.pool.acquire() as conn:
        sizes = await conn.fetch("SELECT item_id,byte_size FROM board_document_items WHERE board_id=$1", board_uuid)
        assert {row["item_id"]: row["byte_size"] for row in sizes} == {item["id"]: encoded_bytes(item) for item in full["document"]["items"]}
        assert await conn.fetchval("SELECT item_bytes FROM board_documents WHERE board_id=$1", board_uuid) == sum(row["byte_size"] for row in sizes)


@pytest.mark.asyncio
async def test_committed_document_ack_survives_notification_failure(client,monkeypatch):
    _, owner = await sign_in(client,"teacher@example.test")
    board_id=(await client.post("/api/v1/boards",headers=owner,json={"title":"Notify failure"})).json()["id"]
    url="/api/v1/boards/"+board_id+"/document"
    async def unavailable(*args,**kwargs):
        raise RuntimeError("Injected notification transport failure")
    with monkeypatch.context() as scoped:
        scoped.setattr("app.announce_board_event",unavailable)
        first=await client.put(url+"?version_only=true",headers=owner,
            json={"expected_version":0,"document":{"version":1,"items":[]}})
        assert first.status_code==200,first.text
        assert first.json()=={"version":1}
        second=await client.patch(url+"?version_only=true",headers=owner,
            json={"expected_version":1,"delta":{"items":{"upsert":[{"id":"ink","kind":"pen"}]}}})
        assert second.status_code==200,second.text
        assert second.json()=={"version":2}
    latest=(await client.get(url,headers=owner)).json()
    assert latest["version"]==2
    assert latest["document"]["items"]==[{"id":"ink","kind":"pen"}]


@pytest.mark.asyncio
async def test_large_student_ink_fast_path_two_editors_no_full_reads(client):
    """Match the 30 November lesson size; fail on full-board reads outside new checkpoints, not runner speed."""
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    board_id = (await client.post("/api/v1/boards",headers=owner,json={"title":"Lesson load"})).json()["id"]
    root = "/api/v1/boards/"+board_id
    url = root+"/document"
    fast = url+"?version_only=true"
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    def stroke(key,actor):
        return {"id":key,"kind":"pen","createdBy":str(actor),"x":0,"y":0,"width":20,"height":10,
                "points":[{"x":i/10,"y":i%3} for i in range(40)],"color":"#000000","weight":2}
    baseline=[stroke("old-"+str(i),TEACHER) for i in range(1600)]
    sheet={"id":"lesson-sheet","kind":"sticky","createdBy":str(TEACHER),"x":0,"y":0,
           "width":200,"height":200,"text":"Teacher sheet","stickerInk":[]}
    locked_sheet={**sheet,"id":"locked-sheet","locked":True}
    initial={"version":1,"title":"Lesson load","ink":[],"items":[*baseline,sheet,locked_sheet]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":initial})).status_code==200
    assert (await client.patch(fast,headers=owner,json={"expected_version":1,"delta":{"set":{"preview":""}}})).status_code==200
    async with app.state.pool.acquire() as conn:
        definition=await conn.fetchval("SELECT pg_get_functiondef('lektrus_board_document(board_documents)'::regprocedure)")
        # Guard all full reads except materialization of a new durable checkpoint.
        # A read of the previous revision (including an existing checkpoint)
        # remains forbidden; regular deltas must never reconstruct the board.
        from board_history import CHECKPOINT_INTERVAL
        await conn.execute(definition.replace("lektrus_board_document(", "qa_checkpoint_document(", 1))
        await conn.execute(f"""CREATE OR REPLACE FUNCTION lektrus_board_document(d board_documents)
            RETURNS jsonb LANGUAGE plpgsql STABLE AS $guard$
            BEGIN
                IF d.version % {CHECKPOINT_INTERVAL} = 0 AND NOT EXISTS (
                    SELECT 1 FROM board_history h WHERE h.board_id=d.board_id AND h.version=d.version
                ) THEN
                    RETURN qa_checkpoint_document(d);
                END IF;
                RAISE EXCEPTION 'Unexpected full document read outside new checkpoint';
            END; $guard$""")
    times=[]
    async def patch(headers,version,gesture,delta):
        return await client.patch(fast+"&ink_gesture="+gesture,headers=headers,json={"expected_version":version,"delta":delta})
    async def draw(headers,actor,prefix):
        version=2
        conflicts=0
        for index in range(12):
            key=prefix+str(index)
            delta={"items":{"upsert":[stroke(key,actor)]}}
            for _ in range(60):
                start=perf_counter()
                response=await patch(headers,version,key,delta)
                if response.status_code==200:
                    times.append((prefix,perf_counter()-start))
                    version=response.json()["version"]
                    break
                assert response.status_code==409,response.text
                conflicts+=1
                version=(await client.get(fast,headers=headers)).json()["version"]
            else:
                pytest.fail("Ink write starved")
        return conflicts
    try:
        started=perf_counter()
        conflicts=await asyncio.gather(draw(owner,TEACHER,"teacher-"),draw(pupil,STUDENT,"student-"))
        assert len(times)==24
        print(f"Lesson ink: 1600 existing items, 24 saves, {sum(conflicts)} conflicts, {perf_counter()-started:.3f}s, zero full reads outside new checkpoints; pupil median {sorted(t for p,t in times if p=='student-')[6]*1000:.1f}ms")
        # A compact update and shared eraser also stay on the restricted fast path.
        version=(await client.get(fast,headers=pupil)).json()["version"]
        assert version==26
        edit={"id":"student-11","count":40,"keep":40,"points":[{"x":4,"y":1}],"geometry":{"x":0,"y":0,"width":20,"height":10}}
        response=await patch(pupil,version,"student-11",{"items":{"point_edits":[edit]}})
        assert response.status_code==200,response.text
        response=await patch(pupil,version+1,"erase:regression",{"items":{"remove":["old-0"]}})
        assert response.status_code==200,response.text
        # The same large board must not be reconstructed for a student's
        # first mark, compact edit, or erasure inside a teacher sheet,
        # except for the scheduled in-database history checkpoint.
        mark={"id":"sheet-mark","kind":"pen","color":"#000000","weight":0.01,
              "points":[{"x":0.1,"y":0.1},{"x":0.2,"y":0.2}]}
        other={**mark,"id":"sheet-other"}
        response=await patch(pupil,28,"sheet-mark",{"items":{"upsert":[{**sheet,"stickerInk":[mark,other]}]}})
        assert response.status_code==200,response.text
        sheet_edit={"id":"lesson-sheet","stroke_id":"sheet-mark","count":2,"keep":2,
                    "points":[{"x":0.3,"y":0.3}]}
        response=await patch(pupil,29,"sheet-mark",{"items":{"point_edits":[sheet_edit]}})
        assert response.status_code==200,response.text
        response=await patch(pupil,30,"sheet-mark",{"items":{"upsert":[{**locked_sheet,"stickerInk":[mark]}]}})
        assert response.status_code==403,response.text
        response=await patch(pupil,30,"sheet-mark",{"items":{"upsert":[{**sheet,"text":"Unauthorized","stickerInk":[mark]}]}})
        assert response.status_code==403,response.text
        extended={**mark,"points":[*mark["points"],{"x":0.3,"y":0.3}]}
        response=await patch(pupil,30,"erase:sheet",{"items":{"upsert":[{**sheet,"stickerInk":[extended]}]}})
        assert response.status_code==200,response.text
        # Same large board, ordinary object edits, no ink gesture. Test the
        # canonical guard against the real old item, not an ID placeholder.
        saved_sheet={**sheet,"stickerInk":[extended]}
        moved={**saved_sheet,"x":55}
        own={"id":"pupil-text","kind":"text","text":"First","createdBy":str(STUDENT)}
        async def ordinary(version,changes):
            return await client.patch(fast,headers=pupil,json={"expected_version":version,"delta":{"items":changes}})
        assert (await ordinary(31,{"upsert":[moved,own]})).json()=={"version":32}
        assert (await ordinary(32,{"upsert":[{**own,"text":"Edited"}]})).json()=={"version":33}
        for changes in (
            {"upsert":[{**moved,"text":"Forged lesson"}]},
            {"upsert":[{**locked_sheet,"x":99}]},
            {"upsert":[{**own,"createdBy":str(TEACHER)}]},
            {"upsert":[{"id":"fake-quiz","kind":"quiz","createdBy":str(STUDENT)}]},
            {"remove":["lesson-sheet"]},
        ):
            denied=await ordinary(33,changes)
            assert denied.status_code==403,denied.text
        assert (await ordinary(33,{"remove":["pupil-text"]})).json()=={"version":34}
    finally:
        async with app.state.pool.acquire() as conn:
            await conn.execute(definition)
            await conn.execute("DROP FUNCTION qa_checkpoint_document(board_documents)")
    final=(await client.get(url,headers=owner)).json()
    assert final["version"]==34
    items={item["id"]:item for item in final["document"]["items"]}
    assert len(items)==1625 and "old-0" not in items
    assert all(items[item["id"]]==item for item in baseline[1:])
    assert all("teacher-"+str(i) in items and "student-"+str(i) in items for i in range(12))
    assert len(items["student-11"]["points"])==41
    assert items["lesson-sheet"]=={**sheet,"x":55,"stickerInk":[extended]}
    assert items["locked-sheet"]==locked_sheet
    restored=await client.get(root+"/history/34",headers=owner)
    assert restored.status_code==200 and restored.json()==final["document"]


@pytest.mark.asyncio
async def test_share_link_access_and_atomic_use_limit(client):
    _, owner = await sign_in(client, "teacher@example.test")
    _, student = await sign_in(client, "student@example.test")
    _, outsider = await sign_in(client, "outsider@example.test")
    board = await client.post("/api/v1/boards", headers=owner, json={"title": "Share test"})
    board_id = board.json()["id"]
    links = f"/api/v1/boards/{board_id}/share-links"
    redeem = "/api/v1/share-links/redeem"
    created = await client.post(links, headers=owner, json={
        "role": "editor", "max_uses": 1, "password": "test-code",
    })
    assert created.status_code == 201, created.text
    link = created.json()
    assert link["protected"] and link["use_count"] == 0
    assert (await client.get(links, headers=outsider)).status_code == 404
    assert (await client.post(redeem, json={"token": link["token"]})).status_code == 401
    bad = await client.post(redeem, headers=student, json={"token": link["token"], "password": "wrong"})
    assert bad.status_code == 403
    visible = (await client.get(links, headers=owner)).json()[0]
    assert visible["use_count"] == 0 and "token" not in visible and "password_hash" not in visible
    payload = {"token": link["token"], "password": "test-code"}
    attempts = await asyncio.gather(*(
        client.post(redeem, headers=headers, json=payload) for headers in (student, outsider)
    ))
    assert sorted(response.status_code for response in attempts) == [200, 404]
    winning_headers = student if attempts[0].status_code == 200 else outsider
    assert (await client.get(f"/api/v1/boards/{board_id}", headers=winning_headers)).json()["role"] == "editor"
    assert (await client.post(links, headers=winning_headers, json={"role": "viewer"})).status_code == 403
    assert (await client.get(links, headers=owner)).json() == []

    second = (await client.post(links, headers=owner, json={"role": "viewer"})).json()
    accepted = await client.post(redeem, headers=winning_headers, json={"token": second["token"]})
    assert accepted.json()["role"] == "editor"
    revoke = f"/api/v1/share-links/{second['id']}"
    assert (await client.delete(revoke, headers=winning_headers)).status_code == 403
    assert (await client.delete(revoke, headers=owner)).status_code == 204
    assert (await client.post(redeem, headers=student, json={"token": second["token"]})).status_code == 404


@pytest.mark.asyncio
async def test_profile_changes_persist_for_current_account(client):
    _, teacher = await sign_in(client, "teacher@example.test")
    _, student = await sign_in(client, "student@example.test")
    profile = "/api/v1/account/profile"
    assert (await client.get(profile)).status_code == 401
    settings = {"display_name": "Updated name", "theme": "light",
                "compact_ui": True, "default_board_zoom": 125}
    details = {"first_name": "Anna", "last_name": "Example", "middle_name": "",
               "phone": "+7 900 000 00 00", "city": "Moscow",
               "organization": "School", "focus_area": "Math"}
    responses = await asyncio.gather(
        client.put(profile + "/settings", headers=teacher, json=settings),
        client.put(profile + "/details", headers=teacher, json=details),
    )
    assert [response.status_code for response in responses] == [204, 204]
    assert (await client.get(profile, headers=teacher)).json() == {**settings, **details}
    assert (await client.get(profile, headers=student)).json()["phone"] == ""
    assert (await client.get("/api/v1/auth/me", headers=teacher)).json()["user_metadata"]["display_name"] == "Updated name"

@pytest.mark.asyncio
async def test_health_and_login_session_rotation(client):
    health = await client.get("/api/v1/health")
    assert health.status_code == 200
    assert health.json()["ok"] is True

    unauthorized = await client.get("/api/v1/boards")
    assert unauthorized.status_code == 401
    wrong_password = await client.post(
        "/api/v1/auth/login",
        json={"email": "teacher@example.test", "password": "wrong"},
    )
    assert wrong_password.status_code == 401

    login, headers = await sign_in(client, "teacher@example.test")
    assert login["user"]["account_role"] == "teacher"
    assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 200

    refresh = await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": login["refresh_token"]},
    )
    assert refresh.status_code == 200
    assert (await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": login["refresh_token"]}
    )).status_code == 401, "A refresh token must be single-use"
    assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 401
    newer = {"Authorization": "Bearer " + refresh.json()["access_token"]}
    assert (await client.get("/api/v1/auth/me", headers=newer)).status_code == 200
    assert (await client.post("/api/v1/auth/logout", headers=newer)).status_code == 200
    assert (await client.get("/api/v1/auth/me", headers=newer)).status_code == 401

def test_postgres_jsonb_read_does_not_decode_large_document(monkeypatch):
    from datetime import datetime, timezone
    import app as api
    # Raw document text is always from the PostgreSQL JSONB column, not
    # from a caller's HTTP body. Quotes, braces, Cyrillic and nested values
    # must round-trip without interpreting any string as envelope syntax.
    board_id=UUID("00000000-0000-4000-8000-000000000091")
    document={"version":1,"title":"Класс","items":[{"id":"note","text":'"},"board":null,"x":"\\\\"'}],
              "nested":{"points":[{"x":1.25,"y":-2.5}],"flag":True}}
    row={"document":json.dumps(document,ensure_ascii=False),"version":10,
         "updated_at":datetime(2026,12,5,tzinfo=timezone.utc),"updated_by":TEACHER}
    with monkeypatch.context() as scoped:
        def forbidden(*_args,**_kwargs):
            raise AssertionError("Full JSONB snapshot was decoded on the API event loop")
        scoped.setattr(api.json,"loads",forbidden)
        response=api.document_view(row,board_id,{"ink_point_deltas":True,"board":{"id":str(board_id)}})
    assert response.media_type=="application/json"
    decoded=json.loads(response.body)
    assert decoded=={"document":document,"board_id":str(board_id),"version":10,
        "updated_at":row["updated_at"].isoformat(),"updated_by":str(TEACHER),
        "ink_point_deltas":True,"board":{"id":str(board_id)}}
    assert api.document_view({**row,"document":document},board_id)["document"]==document


@pytest.mark.asyncio
async def test_board_access_and_conflict_free_save(client):
    _, teacher = await sign_in(client, "teacher@example.test")
    _, student = await sign_in(client, "student@example.test")
    _, outsider = await sign_in(client, "outsider@example.test")

    created = await client.post(
        "/api/v1/boards", json={"title": "Урок химии"}, headers=teacher
    )
    assert created.status_code == 201, created.text
    board_id = created.json()["id"]
    url = f"/api/v1/boards/{board_id}"
    assert created.json()["role"] == "owner"
    assert (await client.get(url, headers=outsider)).status_code == 404
    assert (await client.get(url+"/document", headers=outsider)).status_code == 404
    assert (await client.get(url+"/document", headers=teacher)).json()["version"] == 0
    entry=url+"/document?include_board=true&ink_point_deltas=true"
    assert (await client.get(entry,headers=outsider)).status_code==404
    empty=(await client.get(entry,headers=teacher)).json()
    assert empty["version"]==0 and empty["document"] is None
    assert empty["board"]==(await client.get(url,headers=teacher)).json()
    assert (await client.get(url+"/document?include_board=true&version_only=true",headers=teacher)).json()=={"version":0}
    guarded_entry=entry+"&entry_protocol=true"
    assert (await client.get(guarded_entry,headers=outsider)).status_code==404
    guarded_empty=await client.get(guarded_entry,headers=teacher)
    assert guarded_empty.status_code==200,guarded_empty.text
    assert guarded_empty.json()=={**empty,"writer_admission":{"state":"legacy","epoch":0,"version":0}}

    async with app.state.pool.acquire() as conn:
        await conn.execute(
            "INSERT INTO board_members(board_id,user_id,role) VALUES($1,$2,'viewer')",
            UUID(board_id), STUDENT,
        )

    assert (await client.get(url, headers=student)).json()["role"] == "viewer"
    assert (await client.get(url+"/document", headers=student)).status_code == 200

    doc = {"version": 1, "title": "Урок химии", "items": [
        {"id": "teacher-note", "kind": "text", "text": "Важно"}
    ], "ink": []}
    blocked = await client.put(
        url+"/document", headers=student,
        json={"expected_version": 0, "document": doc},
    )
    assert blocked.status_code == 403

    saved = await client.put(
        url+"/document", headers=teacher,
        json={"expected_version": 0, "document": doc},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["version"] == 1
    assert saved.json()["document"] == doc
    assert (await client.get(url+"/document", headers=student)).json()["document"] == doc
    viewer_entry=(await client.get(entry,headers=student)).json()
    assert viewer_entry["document"]==doc and viewer_entry["version"]==1
    assert viewer_entry["board"]==(await client.get(url,headers=student)).json()
    assert viewer_entry["board"]["participant_role"]=="observer"
    cached=(await client.get(entry+"&since_version=1",headers=student)).json()
    assert cached["board"]==viewer_entry["board"] and cached["patches"]==[]
    assert cached["document"] is None and cached["base_version"]==1
    guarded=await client.get(guarded_entry,headers=student)
    assert guarded.status_code==200,guarded.text
    assert guarded.json()=={**viewer_entry,"writer_admission":{"state":"legacy","epoch":0,"version":1}}
    guarded_delta=await client.get(guarded_entry+"&since_version=1",headers=student)
    assert guarded_delta.status_code==200,guarded_delta.text
    assert guarded_delta.json()=={**cached,"writer_admission":{"state":"legacy","epoch":0,"version":1}}
    assert "board" not in (await client.get(url+"/document",headers=student)).json()

    conflict = await client.put(
        url+"/document", headers=teacher,
        json={"expected_version": 0, "document": doc},
    )
    assert conflict.status_code == 409

    async with app.state.pool.acquire() as conn:
        await conn.execute(
            """UPDATE board_members SET role='editor'
               WHERE board_id=$1 AND user_id=$2""",
            UUID(board_id), STUDENT,
        )
    doc2 = {**doc, "items": doc["items"] + [{"id": "student-note", "kind": "text"}]}
    editor_save = await client.put(
        url+"/document", headers=student,
        json={"expected_version": 1, "document": doc2},
    )
    assert editor_save.status_code == 200, editor_save.text
    assert editor_save.json()["version"] == 2
    assert editor_save.json()["updated_by"] == str(STUDENT)

    # The ordinary document endpoint must preserve the full native Lektrus
    # JSON shape, including subject-specific object payloads, not just pilot ink.
    native_document = {
        "version": 1,
        "title": "Химия: нативная доска",
        "subject": "chemistry",
        "view": {"x": 12.5, "y": -8.25, "zoom": 1.2},
        "items": [
            {"id": "native-text", "kind": "text", "x": 20, "y": 30,
             "width": 240, "height": 80, "text": "Закон сохранения массы",
             "fontSize": 22, "textAlign": "left"},
            {"id": "native-chart", "kind": "graph", "x": 300, "y": 40,
             "width": 420, "height": 260, "text": "",
             "graphFigureId": "lektrus-chart", "chartStyle": "bar",
             "chartEntries": [{"label": "Опыт 1", "value": 12.5},
                              {"label": "Опыт 2", "value": 18}]},
        ],
    }
    native_save = await client.put(
        url+"/document", headers=teacher,
        json={"expected_version": 2, "document": native_document},
    )
    assert native_save.status_code == 200, native_save.text
    assert native_save.json()["version"] == 3
    assert native_save.json()["document"] == native_document
    native_reload = await client.get(url+"/document", headers=student)
    assert native_reload.json()["document"] == native_document

    listed = await client.get("/api/v1/boards", headers=student)
    assert listed.status_code == 200
    assert [b["id"] for b in listed.json()] == [board_id]

    renamed = await client.patch(url,headers=teacher,json={"title":"Урок химии: итог"})
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["title"] == "Урок химии: итог"
    assert (await client.patch(url,headers=student,
                               json={"title":"Чужое название"})).status_code == 403
    assert (await client.delete(url,headers=student)).status_code == 403
    trashed = await client.delete(url,headers=teacher)
    assert trashed.status_code == 200 and trashed.json()["ok"] is True
    assert (await client.get(url,headers=teacher)).status_code == 404
    assert (await client.get(entry,headers=teacher)).status_code==404
    assert (await client.get("/api/v1/boards",headers=teacher)).json() == []
    trash_url = "/api/v1/boards/trash"
    assert [row["id"] for row in (await client.get(trash_url, headers=teacher)).json()] == [board_id]
    assert (await client.get(trash_url, headers=student)).json() == []
    assert (await client.post(url+"/restore", headers=student)).status_code == 404
    assert (await client.post(url+"/permanent-delete", headers=student,
                              json={"confirmation": "Урок химии: итог"})).status_code == 404
    assert (await client.post(url+"/restore", headers=teacher)).status_code == 200
    assert (await client.get(url+"/document", headers=teacher)).json()["document"] == {**native_document,"title":"Урок химии: итог"}
    assert (await client.post(url+"/permanent-delete", headers=teacher,
                              json={"confirmation": "Урок химии: итог"})).status_code == 404
    assert (await client.delete(url, headers=teacher)).status_code == 200
    assert (await client.post(url+"/permanent-delete", headers=teacher,
                              json={"confirmation": "Не то название"})).status_code == 400
    assert (await client.post(url+"/permanent-delete", headers=teacher,
                              json={"confirmation": "Урок химии: итог"})).status_code == 200
    assert (await client.get(trash_url, headers=teacher)).json() == []

@pytest.mark.asyncio
async def test_payload_limits_and_unconfirmed_accounts(client, monkeypatch):
    _, teacher = await sign_in(client, "teacher@example.test")
    created = await client.post(
        "/api/v1/boards", json={"title": "Тест ограничений"}, headers=teacher
    )
    board_id = created.json()["id"]
    url = f"/api/v1/boards/{board_id}/document"
    assert (await client.put(
        url, headers=teacher,
        json={"expected_version": 0, "document": {"ink": "not-an-array", "items": []}},
    )).status_code == 422
    # Keep the test small while proving the server enforces its configured
    # native-document byte ceiling (24 MiB in production).
    monkeypatch.setattr("app.MAX_DOCUMENT_BYTES",256)
    assert (await client.put(
        url, headers=teacher,
        json={"expected_version": 0, "document": {"items": [{"id": "x"}],
                                                    "ink": [], "title": "a" * 300}},
    )).status_code == 413

    async with app.state.pool.acquire() as conn:
        await conn.execute(
            "UPDATE account_users SET email_confirmed_at=NULL WHERE id=$1", STUDENT
        )
    response = await client.post(
        "/api/v1/auth/login",
        json={"email": "student@example.test", "password": PASSWORD},
    )
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_attachment_approval_is_durable_and_atomic_across_teachers(client, monkeypatch, tmp_path):
    from attachment_approvals import register_request
    from realtime_events import validate_live_event
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR", str(tmp_path/"private-assets"))
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    async with app.state.pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET account_role='teacher',teacher_status='approved' WHERE id=$1", OUTSIDER)
    _, co_teacher = await sign_in(client, "outsider@example.test")
    board_id = (await client.post("/api/v1/boards", headers=owner, json={"title":"Approval QA"})).json()["id"]
    prefix = f"/api/v1/boards/{board_id}"
    async with app.state.pool.acquire() as conn:
        await conn.executemany("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'editor',$3)",
                               [(UUID(board_id), STUDENT, "student"), (UUID(board_id), OUTSIDER, "co_teacher")])
    doc={"version":1,"title":"Approval QA","view":{"x":0,"y":0,"zoom":1},"items":[]}
    assert (await client.put(prefix+"/document",headers=owner,json={"expected_version":0,"document":doc})).status_code==200

    async def register(key):
        asset_id="asset-"+key
        upload=await client.post(prefix+"/assets/"+asset_id,headers={**pupil,"Content-Type":"image/png"},content=b"test-image-bytes")
        assert upload.status_code==201,upload.text
        event=validate_live_event({"type":"attachment_request","request_id":key,"asset_id":asset_id,
            "name":key+".png","mime":"image/png","kind":"image","width":100,"height":50},
            role="editor",user_id=str(STUDENT),name="Pupil")
        async with app.state.pool.acquire() as conn:
            async with conn.transaction():
                await conn.fetchval("SELECT id FROM boards WHERE id=$1 FOR UPDATE",UUID(board_id))
                registered=await register_request(conn,UUID(board_id),STUDENT,event)
                assert registered["durable"] is True
                assert await register_request(conn,UUID(board_id),STUDENT,event)==registered
        return event

    async def decide(key,headers,approved):
        response=await client.post(prefix+"/attachment-requests/"+key+"/decision",headers=headers,
                                   json={"approved":approved,"x":100,"y":200})
        assert response.status_code==200,response.text
        return response.json()

    first=await register("rejected-first")
    denied=await client.post(prefix+"/attachment-requests/rejected-first/decision",headers=pupil,json={"approved":False})
    assert denied.status_code==403
    pending=(await client.get(prefix+"/attachment-requests",headers=co_teacher)).json()
    assert [x["request_id"] for x in pending["requests"]]==["rejected-first"]
    rejected=await decide("rejected-first",owner,False)
    assert rejected["result"]["approved"] is False
    assert await decide("rejected-first",co_teacher,True)==rejected
    # Even an older optimistic client cannot insert a rejected asset.
    latest=(await client.get(prefix+"/document",headers=owner)).json()
    stale={"id":"approved-media-rejected-first","kind":"image","x":0,"y":0,"width":100,"height":50,
           "text":"","assetId":first["asset_id"],"name":"rejected.png","mime":"image/png","createdBy":str(OUTSIDER)}
    blocked=await client.patch(prefix+"/document",headers=co_teacher,json={"expected_version":latest["version"],"delta":{"items":{"upsert":[stale]}}})
    assert blocked.status_code==409 and "attachment_rejected" in blocked.text

    await register("approved-first")
    # A concurrent double approval creates exactly one object and one revision.
    one,two=await asyncio.gather(decide("approved-first",owner,True),decide("approved-first",co_teacher,True))
    assert one["result"]==two["result"]
    assert one["result"]["approved"] is True
    assert sum("inserted_item" in r for r in (one,two))==1
    assert (await decide("approved-first",co_teacher,False))["result"]==one["result"]
    after=(await client.get(prefix+"/document",headers=owner)).json()
    assert after["version"]==latest["version"]+1
    assert [i["id"] for i in after["document"]["items"]]==["approved-media-approved-first"]

    # Match the browser's exact operation: the teacher temporarily replaces
    # the board, restores the previously approved photo, then the pupil
    # changes only x. Approval provenance and protected fields must survive.
    photo=after["document"]["items"][0]
    empty={**after["document"],"items":[]}
    removed=await client.put(prefix+"/document?version_only=true",headers=owner,
        json={"expected_version":after["version"],"document":empty})
    assert removed.status_code==200,removed.text
    restored=await client.put(prefix+"/document?version_only=true",headers=owner,
        json={"expected_version":removed.json()["version"],"document":{**empty,"items":[photo]}})
    assert restored.status_code==200,restored.text
    moved={**photo,"x":photo["x"]+10}
    move=await client.patch(prefix+"/document?version_only=true",headers=pupil,
        json={"expected_version":restored.json()["version"],"delta":{"items":{"upsert":[moved]}}})
    assert move.status_code==200,move.text
    current=(await client.get(prefix+"/document",headers=owner)).json()
    assert current["document"]["items"]==[moved]
    forbidden=await client.patch(prefix+"/document?version_only=true",headers=pupil,
        json={"expected_version":current["version"],"delta":{"items":{"upsert":[{**moved,"imageCrop":{"x":0.1,"y":0.1,"width":0.8,"height":0.8}}]}}})
    assert forbidden.status_code==403,forbidden.text
    assert (await client.get(prefix+"/document",headers=owner)).json()["document"]["items"]==[moved]

    # Mixed simultaneous decisions also converge on the winning transaction.
    await register("simultaneous")
    one,two=await asyncio.gather(decide("simultaneous",owner,True),decide("simultaneous",co_teacher,False))
    assert one["result"]==two["result"]
    result=one["result"]["approved"]
    after=(await client.get(prefix+"/document",headers=owner)).json()
    assert sum(i["id"]=="approved-media-simultaneous" for i in after["document"]["items"])==int(result)
    recovered=(await client.get(prefix+"/attachment-requests",headers=pupil)).json()
    assert not recovered["requests"]
    assert {x["request_id"]:x["approved"] for x in recovered["results"]}=={
        "rejected-first":False,"approved-first":True,"simultaneous":result}
    async with app.state.pool.acquire() as conn:
        async with conn.transaction():
            await conn.fetchval("SELECT id FROM boards WHERE id=$1 FOR UPDATE",UUID(board_id))
            replay=await register_request(conn,UUID(board_id),STUDENT,first)
            assert replay==rejected["result"]


@pytest.mark.asyncio
async def test_profile_avatar_is_account_scoped_and_survives_settings(client):
    import base64
    _, teacher = await sign_in(client, "teacher@example.test")
    _, student = await sign_in(client, "student@example.test")
    path = "/api/v1/account/profile/avatar"
    assert (await client.get(path)).status_code == 401
    assert (await client.get(path, headers=teacher)).json()["avatar"] is None
    # Small JPEG segment fixture exercises the bounded header validation.
    def jpeg(width=256, height=256, tail=b"\x00"):
        sof = b"\xff\xc0\x00\x0b\x08" + height.to_bytes(2, "big") + width.to_bytes(2, "big") + b"\x01\x01\x11\x00"
        scan = b"\xff\xda\x00\x08\x01\x01\x00\x00\x3f\x00"
        return "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8" + sof + scan + tail + b"\xff\xd9").decode("ascii")
    first = jpeg()
    second = jpeg(tail=b"\x01")
    assert (await client.put(path, headers=teacher, json={"account_id": str(TEACHER), "avatar": first})).status_code == 204
    assert (await client.get(path, headers=teacher)).json()["avatar"] == first
    assert (await client.get(path, headers=student)).json()["avatar"] is None
    assert (await client.get(path, headers=teacher)).json()["account_id"] == str(TEACHER)
    assert (await client.put(path, headers=student, json={"account_id": str(TEACHER), "avatar": second})).status_code == 409
    assert (await client.put(path, headers=student, json={"account_id": str(STUDENT), "avatar": second, "user_id": str(TEACHER)})).status_code == 422
    for invalid in ("https://example.test/avatar.jpg", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/jpeg;base64,!!!!", jpeg(width=257)):
        assert (await client.put(path, headers=teacher, json={"account_id": str(TEACHER), "avatar": invalid})).status_code == 422
    assert (await client.get(path, headers=teacher)).json()["avatar"] == first
    assert (await client.put(path, headers=teacher, json={"account_id": str(TEACHER), "avatar": second})).status_code == 204
    settings = {"display_name":"Avatar owner","theme":"light","compact_ui":False,"default_board_zoom":100}
    assert (await client.put("/api/v1/account/profile/settings", headers=teacher, json=settings)).status_code == 204
    assert (await client.get(path, headers=teacher)).json()["avatar"] == second
    assert "avatar_jpeg" not in (await client.get("/api/v1/account/profile", headers=teacher)).json()
    assert (await client.put(path, headers=teacher, json={"account_id": str(TEACHER), "avatar": None})).status_code == 204
    assert (await client.get(path, headers=teacher)).json()["avatar"] is None


@pytest.mark.asyncio
async def test_vnext_diagnostics_count_only_committed_receipts_and_flush_on_export(monkeypatch):
    from board_sync_journal import ServerSyncJournal, export_metadata
    import board_sync_journal as module
    from types import SimpleNamespace
    board=UUID("00000000-0000-4000-8000-000000000091")
    stored=[]
    async def write(pool,target,actor,source,events):
        assert target==board and actor==TEACHER and source=="server"
        stored.extend(events)
        return True
    monkeypatch.setattr(module,"write_sync_events",write)
    writer=ServerSyncJournal(object())
    writer.record_vnext_batch(board,TEACHER,1,[{"type":"begin","points":"PRIVATE"},{"type":"append","points":"PRIVATE"}],
        [SimpleNamespace(sequence=2,duplicate=False),SimpleNamespace(sequence=3,duplicate=False)],12,phases={"cut_load":{"count":1,"total_ms":3.25,"max_ms":3.25},"PRIVATE":{}})
    writer.record_vnext_batch(board,TEACHER,1,[{"type":"append","points":"PRIVATE"},{"type":"object_set","body":"PRIVATE"}],
        [SimpleNamespace(sequence=3,duplicate=True),SimpleNamespace(sequence=4,duplicate=False)],24,phases={"cut_load":{"count":2,"total_ms":4.0,"max_ms":2.5}})
    writer.record_vnext_phases(board,TEACHER,1,{"ack_send":{"count":1,"total_ms":1.5,"max_ms":1.5}})
    assert writer.metadata()["server_vnext_windows_buffered"]==1 and not stored
    writer.flush_vnext(board)
    await writer.drain()
    assert len(stored)==1
    row=stored[0]
    assert row["event"]=="vnext_commit_batch" and row["engine"]=="vnext" and row["epoch"]==1
    assert row["count"]==3 and row["duplicates"]==1 and row["batches"]==2
    assert row["first_ink_sequence"]==2 and row["last_ink_sequence"]==4
    assert row["operation_counts"]=={"begin":1,"append":1,"object_set":1}
    assert row["max_submit_ms"]==24 and row["submit_total_ms"]==36
    assert row["write_phases"]=={"cut_load":{"count":3,"total_ms":7.25,"max_ms":3.25},
                                 "ack_send":{"count":1,"total_ms":1.5,"max_ms":1.5}}
    assert "PRIVATE" not in json.dumps(row) and "version" not in row
    assert export_metadata(stored,1,writer)["latest_server_version"]==1
    assert writer.metadata()["server_vnext_windows_buffered"]==0


def test_busy_journal_batch_retains_connection_and_conflict_metadata():
    from board_sync_journal import SyncJournalBatch, MAX_CLIENT_BATCH_ROWS
    from pydantic import ValidationError
    events=[{"event":"save_error","status":409,"version":i+1,"conflict_source":"known_peer_revision"} for i in range(118)]
    events.extend([{"event":"network_offline"},{"event":"network_online"}])
    rows,rejected=SyncJournalBatch(events=events).validated_events()
    assert len(rows)==MAX_CLIENT_BATCH_ROWS and rejected==0
    assert rows[-2:]==events[-2:]
    assert rows[0]["conflict_source"]=="known_peer_revision"
    with pytest.raises(ValidationError):
        SyncJournalBatch(events=events+[{"event":"network_online"}])


@pytest.mark.asyncio
async def test_authoritative_overlapping_erasures_preserve_actual_geometry_and_permissions(client):
    from test_legacy_ink_rebase import line, spans
    _,owner=await sign_in(client,"teacher@example.test")
    _,pupil=await sign_in(client,"student@example.test")
    root="/api/v1/boards/"+(await client.post("/api/v1/boards",headers=owner,json={"title":"Concurrent overlap"})).json()["id"]
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    url=root+"/document?version_only=true"
    first={"id":"first","kind":"shape","createdBy":str(TEACHER)}
    last={"id":"last","kind":"text","createdBy":str(TEACHER),"text":"keep"}
    source=line("root",str(TEACHER))
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":{"version":1,"items":[first,source,last]}})).status_code==200
    assert (await client.patch(url,headers=owner,json={"expected_version":1,"delta":{"set":{"preview":""}}})).status_code==200
    peer=[line("peer-left",str(TEACHER),0,.6,"root"),line("peer-right",str(TEACHER),.7,1,"root")]
    first_cut={"items":{"remove":["root"],"upsert":peer,"order":["first","peer-left","peer-right","last"]}}
    uri=url+"&ink_gesture=erase:00000000-0000-4000-8000-000000000091&disjoint_ink_rebase=true"
    assert (await client.patch(uri,headers=owner,json={"expected_version":2,"delta":first_cut})).status_code==200
    same=[line("same-left",str(STUDENT),0,.6,"root"),line("same-right",str(STUDENT),.7,1,"root")]
    same_cut={"items":{"remove":["root"],"upsert":same,"order":["first","same-left","same-right","last"]}}
    assert (await client.patch(uri,headers=pupil,json={"expected_version":2,"delta":same_cut})).status_code==409
    no_op=await client.patch(uri+"&covered_erase_ack=true",headers=pupil,json={"expected_version":2,"delta":same_cut})
    assert no_op.status_code==200,no_op.text
    assert no_op.json()=={"version":3,"rebased":True,"covered_roots":["root"]}
    assert (await client.get(root+"/document?version_only=true",headers=owner)).json()["version"]==3
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"]==[first,*peer,last]
    local=[line("local-left",str(STUDENT),0,.2,"root"),line("local-right",str(STUDENT),.3,1,"root")]
    second_cut={"items":{"remove":["root"],"upsert":local,"order":["first","local-left","local-right","last"]}}
    # First prove forged geometry cannot enter the overlap path.
    import copy
    forged=copy.deepcopy(second_cut);forged["items"]["upsert"][0]["y"]+=90
    assert (await client.patch(uri,headers=pupil,json={"expected_version":2,"delta":forged})).status_code==409
    response=await client.patch(uri,headers=pupil,json={"expected_version":2,"delta":second_cut})
    assert response.status_code==200,response.text
    assert response.json()=={"version":4,"rebased":True}
    items=(await client.get(root+"/document",headers=owner)).json()["document"]["items"]
    assert spans(items)==[(0,.2),(.3,.6),(.7,1)]
    assert items[0]==first and items[-1]==last and items[-2]==peer[-1]
    assert {i["createdBy"] for i in items[1:3]}=={str(STUDENT)}


def test_negotiated_covered_erase_invalidates_predicted_socket_chain(monkeypatch):
    import app as api
    from starlette.testclient import TestClient
    board_id=UUID("00000000-0000-4000-8000-000000000091")
    owner_id=UUID("00000000-0000-4000-8000-000000000092")
    user={"role":"owner","version":8,"id":owner_id,"owner_id":owner_id,
          "unlimited":True,"is_pilot":False,"display_name":"Test","participant_role":"owner"}
    monkeypatch.setattr(app.state,"pool",object(),raising=False)
    monkeypatch.setattr(api,"jwt_claims",lambda _token:{"exp":4_000_000_000})
    async def lookup(*args,**kwargs):return user
    monkeypatch.setattr(api,"lookup_board_session",lookup)
    committed=[]
    async def persist(board,base,request,actor,version_only,**kwargs):
        committed.append((base,kwargs))
        return {"version":9,"rebased":True,"covered_roots":["old-stroke"]}
    monkeypatch.setattr(api,"persist_document",persist)
    client=TestClient(app)
    auth={"type":"auth","token":"test","ink_motion":True,"durable_ink_commits":True,
          "ink_commit_chain":True,"disjoint_ink_rebase":True,"covered_erase_ack":True}
    with client.websocket_connect(f"/api/v1/boards/{board_id}/events",headers={"Origin":"https://localhost"}) as ws:
        ws.send_json(auth)
        assert ws.receive_json()["covered_erase_ack"] is True
        first={"type":"ink_commit","request_id":"first","expected_version":8,
               "ink_gesture":"erase:test","delta":{"items":{"remove":["old-stroke"]}}}
        ws.send_json(first)
        assert ws.receive_json()=={"type":"ink_commit_ack","request_id":"first","version":9,"rebased":True,"covered_roots":["old-stroke"]}
        ws.send_json({**first,"request_id":"next","after_request_id":"first","expected_version":9})
        assert ws.receive_json()["status"]==409
        assert len(committed)==1 and committed[0][1]["allow_covered_erase_ack"]

@pytest.mark.asyncio
async def test_dense_overlap_rebase_preserves_unrelated_data(client):
    from test_legacy_ink_rebase import line, spans, dense_unrelated
    from document_delta import encoded_bytes,MAX_CUT_BASE_BYTES
    from legacy_ink_rebase import MAX_CUT_REBASE_BYTES
    _,owner=await sign_in(client,"teacher@example.test")
    _,pupil=await sign_in(client,"student@example.test")
    root="/api/v1/boards/"+(await client.post("/api/v1/boards",headers=owner,json={"title":"Dense overlap"})).json()["id"]
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    url=root+"/document?version_only=true"
    dense=dense_unrelated(str(TEACHER))
    base={"version":1,"items":[*dense,line("root",str(TEACHER))]}
    assert MAX_CUT_REBASE_BYTES<encoded_bytes(base)<MAX_CUT_BASE_BYTES
    created=await client.put(url,headers=owner,json={"expected_version":0,"document":base})
    assert created.status_code==200,created.text
    # Dense checkpoints are deferred. Force >16 valid history rows before
    # the stale cut; the proof must not depend on a pre-warmed snapshot cache.
    for version in range(1,21):
        response=await client.patch(url,headers=owner,json={"expected_version":version,"delta":{"set":{"preview":""}}})
        assert response.status_code==200,response.text
    board_id=UUID(root.rsplit("/",1)[1])
    async with app.state.pool.acquire() as conn:
        last_checkpoint=await conn.fetchval("SELECT max(version) FROM board_history WHERE board_id=$1 AND version<=21 AND checkpoint IS NOT NULL",board_id)
    assert 21-last_checkpoint+1>16, "Dense test must cross the former history-row cap"
    assert app.state.document_deltas.cut_base_plan(board_id,21) is None
    prefix=[i["id"] for i in dense]
    uri=url+"&ink_gesture=erase:00000000-0000-4000-8000-000000000091&disjoint_ink_rebase=true&covered_erase_ack=true"
    peer=[line("peer-left",str(TEACHER),0,.6,"root"),line("peer-right",str(TEACHER),.7,1,"root")]
    first={"items":{"remove":["root"],"upsert":peer,"order":prefix+["peer-left","peer-right"]}}
    assert (await client.patch(uri,headers=owner,json={"expected_version":21,"delta":first})).status_code==200
    local=[line("local-left",str(STUDENT),0,.2,"root"),line("local-right",str(STUDENT),.3,1,"root")]
    second={"items":{"remove":["root"],"upsert":local,"order":prefix+["local-left","local-right"]}}
    res=await client.patch(uri,headers=pupil,json={"expected_version":21,"delta":second})
    assert res.status_code==200,res.text
    assert res.json()=={"version":23,"rebased":True}
    items=(await client.get(root+"/document",headers=owner)).json()["document"]["items"]
    assert items[:len(dense)]==dense and spans(items)==[(0,.2),(.3,.6),(.7,1)]
