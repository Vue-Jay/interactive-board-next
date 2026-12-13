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


@pytest.mark.asyncio
async def test_automatic_order_nested_cut_restore_and_archive_retirement(client):
    import json
    from ink_operations import InvalidInkOperation
    from ink_journal import recover
    from test_ink_operations import cut_circle, undo_cut, undo_cut_tree

    board = await fixture(client)
    pool = app.state.pool
    teacher, owner = await sign_in(client, "teacher@example.test")
    token = teacher["access_token"]
    url = f"/api/v1/boards/{board}/document"
    doc = {"version":1,"title":"Nested positional history","items":[
        {"id":"back","kind":"text","text":"back"},
        {"id":"front","kind":"text","text":"front"}]}
    response = await client.put(url,headers=owner,json={"expected_version":0,"document":doc})
    assert response.status_code == 200,response.text
    original = (await client.get(url,headers=owner)).json()
    await reserve_legacy_nonink(pool,board,token,expected_version=1,expected_head=0)
    await append_batch(pool,board,TEACHER,[begin(points=[[-20,0],[20,0]]),finish(),
        begin("unrelated","u1",[[100,100]]),finish("unrelated","u2",1)],authorize=authorize)
    async def publish(ids,head,revision):
        return await publish_mixed_order(pool,board,token,ids,expected_head=head,
                                         expected_version=1,expected_revision=revision,automatic=True)
    async def read():
        return await read_mixed_order(pool,board,token)
    async def expect(ids):
        frame = await read()
        assert [e["id"] for e in frame["entries"]] == ids
        return frame
    async def slots():
        async with pool.acquire() as conn:
            value = await conn.fetchval("SELECT order_slots FROM ink_vnext_mixed_orders WHERE board_id=$1",board)
            return json.loads(value) if isinstance(value,str) else value
    await publish(["back","a","front","unrelated"],4,0)
    await append_batch(pool,board,STUDENT,[cut_circle()],authorize=authorize)
    await expect(["back","left","right","front","unrelated"])
    await append_batch(pool,board,STUDENT,[cut_circle("right","nested",children=["r1","r2"],x=10)],authorize=authorize)
    await expect(["back","left","r1","r2","front","unrelated"])
    await append_batch(pool,board,STUDENT,[cut_circle("r2","nested2",children=[],x=17,radius=10)],authorize=authorize)
    before = await expect(["back","left","r1","front","unrelated"])
    before_slots = await slots()
    assert ["a",False] in before_slots and ["right",False] in before_slots and ["r2",False] in before_slots
    await compact(pool,board)
    await audit_index(pool,board)
    command = undo_cut_tree(descendants=["right","r2"])
    for actor,frame in [(STUDENT,undo_cut()),(STUDENT,undo_cut_tree()),(TEACHER,command)]:
        with pytest.raises(InvalidInkOperation):
            await append_batch(pool,board,actor,[frame],authorize=authorize)
        assert await read() == before and await slots() == before_slots
    await append_batch(pool,board,STUDENT,[command],authorize=authorize)
    restored = await expect(["back","a","front","unrelated"])
    assert await slots() == [[key,True] for key in ["back","a","front","unrelated"]]
    assert (await append_batch(pool,board,STUDENT,[command],authorize=authorize))[0].duplicate
    assert await read() == restored
    await append_batch(pool,board,STUDENT,[{**erase("a","erase-restored"),"generation":2}],authorize=authorize)
    erased = await expect(["back","front","unrelated"])
    assert ["a",False] in await slots()
    with pytest.raises(ValueError,match="mixed_order_archived_reorder"):
        await publish(["front","back","unrelated"],erased["inkSequence"],erased["revision"])
    discard = {"type":"discard_undo","op_id":"discard-restored","stroke_id":"a","generation":2}
    with pytest.raises(InvalidInkOperation,match="discard_not_allowed"):
        await append_batch(pool,board,TEACHER,[discard],authorize=authorize)
    assert await read() == erased and ["a",False] in await slots()
    await append_batch(pool,board,STUDENT,[discard],authorize=authorize)
    cleaned = await expect(["back","front","unrelated"])
    assert cleaned["revision"] == erased["revision"] and cleaned["inkSequence"] == erased["inkSequence"]+1
    assert await slots() == [[key,True] for key in ["back","front","unrelated"]]
    assert (await append_batch(pool,board,STUDENT,[discard],authorize=authorize))[0].duplicate
    assert await read() == cleaned
    with pytest.raises(InvalidInkOperation):
        await append_batch(pool,board,STUDENT,[restore("a","retired-restore",generation=3)],authorize=authorize)
    reordered = await publish(["front","back","unrelated"],cleaned["inkSequence"],cleaned["revision"])
    assert reordered["revision"] == cleaned["revision"]+1
    assert (await recover(pool,board)).archived_points == 0
    await compact(pool,board)
    await audit_index(pool,board)
    assert await read() == reordered
    assert (await client.get(url,headers=owner)).json() == original


@pytest.mark.asyncio
async def test_stale_mixed_order_recovers_archive_anchors_and_allows_band_reorder(client):
    import json
    from ink_journal import recover

    board = await fixture(client)
    pool = app.state.pool
    teacher, owner = await sign_in(client, "teacher@example.test")
    token = teacher["access_token"]
    url = f"/api/v1/boards/{board}/document"
    doc = {"version":1,"title":"Recovery","items":[
        {"id":"back","kind":"text","text":"back"},
        {"id":"back2","kind":"text","text":"back2"},
        {"id":"front","kind":"text","text":"front"}]}
    response = await client.put(url,headers=owner,json={"expected_version":0,"document":doc})
    assert response.status_code == 200,response.text
    await reserve_legacy_nonink(pool,board,token,expected_version=1,expected_head=0)
    await append_batch(pool,board,STUDENT,[begin("p","recovery-b"),finish("p","recovery-f",offset=1)],authorize=authorize)
    async def publish(ids,head,revision,version=1,automatic=True):
        return await publish_mixed_order(pool,board,token,ids,expected_head=head,
            expected_version=version,expected_revision=revision,automatic=automatic)
    async def read():
        return await read_mixed_order(pool,board,token)
    async def slots():
        async with pool.acquire() as conn:
            value = await conn.fetchval("SELECT order_slots FROM ink_vnext_mixed_orders WHERE board_id=$1",board)
            return json.loads(value) if isinstance(value,str) else value
    await publish(["back","back2","p","front"],2,0)
    await append_batch(pool,board,STUDENT,[erase("p","recovery-e")],authorize=authorize)
    erased = await read()
    assert erased["revision"] == 2
    before_slots = await slots()
    assert ["p",False] in before_slots
    # Mode changes may not throw away a restorable anchor.
    with pytest.raises(ValueError,match="mixed_order_archive_mode_change"):
        await publish(["back","back2","front"],3,2,automatic=False)
    assert await slots() == before_slots and await read() == erased
    # A legacy edit makes the previous order stale without altering its IDs.
    edited = {**doc,"items":[{**item,"text":"edited"} if item["id"]=="front" else item for item in doc["items"]]}
    response = await client.put(url,headers=owner,json={"expected_version":1,"document":edited})
    assert response.status_code == 200,response.text
    with pytest.raises(ValueError,match="mixed_order_stale"):
        await read()
    await append_batch(pool,board,STUDENT,[begin("new","recovery-new")],authorize=authorize)
    # The ink transaction preserves its own anchor metadata even while the
    # independent legacy version is stale.
    with pytest.raises(ValueError,match="mixed_order_stale"):
        await read()
    saved = await slots()
    assert ["p",False] in saved and ["new",True] in saved
    # A missing archival position must not be silently reconstructed at an
    # invented z-position. Simulate damaged projection metadata.
    async with pool.acquire() as conn:
        rev = await conn.fetchval("SELECT revision FROM ink_vnext_mixed_orders WHERE board_id=$1",board)
        await conn.execute("UPDATE ink_vnext_mixed_orders SET order_slots=$2::jsonb WHERE board_id=$1",
            board,json.dumps([slot for slot in saved if slot[0]!="p"]))
    with pytest.raises(ValueError,match="mixed_order_missing_anchor"):
        await publish(["back","back2","front","new"],4,rev,version=2)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_mixed_orders SET order_slots=$2::jsonb WHERE board_id=$1",
            board,json.dumps(saved))
    with pytest.raises(ValueError,match="mixed_order_archived_reorder"):
        await publish(["front","back2","back","new"],4,rev,version=2)
    assert await slots() == saved
    recovered = await publish(["back2","back","new","front"],4,rev,version=2)
    assert recovered["legacyVersion"] == 2 and recovered["revision"] == rev+1
    assert await slots() == [["back2",True],["back",True],["p",False],["new",True],["front",True]]
    await append_batch(pool,board,STUDENT,[restore("p","recovery-r")],authorize=authorize)
    assert [entry["id"] for entry in (await read())["entries"]] == ["back2","back","p","new","front"]
    assert (await recover(pool,board)).archived_points == 0
    await compact(pool,board)
    await audit_index(pool,board)


@pytest.mark.asyncio
async def test_mixed_wire_order_authorized_at_committed_fence(client):
    from app import board_access
    from test_api import OUTSIDER
    from ink_mixed_order import read_mixed_wire_order

    board = await fixture(client)
    pool = app.state.pool
    teacher, owner = await sign_in(client, "teacher@example.test")
    token = teacher["access_token"]
    url = f"/api/v1/boards/{board}/document"
    doc = {"version":1,"title":"Wire order","items":[{"id":"note","kind":"text","text":"between"}]}
    response = await client.put(url,headers=owner,json={"expected_version":0,"document":doc})
    assert response.status_code == 200,response.text
    await reserve_legacy_nonink(pool,board,token,expected_version=1,expected_head=0)
    async def authorize_read(conn,target,actor):
        await board_access(conn,target,actor)
    async def read(actor=STUDENT):
        async with pool.acquire() as conn:
            return await read_mixed_wire_order(conn,board,actor,authorize=authorize_read)
    assert await read() == {"status":"unavailable","order":None}
    await append_batch(pool,board,STUDENT,[begin("p","wire-b")],authorize=authorize)
    first = await publish_mixed_order(pool,board,token,["note","p"],expected_head=1,
        expected_version=1,expected_revision=0,automatic=True)
    assert await read() == {"status":"ready","order":first}
    await append_batch(pool,board,STUDENT,[append("p","wire-a")],authorize=authorize)
    advanced = await read()
    assert advanced["order"] == {**first,"inkSequence":2}
    await append_batch(pool,board,STUDENT,[erase("p","wire-e")],authorize=authorize)
    erased = await read()
    assert erased["order"]["entries"] == [{"id":"note","layer":"legacy"}]
    assert set(erased["order"]) == {"revision","inkSequence","legacyVersion","entries"}
    assert erased["order"]["revision"] == 2 and erased["order"]["inkSequence"] == 3
    with pytest.raises(Exception) as denied:
        await read(OUTSIDER)
    assert isinstance(denied.value,PermissionError) or getattr(denied.value,"status_code",None) in (403,404)
    edited = {**doc,"items":[{"id":"note","kind":"text","text":"changed"}]}
    response = await client.put(url,headers=owner,json={"expected_version":1,"document":edited})
    assert response.status_code == 200,response.text
    assert await read() == {"status":"unavailable","order":None}


@pytest.mark.asyncio
async def test_pilot_epoch_rotation_fences_old_batches_and_receipt_replays(client):
    from pathlib import Path
    from ink_protocol_fence import read_pilot_epoch, require_pilot_epoch, rotate_pilot_epoch
    from ink_journal import recover, read_page
    import asyncpg

    board=await fixture(client)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    token=teacher["access_token"]
    url=f"/api/v1/boards/{board}/document"
    response=await client.put(url,headers=owner,json={"expected_version":0,
        "document":{"version":1,"title":"Epoch","items":[{"id":"note","kind":"text","text":"note"}]}})
    assert response.status_code==200,response.text
    await reserve_legacy_nonink(pool,board,token,expected_version=1,expected_head=0)
    await publish_mixed_order(pool,board,token,["note"],expected_head=0,expected_version=1,
                              expected_revision=0,automatic=True)
    async with pool.acquire() as conn,conn.transaction():
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
        with pytest.raises(PermissionError,match="pilot_legacy_not_frozen"):
            await read_pilot_epoch(conn,board)
    from ink_pilot_activation import activate_prepared_pilot
    async def activate(token=token,head=0,version=1,revision=1):
        return await activate_prepared_pilot(pool,board,token,expected_head=head,
            expected_version=version,expected_revision=revision)
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await activate(student["access_token"])
    for args,reason in [({"head":1},"mixed_inventory_fence"),
                        ({"version":2},"mixed_inventory_fence"),
                        ({"revision":2},"mixed_order_revision_changed")]:
        with pytest.raises(ValueError,match=reason):
            await activate(**args)
    async with pool.acquire() as conn:
        with pytest.raises(PermissionError,match="pilot_legacy_not_frozen"):
            await read_pilot_epoch(conn,board)
        # Rejected activation must not freeze the old writer.
        await conn.execute("UPDATE board_documents SET version=version WHERE board_id=$1",board)
    activated=await asyncio.gather(activate(),activate(),return_exceptions=True)
    assert activated.count(1)==1
    assert sum(isinstance(x,ValueError) and str(x)=="pilot_already_activated_or_frozen" for x in activated)==1
    async with pool.acquire() as conn:
        assert await read_pilot_epoch(conn,board)==1

    def batch_gate(epoch):
        async def gate(conn,target,actor):
            assert target==board and actor==STUDENT
            await require_pilot_epoch(conn,target,epoch,lock=True)
        return gate

    frame=begin("epoch-stroke","epoch-begin")
    receipts=await append_batch(pool,board,STUDENT,[frame],authorize=authorize,authorize_batch=batch_gate(1))
    assert receipts[0].sequence==1
    with pytest.raises(PermissionError,match="protocol_owner_required"):
        await rotate_pilot_epoch(pool,board,student["access_token"],expected_epoch=1)
    results=await asyncio.gather(*(rotate_pilot_epoch(pool,board,token,expected_epoch=1) for _ in range(2)),
                                 return_exceptions=True)
    assert results.count(2)==1
    assert sum(isinstance(x,PermissionError) and str(x)=="pilot_epoch_changed" for x in results)==1
    for op in (frame,begin("stale","stale-begin")):
        with pytest.raises(PermissionError,match="pilot_epoch_changed"):
            await append_batch(pool,board,STUDENT,[op],authorize=authorize,authorize_batch=batch_gate(1))
    assert (await recover(pool,board)).sequence==1
    async def stale_read(conn,target,actor):
        await require_pilot_epoch(conn,target,1)
    async def fresh_read(conn,target,actor):
        await require_pilot_epoch(conn,target,2)
    with pytest.raises(PermissionError,match="pilot_epoch_changed"):
        await read_page(pool,board,STUDENT,0,authorize=stale_read)
    assert (await read_page(pool,board,STUDENT,0,authorize=fresh_read)).head==1
    receipt=await append_batch(pool,board,STUDENT,[frame],authorize=authorize,authorize_batch=batch_gate(2))
    assert receipt[0].duplicate and receipt[0].sequence==1
    await append_batch(pool,board,STUDENT,[append("epoch-stroke","epoch-append")],
                       authorize=authorize,authorize_batch=batch_gate(2))
    assert (await recover(pool,board)).sequence==2
    async with pool.acquire() as conn:
        with pytest.raises(asyncpg.PostgresError,match="legacy_protocol_frozen"):
            await conn.execute("UPDATE board_documents SET version=version WHERE board_id=$1",board)
        assert await read_pilot_epoch(conn,board)==2
    await audit_index(pool,board)
