"""Integration tests for guest entry plus the migrated board histories."""
import asyncio
import json
from uuid import UUID, uuid4

import pytest

from app import app, lookup_board_sessions
from test_api import client, sign_in, STUDENT, TEACHER


async def board(client, owner):
    response = await client.post("/api/v1/boards", headers=owner, json={"title":"History"})
    assert response.status_code == 201, response.text
    return response.json()["id"]


@pytest.mark.asyncio
async def test_guest_access_is_atomic_scoped_and_expiring(client):
    _, owner = await sign_in(client,"teacher@example.test")
    target = await board(client,owner)
    other = await board(client,owner)
    root = f"/api/v1/boards/{target}"
    link = (await client.post(root+"/share-links",headers=owner,json={"role":"editor","max_uses":1,"password":"secret-test"})).json()
    payload = {"token":link["token"],"name":"Guest Test"}
    assert (await client.post("/api/v1/auth/guest",json=payload)).status_code==403
    assert (await client.get(root+"/share-links",headers=owner)).json()[0]["use_count"]==0
    attempts = await asyncio.gather(*(client.post("/api/v1/auth/guest",json={**payload,"password":"secret-test"}) for _ in range(2)))
    assert sorted(r.status_code for r in attempts)==[200,404]
    session = next(r.json() for r in attempts if r.status_code==200)
    assert session["user"]["guest_board_id"]==target
    assert session["user"]["email"]=="" and not session["user"]["is_admin"]
    async with app.state.pool.acquire() as conn:
        expires = await conn.fetchval("SELECT guest_expires_at FROM account_users WHERE id=$1", UUID(session["user"]["id"]))
        hours = await conn.fetchval("SELECT extract(epoch FROM (guest_expires_at-created_at))/3600 FROM account_users WHERE id=$1", UUID(session["user"]["id"]))
        assert hours == 72
    guest = {"Authorization":"Bearer "+session["access_token"]}
    assert (await client.get(root,headers=guest)).json()["role"]=="editor"
    assert (await client.get(f"/api/v1/boards/{other}",headers=guest)).status_code==404
    assert (await client.get("/api/v1/boards",headers=guest)).status_code==403
    assert (await client.post("/api/v1/boards",headers=guest,json={"title":"Forbidden"})).status_code==403
    assert (await client.post("/api/v1/share-links/redeem",headers=guest,json={"token":link["token"]})).status_code==403
    assert (await client.get(root+"/access",headers=guest)).status_code==403
    assert (await client.get(root+"/history",headers=guest)).status_code==403
    assert (await client.get(root+"/visits",headers=guest)).status_code==403
    assert (await client.put(root+"/document",headers=guest,json={"expected_version":0,"document":{"version":1,"items":[{"id":"ink","kind":"pen","createdBy":session["user"]["id"]}]}})).status_code==200
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"][0]["id"]=="ink"
    live = await lookup_board_sessions(app.state.pool,UUID(target),[session["access_token"]])
    assert live[session["access_token"]]["role"]=="editor"
    assert not await lookup_board_sessions(app.state.pool,UUID(other),[session["access_token"]])
    renewed = await client.post("/api/v1/auth/refresh",json={"refresh_token":session["refresh_token"]})
    assert renewed.status_code==200 and renewed.json()["user"]["guest_board_id"]==target
    new = renewed.json()
    async with app.state.pool.acquire() as conn:
        assert await conn.fetchval("SELECT guest_expires_at FROM account_users WHERE id=$1", UUID(session["user"]["id"])) == expires
        await conn.execute("UPDATE account_users SET guest_expires_at=now()-interval '1 second' WHERE id=$1",UUID(session["user"]["id"]))
    assert (await client.get(root,headers={"Authorization":"Bearer "+new["access_token"]})).status_code==401
    assert (await client.post("/api/v1/auth/refresh",json={"refresh_token":new["refresh_token"]})).status_code==401
    assert not await lookup_board_sessions(app.state.pool,UUID(target),[new["access_token"]])


@pytest.mark.asyncio
async def test_guest_viewer_and_visit_history(client):
    _, owner = await sign_in(client,"teacher@example.test")
    _, student = await sign_in(client,"student@example.test")
    target = await board(client,owner)
    root = f"/api/v1/boards/{target}"
    link = (await client.post(root+"/share-links",headers=owner,json={"role":"viewer"})).json()
    session = (await client.post("/api/v1/auth/guest",json={"token":link["token"],"name":"Guest Viewer"})).json()
    guest = {"Authorization":"Bearer "+session["access_token"]}
    assert (await client.get(root,headers=guest)).json()["role"]=="viewer"
    assert (await client.put(root+"/document",headers=guest,json={"expected_version":0,"document":{"version":1,"items":[]}})).status_code==403
    visit = {"visit_id":str(uuid4()),"action":"ping"}
    assert (await client.post(root+"/visits",headers=guest,json=visit)).status_code==200
    assert (await client.post(root+"/visits",headers=guest,json=visit)).status_code==200
    rows = (await client.get(root+"/visits",headers=owner)).json()
    assert len(rows)==1 and rows[0]["active"] and rows[0]["user_name"]=="Guest Viewer"
    assert (await client.get(root+"/visits",headers=guest)).status_code==403
    assert (await client.get(root+"/visits",headers=student)).status_code==404
    assert (await client.post(root+"/visits",headers=guest,json={**visit,"action":"leave"})).status_code==200
    assert (await client.post(root+"/visits",headers=guest,json=visit)).status_code==200
    rows = (await client.get(root+"/visits",headers=owner)).json()
    assert len(rows)==1 and not rows[0]["active"] and rows[0]["left_at"]
    stale={"visit_id":str(uuid4()),"action":"ping"}
    await client.post(root+"/visits",headers=guest,json=stale)
    async with app.state.pool.acquire() as conn:
        await conn.execute("UPDATE board_visits SET started_at=now()-interval '5 minutes',last_seen=now()-interval '3 minutes' WHERE visit_id=$1",UUID(stale["visit_id"]))
    rows=(await client.get(root+"/visits",headers=owner)).json()
    assert len(rows)==2 and all(not row["active"] for row in rows)


@pytest.mark.asyncio
async def test_durable_history_checkpoints_retention_restore_and_permissions(client):
    _, owner=await sign_in(client,"teacher@example.test")
    async with app.state.pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET subscription_plan='pro',subscription_until=now()+interval '1 day' WHERE id=$1",TEACHER)
    _, student=await sign_in(client,"student@example.test")
    _, outsider=await sign_in(client,"outsider@example.test")
    target=await board(client,owner)
    root=f"/api/v1/boards/{target}"
    url=root+"/document?version_only=true"
    async with app.state.pool.acquire() as conn:
        await conn.execute("INSERT INTO board_members(board_id,user_id,role) VALUES($1,$2,'editor')",UUID(target),STUDENT)
    initial={"version":1,"title":"Initial","items":[{"id":"a","kind":"pen"}]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":initial})).status_code==200
    # Simulate a board already saved before this migration.
    async with app.state.pool.acquire() as conn:
        await conn.execute("DELETE FROM board_history WHERE board_id=$1",UUID(target))
    assert (await client.get(root+"/history",headers=owner)).json()[0]["version"]==1
    # A legacy editor may still edit objects, but may not rename the board.
    denied=await client.patch(url,headers=student,json={"expected_version":1,"delta":{"set":{"title":"Forbidden"}}})
    assert denied.status_code==403, denied.text
    for version in range(1,111):
        delta={"items":{"upsert":[{"id":"a","kind":"pen","x":version}]}}
        result=await client.patch(url,headers=student,json={"expected_version":version,"delta":delta})
        assert result.status_code==200, result.text
    history=(await client.get(root+"/history?limit=100",headers=owner)).json()
    assert len(history)==100 and history[0]["version"]==111 and history[-1]["version"]==12
    assert history[0]["saved_by_name"]=="student" and history[0]["changed_count"]==1
    assert (await client.get(root+"/history",headers=student)).status_code==200
    assert (await client.get(root+"/history",headers=outsider)).status_code==404
    assert (await client.get(root+"/history/12",headers=student)).status_code==403
    assert (await client.get(root+"/history/11",headers=owner)).status_code==404
    old=(await client.get(root+"/history/12",headers=owner)).json()
    assert old["title"]=="Initial" and old["items"][0]["x"]==11
    async with app.state.pool.acquire() as conn:
        count=await conn.fetchval("SELECT count(*) FROM board_history WHERE board_id=$1",UUID(target))
        checkpoints=await conn.fetchval("SELECT count(*) FROM board_history WHERE board_id=$1 AND checkpoint IS NOT NULL",UUID(target))
        assert count<=109 and checkpoints<=11
    assert (await client.put(url,headers=owner,json={"expected_version":111,"document":old})).json()=={"version":112}
    assert (await client.get(root+"/document",headers=owner)).json()["document"]==old


@pytest.mark.asyncio
async def test_compact_ink_history_restores_exact_geometry(client, monkeypatch):
    _, owner=await sign_in(client,"teacher@example.test")
    target=await board(client,owner)
    root=f"/api/v1/boards/{target}"
    url=root+"/document?version_only=true"
    # A dense document makes the old checkpoint replay expensive. Include
    # ordered unchanged items to verify materialization is exact, not just
    # equivalent for the actively extended stroke.
    initial={"version":1,"title":"Compact history","items":[
        {"id":f"baseline-{i}","kind":"pen","createdBy":str(TEACHER),"x":i,
         "y":0,"width":10,"height":10,"points":[{"x":0,"y":0},{"x":1,"y":1}]}
        for i in range(1200)
    ]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":initial})).status_code==200
    stroke={"id":"pen","kind":"pen","createdBy":str(TEACHER),"x":0,"y":0,"width":10,"height":10,
            "points":[{"x":0,"y":0},{"x":1,"y":1}]}
    assert (await client.patch(url+"&ink_gesture=pen",headers=owner,json={"expected_version":1,"delta":{"items":{"upsert":[stroke]}}})).status_code==200
    edit={"id":"pen","count":2,"keep":2,"geometry":{"x":0,"y":0,"width":10,"height":10},"points":[{"x":2,"y":2}]}
    patch={"items":{"point_edits":[edit]}}
    result=await client.patch(url+"&ink_gesture=pen",headers=owner,json={"expected_version":2,"delta":patch})
    assert result.status_code==200,result.text
    async with app.state.pool.acquire() as conn:
        stored=await conn.fetchval("SELECT delta FROM board_history WHERE board_id=$1 AND version=3",UUID(target))
        assert json.loads(stored)==patch
    assert (await client.get(root+"/history/3",headers=owner)).json()==(await client.get(root+"/document",headers=owner)).json()["document"]
    import board_history
    # Hold the autonomous worker for deterministic pre/post compaction
    # assertions. The real worker is exercised through its actual function.
    compact=board_history.compact_history_checkpoint
    async def hold_compaction(*args,**kwargs):
        return False
    monkeypatch.setattr(board_history,"compact_history_checkpoint",hold_compaction)
    monkeypatch.setattr(board_history,"DEFER_CHECKPOINT_INTERVAL",10)
    async def no_replay(*args, **kwargs):
        raise AssertionError("Saving a normalized checkpoint must not replay old history")
    snapshots={}
    with monkeypatch.context() as patcher:
        patcher.setattr(board_history,"load_history_document",no_replay)
        for version in range(3,12):
            point_edit={"id":"pen","count":version,"keep":version,
                        "geometry":{"x":0,"y":0,"width":10,"height":10},
                        "points":[{"x":version,"y":version}]}
            response=await client.patch(url+"&ink_gesture=pen",headers=owner,json={
                "expected_version":version,"delta":{"items":{"point_edits":[point_edit]}}})
            assert response.status_code==200,response.text
            if version+1 in (9,10,11):
                snapshots[version+1]=(await client.get(root+"/document",headers=owner)).json()["document"]
    async with app.state.pool.acquire() as conn:
        row=await conn.fetchrow(
            "SELECT checkpoint,delta,checkpoint_pending FROM board_history WHERE board_id=$1 AND version=10",UUID(target))
        assert row["checkpoint"] is None and row["delta"] is not None and row["checkpoint_pending"]
        # A process restart or delayed worker cannot make a committed
        # history revision unavailable, even across a nominal checkpoint.
        for version,expected in snapshots.items():
            assert await board_history.load_history_document(conn,UUID(target),version)==expected
    assert await compact(app.state.pool,UUID(target),10)
    assert not await compact(app.state.pool,UUID(target),10)
    async with app.state.pool.acquire() as conn:
        row=await conn.fetchrow(
            "SELECT checkpoint,delta,checkpoint_pending FROM board_history WHERE board_id=$1 AND version=10",UUID(target))
        assert json.loads(row["checkpoint"])==snapshots[10] and row["delta"] is None and not row["checkpoint_pending"]
        # Later saves must not leak into the earlier checkpoint.
        for version,expected in snapshots.items():
            assert await board_history.load_history_document(conn,UUID(target),version)==expected
    for version,expected in snapshots.items():
        assert (await client.get(root+f"/history/{version}",headers=owner)).json()==expected


@pytest.mark.asyncio
async def test_free_history_retention_25_versions(client):
    _, owner=await sign_in(client,"teacher@example.test")
    target=await board(client,owner)
    root=f"/api/v1/boards/{target}"
    url=root+"/document?version_only=true"
    initial={"version":1,"title":"Initial","items":[]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":initial})).status_code==200
    for version in range(1,35):
        result=await client.patch(url,headers=owner,json={"expected_version":version,"delta":{"set":{"title":str(version+1)}}})
        assert result.status_code==200,result.text
    rows=(await client.get(root+"/history?limit=100",headers=owner)).json()
    assert len(rows)==25 and rows[0]["version"]==35 and rows[-1]["version"]==11
    assert (await client.get(root+"/history/11",headers=owner)).status_code==200
    assert (await client.get(root+"/history/10",headers=owner)).status_code==409
    async with app.state.pool.acquire() as conn:
        assert await conn.fetchval("SELECT count(*) FROM board_history WHERE board_id=$1",UUID(target))<=34


@pytest.mark.asyncio
async def test_durable_ink_checkpoints_keep_one_history_action_and_erase_wins(client):
    _, owner = await sign_in(client,"teacher@example.test")
    _, student = await sign_in(client,"student@example.test")
    target = await board(client,owner)
    root = f"/api/v1/boards/{target}"
    url = root+"/document?version_only=true"
    ink_url = url+"&ink_gesture=durable-pen"
    async with app.state.pool.acquire() as conn:
        await conn.execute("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'editor','student')",UUID(target),STUDENT)
    initial = {"version":1,"title":"History","items":[]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":initial})).status_code == 200
    stroke = {"id":"durable-pen","kind":"pen","createdBy":str(STUDENT),"x":0,"y":0,"width":1,"height":3,"text":"","weight":3,"color":"#000000","points":[{"x":0,"y":0}]}
    for version in range(1,41):
        stroke = {**stroke,"width":version*5,"points":[{"x":0,"y":0},{"x":version*5,"y":0}]}
        response=await client.patch(ink_url,headers=student,json={"expected_version":version,"delta":{"items":{"upsert":[stroke]}}})
        assert response.status_code==200,response.text
        if version==3:
            saved=(await client.get(root+"/document",headers=owner)).json()
            assert saved["document"]["items"][0]["id"]==stroke["id"]
    history=(await client.get(root+"/history?limit=100",headers=owner)).json()
    assert [r["version"] for r in history]==[41,1],history
    assert (await client.get(root+"/history/1",headers=owner)).json()==initial
    erased=await client.patch(url,headers=owner,json={"expected_version":41,"delta":{"items":{"remove":[stroke["id"]]}}})
    assert erased.status_code==200,erased.text
    stale=await client.patch(ink_url,headers=student,json={"expected_version":41,"delta":{"items":{"upsert":[{**stroke,"width":220}]}}})
    assert stale.status_code==409,stale.text
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"]==[]
    assert [r["version"] for r in (await client.get(root+"/history?limit=100",headers=owner)).json()]==[42,41,1]
    restored=(await client.get(root+"/history/41",headers=owner)).json()
    assert restored["items"][0]["id"]==stroke["id"]
    async with app.state.pool.acquire() as conn:
        count=await conn.fetchval("SELECT count(*) FROM board_history WHERE board_id=$1",UUID(target))
        assert count<=13,count


@pytest.mark.asyncio
async def test_deferred_history_worker_outage_has_bounded_restore_chain(client,monkeypatch):
    import board_history
    async def hold(*args,**kwargs):
        return False
    monkeypatch.setattr(board_history,"compact_history_checkpoint",hold)
    monkeypatch.setattr(board_history,"DEFER_CHECKPOINT_ITEMS",1)
    _,owner=await sign_in(client,"teacher@example.test")
    target=await board(client,owner)
    url=f"/api/v1/boards/{target}/document?version_only=true"
    initial={"version":1,"title":"Bounded recovery","items":[{"id":"a","kind":"pen","x":0}]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":initial})).status_code==200
    for version in range(1,81):
        reply=await client.patch(url,headers=owner,json={"expected_version":version,
            "delta":{"items":{"upsert":[{"id":"a","kind":"pen","x":version}]}}})
        assert reply.status_code==200,reply.text
        if version==78:
            async with app.state.pool.acquire() as conn:
                rows=await board_history.read_history_chain(conn,UUID(target),79)
                assert len(rows)<=board_history.MAX_HISTORY_REPLAY
                assert (await board_history.load_history_document(conn,UUID(target),79))["items"][0]["x"]==78
    async with app.state.pool.acquire() as conn:
        assert await conn.fetchval("SELECT checkpoint IS NOT NULL FROM board_history WHERE board_id=$1 AND version=80",UUID(target))
        assert (await board_history.load_history_document(conn,UUID(target),81))["items"][0]["x"]==80


def test_history_prune_queue_coalesces_and_bounds_backlog():
    from board_history import HistoryPruneQueue, MAX_DEFERRED_PRUNE_BOARDS, MAX_DEFERRED_PRUNE_REVISIONS
    queue=HistoryPruneQueue()
    a,b=uuid4(),uuid4()
    assert queue.can_defer(a,30)
    queue.enqueue(a,30)
    queue.enqueue(a,40)
    assert queue.next()==(a,40)
    # Do not lose a newer commit while an older background prune is running.
    queue.enqueue(a,50)
    queue.completed(a,40)
    assert queue.next()==(a,50)
    assert not queue.can_defer(a,41+MAX_DEFERRED_PRUNE_REVISIONS)
    queue.enqueue(b,30)
    queue.retry(a)
    assert queue.next()==(b,30)
    queue.completed(b,30)
    queue.completed(a,50)
    assert queue.next() is None
    for _ in range(MAX_DEFERRED_PRUNE_BOARDS):
        queue.enqueue(uuid4(),30)
    assert not queue.can_defer(uuid4(),30)


@pytest.mark.asyncio
async def test_legacy_ink_prune_is_deferred_and_keeps_restore_chain(client,monkeypatch):
    import board_history
    # Deterministically hold the worker while writing a continuous gesture.
    real_prune=board_history.prune_pending_history
    async def hold(*args,**kwargs):
        return False
    monkeypatch.setattr(board_history,"prune_pending_history",hold)
    _, owner=await sign_in(client,"teacher@example.test")
    target=await board(client,owner)
    root=f"/api/v1/boards/{target}"
    url=root+"/document?version_only=true"
    initial={"version":1,"title":"History","items":[]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":initial})).status_code==200
    stroke={"id":"deferred-ink","kind":"pen","createdBy":str(TEACHER),"x":0,"y":0,"width":1,"height":3,"text":"","weight":3,"color":"#000000","points":[{"x":0,"y":0}]}
    for version in range(1,41):
        stroke={**stroke,"width":version*5,"points":[{"x":0,"y":0},{"x":version*5,"y":0}]}
        response=await client.patch(url+"&ink_gesture=deferred-ink",headers=owner,json={"expected_version":version,"delta":{"items":{"upsert":[stroke]}}})
        assert response.status_code==200,response.text
    queue=app.state.history_prune_queue
    assert queue.pending[UUID(target)] == (30,40)
    assert [r["version"] for r in (await client.get(root+"/history?limit=100",headers=owner)).json()]==[41,1]
    async with app.state.pool.acquire() as conn:
        count=await conn.fetchval("SELECT count(*) FROM board_history WHERE board_id=$1",UUID(target))
        assert count==41,count
        # A concurrent interactive save holds this exact board-row lock. The
        # background prune must not acquire it, and must preserve the latest
        # committed chain even while a later transaction is open.
        async with conn.transaction():
            await conn.fetchrow("SELECT id FROM boards WHERE id=$1 FOR UPDATE",UUID(target))
            assert await asyncio.wait_for(real_prune(app.state.pool,queue),timeout=2)
        assert UUID(target) not in queue.pending
        count=await conn.fetchval("SELECT count(*) FROM board_history WHERE board_id=$1",UUID(target))
        assert count<=12,count
    assert (await client.get(root+"/history/1",headers=owner)).json()==initial
    restored=(await client.get(root+"/history/41",headers=owner)).json()
    assert restored["items"][0]["points"]==stroke["points"]
    # New writes after the background job use the retained latest checkpoint.
    erased=await client.patch(url,headers=owner,json={"expected_version":41,"delta":{"items":{"remove":[stroke["id"]]}}})
    assert erased.status_code==200,erased.text
    assert (await client.get(root+"/history/41",headers=owner)).json()==restored
