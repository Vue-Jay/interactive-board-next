"""Real PostgreSQL committed-order CAS acceptance, isolated test only."""
import asyncio

import pytest

from app import app
from ink_journal import append_batch, compact, audit_index
from ink_mixed_manifest import reserve_legacy_nonink
from ink_mixed_order import publish_mixed_order, read_mixed_order
from test_ink_journal import fixture, authorize
from test_api import client, sign_in, TEACHER, STUDENT
from test_ink_operations import begin, append, finish, erase, restore, translate


@pytest.mark.asyncio
async def test_mixed_order_exact_inventory_cas_and_stale_fences(client):
    board = await fixture(client)
    pool = app.state.pool
    teacher, owner = await sign_in(client, "teacher@example.test")
    student, _ = await sign_in(client, "student@example.test")
    token = teacher["access_token"]
    url = f"/api/v1/boards/{board}/document"
    doc = {"version":1,"title":"Mixed order","items":[
        {"id":"note","kind":"text","text":"note"},
        {"id":"front","kind":"text","text":"front"}]}
    response = await client.put(url,headers=owner,json={"expected_version":0,"document":doc})
    assert response.status_code == 200,response.text
    before = (await client.get(url,headers=owner)).json()
    async def publish(ids, head=0, revision=0, version=1, session=token):
        return await publish_mixed_order(pool,board,session,ids,expected_head=head,
                                         expected_version=version,expected_revision=revision)
    async def read(session=token):
        return await read_mixed_order(pool,board,session)
    with pytest.raises(ValueError,match="mixed_order_guard_mismatch"):
        await publish(["note","front"])
    await reserve_legacy_nonink(pool,board,token,expected_version=1,expected_head=0)
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await publish(["note","front"],session=student["access_token"])
    with pytest.raises(ValueError,match="mixed_order_stale"):
        await read()
    first = await publish(["note","front"])
    assert first["revision"] == 1 and first["inkSequence"] == 0
    assert await read() == first
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await read(student["access_token"])
    await append_batch(pool,board,STUDENT,[begin("p","p-b")],authorize=authorize)
    with pytest.raises(ValueError,match="mixed_order_stale"):
        await read()
    with pytest.raises(ValueError,match="mixed_inventory_fence"):
        await publish(["note","p","front"],revision=1)
    with pytest.raises(ValueError,match="mixed_order_membership"):
        await publish(["note","p","p"],head=1,revision=1)
    second = await publish(["note","p","front"],head=1,revision=1)
    assert second["revision"] == 2
    assert [e["layer"] for e in second["entries"]] == ["legacy","ink","legacy"]
    # Two distinct order changes with the same revision cannot both commit.
    results = await asyncio.gather(
        publish(["p","note","front"],head=1,revision=2),
        publish(["front","p","note"],head=1,revision=2),return_exceptions=True)
    successes = [r for r in results if isinstance(r,dict)]
    failures = [r for r in results if isinstance(r,ValueError)]
    assert len(successes) == len(failures) == 1
    assert "mixed_order_revision_changed" in str(failures[0])
    third = successes[0]
    assert third["revision"] == 3 and await read() == third
    ids = [e["id"] for e in third["entries"]]
    await append_batch(pool,board,STUDENT,[append("p","p-a"),finish("p","p-f")],authorize=authorize)
    # Geometry-only changes retain the published order and revision.
    advanced = await read()
    assert advanced["inkSequence"] == 3
    assert advanced["revision"] == 3 and advanced["entries"] == third["entries"]
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT membership_head FROM ink_vnext_streams WHERE board_id=$1",board) == 1
        assert await conn.fetchval("SELECT ink_head FROM ink_vnext_mixed_orders WHERE board_id=$1",board) == 1
    # Retrying the committed begin must not regress or advance the watermark.
    receipt = await append_batch(pool,board,STUDENT,[begin("p","p-b")],authorize=authorize)
    assert receipt[0].duplicate and await read() == advanced
    # A failed batch must not publish the transient membership change.
    from ink_operations import InvalidInkOperation
    with pytest.raises(InvalidInkOperation):
        await append_batch(pool,board,STUDENT,[begin("rollback","rb-b"),append("rollback","rb-a",offset=99)],authorize=authorize)
    assert await read() == advanced
    await append_batch(pool,board,STUDENT,[erase("p","p-e")],authorize=authorize)
    with pytest.raises(ValueError,match="mixed_order_membership"):
        await publish(ids,head=4,revision=3)
    fourth = await publish(["note","front"],head=4,revision=3)
    assert fourth["revision"] == 4
    await append_batch(pool,board,STUDENT,[restore("p","p-r")],authorize=authorize)
    fifth = await publish(["note","p","front"],head=5,revision=4)
    assert fifth["revision"] == 5
    assert await compact(pool,board)
    assert await read() == fifth
    await append_batch(pool,board,STUDENT,[translate("p","p-m",generation=2)],authorize=authorize)
    moved = await read()
    assert moved["inkSequence"] == 6 and moved["entries"] == fifth["entries"] and moved["revision"] == 5
    # A successful batch with unchanged final membership still invalidates
    # the fence; a stroke existed within the atomic committed journal batch.
    await append_batch(pool,board,STUDENT,[begin("temporary","t-b"),erase("temporary","t-e")],authorize=authorize)
    with pytest.raises(ValueError,match="mixed_order_stale"):
        await read()
    refreshed = await publish(["note","p","front"],head=8,revision=5)
    assert refreshed["revision"] == 5
    await audit_index(pool,board)
    assert (await client.get(url,headers=owner)).json() == before
    # Corrupted order row may not introduce a phantom object.
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_mixed_orders SET object_order='[]'::jsonb WHERE board_id=$1",board)
    with pytest.raises(ValueError,match="mixed_order_membership"):
        await read()
    closed = await fixture(client,writer_mode=None)
    with pytest.raises(ValueError,match="mixed_order_isolated_only"):
        await publish_mixed_order(pool,closed,token,[],expected_head=0,expected_version=1,expected_revision=0)


@pytest.mark.asyncio
async def test_automatic_order_tracks_committed_membership_and_preserves_position(client):
    board = await fixture(client)
    pool = app.state.pool
    teacher, owner = await sign_in(client, "teacher@example.test")
    token = teacher["access_token"]
    url = f"/api/v1/boards/{board}/document"
    doc = {"version":1,"title":"Automatic mixed order","items":[
        {"id":"note","kind":"text","text":"note"},
        {"id":"front","kind":"text","text":"front"}]}
    response = await client.put(url,headers=owner,json={"expected_version":0,"document":doc})
    assert response.status_code == 200,response.text
    await reserve_legacy_nonink(pool,board,token,expected_version=1,expected_head=0)
    await append_batch(pool,board,STUDENT,[begin("p","auto-b"),finish("p","auto-f",offset=1)],authorize=authorize)
    first = await publish_mixed_order(pool,board,token,["note","p","front"],expected_head=2,
                                      expected_version=1,expected_revision=0,automatic=True)
    async def ids():
        frame = await read_mixed_order(pool,board,token)
        return [e["id"] for e in frame["entries"]]
    assert first["revision"] == 1
    await append_batch(pool,board,STUDENT,[erase("p","auto-e")],authorize=authorize)
    assert await ids() == ["note","front"]
    await append_batch(pool,board,STUDENT,[begin("q","auto-q")],authorize=authorize)
    assert await ids() == ["note","front","q"]
    await append_batch(pool,board,STUDENT,[restore("p","auto-r")],authorize=authorize)
    assert await ids() == ["note","p","front","q"]
    old = await read_mixed_order(pool,board,token)
    await append_batch(pool,board,STUDENT,[restore("p","auto-r")],authorize=authorize)
    assert await read_mixed_order(pool,board,token) == old
    async with pool.acquire() as conn:
        saved = await conn.fetchrow("SELECT order_slots,ink_head FROM ink_vnext_mixed_orders WHERE board_id=$1",board)
    await append_batch(pool,board,STUDENT,[append("q","auto-a")],authorize=authorize)
    assert await ids() == ["note","p","front","q"]
    async with pool.acquire() as conn:
        assert await conn.fetchrow("SELECT order_slots,ink_head FROM ink_vnext_mixed_orders WHERE board_id=$1",board) == saved
    from ink_operations import InvalidInkOperation
    with pytest.raises(InvalidInkOperation):
        await append_batch(pool,board,STUDENT,[begin("rollback","auto-rb"),append("rollback","auto-ra",offset=99)],authorize=authorize)
    assert await ids() == ["note","p","front","q"]
    await compact(pool,board)
    await audit_index(pool,board)
    assert await ids() == ["note","p","front","q"]
