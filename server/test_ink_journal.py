"""Disposable PostgreSQL integration, never a production migration."""
import asyncio
import json
from pathlib import Path
from uuid import UUID, uuid4

import asyncpg
import pytest

from app import app, board_access
from ink_journal import append_batch, compact, recover, InkJournalError
from ink_test_classroom import seed_browser_students
from ink_operations import InvalidInkOperation, InkReplay
from test_api import client, sign_in, TEACHER, STUDENT, OUTSIDER
from test_ink_operations import begin, append, finish, erase


async def authorize(conn, board_id, actor, op, current, duplicate):
    # Test admission adapter only. Actual protocol must add existing locks,
    # guest lifecycle, token/session revocation and all other policy checks.
    _, role = await board_access(conn, board_id, actor, lock=True)
    if role not in ("owner", "editor"):
        raise PermissionError("read_only")


async def fixture(client, *, writer_mode="isolated_test"):
    _, owner = await sign_in(client,"teacher@example.test")
    board_id = UUID((await client.post("/api/v1/boards",headers=owner,json={"title":"ink vNext test"})).json()["id"])
    async with app.state.pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_journal.sql").read_text())
        if writer_mode is None:
            await conn.execute("INSERT INTO ink_vnext_streams(board_id) VALUES($1)",board_id)
        else:
            await conn.execute("INSERT INTO ink_vnext_streams(board_id,writer_mode) VALUES($1,$2)",board_id,writer_mode)
        await conn.execute("INSERT INTO board_members(board_id,user_id,role) VALUES($1,$2,'editor')",board_id,STUDENT)
    return board_id


@pytest.mark.asyncio
async def test_atomic_concurrent_batches_receipts_and_restart(client):
    target = await fixture(client)
    pool = app.state.pool
    teacher = [begin(),append(),finish()]
    student = [begin("b","op1",[[10,11]]),append("b","op2",1,[[12,13]]),finish("b","op3")]
    a,b = await asyncio.gather(
        append_batch(pool,target,TEACHER,teacher,authorize=authorize),
        append_batch(pool,target,STUDENT,student,authorize=authorize))
    assert sorted(r.sequence for r in a+b) == list(range(1,7))
    assert [r.sequence for r in a] == list(range(a[0].sequence,a[0].sequence+3))
    assert [r.sequence for r in b] == list(range(b[0].sequence,b[0].sequence+3))
    assert not any(r.duplicate for r in a+b)
    first = await recover(pool,target)
    assert first.sequence == 6 and first.point_count == 4
    assert first.get("a").all_points() == [(0,0),(2,3)]
    assert first.get("b").all_points() == [(10,11),(12,13)]
    # New pool represents a fresh storage process: no in-memory state shared.
    import os
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as restarted:
        repeat = await append_batch(restarted,target,TEACHER,teacher,authorize=authorize)
        assert [r.sequence for r in repeat] == [r.sequence for r in a]
        assert all(r.duplicate for r in repeat)
        assert (await recover(restarted,target)).snapshot() == first.snapshot()
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await append_batch(restarted,target,TEACHER,[{**teacher[0],"color":"#000000"}],authorize=authorize)
        assert await compact(restarted,target)
        assert not await compact(restarted,target)
        assert (await recover(restarted,target)).snapshot() == first.snapshot()
        assert (await append_batch(restarted,target,TEACHER,[teacher[0]],authorize=authorize))[0].duplicate
        await append_batch(restarted,target,STUDENT,[erase()],authorize=authorize)
        with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
            await append_batch(restarted,target,TEACHER,[append(op="late",offset=2)],authorize=authorize)
        after = await recover(restarted,target)
        assert after.sequence == 7 and after.get("a") is None
        assert after.point_count == 2 and after.get("b").finished
        assert await compact(restarted,target)
        with pytest.raises(InvalidInkOperation,match="stroke_identity_conflict"):
            await append_batch(restarted,target,TEACHER,[begin(op="resurrection")],authorize=authorize)
        assert (await recover(restarted,target)).snapshot() == after.snapshot()
        async with restarted.acquire() as conn:
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target) == 0
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target) == 7


@pytest.mark.asyncio
async def test_rollback_revocation_and_corrupt_tail(client):
    target = await fixture(client)
    pool = app.state.pool
    # Failed second operation rolls back the first, receipt and sequence.
    with pytest.raises(InvalidInkOperation,match="stroke_offset_or_finished"):
        await append_batch(pool,target,TEACHER,[begin(),append(offset=2)],authorize=authorize)
    assert (await recover(pool,target)).sequence == 0
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target) == 0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_strokes WHERE board_id=$1",target) == 0
    await append_batch(pool,target,STUDENT,[begin(),append()],authorize=authorize)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE board_members SET role='viewer' WHERE board_id=$1 AND user_id=$2",target,STUDENT)
    with pytest.raises(PermissionError,match="read_only"):
        await append_batch(pool,target,STUDENT,[begin()],authorize=authorize)
    with pytest.raises(PermissionError,match="read_only"):
        await append_batch(pool,target,STUDENT,[finish()],authorize=authorize)
    assert (await recover(pool,target)).sequence == 2
    # Simulate lost/corrupt log row; recovery must fail closed.
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM ink_vnext_operations WHERE board_id=$1 AND sequence=1",target)
    with pytest.raises(InvalidInkOperation,match="sequence_gap_or_duplicate"):
        await recover(pool,target)


def test_checkpoint_roundtrip_and_validation():
    from test_ink_operations import apply
    room = InkReplay()
    apply(room,1,"teacher",begin(points=[[0,0],[1,1]]))
    apply(room,2,"student",begin("b","b1"))
    apply(room,3,"teacher",erase("b"))
    snap = json.loads(json.dumps(room.snapshot()))
    restored = InkReplay.from_snapshot(snap)
    assert restored.snapshot() == room.snapshot()
    apply(restored,4,"teacher",append(offset=2))
    apply(room,4,"teacher",append(offset=2))
    assert restored.snapshot() == room.snapshot()
    bad = json.loads(json.dumps(snap))
    bad["strokes"][0]["bounds"][0] = 100
    with pytest.raises(InvalidInkOperation,match="invalid_snapshot_bounds"):
        InkReplay.from_snapshot(bad)
    bad = json.loads(json.dumps(snap))
    bad["tombstones"]["a"] = 1
    with pytest.raises(InvalidInkOperation,match="invalid_snapshot_stroke"):
        InkReplay.from_snapshot(bad)



@pytest.mark.asyncio
async def test_complex_edits_replay_atomic_group_and_restore_after_compaction(client):
    from test_ink_operations import split, translate, restore
    target=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,target,TEACHER,[begin(points=[[i,i] for i in range(5)]),finish(offset=5),
        begin("b","b1"),finish("b","b2",1)],authorize=authorize)
    before=(await recover(pool,target)).snapshot()
    # Second move is stale: the first move and its receipt must roll back.
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        await append_batch(pool,target,STUDENT,[translate(),translate("b","bad",2)],authorize=authorize)
    assert (await recover(pool,target)).snapshot()==before
    moved=[translate(),translate("b","move-b")]
    receipts=await append_batch(pool,target,STUDENT,moved,authorize=authorize)
    assert [r.sequence for r in receipts]==[5,6]
    assert all(r.duplicate for r in await append_batch(pool,target,STUDENT,moved,authorize=authorize))
    room=await recover(pool,target)
    expected=room.get("a").all_points()
    assert room.get("b").generation==2
    await compact(pool,target)
    await append_batch(pool,target,STUDENT,[split(generation=2)],authorize=authorize)
    room=await recover(pool,target)
    assert room.get("left").all_points()==expected[:2]
    assert room.get("right").all_points()==expected[3:]
    await append_batch(pool,target,STUDENT,[erase("left","e-left")],authorize=authorize)
    await compact(pool,target)
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        await append_batch(pool,target,TEACHER,[restore("left")],authorize=authorize)
    await append_batch(pool,target,STUDENT,[restore("left")],authorize=authorize)
    room=await recover(pool,target)
    assert room.get("left").generation==2 and room.get("left").all_points()==expected[:2]
    assert room.archived_points==0 and room.point_count==5
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        await append_batch(pool,target,STUDENT,[erase("left","late")],authorize=authorize)
    async with pool.acquire() as conn:
        projection=await conn.fetch("SELECT stroke_id,generation,point_count,erased FROM ink_vnext_strokes WHERE board_id=$1",target)
        assert {r["stroke_id"]:(r["generation"],r["point_count"],r["erased"]) for r in projection}=={
            "a":(2,5,True),"b":(2,1,False),"left":(2,2,False),"right":(1,2,False)}



@pytest.mark.asyncio
async def test_indexed_motion_never_replays_or_loads_unrelated_geometry(client,monkeypatch):
    import ink_journal as journal
    import ink_geometry as geometry
    from test_ink_operations import split,translate,restore
    target=await fixture(client)
    pool=app.state.pool
    # A long stroke spans many immutable rows. Unrelated stroke must not be
    # read or updated by any operation on the selected object.
    await append_batch(pool,target,TEACHER,[begin(points=[[i,i] for i in range(200)]),
        append(offset=200,points=[[i,i] for i in range(200,400)]),finish(offset=400),
        begin("b","b1"),finish("b","b2",1)],authorize=authorize)
    await journal.audit_index(pool,target)
    async with pool.acquire() as conn:
        old=await conn.fetch("""SELECT stroke_id,start_offset,xmin::text AS tx
          FROM ink_vnext_chunks WHERE board_id=$1 ORDER BY stroke_id,start_offset""",target)
        old=[tuple(r) for r in old]
    calls=[]
    real_load=geometry.load_raw_points
    async def tracked(conn,board_id,key,count,row):
        calls.append(key)
        return await real_load(conn,board_id,key,count,row)
    def forbid_replay(*args,**kwargs):
        raise AssertionError("motion replayed the full board")
    with monkeypatch.context() as patch:
        patch.setattr(journal,"_replay",forbid_replay)
        patch.setattr(geometry,"load_raw_points",tracked)
        await append_batch(pool,target,STUDENT,[translate(),translate("b","move-b")],authorize=authorize)
        await append_batch(pool,target,STUDENT,[{**erase("a","e"),"generation":2}],authorize=authorize)
        assert calls==[] # move and erase never read raw geometry
        await append_batch(pool,target,STUDENT,[restore(generation=3)],authorize=authorize)
        assert calls==["a"] # incremental restore reads only its source
        async with pool.acquire() as conn:
            now=await conn.fetch("""SELECT stroke_id,start_offset,xmin::text AS tx
              FROM ink_vnext_chunks WHERE board_id=$1 ORDER BY stroke_id,start_offset""",target)
            assert [tuple(r) for r in now]==old
        cut={**split(generation=3,count=400),"fragments":[
            {"id":"left","start":0,"end":150},{"id":"right","start":250,"end":400}]}
        await append_batch(pool,target,STUDENT,[cut],authorize=authorize)
        assert calls==["a","a"]
        # Exact retry is served by the receipt and never loads deleted geometry.
        assert (await append_batch(pool,target,STUDENT,[cut],authorize=authorize))[0].duplicate
        assert calls==["a","a"]
    await journal.audit_index(pool,target)
    await compact(pool,target)
    await journal.audit_index(pool,target)
    async with pool.acquire() as conn:
        # Corrupt only the index, not the journal. Independent audit detects it.
        await conn.execute("""UPDATE ink_vnext_chunks SET points='[[99,99]]'::jsonb
            WHERE board_id=$1 AND stroke_id='b' AND start_offset=0""",target)
    with pytest.raises(geometry.InkGeometryError,match="geometry_bounds"):
        await journal.audit_index(pool,target)
    assert (await recover(pool,target)).get("b").all_points()==[(10,-4)]


@pytest.mark.asyncio
async def test_indexed_append_and_split_transaction_rollback(client):
    import ink_journal as journal
    from test_ink_operations import split
    target=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,target,TEACHER,[begin(points=[[i,i] for i in range(5)])],authorize=authorize)
    before=(await recover(pool,target)).snapshot()
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        await append_batch(pool,target,TEACHER,[split(),append(op="stale")],authorize=authorize)
    assert (await recover(pool,target)).snapshot()==before
    await journal.audit_index(pool,target)
    await append_batch(pool,target,TEACHER,[append(offset=5),finish(offset=6)],authorize=authorize)
    await journal.audit_index(pool,target)



@pytest.mark.asyncio
async def test_exact_circle_cut_and_undo_after_compaction(client):
    import ink_journal as journal
    from test_ink_operations import cut_circle,undo_cut,translate
    target=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,target,TEACHER,[begin(points=[[-10,0],[10,0]]),finish()],authorize=authorize)
    cut=cut_circle()
    await append_batch(pool,target,STUDENT,[cut],authorize=authorize)
    await journal.audit_index(pool,target)
    await compact(pool,target)
    await journal.audit_index(pool,target)
    assert (await append_batch(pool,target,STUDENT,[cut],authorize=authorize))[0].duplicate
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        await append_batch(pool,target,TEACHER,[undo_cut()],authorize=authorize)
    await append_batch(pool,target,STUDENT,[undo_cut()],authorize=authorize)
    await journal.audit_index(pool,target)
    room=await recover(pool,target)
    assert room.get("a").generation==2 and room.get("a").all_points()==[(-10,0),(10,0)]
    assert room.point_count==2 and room.archived_points==0
    await append_batch(pool,target,STUDENT,[cut_circle(generation=2,op="cut2",children=["l2","r2"])],authorize=authorize)
    await append_batch(pool,target,TEACHER,[translate("l2","move-fragment")],authorize=authorize)
    before=(await recover(pool,target)).snapshot()
    with pytest.raises(InvalidInkOperation,match="cut_descendant_changed"):
        await append_batch(pool,target,STUDENT,[undo_cut(op="undo-cut2",generation=3)],authorize=authorize)
    assert (await recover(pool,target)).snapshot()==before
    await journal.audit_index(pool,target)


@pytest.mark.asyncio
async def test_sweep_rotation_atomic_index_and_undo(client,monkeypatch):
    import ink_journal as journal
    import ink_geometry as geometry
    from test_ink_operations import cut_sweep,rotate,undo_cut
    target=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,target,TEACHER,[begin(points=[[0,-10],[0,10]]),finish()],authorize=authorize)
    def forbid(*args,**kwargs):
        raise AssertionError("rotation must not load geometry points or replay")
    with monkeypatch.context() as patch:
        patch.setattr(journal,"_replay",forbid)
        patch.setattr(geometry,"load_raw_points",forbid)
        await append_batch(pool,target,TEACHER,[rotate()],authorize=authorize)
    await journal.audit_index(pool,target)
    await compact(pool,target)
    await append_batch(pool,target,STUDENT,[cut_sweep(generation=2)],authorize=authorize)
    room=await recover(pool,target)
    assert room.get("left").all_points()==[(10,0),(3.5,0)]
    assert room.get("right").all_points()==[(-3.5,0),(-10,0)]
    await journal.audit_index(pool,target)
    await compact(pool,target)
    await append_batch(pool,target,STUDENT,[undo_cut(generation=3)],authorize=authorize)
    await journal.audit_index(pool,target)
    room=await recover(pool,target)
    assert room.get("a").rotation==90000
    assert room.get("a").all_points()==[(10,0),(-10,0)]


async def authorize_read(conn,board_id,actor):
    # Test read adapter; no public socket route is registered.
    await board_access(conn,board_id,actor)


@pytest.mark.asyncio
async def test_batch_catchup_preserves_atomicity_and_detects_stale_cursor(client):
    import ink_journal as journal
    target=await fixture(client)
    pool=app.state.pool
    # Two distinct transactions; a tiny soft page limit may not split either.
    first=[begin(),append(),finish()]
    second=[begin("b","b1"),finish("b","b2",1)]
    await append_batch(pool,target,TEACHER,first,authorize=authorize)
    # Mixed duplicate+fresh writes still create exactly one new batch.
    await append_batch(pool,target,TEACHER,[first[-1],*second],authorize=authorize)
    p=await journal.read_page(pool,target,STUDENT,0,authorize=authorize_read,max_records=1)
    assert p.head==5 and p.next_sequence==3 and not p.snapshot_required
    assert [r.sequence for r in p.batches[0]]==[1,2,3]
    assert [json.loads(r.payload_json) for r in p.batches[0]]==first
    p=await journal.read_page(pool,target,STUDENT,3,authorize=authorize_read,max_records=1)
    assert p.next_sequence==5 and [r.sequence for r in p.batches[0]]==[4,5]
    assert (await journal.read_page(pool,target,STUDENT,2,authorize=authorize_read)).snapshot_required
    assert not (await journal.read_page(pool,target,STUDENT,5,authorize=authorize_read)).batches
    with pytest.raises(journal.InkJournalError,match="future_read_cursor"):
        await journal.read_page(pool,target,STUDENT,6,authorize=authorize_read)
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",target,STUDENT)
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as exc:
        await journal.read_page(pool,target,STUDENT,0,authorize=authorize_read)
    assert exc.value.status_code==404
    await compact(pool,target)
    p=await journal.read_page(pool,target,TEACHER,3,authorize=authorize_read)
    assert p.snapshot_required and p.head==5 and not p.batches
    await append_batch(pool,target,TEACHER,[erase("b","e-b")],authorize=authorize)
    p=await journal.read_page(pool,target,TEACHER,5,authorize=authorize_read)
    assert p.next_sequence==6 and len(p.batches)==1
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM ink_vnext_operations WHERE board_id=$1 AND sequence=6",target)
    with pytest.raises(journal.InkJournalError,match="inconsistent_journal"):
        await journal.read_page(pool,target,TEACHER,5,authorize=authorize_read)


@pytest.mark.asyncio
async def test_discard_archive_releases_chunks_not_receipts_or_identity(client):
    import os
    import ink_journal as journal
    from test_ink_operations import cut_circle,restore
    target=await fixture(client)
    pool=app.state.pool
    draw=[begin(points=[[-10,0]]),append(points=[[10,0]]),finish()]
    cut=cut_circle()
    discard={"type":"discard_undo","op_id":"discard","stroke_id":"a","generation":1}
    initial=await append_batch(pool,target,TEACHER,draw,authorize=authorize)
    cut_receipt=(await append_batch(pool,target,STUDENT,[cut],authorize=authorize))[0]
    assert [r.sequence for r in initial]==[1,2,3] and cut_receipt.sequence==4
    before=await recover(pool,target)
    assert before.archived_points==2 and before.get("a") is None
    assert await compact(pool,target)
    with pytest.raises(InvalidInkOperation,match="discard_not_allowed"):
        await append_batch(pool,target,TEACHER,[discard],authorize=authorize)
    discarded=(await append_batch(pool,target,STUDENT,[discard],authorize=authorize))[0]
    assert discarded.sequence==5 and not discarded.duplicate
    await journal.audit_index(pool,target)
    assert await compact(pool,target)
    await journal.audit_index(pool,target)
    expected=await recover(pool,target)
    assert expected.archived_points==0 and expected.point_count==4
    assert expected.get("a") is None and expected._tombstones["a"]==1
    assert set(expected._strokes)=={"left","right"}
    # Physical deletion of both the covered journal and explicitly released
    # source geometry, not a mock of the cleanup or an in-memory replay.
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",target)==5
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_chunks WHERE board_id=$1 AND stroke_id='a'",target)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_geometry WHERE board_id=$1 AND stroke_id='a'",target)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==5
        identity=await conn.fetchrow("SELECT generation,erased FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id='a'",target)
        assert dict(identity)=={"generation":1,"erased":True}
    # A new database pool has no previous connection/session state. Replay
    # the exact retained payloads as if their durable ACKs were not retired.
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as restarted:
        stale=await journal.read_page(restarted,target,TEACHER,0,authorize=authorize_read)
        assert stale.snapshot_required and stale.head==5 and not stale.batches
        repeated=await append_batch(restarted,target,TEACHER,draw,authorize=authorize)
        repeated+=await append_batch(restarted,target,STUDENT,[cut,discard],authorize=authorize)
        assert [(r.op_id,r.sequence,r.duplicate) for r in repeated]==[
            (r.op_id,r.sequence,True) for r in [*initial,cut_receipt,discarded]]
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await append_batch(restarted,target,TEACHER,[{**draw[0],"color":"#000000"}],authorize=authorize)
        with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
            await append_batch(restarted,target,STUDENT,[restore()],authorize=authorize)
        with pytest.raises(InvalidInkOperation,match="stroke_identity_conflict"):
            await append_batch(restarted,target,TEACHER,[begin(op="old")],authorize=authorize)
        with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
            await append_batch(restarted,target,TEACHER,[append(op="late",offset=2)],authorize=authorize)
        assert (await recover(restarted,target)).snapshot()==expected.snapshot()
        current=await journal.read_page(restarted,target,TEACHER,5,authorize=authorize_read)
        assert current.head==current.next_sequence==5 and not current.batches and not current.snapshot_required
        await journal.audit_index(restarted,target)
        async with restarted.acquire() as conn:
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target)==0
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==5
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_geometry WHERE board_id=$1 AND stroke_id='a'",target)==0
    print("C3 archive cleanup: two compactions, zero covered rows, five retained receipts, fresh pool exact retry and stale identity rejection PASS")


@pytest.mark.asyncio
async def test_unfenced_receipt_and_tombstone_gc_counterexample(client):
    """Negative evidence, not an accepted GC policy or production SQL.

    Only on a disposable board: demonstrate the missing retirement/creation
    fences by deleting covered metadata that current compaction retains.
    Replace this counterexample with positive GC acceptance when those
    fences exist; never make normal compaction perform these deletions.
    """
    import os
    from ink_journal import audit_index, read_page
    target=await fixture(client)
    pool=app.state.pool
    draw=[begin("retired-source","old-begin"),finish("retired-source","old-finish",1)]
    pending=[begin("offline-new","offline-begin",[[17,23]]),finish("offline-new","offline-finish",1)]
    await append_batch(pool,target,TEACHER,draw,authorize=authorize)
    await append_batch(pool,target,STUDENT,[erase("retired-source","old-erase")],authorize=authorize)
    discard={"type":"discard_undo","op_id":"old-discard","stroke_id":"retired-source","generation":1}
    await append_batch(pool,target,STUDENT,[discard],authorize=authorize)
    assert await compact(pool,target)
    before=await recover(pool,target)
    assert before.sequence==4 and not before._strokes and before.archived_points==0
    assert before._tombstones=={"retired-source":1}
    await audit_index(pool,target)
    # Hypothetical unsafe receipt GC, explicitly NOT the normal compact().
    # Even though the checkpoint covers this op, it does not prove that the
    # original writer's IndexedDB has retired the ACKed batch.
    async with pool.acquire() as conn,conn.transaction():
        assert await conn.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE",target)==4
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==4
        deleted=await conn.fetchval("""DELETE FROM ink_vnext_receipts
            WHERE board_id=$1 AND actor=$2 AND op_id='old-begin' AND sequence=1
            RETURNING sequence""",target,TEACHER)
        assert deleted==1
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as restarted:
        page=await read_page(restarted,target,TEACHER,0,authorize=authorize_read)
        assert page.snapshot_required and page.head==4
        # The client may have caught up through 4 without ever retiring its
        # original draw batch. Its exact old retry is now rejected, NOT ACKed.
        with pytest.raises(InvalidInkOperation,match="stroke_identity_conflict"):
            await append_batch(restarted,target,TEACHER,draw,authorize=authorize)
        assert (await recover(restarted,target)).snapshot()==before.snapshot()
        async with restarted.acquire() as conn:
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target)==0
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==3
            assert not await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM ink_vnext_receipts
                WHERE board_id=$1 AND op_id IN ('offline-begin','offline-finish'))""",target)
        # A separate, explicit delivery of the untouched suffix is valid.
        # This is NOT a license for the current transport to skip its failed
        # FIFO head automatically; the paired transport test verifies retention.
        accepted=await append_batch(restarted,target,TEACHER,pending,authorize=authorize)
        assert [(r.sequence,r.duplicate) for r in accepted]==[(5,False),(6,False)]
        after=await recover(restarted,target)
        assert after.get("retired-source") is None
        assert after.get("offline-new").all_points()==[(17,23)]
        assert after.get("offline-new").finished
        assert await compact(restarted,target)
        # Demonstrate why removing the now-empty identity as well is unsafe.
        # Deliberately keep both checkpoint and index consistent, with no
        # remaining archive/geometry, so this is not just a corrupt-row test.
        async with restarted.acquire() as conn,conn.transaction():
            assert await conn.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE",target)==6
            assert not await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM ink_vnext_geometry
                WHERE board_id=$1 AND stroke_id='retired-source')""",target)
            deleted=await conn.fetchval("""DELETE FROM ink_vnext_strokes
                WHERE board_id=$1 AND stroke_id='retired-source' AND erased
                RETURNING stroke_id""",target)
            assert deleted=="retired-source"
            await conn.execute("""UPDATE ink_vnext_streams SET checkpoint=jsonb_set(
                checkpoint,'{tombstones}',(checkpoint->'tombstones')-'retired-source')
                WHERE board_id=$1""",target)
        await audit_index(restarted,target)
        # Current protocol admits arbitrary client-selected stroke IDs and
        # op IDs. Exact old begin is indistinguishable from a fresh creation
        # after both durable fences have been manually removed.
        resurrected=(await append_batch(restarted,target,TEACHER,[draw[0]],authorize=authorize))[0]
        assert resurrected.sequence==7 and not resurrected.duplicate
        result=await recover(restarted,target)
        assert result.get("retired-source").all_points()==[(0,0)]
        assert result.get("offline-new").all_points()==[(17,23)]
        await audit_index(restarted,target)
    print("C3 negative GC witness: deleted receipt rejects old FIFO head; valid suffix separate; deleting both fences re-admits exact old begin")

@pytest.mark.asyncio
async def test_room_slow_subscriber_does_not_block_writer_or_fast_replica(client):
    import asyncio
    from ink_room import InkRoom
    target=await fixture(client)
    pool=app.state.pool
    room=InkRoom(pool,target,poll_seconds=0.01,send_timeout=0.2)
    slow_started=asyncio.Event()
    fast_received=asyncio.Event()
    pages=[]
    async def slow(page):
        slow_started.set()
        await asyncio.Event().wait()
    async def fast(page):
        pages.append(page)
        if page.next_sequence>=3:
            fast_received.set()
    slow_task=asyncio.create_task(room.deliver(STUDENT,0,authorize=authorize_read,send=slow))
    fast_task=asyncio.create_task(room.deliver(TEACHER,0,authorize=authorize_read,send=fast))
    try:
        await room.submit(TEACHER,[begin()],authorize=authorize)
        await asyncio.wait_for(slow_started.wait(),2)
        # Another process can commit directly, with no room wakeup.
        await append_batch(pool,target,TEACHER,[append(),finish()],authorize=authorize)
        await asyncio.wait_for(fast_received.wait(),2)
        assert [r.sequence for page in pages for batch in page.batches for r in batch]==[1,2,3]
        with pytest.raises(asyncio.TimeoutError):
            await slow_task
    finally:
        for task in (slow_task,fast_task):
            if not task.done():
                task.cancel()
        await asyncio.gather(slow_task,fast_task,return_exceptions=True)
    assert not room._wakeups


def test_public_effects_never_expose_foreign_ids_or_archive():
    from ink_journal import CommittedRecord,JournalPage
    from ink_socket import public_page,snapshot_frames,Resnapshot,MAX_SNAPSHOT_FRAME,encode
    from test_ink_operations import apply,cut_circle,undo_cut
    room=InkReplay()
    apply(room,1,str(TEACHER),begin(points=[[-10,0],[10,0]]))
    apply(room,2,str(TEACHER),finish())
    apply(room,3,str(STUDENT),cut_circle())
    frames=list(snapshot_frames(room))
    assert frames[0]["stroke_count"]==2
    assert {part["id"] for frame in frames if frame["type"]=="snapshot_part" for part in frame["records"]}=={"left","right"}
    assert all(len(encode(frame).encode())<=MAX_SNAPSHOT_FRAME for frame in frames)
    page=JournalPage(1,1,((CommittedRecord(1,TEACHER,json.dumps(begin())),),))
    effect=public_page(page,STUDENT)["batches"][0][0]["effect"]
    assert effect["author"]==str(TEACHER) and "op_id" not in effect and "own_op_id" not in effect
    assert public_page(page,TEACHER)["batches"][0][0]["effect"]["own_op_id"]=="op1"
    discard={"type":"discard_undo","op_id":"private","stroke_id":"a","generation":1}
    page=JournalPage(4,4,((CommittedRecord(4,TEACHER,json.dumps(discard)),),))
    assert public_page(page,STUDENT)["batches"][0][0]["effect"]=={"type":"noop"}
    page=JournalPage(4,4,((CommittedRecord(4,STUDENT,json.dumps(undo_cut())),),))
    with pytest.raises(Resnapshot):
        public_page(page,TEACHER)


def operation_effect(packet,sequence):
    return next((record["effect"] for batch in packet["batches"] for record in batch
                 if record["sequence"]==sequence),None)


def test_snapshot_packets_stream_long_chunks_without_flattening(monkeypatch):
    import ink_socket as module
    from ink_operations import InkStroke
    from test_ink_operations import apply
    state=InkReplay()
    points=[[i/4,-i/8] for i in range(6001)]
    sequence=1
    apply(state,sequence,str(TEACHER),begin(points=points[:200]))
    for offset in range(200,len(points),173):
        sequence+=1
        apply(state,sequence,str(TEACHER),append(op=f"part-{offset}",offset=offset,points=points[offset:offset+173]))
    sequence+=1
    apply(state,sequence,str(TEACHER),finish(offset=len(points)))
    sequence+=1
    apply(state,sequence,str(TEACHER),{"type":"translate","op_id":"shift","stroke_id":"a","generation":1,"dx":12.25,"dy":-3.5})
    sequence+=1
    apply(state,sequence,str(STUDENT),begin("b","b-start",[[9,8]]))
    def forbidden(*args):
        pytest.fail("snapshot wire path flattened an entire stroke")
    monkeypatch.setattr(InkStroke,"raw_points",forbidden)
    packets=list(module.snapshot_packets(state))
    assert all(len(packet.encode("utf-8"))<=module.MAX_SNAPSHOT_FRAME for packet in packets)
    frames=[json.loads(packet) for packet in packets]
    assert frames[0]=={"type":"snapshot_begin","sequence":sequence,"stroke_count":2}
    assert frames[-1]=={"type":"snapshot_end","sequence":sequence}
    assert len(frames)>3
    reconstructed={"a":[],"b":[]}
    metadata={}
    for frame in frames[1:-1]:
        assert frame["type"]=="snapshot_part" and frame["sequence"]==sequence
        assert 1<=len(frame["records"])<=1024
        for record in frame["records"]:
            key=record["id"]
            assert record["offset"]==len(reconstructed[key])
            assert 1<=len(record["points"])<=module.MAX_PACKET_POINTS
            if record["offset"]==0:
                metadata[key]=record["stroke"]
            else:
                assert "stroke" not in record
            reconstructed[key].extend(record["points"])
    assert reconstructed=={"a":points,"b":[[9,8]]}
    assert metadata["a"]["translation"]==[12.25,-3.5]
    assert metadata["a"]["generation"]==2 and metadata["a"]["finished"]
    assert metadata["b"]["author"]==str(STUDENT) and not metadata["b"]["finished"]


@pytest.mark.asyncio
async def test_checkpoint_decodes_once_off_loop_and_keeps_corruption_guard(client,monkeypatch):
    import threading
    import ink_journal as module
    target=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,target,TEACHER,[begin(),finish(offset=1)],authorize=authorize)
    assert await compact(pool,target)
    main_thread=threading.get_ident()
    decoded=[]
    original=module._decode
    def checked(value):
        result=original(value)
        if isinstance(result,dict) and "strokes" in result and "sequence" in result:
            assert threading.get_ident()!=main_thread
            decoded.append(result["sequence"])
        return result
    monkeypatch.setattr(module,"_decode",checked)
    assert (await recover(pool,target)).sequence==2
    assert decoded==[2]
    await module.audit_index(pool,target)
    assert decoded==[2,2]
    async with pool.acquire() as conn:
        await conn.execute("""UPDATE ink_vnext_streams SET checkpoint=jsonb_set(checkpoint,'{sequence}','0')
                              WHERE board_id=$1""",target)
    with pytest.raises(InkJournalError,match="inconsistent_checkpoint_watermark"):
        await recover(pool,target)
    assert decoded==[2,2,0]


@pytest.mark.asyncio
async def test_snapshot_thread_budget_survives_repeated_cancel_without_blocking_writes(client):
    import threading
    from ink_room_registry import InkRoomRegistry
    from ink_socket import next_snapshot_packet
    a,b=await fixture(client),await fixture(client)
    registry=InkRoomRegistry(app.state.pool,max_rooms=2,max_snapshots=1)
    started,release,second_started=threading.Event(),threading.Event(),threading.Event()
    loop_thread=threading.get_ident()
    def blocked():
        assert threading.get_ident()!=loop_thread
        started.set()
        assert release.wait(5)
        yield "first"
    def second():
        second_started.set()
        yield "second"
    tasks=[]
    try:
        async with registry.lease(a) as first,registry.lease(b) as other:
            assert first._snapshot_slots is other._snapshot_slots
            assert first._snapshot_slots is not first._checkpoint_slots
            one=asyncio.create_task(next_snapshot_packet(first,blocked()))
            tasks.append(one)
            assert await asyncio.to_thread(started.wait,2)
            # The encoder holds a CPU budget only, not a DB connection,
            # write lock or the event loop: a durable operation can commit.
            receipt=await asyncio.wait_for(first.submit(TEACHER,[begin()],authorize=authorize),2)
            assert receipt[0].sequence==1
            one.cancel()
            await asyncio.sleep(0)
            one.cancel()
            await asyncio.sleep(0)
            assert not one.done() and first._snapshot_slots.locked()
            two=asyncio.create_task(next_snapshot_packet(other,second()))
            tasks.append(two)
            await asyncio.sleep(0)
            assert not second_started.is_set()
            release.set()
            with pytest.raises(asyncio.CancelledError):
                await one
            assert await asyncio.wait_for(two,2)=="second"
            assert first.metrics()["timings"]["snapshot_build"]["failed"]==1
            assert first.metrics()["timings"]["snapshot_build"]["cancelled"]==1
            assert not first._snapshot_slots.locked()
    finally:
        release.set()
        await asyncio.gather(*tasks,return_exceptions=True)
        await registry.aclose()


@pytest.mark.asyncio
async def test_snapshot_worker_error_releases_budget():
    from uuid import uuid4
    from ink_room import InkRoom
    from ink_socket import next_snapshot_packet
    room=InkRoom(None,uuid4())
    def broken():
        raise InkJournalError("invalid_snapshot_fixture")
        yield # generator body fails only when advanced on the worker
    with pytest.raises(InkJournalError,match="invalid_snapshot_fixture"):
        await next_snapshot_packet(room,broken())
    assert not room._snapshot_slots.locked()
    assert room.metrics()["timings"]["snapshot_build"]["error"]==1
    assert await next_snapshot_packet(room,iter(["next"]))=="next"
    assert await next_snapshot_packet(room,iter([])) is None
    await room.aclose()


@pytest.mark.parametrize("grouped",[False,True])
def test_socket_cut_assertion_accepts_coalesced_pages(grouped):
    # Reproduce both schedules from the real socket: draw already delivered,
    # or draw and cut sharing one page. Never discard the second batch.
    draw=[{"sequence":1,"effect":{"type":"begin"}},
          {"sequence":2,"effect":{"type":"finish"}}]
    cut=[{"sequence":3,"effect":{"type":"replace_fragments","children":[]}}]
    packets=([{"batches":[draw,cut]}] if grouped else
             [{"batches":[draw]},{"batches":[cut]}])
    effects=[operation_effect(packet,3) for packet in packets]
    assert [effect for effect in effects if effect is not None]==[cut[0]["effect"]]
    assert all(operation_effect(packet,4) is None for packet in packets)


@pytest.mark.asyncio
async def test_experimental_real_websocket_commit_cut_resume_and_revocation(client):
    import socket
    import uvicorn
    import websockets
    from fastapi import FastAPI,WebSocket
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from ink_socket import SocketIdentity,PROTOCOL
    from ink_room_registry import InkRoomRegistry
    from ink_pilot_gateway import InkPilotGateway
    from test_ink_operations import cut_circle,undo_cut
    target,other=await fixture(client),await fixture(client)
    pool=app.state.pool
    teacher,_=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    registry=InkRoomRegistry(pool,max_rooms=1,max_connections=2,max_room_connections=2,
                            idle_seconds=0,room_options={"poll_seconds":0.05,"send_timeout":2})
    stall_reads=False
    factory=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink)
    async def authenticate(board,token):
        identity=await factory(board,token)
        async def read(conn,board_id,uid):
            if stall_reads:
                await asyncio.Event().wait()
            await identity.read(conn,board_id,uid)
        return SocketIdentity(identity.actor,read,identity.write,identity.seat_lease)
    gateway=InkPilotGateway(registry,boards=frozenset({target}),
                            allowed_origins=frozenset({"https://lektrus.example"}),
                            authenticate=authenticate,max_handshakes=1)
    isolated=FastAPI()
    @isolated.websocket("/ink/{board_id}")
    async def route(ws: WebSocket,board_id: UUID):
        await gateway.serve(ws,board_id)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1",0))
        listener.listen(128)
        port=listener.getsockname()[1]
        server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
        server.install_signal_handlers=lambda:None
        task=asyncio.create_task(server.serve(sockets=[listener]))
        async def recv(ws):
            return json.loads(await asyncio.wait_for(ws.recv(),5))
        async def connect_hello(ws,session,after):
            await ws.send(json.dumps({"type":"hello","protocol":PROTOCOL,"token":session["access_token"],"after":after,"board_id":str(target)}))
            ready=await recv(ws)
            assert ready["type"]=="ready" and ready["board_id"]==str(target)
        async def until(ws,kind):
            for _ in range(12):
                frame=await recv(ws)
                if frame["type"]==kind:
                    return frame
            raise AssertionError("missing "+kind)
        async def submit(ws,request,operations):
            await ws.send(json.dumps({"type":"submit","request_id":request,"operations":operations}))
            ack=await until(ws,"ack")
            assert ack["request_id"]==request
            return ack
        uri=f"ws://127.0.0.1:{port}/ink/{target}"
        try:
            for _ in range(100):
                if server.started:
                    break
                if task.done():
                    await task
                await asyncio.sleep(.05)
            assert server.started
            with pytest.raises(websockets.exceptions.InvalidStatusCode):
                async with websockets.connect(uri,origin="https://invalid.example"):
                    pass
            from uuid import uuid4
            with pytest.raises(websockets.exceptions.InvalidStatusCode):
                async with websockets.connect(f"ws://127.0.0.1:{port}/ink/{uuid4()}",origin="https://lektrus.example"):
                    pass
            # A stalled hello consumes only the bounded handshake slot.
            async with websockets.connect(uri,origin="https://lektrus.example") as stalled:
                assert gateway.stats()["handshakes"]==1
                assert gateway.stats()["rooms"]==0
                with pytest.raises(websockets.exceptions.InvalidStatusCode):
                    async with websockets.connect(uri,origin="https://lektrus.example"):
                        pass
                await stalled.send(json.dumps({"type":"hello","protocol":PROTOCOL,"token":"invalid-token","after":None}))
                with pytest.raises(websockets.exceptions.ConnectionClosed) as denied:
                    await recv(stalled)
                assert denied.value.code==4403
            async def wait_counts(connections,handshakes=0):
                for _ in range(100):
                    stats=gateway.stats()
                    if stats["connections"]==connections and stats["handshakes"]==handshakes:
                        return
                    await asyncio.sleep(.01)
                raise AssertionError(gateway.stats())
            await wait_counts(0)
            assert gateway.stats()["rooms"]==0
            # A teacher owns both documents. Matching authorization alone
            # must not let a stale route bind a different document/queue.
            async with websockets.connect(uri,origin="https://lektrus.example") as wrong:
                await wrong.send(json.dumps({"type":"hello","protocol":PROTOCOL,
                    "token":teacher["access_token"],"after":0,"board_id":str(other)}))
                with pytest.raises(websockets.exceptions.ConnectionClosed) as mismatch:
                    await recv(wrong)
                assert mismatch.value.code==4403
            await wait_counts(0)
            assert gateway.stats()["rooms"]==0
            assert (await recover(pool,target)).sequence==(await recover(pool,other)).sequence==0
            async with websockets.connect(uri,origin="https://lektrus.example") as a:
                await connect_hello(a,teacher,None)
                assert (await until(a,"snapshot_end"))["sequence"]==0
                assert (await until(a,"caught_up"))["sequence"]==0
                # The second hello begins only after the first has been admitted.
                # Exercise the same socket lifetime as the original test below.
            await wait_counts(0)
            assert await gateway.reap_idle()==1
            async with websockets.connect(uri,origin="https://lektrus.example") as a:
                await connect_hello(a,teacher,None)
                assert (await until(a,"snapshot_end"))["sequence"]==0
                assert (await until(a,"caught_up"))["sequence"]==0
                async with websockets.connect(uri,origin="https://lektrus.example") as b:
                    await connect_hello(b,student,0)
                    assert (await until(b,"caught_up"))["sequence"]==0
                    assert gateway.stats()["rooms"]==1 and gateway.stats()["connections"]==2
                    async with websockets.connect(uri,origin="https://lektrus.example") as extra:
                        await extra.send(json.dumps({"type":"hello","protocol":PROTOCOL,"token":teacher["access_token"],"after":0}))
                        with pytest.raises(websockets.exceptions.ConnectionClosed) as full:
                            await recv(extra)
                        assert full.value.code==1013
                    await wait_counts(2)
                    frames=[begin(points=[[-10,0],[10,0]]),finish()]
                    numbered_draw=f"q1_{uuid4()}_1_{uuid4()}"
                    ack=await submit(a,numbered_draw,frames)
                    assert [r["sequence"] for r in ack["receipts"]]==[1,2]
                    async def confirm(ws,request,watermark):
                        await ws.send(json.dumps({"type":"queue_confirm","request_id":request,
                                                  "receipt_through":watermark}))
                        return await until(ws,"queue_confirmed")
                    assert await confirm(a,numbered_draw,2)=={
                        "type":"queue_confirmed","request_id":numbered_draw,"confirmed":True,"receipt_through":2}
                    assert (await confirm(a,numbered_draw,3))["confirmed"] is False
                    batch=await until(b,"operations")
                    assert len(batch["batches"])==1 and batch["through"]==2
                    assert batch["batches"][0][0]["effect"]["points"]==[[-10,0],[10,0]]
                    assert "own_op_id" not in batch["batches"][0][0]["effect"]
                    assert (await confirm(b,numbered_draw,2))["confirmed"] is False
                    from ink_object_guards import set_object_guard
                    async def guard_query(ws,request,revision=None,after=None):
                        await ws.send(json.dumps({"type":"guard_page","request_id":request,
                                                  "revision":revision,"after":after}))
                        page=await until(ws,"guard_page")
                        assert page["request_id"]==request
                        return page
                    initial=await guard_query(b,"guards-initial")
                    assert initial["revision"]==0 and initial["head"]==2
                    assert initial["status"]=="page" and initial["locked_ids"]==[]
                    assert await set_object_guard(pool,target,teacher["access_token"],"a","lock_ink")
                    locked=await guard_query(b,"guards-lock",0)
                    assert locked["revision"]==1 and locked["head"]==2
                    assert locked["status"]=="page" and locked["locked_ids"]==["a"]
                    assert locked["next_after"] is None
                    assert not await set_object_guard(pool,target,teacher["access_token"],"a","lock_ink")
                    unchanged=await guard_query(b,"guards-unchanged",1)
                    assert unchanged["status"]=="unchanged" and unchanged["locked_ids"]==[]
                    assert await set_object_guard(pool,target,teacher["access_token"],"private-reservation","reserve_nonink")
                    reserved=await guard_query(b,"guards-reserve",1)
                    assert reserved["revision"]==2 and reserved["locked_ids"]==["a"]
                    assert await set_object_guard(pool,target,teacher["access_token"],"a","unlock_ink")
                    unlocked=await guard_query(b,"guards-unlock",2)
                    assert unlocked["revision"]==3 and unlocked["head"]==2
                    assert unlocked["status"]=="page" and unlocked["locked_ids"]==[]
                    ack=await submit(b,"cut",[cut_circle()])
                    assert ack["receipts"][0]["sequence"]==3
                    # Fanout may combine our earlier draw and the cut in one
                    # page. Find the acknowledged sequence across every batch;
                    # packet boundaries are not operation boundaries.
                    effect=None
                    for _ in range(12):
                        packet=await until(a,"operations")
                        effect=operation_effect(packet,3)
                        if effect is not None:
                            break
                    assert effect is not None
                    assert effect["type"]=="replace_fragments"
                    assert effect["children"][0]["points"]==[[-10,0],[-3.5,0]]
                    assert await compact(pool,target)
            await wait_counts(0)
            # The old writer reconnects behind the actually deleted prefix.
            # Its retained draw payload must ACK by original sequence even
            # though that exact source is no longer live.
            async with pool.acquire() as conn:
                assert await conn.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",target)==3
                assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target)==0
                assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==3
            after_cut=await recover(pool,target)
            async with websockets.connect(uri,origin="https://lektrus.example") as a:
                await connect_hello(a,teacher,0)
                assert (await until(a,"snapshot_begin"))["sequence"]==3
                part=await until(a,"snapshot_part")
                assert {r["id"] for r in part["records"]}=={"left","right"}
                assert (await until(a,"snapshot_end"))["sequence"]==3
                assert (await until(a,"caught_up"))["sequence"]==3
                replayed=await submit(a,numbered_draw,frames)
                assert (await confirm(a,numbered_draw,2))["confirmed"] is True
                assert replayed["receipts"]==[
                    {"op_id":op["op_id"],"sequence":seq,"duplicate":True}
                    for seq,op in enumerate(frames,1)]
                assert (await recover(pool,target)).snapshot()==after_cut.snapshot()
                # A new op_id cannot recreate the permanently reserved ID.
                await a.send(json.dumps({"type":"submit","request_id":"stale-begin",
                    "operations":[begin(op="stale-begin")]}))
                refused=await until(a,"rejected")
                assert refused["request_id"]=="stale-begin"
                assert refused["reason"]=="stroke_identity_conflict"
            await wait_counts(0)
            async with websockets.connect(uri,origin="https://lektrus.example") as b:
                await connect_hello(b,student,2)
                start=await until(b,"snapshot_begin")
                assert start["sequence"]==3 and start["stroke_count"]==2
                parts=await until(b,"snapshot_part")
                assert {r["id"] for r in parts["records"]}=={"left","right"}
                assert (await until(b,"snapshot_end"))["sequence"]==3
                assert (await until(b,"caught_up"))["sequence"]==3
                replayed=await submit(b,"cut",[cut_circle()])
                assert replayed["receipts"]==[{"op_id":cut_circle()["op_id"],"sequence":3,"duplicate":True}]
                assert (await recover(pool,target)).snapshot()==after_cut.snapshot()
                async with pool.acquire() as conn:
                    assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target)==0
                    assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==3
                from ink_journal import audit_index
                await audit_index(pool,target)
                print("C3 socket reconnect: compacted draw and cut exact receipts, no new rows, no source resurrection PASS")
                # An explicit metadata refresh works after compaction and reconnect.
                resumed_guards=await guard_query(b,"guards-resume")
                assert resumed_guards["revision"]==3 and resumed_guards["head"]==3
                assert resumed_guards["locked_ids"]==[]
                # Both ACK and incremental effect can arrive in either order.
                # Neither a full snapshot nor the private archive is needed.
                await b.send(json.dumps({"type":"submit","request_id":"undo","operations":[undo_cut()]}))
                ack=None
                effect=None
                for _ in range(8):
                    frame=await recv(b)
                    assert frame["type"]!="snapshot_begin"
                    if frame["type"]=="ack":
                        ack=frame
                    elif frame["type"]=="operations":
                        effect=frame["batches"][0][0]["effect"]
                    if ack is not None and effect is not None:
                        break
                assert ack is not None and ack["receipts"][0]["sequence"]==4
                assert effect is not None and effect["type"]=="restore_stroke"
                assert effect["removed"]==["left","right"]
                assert effect["stroke"]["points"]==[[-10,0],[10,0]]
                assert effect["stroke"]["generation"]==2
                # Reconnect with a deliberately old cursor to verify restored live data.
            await compact(pool,target)
            async with websockets.connect(uri,origin="https://lektrus.example") as b:
                await connect_hello(b,student,3)
                assert (await until(b,"snapshot_begin"))["sequence"]==4
                part=await until(b,"snapshot_part")
                assert {r["id"] for r in part["records"]}=={"a"}
                assert (await until(b,"snapshot_end"))["sequence"]==4
                assert (await until(b,"caught_up"))["sequence"]==4
                async with pool.acquire() as conn:
                    await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",target,STUDENT)
                with pytest.raises(websockets.exceptions.ConnectionClosed) as closed:
                    await asyncio.wait_for(b.recv(),5)
                assert closed.value.code==4403
            await wait_counts(0)
            # A viewer can catch up but must never commit even an otherwise
            # valid stroke. A reconnect uses fresh effective membership.
            async with pool.acquire() as conn:
                await conn.execute("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'viewer','observer')",target,STUDENT)
            async with websockets.connect(uri,origin="https://lektrus.example") as viewer:
                await connect_hello(viewer,student,4)
                assert (await until(viewer,"caught_up"))["sequence"]==4
                await viewer.send(json.dumps({"type":"submit","request_id":"viewer-write","operations":[begin("viewer","viewer-b")]}))
                denied=await until(viewer,"rejected")
                assert denied["request_id"]=="viewer-write" and denied["reason"]=="forbidden"
                with pytest.raises(websockets.exceptions.ConnectionClosed):
                    while True:
                        await recv(viewer)
            assert (await recover(pool,target)).sequence==4
            await wait_counts(0)
            # A real pipelined socket: independent valid suffix must not
            # commit after the first invalid packet, even if already queued.
            async with websockets.connect(uri,origin="https://lektrus.example") as a:
                await connect_hello(a,teacher,4)
                assert (await until(a,"caught_up"))["sequence"]==4
                batches=[
                    ("p1",[begin("pipe","pipe_begin",[[0,0]])]),
                    ("p2",[append("pipe","pipe_append",1,[[1,1]])]),
                    ("bad",[append("pipe","pipe_bad",99,[[2,2]])]),
                    ("suffix",[begin("suffix","suffix_begin",[[3,3]])]),
                ]
                for req,ops in batches:
                    await a.send(json.dumps({"type":"submit","request_id":req,"operations":ops}))
                assert (await until(a,"ack"))["request_id"]=="p1"
                assert (await until(a,"ack"))["request_id"]=="p2"
                assert (await until(a,"rejected"))["request_id"]=="bad"
                with pytest.raises(websockets.exceptions.ConnectionClosed):
                    while True:
                        await recv(a)
                state=await recover(pool,target)
                assert state.sequence==6
                assert state.get("pipe").all_points()==[(0,0),(1,1)]
                assert state.get("suffix") is None
            await wait_counts(0)
            async with websockets.connect(uri,origin="https://lektrus.example") as a:
                await connect_hello(a,teacher,6)
                assert (await until(a,"caught_up"))["sequence"]==6
                # Fresh read/send authorization stalls after admission. The
                # actual wire must close retryably, never keep stale access.
                stall_reads=True
                try:
                    await a.send(json.dumps({"type":"ping"}))
                    with pytest.raises(websockets.exceptions.ConnectionClosed) as timed_out:
                        while True:
                            await recv(a)
                    assert timed_out.value.code==1013
                finally:
                    stall_reads=False
            await wait_counts(0)
            diagnostics=registry._entries[target].room.metrics()
            assert "initial" in diagnostics["contexts"] and "resume" in diagnostics["contexts"]
            assert "resnapshot" in diagnostics["contexts"] and "live" in diagnostics["contexts"]
            assert diagnostics["resnapshot_reasons"]["page_requires_snapshot"]>=1
            assert any('/deadline/' in key and
                       ('/read_authorize/' in key or '/send_authorize/' in key)
                       for key in diagnostics['attempts'])
            async with websockets.connect(uri,origin="https://lektrus.example") as stalled:
                assert gateway.stats()["handshakes"]==1
                await gateway.aclose()
                assert gateway.stats()=={"rooms":0,"connections":0,"active_rooms":0,"handshakes":0,"socket_tasks":0}
        finally:
            server.should_exit=True
            try:
                await asyncio.wait_for(task,10)
            finally:
                await gateway.aclose()


@pytest.mark.asyncio
async def test_shared_room_page_cache_keeps_authorization_per_actor(client,monkeypatch):
    import ink_room as module
    target=await fixture(client)
    pool=app.state.pool
    room=module.InkRoom(pool,target,poll_seconds=0.2)
    reads=0
    auth=[]
    original=module.read_page
    async def counted(*args,**kwargs):
        nonlocal reads
        reads+=1
        return await original(*args,**kwargs)
    monkeypatch.setattr(module,"read_page",counted)
    async def checked(conn,board,actor):
        auth.append(actor)
        await authorize_read(conn,board,actor)
    try:
        await room.submit(TEACHER,[begin()],authorize=authorize)
        # 30 subscribers at the same cursor share one payload query.
        pages=await asyncio.gather(*[
            room._shared_page(TEACHER if i%2==0 else STUDENT,0,checked)
            for i in range(30)])
        assert reads==1 and len(auth)==30
        assert all(page is pages[0] for page in pages)
        assert pages[0].next_sequence==1
        async with pool.acquire() as conn:
            await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",target,STUDENT)
        from fastapi import HTTPException
        with pytest.raises(HTTPException):
            await room._shared_page(STUDENT,0,checked)
        assert reads==1 # cached payload cannot bypass revoked membership
        await room.submit(TEACHER,[append()],authorize=authorize)
        assert (await room._shared_page(TEACHER,0,checked)).next_sequence==2
        assert reads==2
        # An external writer lacks local wakeup; the next poll must see
        # its fresh watermark even before the cached page's TTL expires.
        await append_batch(pool,target,TEACHER,[finish()],authorize=authorize)
        assert (await room._shared_page(TEACHER,0,checked)).next_sequence==3
        assert reads==3
        # External compaction leaves the local cache populated. An old
        # cursor must get snapshot_required, not the pre-compaction page.
        # Pin the expiry to infinity to make the regression deterministic.
        _,cached=room._pages[0]
        room._pages[0]=(float("inf"),cached)
        assert await compact(pool,target)
        stale=await room._shared_page(TEACHER,0,checked)
        assert stale.snapshot_required and stale.head==3
        assert reads==3
        current=await room._shared_page(TEACHER,3,checked)
        assert not current.snapshot_required and current.next_sequence==3
        assert reads==3 # fresh authorized watermark is sufficient when caught up
    finally:
        await room.aclose()


@pytest.mark.asyncio
async def test_caught_up_room_reads_skip_payload_queries_and_recheck_revocation(client,monkeypatch):
    import ink_room as module
    target=await fixture(client)
    pool=app.state.pool
    room=module.InkRoom(pool,target)
    reads=0
    checks=[]
    original=module.read_page
    async def counted(*args,**kwargs):
        nonlocal reads
        reads+=1
        return await original(*args,**kwargs)
    async def checked(conn,board,actor):
        checks.append(actor)
        await authorize_read(conn,board,actor)
    monkeypatch.setattr(module,"read_page",counted)
    try:
        pages=await asyncio.gather(*[room._shared_page(STUDENT,0,checked) for _ in range(30)])
        assert len(checks)==30 and reads==0
        assert all(p.head==0 and p.next_sequence==0 and not p.batches for p in pages)
        async with pool.acquire() as conn:
            await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",target,STUDENT)
        from fastapi import HTTPException
        with pytest.raises(HTTPException):
            await room._shared_page(STUDENT,0,checked)
        assert len(checks)==31 and reads==0
        # A writer in another process has no local invalidation/wakeup.
        await append_batch(pool,target,TEACHER,[begin()],authorize=authorize)
        changed=await room._shared_page(TEACHER,0,checked)
        assert changed.next_sequence==1 and changed.batches and reads==1
        current=await room._shared_page(TEACHER,1,checked)
        assert current.head==1 and not current.batches and reads==1
        assert await compact(pool,target)
        stale=await room._shared_page(TEACHER,0,checked)
        assert stale.snapshot_required and reads==1
        metrics=room.metrics()
        assert metrics["idle_pages"]==31 and metrics["page_fetches"]==1
        assert metrics["timings"]["read_pool"]["count"]==34
        assert metrics["timings"]["read_held"]["failed"]==1
        # Callers cannot mutate retained counters/timing state.
        metrics["timings"]["read_pool"]["count"]=-1
        assert room.metrics()["timings"]["read_pool"]["count"]==34
    finally:
        await room.aclose()


@pytest.mark.asyncio
async def test_room_read_deadline_releases_pool_wait_and_stalled_authorization(client):
    import os
    from ink_room import InkRoom
    target=await fixture(client)
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=1) as pool:
        room=InkRoom(pool,target,send_timeout=.05)
        delivered=[]
        async def send(page):
            delivered.append(page)
        try:
            # With the sole connection occupied, delivery must stop retryably
            # instead of waiting forever or forwarding cached private data.
            async with pool.acquire():
                with pytest.raises(asyncio.TimeoutError):
                    await room.deliver(TEACHER,0,authorize=authorize_read,send=send)
            assert delivered==[] and not room._wakeups
            assert room.metrics()["timings"]["read_pool"]["failed"]==1
            assert room.metrics()["timings"]["read_pool"]["cancelled"]==1
            assert room.metrics()["attempts"]["live/read/read_pool/deadline/none"]["count"]==1
            entered=asyncio.Event()
            async def stalled(conn,board,actor):
                entered.set()
                await asyncio.Event().wait()
            with pytest.raises(asyncio.TimeoutError):
                await room.deliver(TEACHER,0,authorize=stalled,send=send)
            assert entered.is_set() and delivered==[] and not room._wakeups
            assert room.metrics()["timings"]["read_held"]["failed"]==1
            assert room.metrics()["attempts"]["live/read/read_authorize/deadline/none"]["count"]==1
            # Both cancellation paths return the one connection for new work.
            async with pool.acquire(timeout=1) as conn:
                assert await conn.fetchval("SELECT 1")==1
            assert (await room._shared_page(TEACHER,0,authorize_read)).head==0
        finally:
            await room.aclose()


@pytest.mark.asyncio
async def test_room_checkpoint_runs_off_writer_path_and_preserves_receipts(client,monkeypatch):
    import ink_room as module
    target=await fixture(client)
    pool=app.state.pool
    room=module.InkRoom(pool,target,checkpoint_threshold=2)
    entered=asyncio.Event()
    release=asyncio.Event()
    original=module.compact
    async def delayed(*args,**kwargs):
        entered.set()
        await release.wait()
        return await original(*args,**kwargs)
    monkeypatch.setattr(module,"compact",delayed)
    try:
        first=[begin(),append()]
        receipts=await room.submit(TEACHER,first,authorize=authorize)
        assert [r.sequence for r in receipts]==[1,2]
        await asyncio.wait_for(entered.wait(),2)
        task=room._maintenance
        assert task is not None and not task.done()
        # Deliberately stall compaction while the next durable write commits.
        assert (await asyncio.wait_for(room.submit(TEACHER,[finish()],authorize=authorize),2))[0].sequence==3
        release.set()
        await asyncio.wait_for(task,5)
        async with pool.acquire() as conn:
            assert await conn.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",target)==3
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==3
        assert all(r.duplicate for r in await room.submit(TEACHER,first,authorize=authorize))
        assert (await recover(pool,target)).get("a").finished
        assert (await room._shared_page(TEACHER,0,authorize_read)).snapshot_required
    finally:
        release.set()
        await room.aclose()


@pytest.mark.asyncio
async def test_room_registry_limits_leases_and_idle_eviction():
    from uuid import uuid4
    from ink_room_registry import InkRoomRegistry
    a,b,c=uuid4(),uuid4(),uuid4()
    registry=InkRoomRegistry(None,max_rooms=2,max_connections=3,
                             max_room_connections=2,idle_seconds=0)
    async with registry.lease(a) as first:
        async with registry.lease(a) as same:
            assert same is first
            with pytest.raises(InkJournalError,match="registry_board_connection_capacity"):
                async with registry.lease(a):
                    pytest.fail("over-capacity lease")
            async with registry.lease(b):
                assert registry.stats()=={"rooms":2,"connections":3,"active_rooms":2}
                with pytest.raises(InkJournalError,match="registry_connection_capacity"):
                    async with registry.lease(c):
                        pytest.fail("over-capacity lease")
            # Room b is idle; room a cannot be evicted while leased.
            async with registry.lease(c):
                assert registry.stats()=={"rooms":2,"connections":3,"active_rooms":2}
            with pytest.raises(InkJournalError,match="registry_has_active_leases"):
                await registry.aclose()
        assert registry.stats()["connections"]==1
        assert await registry.reap_idle()==1
        assert registry.stats()["rooms"]==1
    assert await registry.reap_idle()==1
    assert first.quiescent
    with pytest.raises(InkJournalError,match="room_closed"):
        await first.submit(TEACHER,[begin()],authorize=authorize)
    await registry.aclose()
    with pytest.raises(InkJournalError,match="registry_closed"):
        async with registry.lease(a):
            pytest.fail("closed registry admitted a lease")


@pytest.mark.asyncio
async def test_registry_checkpoint_budget_does_not_block_other_room_writes(client,monkeypatch):
    import ink_room as module
    from ink_room_registry import InkRoomRegistry
    a,b=await fixture(client),await fixture(client)
    pool=app.state.pool
    registry=InkRoomRegistry(pool,max_rooms=2,max_checkpoints=1,
                             room_options={"checkpoint_threshold":2})
    started=asyncio.Event()
    release=asyncio.Event()
    order=[]
    original=module.compact
    async def delayed(pool,board_id):
        order.append(board_id)
        if board_id==a:
            started.set()
            await release.wait()
        return await original(pool,board_id)
    monkeypatch.setattr(module,"compact",delayed)
    try:
        async with registry.lease(a) as first,registry.lease(b) as second:
            await first.submit(TEACHER,[begin(),append()],authorize=authorize)
            await asyncio.wait_for(started.wait(),2)
            await second.submit(TEACHER,[begin(),append()],authorize=authorize)
            assert (await asyncio.wait_for(second.submit(TEACHER,[finish()],authorize=authorize),2))[0].sequence==3
            assert order==[a]
            tasks=[first._maintenance,second._maintenance]
            assert all(task is not None for task in tasks)
            release.set()
            await asyncio.wait_for(asyncio.gather(*tasks),5)
            assert order==[a,b]
            for board in (a,b):
                state=await recover(pool,board)
                assert state.sequence==(2 if board==a else 3)
                async with pool.acquire() as conn:
                    assert await conn.fetchval(
                        "SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",board)==state.sequence
    finally:
        release.set()
        await registry.aclose()


@pytest.mark.asyncio
async def test_incremental_restore_and_absolute_transform_effects(client):
    from ink_journal import read_page
    from ink_socket import public_page,Resnapshot
    target=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,target,TEACHER,[begin(points=[[0,0],[10,0]]),finish()],authorize=authorize)
    move={"type":"translate","op_id":"move","stroke_id":"a","generation":1,"dx":1.25,"dy":2.5}
    rotate={"type":"rotate","op_id":"rotate","stroke_id":"a","generation":2,"x":1,"y":2,"millidegrees":12345}
    await append_batch(pool,target,TEACHER,[move,rotate],authorize=authorize)
    packet=public_page(await read_page(pool,target,STUDENT,2,authorize=authorize_read),STUDENT)
    effect=packet["batches"][0][-1]["effect"]
    state=await recover(pool,target)
    stroke=state.get("a")
    assert effect["type"]=="transform_stroke"
    assert tuple(effect["translation"])==stroke.translation and effect["rotation"]==stroke.rotation
    assert "own_op_id" not in effect
    await append_batch(pool,target,STUDENT,[{"type":"erase","op_id":"erase_a","stroke_id":"a","generation":3}],authorize=authorize)
    await append_batch(pool,target,STUDENT,[{"type":"restore","op_id":"restore_a","stroke_id":"a","generation":4,"erased_generation":3}],authorize=authorize)
    restored=public_page(await read_page(pool,target,TEACHER,5,authorize=authorize_read),TEACHER)["batches"][0][0]["effect"]
    assert restored["type"]=="restore_stroke" and restored["removed"]==[]
    assert restored["stroke"]["points"]==[[0,0],[10,0]]
    assert restored["stroke"]["generation"]==4 and restored["stroke"]["finished"]
    assert tuple(restored["stroke"]["translation"])==stroke.translation
    assert restored["stroke"]["rotation"]==stroke.rotation
    assert "own_op_id" not in restored and "erased_by" not in restored["stroke"]
    # Oversized restores must stay bounded rather than send private history
    # or unbounded frames. 401 points forces the snapshot fallback.
    await append_batch(pool,target,TEACHER,[
        begin("large","l1",[[i,0] for i in range(200)]),
        append("large","l2",200,[[i,0] for i in range(200,400)]),
        append("large","l3",400,[[400,0]]),
        finish("large","l4",401)],authorize=authorize)
    await append_batch(pool,target,TEACHER,[erase("large","l5")],authorize=authorize)
    await append_batch(pool,target,TEACHER,[{"type":"restore","op_id":"l6","stroke_id":"large","generation":2,"erased_generation":1}],authorize=authorize)
    with pytest.raises(Resnapshot):
        public_page(await read_page(pool,target,TEACHER,11,authorize=authorize_read),TEACHER)
    assert (await recover(pool,target)).get("large").count==401


@pytest.mark.asyncio
async def test_nested_cut_tree_atomic_undo_after_checkpoint(client):
    from ink_journal import audit_index,read_page
    from ink_socket import public_page
    from test_ink_operations import cut_circle,undo_cut_tree,undo_cut,restore
    target=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,target,TEACHER,[begin(points=[[-20,0],[20,0]]),finish(),
        begin("unrelated","u1",[[100,100]]),finish("unrelated","u2",1)],authorize=authorize)
    await append_batch(pool,target,STUDENT,[cut_circle()],authorize=authorize)
    await append_batch(pool,target,STUDENT,[cut_circle("right","nested",children=["r1","r2"],x=10)],authorize=authorize)
    await append_batch(pool,target,STUDENT,[cut_circle("r2","nested2",children=[],x=17,radius=10)],authorize=authorize)
    await compact(pool,target)
    await audit_index(pool,target)
    before=(await recover(pool,target)).snapshot()
    command=undo_cut_tree(descendants=["right","r2"])
    for actor,frame in [(STUDENT,undo_cut()),(STUDENT,undo_cut_tree()),(TEACHER,command)]:
        with pytest.raises(InvalidInkOperation):
            await append_batch(pool,target,actor,[frame],authorize=authorize)
        assert (await recover(pool,target)).snapshot()==before
    checked=[]
    async def deny_leaf(conn,board,actor,op,current,duplicate):
        await authorize(conn,board,actor,op,current,duplicate)
        checked.append((op.kind,op.stroke_id))
        if op.stroke_id=="r1":
            raise PermissionError("locked_leaf")
    with pytest.raises(PermissionError,match="locked_leaf"):
        await append_batch(pool,target,STUDENT,[command],authorize=deny_leaf)
    assert ("discard_undo","right") in checked
    assert (await recover(pool,target)).snapshot()==before
    await audit_index(pool,target)
    receipts=await append_batch(pool,target,STUDENT,[command],authorize=authorize)
    assert receipts[0].sequence==8 and not receipts[0].duplicate
    assert (await append_batch(pool,target,STUDENT,[command],authorize=authorize))[0].duplicate
    after=await recover(pool,target)
    assert after.get("a").generation==2 and after.get("a").all_points()==[(-20,0),(20,0)]
    assert after.get("unrelated").all_points()==[(100,100)]
    assert after.archived_points==0 and after.point_count==3
    assert set(after._tombstones)=={"left","right","r1","r2"}
    effect=public_page(await read_page(pool,target,TEACHER,7,authorize=authorize_read),TEACHER)["batches"][0][0]["effect"]
    assert effect["type"]=="restore_stroke" and effect["removed"]==["left","r1"]
    assert effect["stroke"]["generation"]==2
    assert "own_op_id" not in effect and "descendants" not in effect
    with pytest.raises(InvalidInkOperation):
        await append_batch(pool,target,STUDENT,[restore("right","late")],authorize=authorize)
    await audit_index(pool,target)
    await compact(pool,target)
    await audit_index(pool,target)
    assert (await recover(pool,target)).snapshot()==after.snapshot()


@pytest.mark.asyncio
@pytest.mark.parametrize('reason',['peer_disconnect','owner_cancelled'])
async def test_pool_diagnostics_external_cancel_is_not_deadline(client,reason):
    import os
    from ink_room import InkRoom
    target=await fixture(client)
    async with asyncpg.create_pool(os.environ['DATABASE_URL'],min_size=1,max_size=1) as pool:
        room=InkRoom(pool,target,send_timeout=1)
        entered=asyncio.Event()
        async def work():
            async with room._connection('send'):
                with room._diagnostics.phase('send_authorize'):
                    entered.set()
                    await asyncio.Event().wait()
        with room._diagnostics.context('resume') as state:
            task=asyncio.create_task(room._bounded('send',work))
            await entered.wait()
            state.shutdown.reason=reason
            task.cancel()
            with pytest.raises(asyncio.CancelledError):await task
        metrics=room.metrics()
        key=f'resume/send/send_authorize/cancelled/{reason}'
        assert metrics['attempts'][key]['count']==1
        assert not any('/deadline/' in key for key in metrics['attempts'])
        assert metrics['contexts']['resume']['send_held']['cancelled']==1
        assert metrics['contexts']['resume']['send_release']['ok']==1
        async with pool.acquire(timeout=1) as conn:
            assert await conn.fetchval('SELECT 1')==1
        await room.aclose()


@pytest.mark.asyncio
async def test_pool_diagnostics_separate_release_deadline_and_preserve_exit_contract():
    from ink_room import InkRoom
    entered=[]
    class Lease:
        async def __aenter__(self):return self
        async def __aexit__(self,*exc):
            entered.append(exc)
            if exc[0] is None:
                try:await asyncio.Event().wait()
                finally:entered.append('released')
            return False
    class Pool:
        def acquire(self):return Lease()
    room=InkRoom(Pool(),uuid4(),send_timeout=.02)
    async def work():
        async with room._connection('send'):pass
    with pytest.raises(TimeoutError):await room._bounded('send',work)
    metrics=room.metrics()
    assert metrics['timings']['send_pool']['ok']==1
    assert metrics['timings']['send_held']['ok']==1
    assert metrics['timings']['send_release']['cancelled']==1
    assert metrics['attempts']['live/send/send_release/deadline/none']['count']==1
    assert entered==[(None,None,None),'released']
    error=PermissionError('private token must not enter telemetry')
    with pytest.raises(PermissionError) as caught:
        async with room._connection('read'):raise error
    assert caught.value is error and entered[-1][1] is error
    assert room.metrics()['timings']['read_held']['error']==1
    assert room.metrics()['timings']['read_release']['ok']==1
    assert 'private token' not in json.dumps(room.metrics())


@pytest.mark.asyncio
async def test_budget_diagnostics_distinguish_nested_and_dependency_timeout_and_resnapshot():
    from ink_room import InkRoom
    from ink_socket import Resnapshot
    room=InkRoom(None,uuid4())
    async def nested():
        async with room._diagnostics.budget('send',.01):
            with room._diagnostics.phase('socket_send'):
                await asyncio.Event().wait()
    with pytest.raises(TimeoutError):
        async with room._diagnostics.budget('delivery_send',1):await nested()
    attempts=room.metrics()['attempts']
    assert attempts['live/send/socket_send/deadline/none']['count']==1
    assert attempts['live/delivery_send/socket_send/timeout/none']['count']==1
    with pytest.raises(TimeoutError):
        async with room._diagnostics.budget('read',1):
            with room._diagnostics.phase('read_authorize'):raise TimeoutError('private dependency')
    assert room.metrics()['attempts']['live/read/read_authorize/timeout/none']['count']==1
    with pytest.raises(Resnapshot):
        async with room._diagnostics.budget('delivery_send',1):raise Resnapshot()
    assert room.metrics()['attempts']['live/delivery_send/other/resnapshot/none']['count']==1


@pytest.mark.asyncio
async def test_diagnostics_bound_labels_events_and_return_detached_snapshots():
    from ink_diagnostics import InkDiagnostics,CONTEXTS,SCOPES,PHASES
    diag=InkDiagnostics()
    phases=sorted(PHASES)[:9]
    for context in CONTEXTS:
        with diag.context(context):
            diag.observe('read_pool',.001)
            for scope in SCOPES:
                for phase in phases:
                    with pytest.raises(RuntimeError):
                        async with diag.budget(scope,1):
                            with diag.phase(phase):raise RuntimeError('private-board-id-and-token')
    metrics=diag.metrics()
    assert len(metrics['attempts'])==128 and len(metrics['events'])==32
    assert metrics['attempt_overflow']==len(CONTEXTS)*len(SCOPES)*len(phases)-128
    assert 'private-board-id-and-token' not in json.dumps(metrics)
    metrics['events'][0]['scope']='mutated'
    metrics['contexts']['live']['read_pool']['count']=-1
    next(iter(metrics['attempts'].values()))['count']=-1
    fresh=diag.metrics()
    assert fresh['events'][0]['scope']!='mutated'
    assert fresh['contexts']['live']['read_pool']['count']==1
    assert all(v['count']>=1 for v in fresh['attempts'].values())
    with pytest.raises(ValueError):
        with diag.context('private-user-id'):pass
    with pytest.raises(ValueError):
        with diag.phase('private-operation-id'):pass
    with pytest.raises(ValueError):
        async with diag.budget('private-token',1):pass


@pytest.mark.asyncio
async def test_nested_budget_cancel_records_enclosing_deadline_not_owner_shutdown():
    from ink_diagnostics import InkDiagnostics
    diag=InkDiagnostics()
    with pytest.raises(TimeoutError):
        async with diag.budget('delivery_send',.01):
            async with diag.budget('send',1):
                with diag.phase('socket_send'):
                    await asyncio.Event().wait()
    attempts=diag.metrics()['attempts']
    assert attempts['live/send/socket_send/cancelled/enclosing_deadline']['count']==1
    assert attempts['live/delivery_send/socket_send/deadline/none']['count']==1
    assert not any('/owner_cancelled' in key for key in attempts)


@pytest.mark.asyncio
async def test_real_pool_release_deadline_keeps_reset_connection_reserved(client):
    import os
    from ink_room import InkRoom
    target=await fixture(client)
    resetting,release=asyncio.Event(),asyncio.Event()
    async def reset(conn):
        resetting.set()
        await release.wait()
        await conn.reset()
    async with asyncpg.create_pool(os.environ['DATABASE_URL'],min_size=1,max_size=1,reset=reset) as pool:
        room=InkRoom(pool,target,send_timeout=.03)
        async def work():
            async with room._connection('send') as conn:
                assert await conn.fetchval('SELECT 1')==1
        try:
            with pytest.raises(TimeoutError):await room._bounded('send',work)
            assert resetting.is_set()
            metrics=room.metrics()
            assert metrics['timings']['send_held']['ok']==1
            assert metrics['timings']['send_release']['cancelled']==1
            assert metrics['attempts']['live/send/send_release/deadline/none']['count']==1
            # asyncpg shields its reset worker. Caller cancellation must not
            # advertise/reuse that still-resetting connection as available.
            with pytest.raises(TimeoutError):
                async with pool.acquire(timeout=.02):pass
        finally:
            release.set()
        async with pool.acquire(timeout=1) as conn:
            assert await conn.fetchval('SELECT 2')==2
        await room.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("participant_count",[6,30])
async def test_browser_classroom_fixture_respects_billing(client,participant_count):
    board=await fixture(client)
    pool=app.state.pool
    extra=await seed_browser_students(pool,board,TEACHER,STUDENT,participant_count)
    assert len(extra)==participant_count-2
    assert len({uid for uid,_ in extra})==len(extra)
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT billing_unlimited($1)",TEACHER)==(participant_count>6)
        assert not await conn.fetchval("SELECT is_admin FROM account_users WHERE id=$1",TEACHER)
        assert await conn.fetchval("SELECT count(*) FROM billing_students($1)",TEACHER)==participant_count-1
        assert await conn.fetchval("""SELECT count(*) FROM board_members
            WHERE board_id=$1 AND role='editor'""",board)==participant_count-1
        if participant_count==6:
            # The sixth unique student remains forbidden on the real Free
            # plan; this is the same database trigger that blocked the load test.
            with pytest.raises(asyncpg.PostgresError,match="LEKTRUS_PLAN:students") as denied:
                await conn.execute("""INSERT INTO board_members(board_id,user_id,role,participant_role)
                    VALUES($1,$2,'editor','student')""",board,OUTSIDER)
            assert denied.value.sqlstate=="PT409"
            assert await conn.fetchval("SELECT count(*) FROM billing_students($1)",TEACHER)==5
    # Use actual API login for each seeded identity, just as the browser does.
    tokens=[]
    for _,email in extra:
        auth,_=await sign_in(client,email)
        tokens.append(auth["access_token"])
    assert len(set(tokens))==len(extra)


@pytest.mark.asyncio
async def test_extended_cut_history_atomic_undo_redo_and_read_boundary(client,monkeypatch):
    from ink_journal import read_page
    from ink_public_wire import public_page
    from test_ink_operations import undo_cut
    target=await fixture(client)
    pool=app.state.pool
    keys=[f"dense-{i}" for i in range(100)]
    for start in range(0,len(keys),16):
        frames=[]
        for i,key in enumerate(keys[start:start+16],start):
            frames.extend([begin(key,key+"-b",[[i*10,0]]),finish(key,key+"-f",1)])
        await append_batch(pool,target,TEACHER,frames,authorize=authorize)
    cuts=[{"type":"cut_sweep","op_id":key+"-cut","stroke_id":key,"generation":1,
           "offset":1,"x":i*10,"y":0,"end_x":i*10,"end_y":0,"radius":2,"children":[]}
          for i,key in enumerate(keys)]
    for start in range(0,len(cuts),32):
        await append_batch(pool,target,STUDENT,cuts[start:start+32],authorize=authorize)
    before=await recover(pool,target)
    assert len(before._strokes)==0
    undos=[undo_cut(key,key+"-undo") for key in keys]
    # One invalid suffix must roll back every valid prefix operation.
    invalid=[*undos[:-1],{**undos[-1],"stroke_id":"missing"}]
    with pytest.raises(InvalidInkOperation):
        await append_batch(pool,target,STUDENT,invalid,authorize=authorize)
    assert (await recover(pool,target)).snapshot()==before.snapshot()
    with pytest.raises(InvalidInkOperation):
        await append_batch(pool,target,TEACHER,undos,authorize=authorize)
    receipts=await append_batch(pool,target,STUDENT,undos,authorize=authorize)
    assert len(receipts)==100 and all(not r.duplicate for r in receipts)
    page=await read_page(pool,target,TEACHER,before.sequence,authorize=authorize_read,max_records=1)
    assert len(page.batches)==1 and len(page.batches[0])==100
    assert page.next_sequence==before.sequence+100
    assert (await read_page(pool,target,TEACHER,before.sequence+1,authorize=authorize_read)).snapshot_required
    assert len(public_page(page,TEACHER)["batches"][0])==100
    # Force the aggregate page-size guard while keeping the committed
    # transaction intact. It must request a snapshot, never a partial page.
    import ink_journal as journal
    with monkeypatch.context() as scoped:
        scoped.setattr(journal,"MAX_PAGE_BYTES",1024)
        fallback=await read_page(pool,target,TEACHER,before.sequence,authorize=authorize_read,max_records=1)
        assert fallback.snapshot_required and not fallback.batches
        assert fallback.next_sequence==before.sequence and fallback.head==page.head
    assert len((await read_page(pool,target,TEACHER,before.sequence,authorize=authorize_read)).batches[0])==100
    duplicate=await append_batch(pool,target,STUDENT,undos,authorize=authorize)
    assert [r.sequence for r in duplicate]==[r.sequence for r in receipts]
    assert all(r.duplicate for r in duplicate)
    restored=await recover(pool,target)
    assert set(restored._strokes)==set(keys)
    assert all(restored.get(key).generation==2 for key in keys)
    redo=[{**cut,"op_id":cut["op_id"]+"-redo","generation":2} for cut in cuts]
    await append_batch(pool,target,STUDENT,redo,authorize=authorize)
    result=await recover(pool,target)
    assert not result._strokes and result.sequence==restored.sequence+100
    await compact(pool,target)
    from ink_journal import audit_index
    await audit_index(pool,target)
    assert (await recover(pool,target)).snapshot()==result.snapshot()


@pytest.mark.asyncio
@pytest.mark.parametrize("race",["covered","newer","unknown"])
async def test_room_commit_wakeup_coalesces_only_delivered_prefix(client,monkeypatch,race):
    from ink_room import InkRoom
    target=await fixture(client)
    pool=app.state.pool
    room=InkRoom(pool,target,poll_seconds=10,send_timeout=5)
    entered,release,second_read,caught,second_delivery=(asyncio.Event() for _ in range(5))
    reads=0
    delivered=[]
    original=room._shared_page

    async def gated(actor,after,policy):
        nonlocal reads
        reads+=1
        if reads==1:
            if race=="covered":
                entered.set()
                await release.wait()
                return await original(actor,after,policy)
            page=await original(actor,after,policy)
            entered.set()
            await release.wait()
            return page
        second_read.set()
        return await original(actor,after,policy)

    async def send(page):
        delivered.append(page.next_sequence)
        if len(delivered)==2:
            second_delivery.set()

    async def caught_up(sequence):
        caught.set()

    monkeypatch.setattr(room,"_shared_page",gated)
    await room.submit(TEACHER,[begin()],authorize=authorize)
    task=asyncio.create_task(room.deliver(STUDENT,0,authorize=authorize_read,send=send,caught_up=caught_up))
    try:
        await asyncio.wait_for(entered.wait(),3)
        if race=="unknown":
            room._invalidate()
        else:
            await room.submit(TEACHER,[append()],authorize=authorize)
        release.set()
        await asyncio.wait_for(caught.wait(),3)
        if race=="covered":
            # caught_up runs in a bounded child task; wait for its parent
            # to consume the event, not merely for the child to signal.
            async def consumed():
                while not room.metrics()["covered_wakeups"]:
                    await asyncio.sleep(.001)
            await asyncio.wait_for(consumed(),3)
            assert delivered==[2]
            assert reads==1
            assert room.metrics()["covered_wakeups"]==1
            # A genuinely newer commit still wakes the sleeping reader.
            await room.submit(TEACHER,[finish()],authorize=authorize)
            await asyncio.wait_for(second_delivery.wait(),3)
            assert delivered==[2,3]
        else:
            await asyncio.wait_for(second_read.wait(),3)
            assert room.metrics()["covered_wakeups"]==0
            if race=="newer":
                await asyncio.wait_for(second_delivery.wait(),3)
                assert delivered==[1,2]
    finally:
        release.set()
        task.cancel()
        await asyncio.gather(task,return_exceptions=True)
        await room.aclose()
    assert not room._wakeups


@pytest.mark.asyncio
async def test_registry_delivery_admission_keeps_capacity_for_send_and_write(client):
    import os
    from ink_room_registry import InkRoomRegistry
    a,b=await fixture(client),await fixture(client)
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=5,max_size=5) as pool:
        registry=InkRoomRegistry(pool,max_rooms=2)
        release,entered=asyncio.Event(),asyncio.Event()
        active=0
        tasks=[]
        try:
            async with registry.lease(a) as first,registry.lease(b) as second:
                assert first._pool_admission is second._pool_admission
                assert first.metrics()["pool_admission"]=={"read_limit":3,"delivery_limit":4}

                async def hold_read(room):
                    nonlocal active
                    async with room._connection("read") as conn:
                        assert await conn.fetchval("SELECT 1")==1
                        active+=1
                        if active==3:
                            entered.set()
                        try:
                            await release.wait()
                        finally:
                            active-=1

                try:
                    tasks=[asyncio.create_task(hold_read(first if i%2 else second)) for i in range(12)]
                    await asyncio.wait_for(entered.wait(),3)
                    assert active==3
                    # Cancellation while waiting for the admission semaphore
                    # must not consume a pool connection or leak a permit.
                    async def blocked_read():
                        async with second._connection("read"):
                            pytest.fail("read flood exceeded shared capacity")
                    with pytest.raises(TimeoutError):
                        await asyncio.wait_for(blocked_read(),.02)
                    assert active==3
                    assert second.metrics()["timings"]["read_admission"]["cancelled"]>=1
                    # The other room can authorize a send and commit while
                    # all three read slots remain occupied.
                    async with asyncio.timeout(3):
                        async with first._connection("send") as conn:
                            await authorize_read(conn,a,TEACHER)
                            receipt=await second.submit(TEACHER,[begin()],authorize=authorize)
                            assert receipt[0].sequence==1
                            assert active==3
                    release.set()
                    await asyncio.wait_for(asyncio.gather(*tasks),3)
                    assert active==0
                    page=await second._shared_page(STUDENT,0,authorize_read)
                    assert page.next_sequence==1 and page.batches
                    assert second.metrics()["timings"]["payload_admission"]["ok"]==1
                    async with pool.acquire() as conn:
                        await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",b,STUDENT)
                    from fastapi import HTTPException
                    with pytest.raises(HTTPException):
                        await second._shared_page(STUDENT,0,authorize_read)
                finally:
                    release.set()
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks,return_exceptions=True)
        finally:
            await registry.aclose()


async def _ink_crash_child(board, actor, phase, frames, *, kill):
    import signal
    import sys
    worker=Path(__file__).with_name("ink_test_crash_worker.py")
    process=await asyncio.create_subprocess_exec(
        sys.executable,"-u",str(worker),stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.STDOUT)
    config={"board":str(board),"actor":str(actor),"phase":phase,"frames":frames}
    try:
        process.stdin.write((json.dumps(config)+"\n").encode())
        await process.stdin.drain()
        process.stdin.close()
        async def marker():
            # No arbitrary sleep or timing-dependent crash boundary.
            while True:
                line=await process.stdout.readline()
                if not line:
                    raise AssertionError("crash worker exited before barrier")
                if line.startswith(b"INK_CRASH_TEST "):
                    return json.loads(line[len(b"INK_CRASH_TEST "):])
        result=await asyncio.wait_for(marker(),20)
        assert result["point"]==phase
        if kill:
            assert process.returncode is None
            process.kill()
            assert await asyncio.wait_for(process.wait(),5)==-signal.SIGKILL
        else:
            assert await asyncio.wait_for(process.wait(),10)==0
        return result
    finally:
        if process.returncode is None:
            process.kill()
            await asyncio.wait_for(process.wait(),5)


async def _ink_crash_state(pool,board):
    # Wait for the dead backend's transaction to release the real stream
    # row lock before inspecting it; an MVCC read alone could race rollback.
    async with asyncio.timeout(10):
        async with pool.acquire() as conn,conn.transaction():
            stream=await conn.fetchrow("""SELECT head,checkpoint_sequence FROM ink_vnext_streams
                WHERE board_id=$1 FOR UPDATE""",board)
            counts=tuple([await conn.fetchval(
                f"SELECT count(*) FROM {table} WHERE board_id=$1",board)
                for table in ("ink_vnext_operations","ink_vnext_receipts","ink_vnext_strokes")])
    from ink_journal import audit_index
    await audit_index(pool,board)
    return tuple(stream.values()),counts,(await recover(pool,board)).snapshot()


@pytest.mark.asyncio
@pytest.mark.parametrize("phase",["before_commit","after_commit","checkpoint_before_commit"])
async def test_real_ink_process_kill_and_restart(client,phase):
    board=await fixture(client)
    pool=app.state.pool
    first=[begin(),append(),finish()]
    second=[begin("b","b1",[[10,11]]),append("b","b2",1,[[12,13]]),finish("b","b3")]
    await append_batch(pool,board,TEACHER,first,authorize=authorize)
    original=await _ink_crash_state(pool,board)
    assert original[:2]==((3,0),(3,3,1))
    if phase=="checkpoint_before_commit":
        await append_batch(pool,board,STUDENT,second,authorize=authorize)
        committed=await _ink_crash_state(pool,board)
        assert committed[:2]==((6,0),(6,6,2))
        barrier=await _ink_crash_child(board,STUDENT,phase,[],kill=True)
        assert barrier["backend"]>0
        assert await _ink_crash_state(pool,board)==committed
    else:
        barrier=await _ink_crash_child(board,STUDENT,phase,second,kill=True)
        if phase=="before_commit":
            assert barrier["backend"]>0
            assert await _ink_crash_state(pool,board)==original
        else:
            assert barrier["receipts"]==[{"sequence":n,"duplicate":False} for n in range(4,7)]
            committed=await _ink_crash_state(pool,board)
            assert committed[:2]==((6,0),(6,6,2))
    # A genuinely new OS process opens a new pool and room, submits exact
    # original operations, and recovers independently of the killed one.
    duplicate=phase!="before_commit"
    retry=await _ink_crash_child(board,STUDENT,"retry",second,kill=False)
    assert retry["receipts"]==[{"sequence":n,"duplicate":duplicate} for n in range(4,7)]
    state=await _ink_crash_state(pool,board)
    assert state[:2]==((6,0),(6,6,2))
    assert json.loads(json.dumps(state[2]))==retry["snapshot"]
    restored=await recover(pool,board)
    assert restored.get("a").all_points()==[(0,0),(2,3)]
    assert restored.get("b").all_points()==[(10,11),(12,13)]
    assert restored.get("a").finished and restored.get("b").finished
    # Finish compaction, then retry in another fresh process. Receipts
    # survive removal of the operation log, including a lost ACK.
    assert await compact(pool,board)
    assert (await _ink_crash_state(pool,board))[:2]==((6,6),(0,6,2))
    again=await _ink_crash_child(board,STUDENT,"retry",second,kill=False)
    assert again["receipts"]==[{"sequence":n,"duplicate":True} for n in range(4,7)]
    assert again["snapshot"]==retry["snapshot"]
    await append_batch(pool,board,STUDENT,[erase("a","after-crash-erase")],authorize=authorize)
    final=await _ink_crash_state(pool,board)
    assert final[:2]==((7,6),(1,7,2))
    assert (await recover(pool,board)).get("a") is None


@pytest.mark.asyncio
async def test_ink_identity_shared_eraser_roles_and_personal_undo(client):
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from test_ink_operations import cut_sweep,undo_cut,restore
    board=await fixture(client)
    pool=app.state.pool
    owner,headers=await sign_in(client,"teacher@example.test")
    pupil,_=await sign_in(client,"student@example.test")
    colleague,colleague_headers=await sign_in(client,"outsider@example.test")
    root=f"/api/v1/boards/{board}"
    assert (await client.post("/api/v1/account/role/teacher",headers=colleague_headers)).status_code==200
    assert (await client.post(root+"/invitations",headers=headers,json={
        "email":"outsider@example.test","role":"editor","participant_role":"co_teacher"})).status_code==200
    link=await client.post(root+"/share-links",headers=headers,json={"role":"editor","participant_role":"student"})
    assert link.status_code==201,link.text
    guest=await client.post("/api/v1/auth/guest",json={"token":link.json()["token"],"name":"Guest Learner"})
    assert guest.status_code==200,guest.text
    sessions=[owner,pupil,colleague,guest.json()]
    factory=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink)
    identities=[await factory(board,s["access_token"]) for s in sessions]
    assert len({identity.actor for identity in identities})==4
    expected_roles=["owner","student","co_teacher","student"]
    from app import lookup_board_session
    # The legacy fixture student has a NULL participant_role in SQL.
    # The public board API and ink adapter must agree on its effective role.
    assert (await lookup_board_session(pool,board,pupil["access_token"]))["participant_role"] is None
    for session,role in zip(sessions,expected_roles):
        response=await client.get(root,headers={"Authorization":"Bearer "+session["access_token"]})
        assert response.status_code==200,response.text
        assert response.json()["participant_role"]==role

    async def submit(identity,frames):
        return await append_batch(pool,board,identity.actor,frames,authorize=identity.write)

    n=0
    for writer in identities:
        for eraser in identities:
            for kind in ("pen","marker"):
                n+=1
                key=f"matrix-{n}"
                first={**begin(key,key+"-b",[[-10,0],[10,0]]),"kind":kind}
                await submit(writer,[first,finish(key,key+"-f",2)])
                cut=cut_sweep(key,key+"-cut",children=[key+"-left",key+"-right"])
                await submit(eraser,[cut])
                state=await recover(pool,board)
                assert state.get(key) is None
                assert state.get(key+"-left").author==str(writer.actor)
                assert state.get(key+"-right").all_points()==[(3.5,0),(10,0)]
                other=next(i for i in identities if i.actor!=eraser.actor)
                old=state.snapshot()
                with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
                    await submit(other,[undo_cut(key,key+"-foreign-undo")])
                assert (await recover(pool,board)).snapshot()==old
                await submit(eraser,[undo_cut(key,key+"-undo")])
                restored=await recover(pool,board)
                assert restored.get(key).author==str(writer.actor)
                assert restored.get(key).all_points()==[(-10,0),(10,0)]
                # Whole-erase permissions are also shared; only the actor
                # who erased this generation can restore the archive.
                whole={**erase(key,key+"-erase"),"generation":2}
                await submit(eraser,[whole])
                with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
                    await submit(other,[restore(key,key+"-foreign-restore",3)])
                await submit(eraser,[restore(key,key+"-restore",3)])
    assert n==32
    await submit(identities[0],[begin("unfinished","unfinished-b")])
    before=(await recover(pool,board)).snapshot()
    with pytest.raises(InvalidInkOperation,match="wrong_stroke_author"):
        await submit(identities[1],[append("unfinished","foreign-append")])
    with pytest.raises(InvalidInkOperation,match="wrong_stroke_author"):
        await submit(identities[2],[finish("unfinished","foreign-finish",1)])
    assert (await recover(pool,board)).snapshot()==before
    from ink_journal import audit_index
    await audit_index(pool,board)
    await compact(pool,board)
    await audit_index(pool,board)
    assert (await recover(pool,board)).snapshot()==before


@pytest.mark.asyncio
async def test_ink_identity_fresh_scope_role_and_revoked_duplicate(client):
    from fastapi import HTTPException
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from ink_journal import read_page
    board=await fixture(client)
    pool=app.state.pool
    owner,headers=await sign_in(client,"teacher@example.test")
    pupil,pupil_headers=await sign_in(client,"student@example.test")
    outsider,_=await sign_in(client,"outsider@example.test")
    root=f"/api/v1/boards/{board}"
    seen=[]
    async def checked(conn,target,identity,op,current,duplicate):
        await allow_unlocked_test_ink(conn,target,identity,op,current,duplicate)
        if identity["id"]==STUDENT:
            assert identity["participant_role"]=="student"
        seen.append((identity["id"],op.kind,duplicate))
        if op.stroke_id=="blocked-object":
            raise PermissionError("object_policy_denied")
    factory=create_ink_authenticator(pool,authorize_object=checked)
    with pytest.raises(ValueError,match="object_policy_required"):
        create_ink_authenticator(pool,authorize_object=None)
    with pytest.raises(HTTPException) as denied:
        await factory(board,outsider["access_token"])
    assert denied.value.status_code==404
    teacher=await factory(board,owner["access_token"])
    student=await factory(board,pupil["access_token"])
    async with pool.acquire() as conn:
        with pytest.raises(PermissionError,match="session_mismatch"):
            await student.read(conn,board,TEACHER)
        with pytest.raises(PermissionError,match="session_mismatch"):
            await student.read(conn,uuid4(),STUDENT)
    frames=[begin("own","own-b"),finish("own","own-f",1)]
    await append_batch(pool,board,STUDENT,frames,authorize=student.write)
    assert all(r.duplicate for r in await append_batch(pool,board,STUDENT,frames,authorize=student.write))
    assert seen[-2:]==[(STUDENT,"begin",True),(STUDENT,"finish",True)]
    before=(await recover(pool,board)).snapshot()
    with pytest.raises(PermissionError,match="object_policy_denied"):
        await append_batch(pool,board,TEACHER,[begin("prefix","prefix-b"),begin("blocked-object","blocked-b")],authorize=teacher.write)
    assert (await recover(pool,board)).snapshot()==before

    # Change an already-admitted editor to a viewer. Fresh delivery still
    # works; both a new write and a replay of an old receipt are denied.
    async with pool.acquire() as conn:
        await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)
    assert (await read_page(pool,board,STUDENT,0,authorize=student.read)).next_sequence==2
    for batch in (frames,[begin("denied","denied-b")]):
        with pytest.raises(PermissionError,match="read_only"):
            await append_batch(pool,board,STUDENT,batch,authorize=student.write)
    # Removal from the board invalidates both read and write on the old identity.
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",board,STUDENT)
    with pytest.raises(HTTPException):
        await read_page(pool,board,STUDENT,0,authorize=student.read)
    with pytest.raises(HTTPException):
        await append_batch(pool,board,STUDENT,frames,authorize=student.write)
    # Non-owner administrators have observer access on the live WS path,
    # not automatic write admission. The legacy HTTP admin path is separate.
    async with pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET is_admin=true WHERE id=$1",OUTSIDER)
    admin=await factory(board,outsider["access_token"])
    assert (await read_page(pool,board,OUTSIDER,0,authorize=admin.read)).next_sequence==2
    with pytest.raises(PermissionError,match="read_only"):
        await append_batch(pool,board,OUTSIDER,[begin("admin","admin-b")],authorize=admin.write)
    # A guest session expires on this board even with a retained membership.
    link=await client.post(root+"/share-links",headers=headers,json={"role":"editor","participant_role":"student"})
    assert link.status_code==201,link.text
    response=await client.post("/api/v1/auth/guest",json={"token":link.json()["token"],"name":"Guest Learner"})
    assert response.status_code==200,response.text
    guest=await factory(board,response.json()["access_token"])
    async with pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET guest_expires_at=now()-interval '1 second' WHERE id=$1",guest.actor)
    with pytest.raises(HTTPException):
        await read_page(pool,board,guest.actor,0,authorize=guest.read)
    with pytest.raises(HTTPException):
        await append_batch(pool,board,guest.actor,[begin("guest","guest-b")],authorize=guest.write)
    assert (await client.post("/api/v1/auth/logout",headers=headers)).status_code==200
    with pytest.raises(HTTPException):
        await read_page(pool,board,TEACHER,0,authorize=teacher.read)
    with pytest.raises(HTTPException):
        await append_batch(pool,board,TEACHER,[begin("logout","logout-b")],authorize=teacher.write)
    assert (await recover(pool,board)).snapshot()==before


@pytest.mark.asyncio
async def test_ink_identity_respects_effective_plan_readonly_after_downgrade(client):
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from ink_journal import read_page
    board=await fixture(client)
    pool=app.state.pool
    owner,headers=await sign_in(client,"teacher@example.test")
    factory=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink)
    identity=await factory(board,owner["access_token"])
    frames=[begin("plan","plan-b"),finish("plan","plan-f",1)]
    await append_batch(pool,board,TEACHER,frames,authorize=identity.write)
    baseline=(await recover(pool,board)).snapshot()
    async with pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET subscription_plan='pro',subscription_until=now()+interval '1 day' WHERE id=$1",TEACHER)
    newer=[]
    for i in range(5):
        response=await client.post("/api/v1/boards",headers=headers,json={"title":f"Newer board {i}"})
        assert response.status_code in (200,201),response.text
        newer.append(UUID(response.json()["id"]))
    async with pool.acquire() as conn:
        await conn.execute("UPDATE boards SET billing_preferred=true WHERE id=ANY($1::uuid[])",newer)
        await conn.execute("UPDATE boards SET billing_preferred=false WHERE id=$1",board)
        await conn.execute("UPDATE account_users SET subscription_plan='free',subscription_until=NULL WHERE id=$1",TEACHER)
        assert await conn.fetchval("SELECT billing_readonly($1)",board)
    assert (await read_page(pool,board,TEACHER,0,authorize=identity.read)).next_sequence==2
    for operations in (frames,[begin("new-plan","new-plan-b")]):
        with pytest.raises(PermissionError,match="read_only"):
            await append_batch(pool,board,TEACHER,operations,authorize=identity.write)
    assert (await recover(pool,board)).snapshot()==baseline


@pytest.mark.asyncio
async def test_real_ink_gateway_unique_seats_plan_downgrade_and_release(client):
    import socket
    import uvicorn
    import websockets
    from contextlib import AsyncExitStack
    from fastapi import FastAPI,WebSocket
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from ink_room_registry import InkRoomRegistry
    from ink_pilot_gateway import InkPilotGateway
    from ink_socket import PROTOCOL

    board=await fixture(client)
    pool=app.state.pool
    owner,_=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    extras=await seed_browser_students(pool,board,TEACHER,STUDENT,7)
    accounts=[student]+[(await sign_in(client,email))[0] for _,email in extras]
    assert len(accounts)==6
    async def set_plan(pro):
        async with pool.acquire() as conn:
            await conn.execute("""UPDATE account_users SET subscription_plan=$2,
                subscription_until=CASE WHEN $2='pro' THEN now()+interval '1 day' ELSE NULL END
                WHERE id=$1""",TEACHER,"pro" if pro else "free")
            assert await conn.fetchval("SELECT billing_unlimited($1)",TEACHER) is pro

    await set_plan(False)
    registry=InkRoomRegistry(pool,max_rooms=1,max_connections=10,max_room_connections=10,
                            room_options={"poll_seconds":.05,"send_timeout":3})
    gateway=InkPilotGateway(registry,boards=frozenset({board}),allowed_origins=frozenset({"https://lektrus.example"}),
        authenticate=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink))
    isolated=FastAPI()
    @isolated.websocket("/ink")
    async def route(ws:WebSocket):
        await gateway.serve(ws,board)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1",0));listener.listen(128)
        uri=f"ws://127.0.0.1:{listener.getsockname()[1]}/ink"
        server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
        server.install_signal_handlers=lambda:None
        task=asyncio.create_task(server.serve(sockets=[listener]))
        async def counts(n):
            for _ in range(150):
                if gateway.stats()["connections"]==n and gateway.stats()["socket_tasks"]==n:
                    return
                await asyncio.sleep(.02)
            pytest.fail(str(gateway.stats()))
        async def hello_socket(stack,account,*,denied=False):
            ws=await stack.enter_async_context(websockets.connect(uri,origin="https://lektrus.example"))
            await ws.send(json.dumps({"type":"hello","protocol":PROTOCOL,"token":account["access_token"],"after":0}))
            if denied:
                with pytest.raises(websockets.exceptions.ConnectionClosed) as closed:
                    await asyncio.wait_for(ws.recv(),5)
                assert closed.value.code==4403
            else:
                assert json.loads(await asyncio.wait_for(ws.recv(),5))["type"]=="ready"
                assert json.loads(await asyncio.wait_for(ws.recv(),5))["type"]=="caught_up"
            return ws
        async def ping(ws):
            await ws.send(json.dumps({"type":"ping"}))
            assert json.loads(await asyncio.wait_for(ws.recv(),5))["type"]=="pong"
        try:
            for _ in range(100):
                if server.started:
                    break
                if task.done():
                    await task
                await asyncio.sleep(.05)
            assert server.started
            async with AsyncExitStack() as stack:
                # The owner gets a reserved seat even when joining last.
                peers=[await hello_socket(stack,account) for account in accounts[:5]]
                duplicate=await hello_socket(stack,accounts[0])
                teacher=await hello_socket(stack,owner)
                await counts(7)
                await hello_socket(stack,accounts[5],denied=True)
                await counts(7)
                await peers[0].close()
                await counts(6)
                await hello_socket(stack,accounts[5],denied=True)
                await counts(6)
                # Pro admits the sixth unique non-owner. Downgrade closes
                # that account on the next fresh read/send, even if passive.
                await set_plan(True)
                sixth=await hello_socket(stack,accounts[5])
                await counts(7)
                await set_plan(False)
                with pytest.raises(websockets.exceptions.ConnectionClosed) as closed:
                    await asyncio.wait_for(sixth.recv(),5)
                assert closed.value.code==4403
                await counts(6)
                await ping(teacher)
                await ping(duplicate)
                for peer in peers[1:]:
                    await ping(peer)
                await duplicate.close()
                await counts(5)
                replacement=await hello_socket(stack,accounts[5])
                await counts(6)
                await ping(replacement)
                assert (await recover(pool,board)).sequence==0
            await counts(0)
            assert registry.participant_seats._boards=={}
        finally:
            server.should_exit=True
            try:
                await asyncio.wait_for(task,10)
            finally:
                await gateway.aclose()


@pytest.mark.asyncio
async def test_transactional_object_guards_lock_active_ink_and_reserve_nonink(client):
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from ink_object_guards import set_object_guard
    from ink_journal import audit_index
    from test_ink_operations import translate, rotate, cut_sweep, undo_cut, whole_cut

    board=await fixture(client)
    pool=app.state.pool
    teacher,_=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    factory=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink)
    owner=await factory(board,teacher["access_token"])
    pupil=await factory(board,student["access_token"])
    async def write(who,frames):
        return await append_batch(pool,board,who.actor,frames,authorize=who.write)
    async def guard(object_id,mode,session=teacher):
        return await set_object_guard(pool,board,session["access_token"],object_id,mode)
    async def state():
        await audit_index(pool,board)
        return (await recover(pool,board)).snapshot()
    async def denied(who,frames,expected):
        before=await state()
        with pytest.raises(PermissionError,match=expected):
            await write(who,frames)
        assert await state()==before

    first=begin("active","active-b",[[10,10]])
    await write(pupil,[first])
    with pytest.raises(PermissionError,match="teacher_guard_required"):
        await guard("active","lock_ink",student)
    assert await guard("active","lock_ink")
    assert not await guard("active","lock_ink")
    await denied(pupil,[append("active","active-a",1,[[20,20]])],"protected_object")
    await denied(pupil,[finish("active","active-f",1)],"protected_object")
    await denied(pupil,[first],"protected_object")
    await denied(owner,[erase("active","locked-erase")],"protected_object")
    with pytest.raises(PermissionError,match="teacher_guard_required"):
        await guard("active","unlock_ink",student)
    assert await guard("active","unlock_ink")
    assert not await guard("active","unlock_ink")
    await write(pupil,[append("active","active-a",1,[[20,20]]),finish("active","active-f",2)])
    assert await guard("active","lock_ink")
    await write(owner,[begin("free","free-b",[[-10,0],[10,0]]),finish("free","free-f",2)])
    await denied(pupil,[translate("free","free-m"),translate("active","active-m")],"protected_object")
    await denied(pupil,[rotate("active","active-r")],"protected_object")
    await denied(pupil,[cut_sweep("active","active-cut",children=["locked-l","locked-r"])],"protected_object")
    await denied(pupil,[whole_cut("free","whole-prefix"),
                        whole_cut("active","locked-whole",x=15,y=15,end_x=15,end_y=15)],"protected_object")
    await denied(owner,[whole_cut("active","owner-locked-whole",x=15,y=15,end_x=15,end_y=15)],"protected_object")
    assert await guard("active","unlock_ink")

    assert await guard("quiz","reserve_nonink")
    assert not await guard("quiz","reserve_nonink")
    with pytest.raises(PermissionError,match="live_ink_required"):
        await guard("quiz","unlock_ink")
    with pytest.raises(PermissionError,match="ink_identity_reserved"):
        await guard("active","reserve_nonink")
    await denied(owner,[begin("quiz","collision")],"protected_object")
    await denied(pupil,[cut_sweep("free","collision-cut",children=["quiz","new-right"])],"protected_object")
    await denied(pupil,[begin("prefix","prefix-b"),begin("quiz","bad-suffix")],"protected_object")
    cut=cut_sweep("free","valid-cut",children=["left-guard","right-guard"])
    await write(pupil,[cut])
    assert await guard("left-guard","lock_ink")
    await denied(pupil,[undo_cut("free","undo-guard")],"protected_object")
    await compact(pool,board)
    await denied(pupil,[undo_cut("free","undo-guard")],"protected_object")
    assert await guard("left-guard","unlock_ink")
    await write(pupil,[undo_cut("free","undo-guard")])
    final=await recover(pool,board)
    assert final.get("free").all_points()==[(-10,0),(10,0)]
    assert final.get("active").all_points()==[(10,10),(20,20)]
    with pytest.raises(PermissionError,match="ink_identity_reserved"):
        await guard("left-guard","reserve_nonink")
    await denied(pupil,[begin("quiz","post-compact-collision")],"protected_object")
    await audit_index(pool,board)
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT guard_count FROM ink_vnext_streams WHERE board_id=$1",board)==1
        await conn.execute("UPDATE ink_vnext_streams SET guard_count=0 WHERE board_id=$1",board)
    with pytest.raises(InkJournalError,match="object_guard_count_mismatch"):
        await audit_index(pool,board)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_streams SET guard_count=1 WHERE board_id=$1",board)
    await audit_index(pool,board)


@pytest.mark.asyncio
async def test_object_guard_holds_stream_lock_before_concurrent_append(client,monkeypatch):
    import app as app_module
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from ink_object_guards import set_object_guard
    from ink_journal import audit_index
    board=await fixture(client)
    pool=app.state.pool
    teacher,_=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    pupil=await create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink)(
        board,student["access_token"])
    await append_batch(pool,board,STUDENT,[begin()],authorize=pupil.write)
    before=(await recover(pool,board)).snapshot()
    entered,release=asyncio.Event(),asyncio.Event()
    real_lookup=app_module.lookup_board_session_on_connection
    async def gated(conn,target,token):
        if token==teacher["access_token"] and not entered.is_set():
            entered.set()
            await release.wait()
        return await real_lookup(conn,target,token)
    tasks=[]
    with monkeypatch.context() as scoped:
        scoped.setattr(app_module,"lookup_board_session_on_connection",gated)
        try:
            locking=asyncio.create_task(set_object_guard(pool,board,teacher["access_token"],"a","lock_ink"))
            tasks.append(locking)
            await asyncio.wait_for(entered.wait(),3)
            # Verify the actual PostgreSQL stream lock is held, not just
            # an asyncio flag inside the control-plane code.
            with pytest.raises(asyncpg.LockNotAvailableError):
                async with pool.acquire() as conn,conn.transaction():
                    await conn.fetchval("SELECT head FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE NOWAIT",board)
            writing=asyncio.create_task(append_batch(pool,board,STUDENT,[append()],authorize=pupil.write))
            tasks.append(writing)
            await asyncio.sleep(0)
            release.set()
            assert await asyncio.wait_for(locking,3)
            with pytest.raises(PermissionError,match="protected_object"):
                await asyncio.wait_for(writing,3)
        finally:
            release.set()
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks,return_exceptions=True)
    assert (await recover(pool,board)).snapshot()==before
    await audit_index(pool,board)
    assert await set_object_guard(pool,board,teacher["access_token"],"a","unlock_ink")
    await append_batch(pool,board,STUDENT,[append(),finish()],authorize=pupil.write)
    assert (await recover(pool,board)).get("a").all_points()==[(0,0),(2,3)]
    await audit_index(pool,board)


@pytest.mark.asyncio
async def test_guard_revision_paging_same_count_and_revocation(client):
    from fastapi import HTTPException
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from ink_object_guards import GUARD_PAGE_SIZE, read_locked_ink_page, set_object_guard
    from ink_journal import audit_index
    board=await fixture(client)
    pool=app.state.pool
    teacher,_=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    factory=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink)
    owner=await factory(board,teacher["access_token"])
    pupil=await factory(board,student["access_token"])
    ids=[f"ink-{i:04d}" for i in range(GUARD_PAGE_SIZE+1)]
    # Actual indexed rows, actual lock mutations and a real page boundary.
    for i in range(0,len(ids)+1,16):
        keys=(ids+["replacement"])[i:i+16]
        await append_batch(pool,board,owner.actor,
                           [begin(key,key+"-b") for key in keys],authorize=owner.write)
    async def guard(key,mode):
        return await set_object_guard(pool,board,teacher["access_token"],key,mode)
    for key in ids:
        assert await guard(key,"lock_ink")
    assert await guard("private-nonink","reserve_nonink")
    revision=len(ids)+1
    async def read(rev=None,after=None):
        async with pool.acquire() as conn:
            return await read_locked_ink_page(conn,board,pupil.actor,
                authorize=pupil.read,revision=rev,after=after)
    first=await read()
    assert first["revision"]==revision and first["head"]==len(ids)+1
    assert first["locked_ids"]==ids[:-1] and first["next_after"]==ids[-2]
    tail=await read(revision,first["next_after"])
    assert tail["locked_ids"]==ids[-1:] and tail["next_after"] is None
    assert (await read(revision))["status"]=="unchanged"
    assert not await guard(ids[0],"lock_ink")
    assert (await read(revision))["status"]=="unchanged"
    assert await guard(ids[0],"unlock_ink")
    assert await guard("replacement","lock_ink")
    restart=await read(revision,first["next_after"])
    assert restart["status"]=="restart" and restart["revision"]==revision+2
    assert restart["locked_ids"]==[] and restart["next_after"] is None
    changed=await read(revision)
    assert changed["status"]=="page" and changed["locked_ids"]==ids[1:]
    assert changed["next_after"]==ids[-1]
    assert (await read(revision+2,changed["next_after"]))["locked_ids"]==["replacement"]
    assert changed["head"]==first["head"]
    await compact(pool,board)
    await audit_index(pool,board)
    assert (await read(revision+2))["status"]=="unchanged"
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT guard_count FROM ink_vnext_streams WHERE board_id=$1",board)==revision
        await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",board,pupil.actor)
    with pytest.raises(HTTPException):
        await read(revision+2)
    with pytest.raises(HTTPException):
        await read(revision+2,changed["next_after"])


@pytest.mark.asyncio
async def test_shared_snapshot_real_pg_fanout_fresh_authorization_and_external_commit(client,monkeypatch):
    from ink_room import InkRoom
    from ink_socket import shared_snapshot
    import ink_socket

    board=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,board,TEACHER,[begin("shared","private-b",[[10,20]]),
        finish("shared","private-f",1)],authorize=authorize)
    room=InkRoom(pool,board,send_timeout=5)
    reads=[]
    builds=[]
    original=ink_socket.recover
    async def counted(*args,**kwargs):
        builds.append(True)
        return await original(*args,**kwargs)
    monkeypatch.setattr(ink_socket,"recover",counted)
    async def read(conn,target,actor):
        assert target==board
        reads.append(actor)
        _,role=await board_access(conn,target,actor)
        if role not in ("owner","editor","viewer"):
            raise PermissionError("revoked")
    try:
        actors=[TEACHER,STUDENT]*15
        bundles=await asyncio.gather(*(shared_snapshot(room,actor,read) for actor in actors))
        assert len(builds)==1 and len(reads)==31
        assert all(bundle is bundles[0] for bundle in bundles)
        first=bundles[0]
        assert first.sequence==2 and first.frames is not None
        packets=[json.loads(frame) for frame in first.frames]
        assert packets[0]["type"]=="snapshot_begin" and packets[-1]["type"]=="snapshot_end"
        assert "private-b" not in "".join(first.frames) and "private-f" not in "".join(first.frames)
        # Revoke the actual membership while the cache is hot. No cached
        # bytes may be returned on the former member's next request.
        from fastapi import HTTPException
        async with pool.acquire() as conn:
            assert await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",
                                      board,STUDENT)=="DELETE 1"
        with pytest.raises(HTTPException) as denied:
            await shared_snapshot(room,STUDENT,read)
        assert denied.value.status_code==404 and len(builds)==1
        # A commit outside this room must invalidate the cache by watermark,
        # not rely on the local room's wakeup notification.
        await append_batch(pool,board,TEACHER,[begin("newer","new-b",[[30,40]])],authorize=authorize)
        second=await shared_snapshot(room,TEACHER,read)
        assert second.sequence==3 and second is not first and len(builds)==2
        assert any(record["id"]=="newer" for frame in second.frames
                   for record in json.loads(frame).get("records",[]))
        assert room.metrics()["timings"]["snapshot_recover"]["count"]==2
    finally:
        await room.aclose()


@pytest.mark.asyncio
async def test_mixed_document_reservation_fenced_normalized_assets_and_tombstones(client,tmp_path,monkeypatch):
    from ink_mixed_manifest import reserve_legacy_nonink
    from ink_journal import audit_index
    from ink_object_guards import read_locked_ink_page
    from test_ink_operations import cut_sweep
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR", str(tmp_path / "private-files"))
    board=await fixture(client)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    url=f"/api/v1/boards/{board}/document"
    asset_url=f"/api/v1/boards/{board}/assets/mixed-photo"
    photo={"id":"photo","kind":"image","assetId":"mixed-photo","name":"photo.png",
           "mime":"image/png","createdBy":str(TEACHER),"locked":True}
    note={"id":"note","kind":"text","text":"old","createdBy":str(TEACHER)}
    doc={"version":1,"title":"Mixed","items":[note,photo,{"id":"old-ink","kind":"pen"},
         {"id":"retired","kind":"shape"}]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":doc})).status_code==200
    # Create an indexed tombstone before migration: it must never be reused by
    # a non-ink object, even after the ink journal has been compacted.
    await append_batch(pool,board,TEACHER,[begin("retired","retired-b"),
        finish("retired","retired-f",1),erase("retired","retired-e")],authorize=authorize)
    await compact(pool,board)
    async def reserve(version=1,head=3,session=teacher):
        return await reserve_legacy_nonink(pool,board,session["access_token"],
            expected_version=version,expected_head=head)
    async def metadata():
        async with pool.acquire() as conn:
            row=await conn.fetchrow("SELECT head,guard_count,guard_revision FROM ink_vnext_streams WHERE board_id=$1",board)
            return tuple(row)
    assert await metadata()==(3,0,0)
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await reserve(session=student)
    with pytest.raises(ValueError,match="mixed_head_changed"):
        await reserve(head=2)
    with pytest.raises(ValueError,match="mixed_document_changed"):
        await reserve(version=2)
    with pytest.raises(ValueError,match="mixed_asset_missing"):
        await reserve()
    assert await metadata()==(3,0,0)
    uploaded=await client.post(asset_url,headers={**owner,"Content-Type":"image/png"},
                               content=b"\x89PNG\r\n\x1a\n"+b"mixed-photo-fixture")
    assert uploaded.status_code==201, uploaded.text
    with pytest.raises(PermissionError,match="ink_identity_reserved"):
        await reserve()
    assert await metadata()==(3,0,0)
    # Legacy normalized source changes; the obsolete full document still
    # contains retired. Reservation must use materialized current items.
    patch={"items":{"remove":["retired"],"upsert":[{**note,"text":"new"}],
                    "order":["photo","old-ink","note"]}}
    saved=await client.patch(url,headers=owner,json={"expected_version":1,"delta":patch})
    assert saved.status_code==200, saved.text
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT item_order IS NOT NULL FROM board_documents WHERE board_id=$1",board)
    with pytest.raises(ValueError,match="mixed_document_changed"):
        await reserve()
    before=(await client.get(url,headers=owner)).json()
    manifest,count=await reserve(version=2)
    assert count==2 and manifest.nonink_ids==("photo","note") and manifest.ink_ids==("old-ink",)
    assert manifest.asset_ids==("mixed-photo",)
    assert manifest.objects[0].locked and manifest.objects[0].author==str(TEACHER)
    assert manifest.objects[1].author is None
    assert await metadata()==(3,2,1)
    assert (await reserve(version=2))==(manifest,0)
    assert await metadata()==(3,2,1)
    assert (await client.get(url,headers=owner)).json()==before
    async def read(conn,target,actor):
        await board_access(conn,target,actor)
    async with pool.acquire() as conn:
        guards=await read_locked_ink_page(conn,board,TEACHER,authorize=read)
        assert guards["revision"]==1 and guards["locked_ids"]==[]
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==3
    with pytest.raises(PermissionError,match="protected_object"):
        await append_batch(pool,board,TEACHER,[begin("prefix","prefix-b"),begin("photo","photo-b")],authorize=authorize)
    assert await metadata()==(3,2,1)
    await append_batch(pool,board,TEACHER,[begin("free","free-b",[[-10,0],[10,0]]),
        finish("free","free-f",2)],authorize=authorize)
    with pytest.raises(PermissionError,match="protected_object"):
        await append_batch(pool,board,STUDENT,[cut_sweep("free","cut-collision",children=["note","right"])],authorize=authorize)
    await compact(pool,board)
    assert await metadata()==(5,2,1)
    await audit_index(pool,board)
    assert (await client.get(asset_url,headers=owner)).content==b"\x89PNG\r\n\x1a\n"+b"mixed-photo-fixture"


@pytest.mark.asyncio
async def test_experimental_protocol_fence_freeze_race_and_pristine_abort(client,tmp_path,monkeypatch):
    import app as app_module
    from ink_protocol_fence import set_legacy_freeze
    from ink_mixed_manifest import reserve_legacy_nonink
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR", str(tmp_path / "private-files"))
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    url=f"/api/v1/boards/{board}/document"
    asset_url=f"/api/v1/boards/{board}/assets/fence-photo"
    body=b"\x89PNG\r\n\x1a\n"+b"fence-photo"
    assert (await client.post(asset_url,headers={**owner,"Content-Type":"image/png"},content=body)).status_code==201
    doc={"version":1,"title":"Fence","items":[{"id":"note","kind":"text","text":"old"},
         {"id":"photo","kind":"image","assetId":"fence-photo","name":"photo.png","mime":"image/png"}]}
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":doc})).status_code==200
    updated=await client.patch(url,headers=owner,json={"expected_version":1,
        "delta":{"items":{"upsert":[{"id":"note","kind":"text","text":"normalized"}]}}})
    assert updated.status_code==200,updated.text
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
        assert await conn.fetchval("SELECT item_order IS NOT NULL FROM board_documents WHERE board_id=$1",board)

    async def modes():
        async with pool.acquire() as conn:
            return tuple(await conn.fetchrow("""SELECT s.writer_mode,b.ink_vnext_legacy_frozen,s.head,s.guard_count
                FROM ink_vnext_streams s JOIN boards b ON b.id=s.board_id WHERE b.id=$1""",board))
    async def freeze(version=2,enabled=True,session=teacher):
        return await set_legacy_freeze(pool,board,session["access_token"],expected_version=version,freeze=enabled)
    async def deny_ink():
        with pytest.raises(InkJournalError,match="ink_protocol_write_disabled"):
            await append_batch(pool,board,TEACHER,[begin("no-write","no-write-b")],authorize=authorize)
        assert (await recover(pool,board)).sequence==0
        async with pool.acquire() as conn:
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==0

    assert await modes()==("legacy",False,0,0)
    await deny_ink()
    from ink_object_guards import set_object_guard
    with pytest.raises(ValueError,match="stream_not_initialized"):
        await set_object_guard(pool,board,teacher["access_token"],"note","reserve_nonink")
    with pytest.raises(PermissionError,match="protocol_owner_required"):
        await freeze(session=student)
    with pytest.raises(ValueError,match="mixed_protocol_not_frozen"):
        await reserve_legacy_nonink(pool,board,teacher["access_token"],expected_version=2,expected_head=0)

    # Use the actual HTTP writer, not a synthetic version bump that could
    # leave the legacy history invalid. Pause it just after board admission.
    locked, release, entered=asyncio.Event(),asyncio.Event(),asyncio.Event()
    real_access=app_module.board_access
    async def observed_access(conn,target,actor,*,lock=False):
        if target!=board or actor!=TEACHER or not lock:
            return await real_access(conn,target,actor,lock=lock)
        if not locked.is_set():
            result=await real_access(conn,target,actor,lock=lock)
            locked.set()
            await release.wait()
            return result
        entered.set()
        return await real_access(conn,target,actor,lock=lock)
    monkeypatch.setattr(app_module,"board_access",observed_access)
    legacy_task=freeze_task=None
    try:
        legacy_task=asyncio.create_task(client.patch(url,headers=owner,json={"expected_version":2,
            "delta":{"items":{"upsert":[{"id":"note","kind":"text","text":"concurrent-save"}]}}}))
        await asyncio.wait_for(locked.wait(),5)
        freeze_task=asyncio.create_task(freeze())
        await asyncio.wait_for(entered.wait(),5)
        assert not freeze_task.done()
        release.set()
        saved=await asyncio.wait_for(legacy_task,10)
        assert saved.status_code==200,saved.text
        with pytest.raises(ValueError,match="mixed_document_changed"):
            await asyncio.wait_for(freeze_task,5)
    finally:
        release.set()
        for task in (legacy_task,freeze_task):
            if task is not None and not task.done():
                task.cancel()
                await asyncio.gather(task,return_exceptions=True)
        monkeypatch.setattr(app_module,"board_access",real_access)
    assert await modes()==("legacy",False,0,0)
    before=(await client.get(url,headers=owner)).json()
    assert before["version"]==3 and before["document"]["items"][0]["text"]=="concurrent-save"
    assert await freeze(version=3)
    assert not await freeze(version=3)
    assert await modes()==("frozen",True,0,0)
    await deny_ink()
    with pytest.raises(ValueError,match="stream_not_initialized"):
        await set_object_guard(pool,board,teacher["access_token"],"note","reserve_nonink")

    # Persisted legacy mutation paths fail even if they ignore the application
    # fence, including normalized rows and attachment metadata.
    for query in (
        "UPDATE board_documents SET version=version+1 WHERE board_id=$1",
        "UPDATE board_document_items SET item=item WHERE board_id=$1 AND item_id='note'",
        "DELETE FROM board_document_items WHERE board_id=$1 AND item_id='note'",
        "DELETE FROM board_assets WHERE board_id=$1 AND asset_id='fence-photo'",
    ):
        async with pool.acquire() as conn:
            with pytest.raises(asyncpg.PostgresError,match="legacy_protocol_frozen") as denied:
                await conn.execute(query,board)
            assert denied.value.sqlstate=="55000"
    # Actual legacy HTTP writer must also fail without advancing revision.
    denied=await client.patch(url,headers=owner,json={"expected_version":3,
        "delta":{"items":{"upsert":[{"id":"note","kind":"text","text":"blocked"}]}}})
    assert denied.status_code==409 and denied.json()["detail"]=="legacy_protocol_frozen",denied.text
    assert (await client.get(url,headers=owner)).json()==before
    assert (await client.get(asset_url,headers=owner)).content==body

    # No import work yet, so cancellation is safe and the original legacy
    # protocol can resume. New journal admission remains closed.
    assert await freeze(version=3,enabled=False)
    assert not await freeze(version=3,enabled=False)
    assert await modes()==("legacy",False,0,0)
    await deny_ink()
    saved=await client.patch(url,headers=owner,json={"expected_version":3,
        "delta":{"items":{"upsert":[{"id":"note","kind":"text","text":"resumed"}]}}})
    assert saved.status_code==200,saved.text
    assert await freeze(version=4)
    manifest,count=await reserve_legacy_nonink(pool,board,teacher["access_token"],
        expected_version=4,expected_head=0)
    assert manifest.nonink_ids==("note","photo") and count==2
    assert await modes()==("frozen",True,0,2)
    with pytest.raises(ValueError,match="protocol_stream_not_pristine"):
        await freeze(version=4,enabled=False)
    assert await modes()==("frozen",True,0,2)
    await deny_ink()
    # Fence is per-board, not global maintenance mode.
    other=(await client.post("/api/v1/boards",headers=owner,json={"title":"Other"})).json()["id"]
    result=await client.put(f"/api/v1/boards/{other}/document",headers=owner,
        json={"expected_version":0,"document":{"version":1,"title":"Other","items":[]}})
    assert result.status_code==200,result.text
    from ink_journal import audit_index
    await audit_index(pool,board)


@pytest.mark.asyncio
async def test_two_document_scoped_geometry_receipts_and_recovery(client):
    a,b=await fixture(client),await fixture(client)
    pool=app.state.pool
    left=[begin(points=[[0,0],[10,0]]),finish()]
    right=[begin(points=[[100,100],[110,100]]),finish()]
    first,second=await asyncio.gather(
        append_batch(pool,a,TEACHER,left,authorize=authorize),
        append_batch(pool,b,TEACHER,right,authorize=authorize))
    for receipts in (first,second):
        assert [r.sequence for r in receipts]==[1,2]
        assert not any(r.duplicate for r in receipts)
    assert (await recover(pool,a)).get("a").raw_points()==[(0,0),(10,0)]
    untouched=(await recover(pool,b)).snapshot()
    assert (await recover(pool,b)).get("a").raw_points()==[(100,100),(110,100)]
    assert all(r.duplicate for r in await append_batch(pool,b,TEACHER,right,authorize=authorize))
    await append_batch(pool,a,TEACHER,[erase()],authorize=authorize)
    assert await compact(pool,a)
    assert await compact(pool,b)
    assert (await recover(pool,a)).sequence==3
    assert (await recover(pool,a)).get("a") is None
    assert (await recover(pool,b)).snapshot()==untouched
    assert all(r.duplicate for r in await append_batch(pool,a,TEACHER,left,authorize=authorize))
    assert (await recover(pool,a)).get("a") is None
    assert (await recover(pool,b)).snapshot()==untouched


@pytest.mark.asyncio
async def test_whole_cut_journal_atomic_personal_history(client):
    from test_ink_operations import whole_cut
    from ink_board_identity import create_ink_authenticator
    from ink_application_gateway import authorize_application_ink
    from ink_public_wire import public_page
    import ink_journal as journal
    target=await fixture(client)
    pool=app.state.pool
    teacher,_=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    factory=create_ink_authenticator(pool,authorize_object=authorize_application_ink)
    owner=await factory(target,teacher["access_token"])
    pupil=await factory(target,student["access_token"])
    await append_batch(pool,target,TEACHER,[begin(points=[[-100,0],[100,0]]),finish(),
        begin("b","b1",points=[[-100,20],[100,20]]),finish("b","b2")],authorize=owner.write)
    before=(await recover(pool,target)).snapshot()
    first=whole_cut()
    miss=whole_cut("b","miss")
    with pytest.raises(InvalidInkOperation,match="empty_cut"):
        await append_batch(pool,target,STUDENT,[first,miss],authorize=pupil.write)
    assert (await recover(pool,target)).snapshot()==before
    second=whole_cut("b","whole-b",y=20,end_y=20)
    await append_batch(pool,target,STUDENT,[first,second],authorize=pupil.write)
    await journal.audit_index(pool,target)
    page=await journal.read_page(pool,target,STUDENT,4,authorize=authorize_read)
    effects=public_page(page,STUDENT)["batches"][0]
    assert [row["effect"] for row in effects]==[
        {"type":"replace_fragments","stroke_id":"a","children":[],"own_op_id":"whole"},
        {"type":"replace_fragments","stroke_id":"b","children":[],"own_op_id":"whole-b"}]
    peer=public_page(page,TEACHER)["batches"][0]
    assert all("own_op_id" not in row["effect"] for row in peer)
    await compact(pool,target)
    assert all(r.duplicate for r in await append_batch(pool,target,STUDENT,[first,second],authorize=pupil.write))
    undo=[{"type":"undo_cut","op_id":"undo-"+key,"stroke_id":key,"generation":2,"erased_generation":1}
          for key in ("a","b")]
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        await append_batch(pool,target,TEACHER,undo,authorize=owner.write)
    await append_batch(pool,target,STUDENT,undo,authorize=pupil.write)
    room=await recover(pool,target)
    assert room.point_count==4 and room.archived_points==0
    assert all(room.get(key).author==str(TEACHER) and room.get(key).generation==2 for key in ("a","b"))
    await journal.audit_index(pool,target)


@pytest.mark.asyncio
async def test_real_postgresql_crash_recovery(monkeypatch):
    """Kill only a fresh, owned PostgreSQL container, never DATABASE_URL."""
    import os
    import re
    import shutil
    from time import monotonic
    from ink_test_crash_worker import CrashPool
    import ink_test_crash_worker as crash_worker

    if not shutil.which("docker") and os.environ.get("GITHUB_ACTIONS") != "true":
        pytest.skip("Docker is required for the isolated PostgreSQL crash test")
    name = "lektrus-ink-pg-crash-" + uuid4().hex
    password = uuid4().hex
    board = uuid4()
    container_id = None
    pool = None
    task = None
    release = asyncio.Event()
    entered = asyncio.Event()

    async def docker(*args):
        process = await asyncio.create_subprocess_exec(
            "docker", *args, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE)
        try:
            stdout, stderr = await asyncio.wait_for(process.communicate(), 90)
        finally:
            if process.returncode is None:
                process.kill()
                await process.wait()
        if process.returncode:
            # Do not log the create command (it contains a throwaway password).
            raise AssertionError(f"Docker {args[0]} failed: {stderr.decode(errors='replace')}")
        return stdout.decode().strip()

    async def start():
        await docker("start", container_id)
        mapping = await docker("port", container_id, "5432/tcp")
        match = re.fullmatch(r"127\.0\.0\.1:(\d+)", mapping)
        assert match, "test container must have one loopback-only random port"
        port = int(match.group(1))
        assert port != 5432, "do not connect to the shared CI service"
        deadline = monotonic() + 60
        while True:
            try:
                fresh = await asyncpg.create_pool(
                    host="127.0.0.1", port=port, user="lektrus_crash",
                    password=password, database="lektrus_crash",
                    min_size=1, max_size=2, timeout=3, command_timeout=10)
                break
            except (OSError, asyncpg.PostgresError):
                if monotonic() >= deadline:
                    raise
                await asyncio.sleep(.2)
        try:
            async with fresh.acquire() as conn:
                # The password and unique database originate only in this test.
                assert await conn.fetchval("SELECT current_database()") == "lektrus_crash"
                for setting in ("fsync", "synchronous_commit", "full_page_writes"):
                    assert await conn.fetchval("SELECT current_setting($1)", setting) == "on"
                assert not await conn.fetchval("SELECT pg_is_in_recovery()")
                started = await conn.fetchval("SELECT pg_postmaster_start_time()")
            return fresh, started
        except BaseException:
            fresh.terminate()
            raise

    async def allow(conn, target, actor, op, current, duplicate):
        # Deliberately storage-only: the real role matrix is tested elsewhere.
        if target != board or actor not in (TEACHER, STUDENT):
            raise PermissionError("test_scope")

    async def pause(conn, phase):
        assert conn.is_in_transaction()
        entered.set()
        await release.wait()

    monkeypatch.setattr(crash_worker, "pause", pause)

    async def hard_restart(previous_start):
        nonlocal pool
        # The ID was returned by our own docker create and is never read
        # from DATABASE_URL, the shared service, or external configuration.
        await docker("kill", "--signal=KILL", container_id)
        assert await docker("inspect", "--format", "{{.State.ExitCode}}", container_id) == "137"
        release.set()
        if task is not None:
            with pytest.raises((asyncpg.PostgresError, asyncpg.InterfaceError, OSError)):
                await asyncio.wait_for(task, 15)
        pool.terminate()
        pool = None
        pool, started = await start()
        assert started > previous_start, "must have a new PostgreSQL postmaster"
        return started

    first = [begin(), append(), finish()]
    second = [begin("b", "b1", [[10, 11]]),
              append("b", "b2", 1, [[12, 13]]), finish("b", "b3")]
    try:
        # Own anonymous PGDATA volume, no bind mounts or shared database.
        container_id = await docker(
            "create", "--name", name, "--publish", "127.0.0.1::5432",
            "--env", "POSTGRES_USER=lektrus_crash",
            "--env", "POSTGRES_DB=lektrus_crash",
            "--env", "POSTGRES_PASSWORD=" + password,
            "postgres:17.6-alpine", "-c", "fsync=on", "-c",
            "synchronous_commit=on", "-c", "full_page_writes=on")
        assert re.fullmatch(r"[a-f0-9]{64}", container_id)
        pool, started = await start()
        async with pool.acquire() as conn:
            # The journal's only external FK is boards(id). No application
            # lifecycle, production credentials or unrelated schema required.
            await conn.execute("CREATE TABLE boards(id uuid PRIMARY KEY)")
            await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_journal.sql").read_text())
            await conn.execute("INSERT INTO boards VALUES($1)", board)
            await conn.execute("INSERT INTO ink_vnext_streams(board_id,writer_mode) VALUES($1,'isolated_test')", board)
        initial = await append_batch(pool, board, TEACHER, first, authorize=allow)
        assert [r.sequence for r in initial] == [1, 2, 3]
        assert not any(r.duplicate for r in initial)
        original = await _ink_crash_state(pool, board)
        assert original[:2] == ((3, 0), (3, 3, 1))

        # SQL succeeded but transaction has not committed. Killing the DB
        # must discard the whole batch, not just its last operation.
        task = asyncio.create_task(append_batch(CrashPool(pool, "before_commit"),
                                                board, STUDENT, second, authorize=allow))
        await asyncio.wait_for(entered.wait(), 10)
        started = await hard_restart(started)
        task = None
        assert await _ink_crash_state(pool, board) == original
        committed_receipts = await append_batch(pool, board, STUDENT, second, authorize=allow)
        assert [r.sequence for r in committed_receipts] == [4, 5, 6]
        assert not any(r.duplicate for r in committed_receipts)

        # Storage COMMIT returned, but simulate the caller losing its ACK.
        # The exact same IDs must return old receipts, even after WAL recovery.
        committed = await _ink_crash_state(pool, board)
        assert committed[:2] == ((6, 0), (6, 6, 2))
        started = await hard_restart(started)
        assert await _ink_crash_state(pool, board) == committed
        replayed = await append_batch(pool, board, STUDENT, second, authorize=allow)
        assert [(r.sequence, r.duplicate) for r in replayed] == [(4, True), (5, True), (6, True)]

        # Kill after the actual checkpoint UPDATE + covered log DELETE,
        # before transaction exit: both changes must roll back together.
        entered.clear()
        release.clear()
        task = asyncio.create_task(compact(CrashPool(pool, "checkpoint_before_commit"), board))
        await asyncio.wait_for(entered.wait(), 10)
        started = await hard_restart(started)
        task = None
        assert await _ink_crash_state(pool, board) == committed
        assert await compact(pool, board)
        checkpointed = await _ink_crash_state(pool, board)
        assert checkpointed[:2] == ((6, 6), (0, 6, 2))
        assert checkpointed[2] == committed[2]

        # A committed checkpoint must survive a further hard database crash.
        await hard_restart(started)
        assert await _ink_crash_state(pool, board) == checkpointed
        again = await append_batch(pool, board, STUDENT, second, authorize=allow)
        assert [(r.sequence, r.duplicate) for r in again] == [(4, True), (5, True), (6, True)]
        room = await recover(pool, board)
        assert room.get("a").all_points() == [(0, 0), (2, 3)]
        assert room.get("b").all_points() == [(10, 11), (12, 13)]
        assert room.get("a").finished and room.get("b").finished
        await append_batch(pool, board, STUDENT, [erase("a", "after-pg-crash")], authorize=allow)
        assert (await _ink_crash_state(pool, board))[:2] == ((7, 6), (1, 7, 2))
        assert (await recover(pool, board)).get("a") is None
        print("PostgreSQL SIGKILL recovery: uncommitted batch, lost ACK, atomic checkpoint, committed checkpoint and exact receipt replay PASS", flush=True)
    finally:
        release.set()
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        if pool is not None:
            pool.terminate()
        if container_id and re.fullmatch(r"[a-f0-9]{64}", container_id):
            await docker("rm", "-f", "-v", container_id)
        elif container_id is None:
            # create may have timed out after allocating the unique name.
            # Only inspect/remove that name, never search or prune containers.
            try:
                owned = await docker("inspect", "--format", "{{.Id}}", name)
            except AssertionError:
                owned = None
            if owned and re.fullmatch(r"[a-f0-9]{64}", owned):
                await docker("rm", "-f", "-v", owned)


@pytest.mark.asyncio
async def test_shared_page_retains_immutable_prefix_across_append_not_unknown_invalidation(client,monkeypatch):
    import ink_room as module
    target=await fixture(client)
    pool=app.state.pool
    room=module.InkRoom(pool,target,poll_seconds=10)
    original=module.read_page
    fetched=asyncio.Event()
    release=asyncio.Event()
    calls=0
    checks=[]
    async def gated(*args,**kwargs):
        nonlocal calls
        calls+=1
        page=await original(*args,**kwargs)
        if calls==1:
            fetched.set()
            await release.wait()
        return page
    async def checked(conn,board,actor):
        checks.append(actor)
        await authorize_read(conn,board,actor)
    monkeypatch.setattr(module,"read_page",gated)
    pending=None
    try:
        await room.submit(TEACHER,[begin()],authorize=authorize)
        pending=asyncio.create_task(room._shared_page(TEACHER,0,checked))
        await asyncio.wait_for(fetched.wait(),5)
        # SQL read completed at head 1; append 2 before the read returns.
        await room.submit(TEACHER,[append()],authorize=authorize)
        release.set()
        first=await asyncio.wait_for(pending,5)
        assert first.head==first.next_sequence==1
        # Another subscriber whose already-authorized watermark was 1
        # can reuse this exact prefix without a second payload fetch.
        assert await room._payload_page(STUDENT,0,{"head":1}) is first
        assert calls==1
        # A genuinely fresh authorized read must see the newer head.
        second=await room._shared_page(STUDENT,0,checked)
        assert second.head==second.next_sequence==2 and calls==2
        # A known append preserves the old immutable page only for
        # readers with the matching earlier watermark.
        await room.submit(TEACHER,[finish()],authorize=authorize)
        assert await room._payload_page(TEACHER,0,{"head":2}) is second
        third=await room._shared_page(TEACHER,0,checked)
        assert third.head==third.next_sequence==3 and calls==3
        assert checks==[TEACHER,STUDENT,TEACHER]
        # Unknown invalidations still force a new payload read.
        room._invalidate()
        assert not room._pages
        assert await room._shared_page(TEACHER,0,checked) is not third
        assert calls==4
        # External compaction and revoked membership still win over
        # a non-expired cache (existing public authorization path).
        assert await compact(pool,target)
        stale=await room._shared_page(TEACHER,0,checked)
        assert stale.snapshot_required and calls==4
        async with pool.acquire() as conn:
            await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",target,STUDENT)
        from fastapi import HTTPException
        with pytest.raises(HTTPException):
            await room._shared_page(STUDENT,0,checked)
        assert calls==4
    finally:
        release.set()
        if pending is not None:
            pending.cancel()
            await asyncio.gather(pending,return_exceptions=True)
        await room.aclose()


@pytest.mark.asyncio
async def test_cached_authorized_page_does_not_wait_for_unrelated_payload_fetch(client,monkeypatch):
    import ink_room as module
    target=await fixture(client)
    room=module.InkRoom(app.state.pool,target,poll_seconds=10)
    original=module.read_page
    fetched=asyncio.Event()
    release=asyncio.Event()
    checks=[]
    calls=[]
    pending=None
    async def gated(pool,board,actor,after,**kwargs):
        calls.append(after)
        page=await original(pool,board,actor,after,**kwargs)
        if after==1:
            fetched.set()
            await release.wait()
        return page
    async def checked(conn,board,actor):
        checks.append(actor)
        await authorize_read(conn,board,actor)
    monkeypatch.setattr(module,"read_page",gated)
    try:
        for frame in (begin(),append(),finish()):
            await room.submit(TEACHER,[frame],authorize=authorize)
        cached=await room._shared_page(TEACHER,0,checked)
        assert cached.head==cached.next_sequence==3
        # A miss for cursor 1 holds the fetch lock after its real DB read.
        pending=asyncio.create_task(room._shared_page(STUDENT,1,checked))
        await asyncio.wait_for(fetched.wait(),5)
        assert room._read_lock.locked() and not pending.done()
        # The cached prefix remains sufficient for a freshly authorized
        # reader at cursor 0. It must complete before we release cursor 1.
        reused=await asyncio.wait_for(room._shared_page(TEACHER,0,checked),5)
        assert reused is cached
        assert room._read_lock.locked() and not pending.done()
        assert calls==[0,1] and checks==[TEACHER,STUDENT,TEACHER]
        release.set()
        other=await asyncio.wait_for(pending,5)
        assert other.head==other.next_sequence==3
        # Unknown invalidation still removes every cached prefix.
        room._invalidate()
        assert not room._pages
        assert await room._shared_page(TEACHER,0,checked) is not cached
        assert calls==[0,1,0]
    finally:
        release.set()
        if pending is not None:
            pending.cancel()
            await asyncio.gather(pending,return_exceptions=True)
        await room.aclose()


@pytest.mark.asyncio
async def test_combined_read_diagnostic_phase_preserves_failure_attribution():
    from ink_diagnostics import InkDiagnostics
    diag=InkDiagnostics()
    phase="read_authorize_watermark"
    async with diag.budget("read",1):
        with diag.phase(phase):
            pass
    with pytest.raises(PermissionError,match="revoked"):
        async with diag.budget("read",1):
            with diag.phase(phase):
                raise PermissionError("revoked")
    with pytest.raises(TimeoutError):
        async with diag.budget("read",.01):
            with diag.phase(phase):
                await asyncio.Event().wait()
    metrics=diag.metrics()
    assert metrics["attempts"]["live/read/other/ok/none"]["count"]==1
    assert metrics["attempts"][f"live/read/{phase}/error/none"]["count"]==1
    assert metrics["attempts"][f"live/read/{phase}/deadline/none"]["count"]==1
    assert [event["stage"] for event in metrics["events"]]==[phase,phase]
    with pytest.raises(ValueError,match="invalid_diagnostic_phase"):
        with diag.phase("unknown_phase"):
            pass


def test_room_socket_literal_diagnostic_phases_registered():
    import ast
    from ink_diagnostics import PHASES
    unknown=[]
    for filename in ("ink_room.py","ink_socket.py"):
        source=Path(__file__).with_name(filename)
        for node in ast.walk(ast.parse(source.read_text(encoding="utf-8"))):
            if (isinstance(node,ast.Call) and isinstance(node.func,ast.Attribute)
                    and node.func.attr=="phase" and isinstance(node.func.value,ast.Attribute)
                    and node.func.value.attr=="_diagnostics" and node.args
                    and isinstance(node.args[0],ast.Constant) and isinstance(node.args[0].value,str)):
                if node.args[0].value not in PHASES:
                    unknown.append((filename,node.lineno,node.args[0].value))
    assert not unknown,unknown


@pytest.mark.asyncio
async def test_fenced_watermark_real_pg_cache_revocation_and_external_checkpoint(client):
    from ink_protocol_fence import read_fenced_watermark
    from ink_room import InkRoom
    from fastapi import HTTPException
    target=await fixture(client)
    pool=app.state.pool
    room=InkRoom(pool,target,poll_seconds=10)
    calls=[]
    async def fresh(conn,board,actor):
        calls.append(actor)
        await authorize_read(conn,board,actor)
        return await read_fenced_watermark(conn,board,None)
    async def fallback(*args):
        pytest.fail("combined watermark unexpectedly fell back")
    try:
        for frame in (begin(),append(),finish()):
            await room.submit(TEACHER,[frame],authorize=authorize)
        first=await room._shared_page(STUDENT,0,fallback,read_watermark=fresh)
        assert first.head==first.next_sequence==3
        assert await room._shared_page(STUDENT,0,fallback,read_watermark=fresh) is first
        assert (await room._shared_page(STUDENT,3,fallback,read_watermark=fresh)).batches==()
        with pytest.raises(InkJournalError,match="future_read_cursor"):
            await room._shared_page(STUDENT,4,fallback,read_watermark=fresh)
        assert await compact(pool,target)
        stale=await room._shared_page(STUDENT,0,fallback,read_watermark=fresh)
        assert stale.snapshot_required and calls==[STUDENT]*5
        async with pool.acquire() as conn:
            await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",target,STUDENT)
        with pytest.raises(HTTPException):
            await room._bounded("read",lambda:room._shared_page(STUDENT,3,fallback,read_watermark=fresh))
        assert calls==[STUDENT]*6
        evidence=room.metrics()
        assert evidence["attempts"]["live/read/read_authorize_watermark/error/none"]["count"]==1
        assert evidence["events"][-1]["stage"]=="read_authorize_watermark"
    finally:
        await room.aclose()

@pytest.mark.asyncio
async def test_single_statement_fenced_session_read_real_pg(client):
    from app import jwt_claims
    from fastapi import HTTPException
    from ink_board_identity import create_ink_authenticator
    from ink_test_role_policy import allow_unlocked_test_ink
    from ink_protocol_fence import read_fenced_watermark
    target=await fixture(client)
    pool=app.state.pool
    student,_=await sign_in(client,"student@example.test")
    token=student["access_token"]
    identity=await create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink,
        require_eligible_read=True)(target,token)

    class Counted:
        def __init__(self,conn):
            self.conn=conn
            self.calls=0
        async def fetch(self,query,*args):
            self.calls+=1
            return await self.conn.fetch(query,*args)

    async def compare(epoch):
        async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
            await identity.read(conn,target,STUDENT)
            previous=await read_fenced_watermark(conn,target,epoch)
            counted=Counted(conn)
            current=await identity.read_fenced(counted,target,STUDENT,epoch)
            assert counted.calls==1
            assert current=={key:previous[key] for key in ("head","checkpoint_sequence")}
            return current

    assert await compare(None)=={"head":0,"checkpoint_sequence":0}
    await append_batch(pool,target,TEACHER,[begin(),append(),finish()],authorize=authorize)
    assert await compare(None)=={"head":3,"checkpoint_sequence":0}
    assert await compact(pool,target)
    assert await compare(None)=={"head":3,"checkpoint_sequence":3}
    # Install only the disposable test fence; do not activate any real board.
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
        await conn.execute("UPDATE boards SET ink_vnext_legacy_frozen=true,ink_vnext_pilot_epoch=7 WHERE id=$1",target)
        await conn.execute("UPDATE ink_vnext_streams SET mixed_order_auto=true,requires_pilot_epoch=true WHERE board_id=$1",target)
    assert await compare(7)=={"head":3,"checkpoint_sequence":3}
    async with pool.acquire() as conn:
        with pytest.raises(PermissionError,match="pilot_epoch_required"):
            await identity.read_fenced(Counted(conn),target,STUDENT,None)
        with pytest.raises(PermissionError,match="pilot_epoch_changed"):
            await identity.read_fenced(Counted(conn),target,STUDENT,6)
        await conn.execute("UPDATE board_members SET role='viewer' WHERE board_id=$1 AND user_id=$2",target,STUDENT)
        with pytest.raises(PermissionError,match="ink_participant_capability_changed"):
            await identity.read_fenced(Counted(conn),target,STUDENT,7)
        await conn.execute("UPDATE board_members SET role='editor' WHERE board_id=$1 AND user_id=$2",target,STUDENT)
        await conn.execute("UPDATE account_sessions SET revoked_at=now() WHERE id=$1",UUID(jwt_claims(token)["sid"]))
        with pytest.raises(HTTPException) as denied:
            await identity.read_fenced(Counted(conn),target,STUDENT,7)
        assert denied.value.status_code==401
        # Avoid leaving frozen legacy children behind for fixture teardown.
        await conn.execute("UPDATE boards SET ink_vnext_legacy_frozen=false,ink_vnext_pilot_epoch=0 WHERE id=$1",target)


def test_c3_queue_request_parser_and_exact_proof():
    from ink_queue_prefix import parse_queue_request, confirmed_watermark, MAX_SEQUENCE
    writer,nonce=uuid4(),uuid4()
    assert parse_queue_request(f"q1_{writer}_1_{nonce}")== (writer,1)
    assert parse_queue_request(f"q1_{writer}_{MAX_SEQUENCE}_{nonce}")== (writer,MAX_SEQUENCE)
    for ordinal in ("0","01","-1",str(MAX_SEQUENCE+1),"1.0","1\n"):
        assert parse_queue_request(f"q1_{writer}_{ordinal}_{nonce}") is None
    assert parse_queue_request(str(nonce)) is None
    assert parse_queue_request(None) is None
    for row in ({"total":2,"conflicts":0,"last_watermark":9},
                {"total":3,"conflicts":1,"last_watermark":9},
                {"total":3,"conflicts":0,"last_watermark":None},
                {"total":3,"conflicts":0,"last_watermark":8}):
        assert confirmed_watermark(row,3,9) is None
    assert confirmed_watermark({"total":3,"conflicts":0,"last_watermark":9},3,9)==9


@pytest.mark.asyncio
async def test_c3_server_queue_prefix_gap_lost_ack_old_profile_and_offline_suffix(client):
    import os
    from ink_journal import confirm_queue_prefix, audit_index
    from ink_queue_prefix import read_processed_prefix
    target,other=await fixture(client),await fixture(client)
    pool=app.state.pool
    writer=uuid4()
    one,two,three,four=(f"q1_{writer}_{n}_{uuid4()}" for n in range(1,5))
    def stroke(key):
        return [begin(key,key+"-begin"),finish(key,key+"-end",1)]
    async def read(conn,board,actor):
        await board_access(conn,board,actor)
    async def confirm(db,request,watermark,actor=TEACHER,board=target,observe=False):
        async with db.acquire() as conn:
            return await confirm_queue_prefix(conn,board,actor,request,watermark,authorize=read,observe=observe)
    async def submit(db,request,frames):
        return await append_batch(db,target,TEACHER,frames,authorize=authorize,request_id=request)

    old=stroke("old-prefix")
    first=await submit(pool,one,old)
    assert [r.sequence for r in first]==[1,2]
    # The server has committed, but no client ACK/retirement is assumed.
    late=await submit(pool,three,stroke("late-prefix"))
    assert [r.sequence for r in late]==[3,4]
    assert await confirm(pool,three,4,observe=True) is None
    assert not await pool.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE board_id=$1 AND retirement_observed",target)
    assert await confirm(pool,one,2)==2
    assert not await pool.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE board_id=$1 AND retirement_observed",target)
    assert await confirm(pool,one,2,observe=True)==2
    assert await confirm(pool,one,4) is None
    assert await confirm(pool,one,2,actor=STUDENT) is None
    assert await confirm(pool,one,2,board=other) is None
    async with pool.acquire() as conn:
        assert await read_processed_prefix(conn,target,TEACHER,1,one,2) is None
    # A rejected batch cannot fill the missing ordinal, even if its first
    # operation would have succeeded on its own.
    with pytest.raises(InvalidInkOperation):
        await submit(pool,two,[begin("rolled-back","rolled-start"),append("rolled-back","bad-offset",2)])
    assert await confirm(pool,three,4) is None
    assert (await recover(pool,target)).sequence==4
    await append_batch(pool,target,STUDENT,[erase("old-prefix","erase-prefix")],authorize=authorize)
    assert await compact(pool,target)
    before=await recover(pool,target)
    assert before.get("old-prefix") is None and before._tombstones["old-prefix"]==1
    # Fresh process/pool, old queued bytes, no cached proof or ACK.
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as restarted:
        repeated=await submit(restarted,one,old)
        assert [r.sequence for r in repeated]==[1,2] and all(r.duplicate for r in repeated)
        assert (await recover(restarted,target)).snapshot()==before.snapshot()
        assert await confirm(restarted,one,2)==2
        assert await confirm(restarted,three,4) is None
        new=await submit(restarted,two,stroke("new-offline"))
        assert [r.sequence for r in new]==[6,7] and not any(r.duplicate for r in new)
        assert await confirm(restarted,three,4)==4
        suffix=await submit(restarted,four,stroke("new-suffix"))
        assert [r.sequence for r in suffix]==[8,9]
        assert await confirm(restarted,four,9,observe=True)==9
        assert await confirm(restarted,four,9,observe=True)==9
        assert all(r.duplicate for r in await submit(restarted,four,stroke("new-suffix")))
        after=await recover(restarted,target)
        assert after.sequence==9 and after.get("old-prefix") is None
        assert after._tombstones==before._tombstones
        assert all(after.get(key).finished for key in ("late-prefix","new-offline","new-suffix"))
        # A divergent restored profile may still submit genuinely new edits.
        # It must not be mistaken for the original immutable FIFO history.
        fork=f"q1_{writer}_3_{uuid4()}"
        changed=await submit(restarted,fork,stroke("fork-offline"))
        assert [r.sequence for r in changed]==[10,11]
        assert await confirm(restarted,three,4) is None
        assert await confirm(restarted,fork,11) is None
        assert await confirm(restarted,four,9,observe=True) is None
        assert await confirm(restarted,two,7)==7
        assert (await recover(restarted,target)).get("fork-offline").finished
        async with restarted.acquire() as conn:
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==11
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE board_id=$1",target)==4
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE board_id=$1 AND retirement_observed",target)==2
        await audit_index(restarted,target)
    print("C3 server q1 prefix: gap, exact retry, old profile, offline suffix and fork PASS")


@pytest.mark.asyncio
async def test_c3_observed_q1_prefix_does_not_exclusively_own_operation_ids(client):
    """Existing opaque IDs can be retried under another queue or no queue.

    Do not promote historical observation to a deletion fence: two verified
    queue prefixes can refer to the same individual receipts. Keep legacy
    replay semantics until an explicitly versioned exclusive namespace exists.
    """
    from ink_journal import confirm_queue_prefix, audit_index
    target=await fixture(client)
    pool=app.state.pool
    first=f"q1_{uuid4()}_1_{uuid4()}"
    alias=f"q1_{uuid4()}_1_{uuid4()}"
    old=[begin("alias-stroke","alias-begin"),finish("alias-stroke","alias-end",1)]
    async def read(conn,board,actor):
        await board_access(conn,board,actor)
    async def confirm(request):
        async with pool.acquire() as conn:
            return await confirm_queue_prefix(conn,target,TEACHER,request,2,authorize=read,observe=True)
    original=await append_batch(pool,target,TEACHER,old,authorize=authorize,request_id=first)
    assert [r.sequence for r in original]==[1,2]
    assert await confirm(first)==2
    await append_batch(pool,target,STUDENT,[erase("alias-stroke","alias-erase")],authorize=authorize)
    assert await compact(pool,target)
    before=await recover(pool,target)
    assert before.get("alias-stroke") is None
    # A different valid queue incarnation and an opaque legacy submission
    # may replay the same immutable op IDs; neither creates new operations.
    for request in (alias,None):
        replayed=await append_batch(pool,target,TEACHER,old,authorize=authorize,request_id=request)
        assert [r.sequence for r in replayed]==[1,2] and all(r.duplicate for r in replayed)
    assert await confirm(alias)==2
    assert (await recover(pool,target)).snapshot()==before.snapshot()
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE board_id=$1 AND retirement_observed",target)==2
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==3
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target)==0
    # Genuine new work is not blocked by either observed prefix.
    suffix=[begin("alias-fresh","alias-fresh-begin"),finish("alias-fresh","alias-fresh-end",1)]
    new=await append_batch(pool,target,TEACHER,suffix,authorize=authorize)
    assert [r.sequence for r in new]==[4,5] and not any(r.duplicate for r in new)
    after=await recover(pool,target)
    assert after.get("alias-fresh").finished and after.get("alias-stroke") is None
    assert after._tombstones==before._tombstones
    await audit_index(pool,target)
    print("C3 q1 alias boundary: two observed queue prefixes share receipts; opaque retry and fresh suffix preserved PASS")


@pytest.mark.asyncio
async def test_c3_bound_draw_packed_replay_after_compaction(client):
    import os
    from ink_draw_receipts import draw_ids
    from ink_journal import confirm_queue_prefix, audit_index

    board = await fixture(client)
    pool = app.state.pool
    writer = uuid4()
    one, two, three = (f"q1_{writer}_{n}_{uuid4()}" for n in (1, 2, 3))

    def packet(request, key):
        first, last = draw_ids(board, STUDENT, None, request, 2)
        return [begin(key, first), finish(key, last, 1)]

    async def send(request, ops, db=pool, actor=STUDENT):
        return await append_batch(db, board, actor, ops, request_id=request, authorize=authorize)

    async def access(conn, target, uid):
        await authorize(conn, target, uid, None, None, False)

    async def confirm(request, through, writer_access=access):
        async with pool.acquire() as conn:
            return await confirm_queue_prefix(conn, board, STUDENT, request, through,
                authorize=access, observe=True, authorize_writer=writer_access)

    async def count():
        return await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND queue_bound", board)

    old, next_draw, suffix = packet(one, "old"), packet(two, "two"), packet(three, "suffix")
    receipts = await send(one, old)
    assert [r.sequence for r in receipts] == [1, 2]
    await append_batch(pool, board, TEACHER, [erase("old","erase-old"),
        {"type":"discard_undo","op_id":"discard-old","stroke_id":"old","generation":1}], authorize=authorize)
    assert await compact(pool, board)
    assert await count() == 2  # committed and checkpointed, no post-IDB report
    assert await confirm(two, 2) is None and await confirm(one, 1) is None
    assert await count() == 2
    async def denied(*args):
        raise PermissionError("revoked")
    with pytest.raises(PermissionError, match="revoked"):
        await confirm(one, 2, denied)
    assert await count() == 2
    assert not await pool.fetchval("SELECT retirement_observed FROM ink_vnext_queue_batches WHERE board_id=$1",board)
    before = await recover(pool, board)
    assert before.get("old") is None and before._tombstones["old"] == 1
    # A corrupt witness must roll back both DELETE and observation, even
    # after DELETE RETURNING has already removed all matching receipts.
    digest=await pool.fetchval("SELECT batch_digest FROM ink_vnext_queue_batches WHERE board_id=$1",board)
    await pool.execute("UPDATE ink_vnext_queue_batches SET batch_digest=$2 WHERE board_id=$1",board,"0"*64)
    with pytest.raises(ValueError,match="draw_receipt_mismatch"):
        await confirm(one, 2)
    assert await count() == 2
    assert not await pool.fetchval("SELECT retirement_observed OR packed FROM ink_vnext_queue_batches WHERE board_id=$1",board)
    await pool.execute("UPDATE ink_vnext_queue_batches SET batch_digest=$2 WHERE board_id=$1",board,digest)
    assert await confirm(one, 2) == 2 and await count() == 0
    assert await confirm(one, 2) == 2  # retirement response lost
    async with asyncpg.create_pool(os.environ["DATABASE_URL"], min_size=1, max_size=2) as fresh:
        late = await send(one, old, fresh)
        assert [(r.sequence,r.duplicate) for r in late] == [(1,True),(2,True)]
        assert (await recover(fresh, board)).snapshot() == before.snapshot()
        for alias in (None, "legacy", f"q1_{uuid4()}_1_{uuid4()}", two):
            with pytest.raises(InkJournalError, match="draw_queue_scope_mismatch"):
                await send(alias, old, fresh)
        with pytest.raises(InkJournalError, match="draw_queue_scope_mismatch"):
            await send(one, old, fresh, TEACHER)
        with pytest.raises(InkJournalError, match="draw_queue_scope_mismatch"):
            await send(one, old[:1], fresh)
        with pytest.raises(InkJournalError, match="operation_id_conflict"):
            await send(one, [{**old[0], "color":"#000000"}, old[1]], fresh)
        for target, epoch in ((uuid4(),None),(board,1)):
            forged=[{**op,"op_id":key} for op,key in zip(old,draw_ids(target,STUDENT,epoch,one,2))]
            with pytest.raises(InkJournalError, match="draw_queue_scope_mismatch"):
                await send(one, forged, fresh)
        with pytest.raises(asyncpg.CheckViolationError):
            # A rolled-back server does not know how to pack or reconstruct.
            await fresh.execute("""INSERT INTO ink_vnext_receipts(board_id,actor,op_id,sequence,digest)
                VALUES($1,$2,$3,1,$4)""", board, STUDENT, old[0]["op_id"], "0"*64)
        await fresh.execute("UPDATE board_members SET role='viewer' WHERE board_id=$1 AND user_id=$2", board, STUDENT)
        with pytest.raises(PermissionError, match="read_only"):
            await send(one, old, fresh)
        with pytest.raises(PermissionError, match="read_only"):
            await send(one, [{**old[0], "color":"#000000"}, old[1]], fresh)
        await fresh.execute("UPDATE board_members SET role='editor' WHERE board_id=$1 AND user_id=$2", board, STUDENT)
        assert [r.sequence for r in await send(two, next_draw, fresh)] == [5,6]
        assert await compact(fresh, board)
        proof, retry, new = await asyncio.gather(confirm(two,6), send(two,next_draw), send(three,suffix,fresh))
        assert proof==6 and all(r.duplicate for r in retry)
        assert [r.sequence for r in new] == [7,8] and await count()==2
        # A fork can never invalidate the exact old packed receipt.
        fork=f"q1_{writer}_1_{uuid4()}"
        assert not any(r.duplicate for r in await send(fork, packet(fork,"fork")))
        assert await confirm(three,8) is None
        assert all(r.duplicate for r in await send(one,old,fresh))
        state=await recover(fresh,board)
        assert state.sequence==10 and state.get("old") is None and state.get("suffix").finished
        await audit_index(fresh,board)
    print("C3 D2: individual receipts removed, exact retry, alias refusal, fork and concurrent suffix PASS")


@pytest.mark.asyncio
async def test_c3_pack_window_is_atomic_across_batches_and_resumes_after_lost_reply(client):
    from ink_draw_receipts import draw_ids
    from ink_journal import confirm_queue_prefix, audit_index

    board = await fixture(client)
    pool = app.state.pool
    writer = uuid4()
    packets = []
    end = 0

    async def access(conn, target, uid):
        await authorize(conn, target, uid, None, None, False)

    async def submit(request, ops):
        return await append_batch(pool, board, STUDENT, ops, request_id=request, authorize=authorize)

    # Ordinals do not imply journal ordering. Interleave a different author
    # and commit the first two requests out of order.
    for n in [2, 1, *range(3, 34)]:
        key = f"pack-{n}"
        request = f"q1_{writer}_{n}_{uuid4()}"
        count = 2 + n % 2
        ids = draw_ids(board, STUDENT, None, request, count)
        ops = [begin(key, ids[0])]
        if count == 3:
            ops.append(append(key, ids[1], 1, [[12, 14]]))
        ops.append(finish(key, ids[-1], count - 1))
        receipts = await submit(request, ops)
        end = receipts[-1].sequence
        packets.append((request, ops, [r.sequence for r in receipts]))
        if n == 7:
            await append_batch(pool, board, TEACHER, [erase(key, "remove-seven")], authorize=authorize)
    assert await compact(pool, board)
    async def confirm():
        async with pool.acquire() as conn:
            return await confirm_queue_prefix(conn, board, STUDENT, request, end,
                authorize=access, observe=True, authorize_writer=access, report_packing=True)

    async def counts():
        return tuple(await pool.fetchrow("""SELECT
            (SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND queue_bound),
            count(*) FILTER (WHERE packed),count(*) FILTER (WHERE retirement_observed)
            FROM ink_vnext_queue_batches WHERE board_id=$1""", board))

    # A bad digest at the far end must undo every earlier deletion.
    digest = await pool.fetchval("SELECT batch_digest FROM ink_vnext_queue_batches WHERE board_id=$1 AND ordinal=32", board)
    change = "UPDATE ink_vnext_queue_batches SET batch_digest=$2 WHERE board_id=$1 AND ordinal=32"
    await pool.execute(change, board, "0"*64)
    with pytest.raises(ValueError, match="draw_receipt_mismatch"):
        await confirm()
    assert await counts() == (83, 0, 0)
    await pool.execute(change, board, digest)
    # A missing update must not leave the deleted receipts unprotected.
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("""CREATE FUNCTION pg_temp.skip_one_pack() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF NEW.ordinal=32 AND NEW.packed THEN RETURN NULL; END IF;
                RETURN NEW;
            END $$;
            CREATE TRIGGER skip_one_pack BEFORE UPDATE OF packed ON ink_vnext_queue_batches
            FOR EACH ROW EXECUTE FUNCTION pg_temp.skip_one_pack()""")
        try:
            with pytest.raises(ValueError, match="draw_receipt_mismatch"):
                await confirm_queue_prefix(conn, board, STUDENT, request, end,
                    authorize=access, observe=True, authorize_writer=access)
        finally:
            await conn.execute("DROP TRIGGER skip_one_pack ON ink_vnext_queue_batches")
    assert await counts() == (83, 0, 0)
    assert await confirm() == (end, True, False)  # 33rd eligible batch remains
    assert await counts() == (3, 32, 1)
    assert await confirm() == (end, False, False)  # same claim, no new edits needed
    assert await counts() == (0, 33, 1)
    assert await confirm() == (end, False, False)  # response lost after final COMMIT
    assert await counts() == (0, 33, 1)
    for old_request, old_ops, expected in reversed(packets):
        replay = await submit(old_request, old_ops)
        assert [r.sequence for r in replay] == expected and all(r.duplicate for r in replay)
    state = await recover(pool, board)
    assert state.sequence == end and state.get("pack-7") is None
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1", board) == 1
    await audit_index(pool, board)


@pytest.mark.asyncio
async def test_c3_observed_draws_wait_for_future_checkpoint_without_new_claim(client):
    from ink_draw_receipts import draw_ids
    from ink_journal import confirm_queue_prefix, audit_index

    board = await fixture(client)
    pool = app.state.pool
    writer = uuid4()
    request = f"q1_{writer}_1_{uuid4()}"
    ids = draw_ids(board, STUDENT, None, request, 2)
    ops = [begin("deferred-draw", ids[0]), finish("deferred-draw", ids[1], 1)]

    async def access(conn, target, uid):
        await authorize(conn, target, uid, None, None, False)

    async def confirm(key=request, claimed=2, observe=True):
        async with pool.acquire() as conn:
            return await confirm_queue_prefix(conn, board, STUDENT, key, claimed,
                authorize=access, observe=observe, authorize_writer=access, report_packing=True)

    original = await append_batch(pool, board, STUDENT, ops, request_id=request, authorize=authorize)
    assert [r.sequence for r in original] == [1, 2]
    assert await pool.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1", board) == 0
    assert await confirm(observe=False) == (2, False, False)
    assert await confirm(claimed=1) == (None, False, False)
    assert await confirm() == (2, False, True)
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND queue_bound", board) == 2
    # Another writer creates a checkpoint, without any further local input
    # or changing the exact retired-prefix claim from the browser.
    await append_batch(pool, board, TEACHER, [erase("deferred-draw", "deferred-erase")], authorize=authorize)
    assert await compact(pool, board)
    before = await recover(pool, board)
    assert before.get("deferred-draw") is None
    assert await confirm() == (2, False, False)
    assert await confirm() == (2, False, False)
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND queue_bound", board) == 0
    replayed = await append_batch(pool, board, STUDENT, ops, request_id=request, authorize=authorize)
    assert [r.sequence for r in replayed] == [1, 2] and all(r.duplicate for r in replayed)
    assert (await recover(pool, board)).snapshot() == before.snapshot()
    # An unbound q1 receipt must never ask the client to keep polling for GC.
    legacy = f"q1_{writer}_2_{uuid4()}"
    tail = await append_batch(pool, board, STUDENT,
        [begin("legacy-deferred", "ordinary-id"), finish("legacy-deferred", "ordinary-finish", 1)],
        request_id=legacy, authorize=authorize)
    assert await confirm(legacy, tail[-1].sequence) == (tail[-1].sequence, False, False)
    await audit_index(pool, board)
    print("C3 delayed checkpoint: unchanged observed prefix packs after later compact, exact replay, no resurrection PASS")


@pytest.mark.asyncio
async def test_c3_prefix_observation_never_replaces_exact_rows_after_damage(client):
    """Fast rejection must not turn a historical observation into GC proof."""
    from ink_journal import confirm_queue_prefix
    from ink_queue_prefix import read_processed_prefix

    board=await fixture(client)
    pool=app.state.pool
    writer=uuid4()
    one,two,three=(f"q1_{writer}_{n}_{uuid4()}" for n in range(1,4))
    async def read(conn,target,actor):
        await board_access(conn,target,actor)
    async def submit(request,key):
        return await append_batch(pool,board,TEACHER,
            [begin(key,key+"-b"),finish(key,key+"-f",1)],authorize=authorize,request_id=request)
    async def confirm(request,watermark):
        async with pool.acquire() as conn:
            return await confirm_queue_prefix(conn,board,TEACHER,request,watermark,authorize=read,observe=True)
    for key,request in (("fast-prefix-a",one),("fast-prefix-b",two),("fast-prefix-c",three)):
        await submit(request,key)
    assert await confirm(three,6)==6
    assert await confirm(three,5) is None
    assert await confirm(f"q1_{writer}_3_{uuid4()}",6) is None
    assert await confirm(f"q1_{writer}_9007199254740991_{uuid4()}",6) is None
    # A conflict at an earlier ordinal invalidates the previously observed
    # prefix without denying a genuinely new edit from a restored profile.
    await submit(f"q1_{writer}_2_{uuid4()}","fast-prefix-fork")
    assert await confirm(three,6) is None
    assert await confirm(one,2)==2
    assert (await recover(pool,board)).get("fast-prefix-fork").finished
    # Disposable corruption witness: roll back the mutation. Do not rely on
    # an old positive observation to skip checking all actual prefix rows.
    class UndoWitness(Exception):
        pass
    with pytest.raises(UndoWitness):
        async with pool.acquire() as conn, conn.transaction():
            await conn.execute("SELECT head FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE",board)
            await conn.execute("""UPDATE ink_vnext_queue_batches SET conflicted=false
                WHERE board_id=$1 AND actor=$2 AND writer=$3 AND ordinal=2""",board,TEACHER,writer)
            assert await read_processed_prefix(conn,board,TEACHER,None,three,6)==6
            await conn.execute("""DELETE FROM ink_vnext_queue_batches
                WHERE board_id=$1 AND actor=$2 AND writer=$3 AND ordinal=1""",board,TEACHER,writer)
            assert await read_processed_prefix(conn,board,TEACHER,None,three,6) is None
            raise UndoWitness()
    assert await confirm(three,6) is None
    assert await confirm(one,2)==2
    print("C3 prefix: exact terminal, indexed fork rejection, gap after historical observation PASS")


@pytest.mark.asyncio
async def test_c3_prune_observed_fork_suffix_atomic_replay_and_rollback(client):
    """Physical q1 evidence cleanup: no change to receipt or identity storage."""
    import os
    from ink_draw_receipts import draw_ids
    from ink_journal import confirm_queue_prefix, audit_index
    from test_ink_operations import restore

    board = await fixture(client)
    pool = app.state.pool
    writer = uuid4()
    one,two,three,four,five,six = (f"q1_{writer}_{n}_{uuid4()}" for n in range(1,7))
    alias = f"q1_{uuid4()}_1_{uuid4()}"
    def draw(key):
        return [begin(key,key+"-b"),finish(key,key+"-f",1)]
    async def send(request, frames, db=pool):
        return await append_batch(db,board,TEACHER,frames,authorize=authorize,request_id=request)
    async def access(conn,target,actor):
        await authorize(conn,target,actor,None,None,False)
    async def confirm(request, through, db=pool, pack=False):
        async with db.acquire() as conn:
            return await confirm_queue_prefix(conn,board,TEACHER,request,through,
                authorize=access,observe=True,authorize_writer=access if pack else None)
    async def rows(db=pool):
        return [tuple(row) for row in await db.fetch("""SELECT ordinal,conflicted,retirement_observed,
            draw_count,packed FROM ink_vnext_queue_batches
            WHERE board_id=$1 AND actor=$2 AND epoch=0 AND writer=$3 ORDER BY ordinal""",
            board,TEACHER,writer)]

    await send(one,draw("gc-anchor"))
    old = draw("gc-old")
    old_ack = await send(two,old)
    assert await confirm(two,old_ack[-1].sequence)==old_ack[-1].sequence
    # Mixed duplicate/new operations, still using arbitrary legacy IDs.
    mixed = [old[1],*draw("gc-mixed")]
    mixed_ack = await send(three,mixed)
    assert mixed_ack[0].duplicate and not any(r.duplicate for r in mixed_ack[1:])
    assert await confirm(three,mixed_ack[-1].sequence)==mixed_ack[-1].sequence
    d2 = [{**frame,"op_id":op_id} for frame,op_id in
          zip(draw("gc-d2"),draw_ids(board,TEACHER,None,four,2))]
    d2_ack = await send(four,d2)
    assert await compact(pool,board)
    assert await confirm(four,d2_ack[-1].sequence,pack=True)==d2_ack[-1].sequence
    await send(five,draw("gc-unconfirmed"))
    assert all(r.duplicate for r in await send(alias,old))
    assert await confirm(alias,old_ack[-1].sequence)==old_ack[-1].sequence
    assert [r[0] for r in await rows()]==[1,2,3,4,5]
    assert (await rows())[3]==(4,False,True,2,True)
    # A genuine fork invalidates every confirmation >= 1 but not the exact
    # operation receipts, including the already packed D2 receipt.
    fork = f"q1_{writer}_1_{uuid4()}"
    await send(fork,draw("gc-fork"))
    await send(None,[erase("gc-old","gc-erase")])
    before = await recover(pool,board)
    assert before.get("gc-old") is None and before._tombstones["gc-old"]==1
    assert await confirm(two,old_ack[-1].sequence) is None
    original_rows = await rows()
    old_checkpoint = await pool.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",board)
    old_tail = await pool.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",board)
    old_receipts = await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)
    # Force failure after the checkpoint update and covered-log DELETE.
    # An AFTER DELETE trigger ensures the q1 deletion itself is rolled back too.
    async with pool.acquire() as conn:
        await conn.execute("""CREATE FUNCTION c3_fail_q1_prune() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'injected q1 prune failure'; END; $$;
            CREATE TRIGGER c3_fail_q1_prune AFTER DELETE ON ink_vnext_queue_batches
            FOR EACH ROW EXECUTE FUNCTION c3_fail_q1_prune();""")
    try:
        with pytest.raises(asyncpg.PostgresError,match="injected q1 prune failure"):
            await compact(pool,board)
        assert await rows()==original_rows
        assert await pool.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",board)==old_checkpoint
        assert await pool.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",board)==old_tail
        assert (await recover(pool,board)).snapshot()==before.snapshot()
    finally:
        async with pool.acquire() as conn:
            await conn.execute("""DROP TRIGGER c3_fail_q1_prune ON ink_vnext_queue_batches;
                DROP FUNCTION c3_fail_q1_prune();""")
    # Race real independent pool transactions; either checkpoint may win.
    pending = draw("gc-offline")
    installed,new = await asyncio.gather(compact(pool,board),send(six,pending))
    assert installed and not any(r.duplicate for r in new)
    assert [r[0] for r in await rows()]==[1,4,5,6]
    assert (await rows())[0][1] and (await rows())[1]==(4,False,True,2,True)
    assert not (await rows())[2][2] and not (await rows())[3][2]
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==old_receipts+2
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE board_id=$1 AND request_id=$2",board,alias)==1
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id='gc-old' AND erased",board)==1
    after = await recover(pool,board)
    assert after.get("gc-old") is None and after.get("gc-offline").finished
    # No cached state. append_batch and prefix proof are the unchanged
    # predecessor paths, so the former binary can also reinsert q1 evidence.
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as fresh:
        for request,frames,expected in ((two,old,old_ack),(three,mixed,mixed_ack),
                                        (four,d2,d2_ack),(six,pending,new),(None,old,old_ack)):
            replayed = await send(request,frames,fresh)
            assert [(r.op_id,r.sequence,r.duplicate) for r in replayed]==[
                (r.op_id,r.sequence,True) for r in expected]
        assert [r[0] for r in await rows(fresh)]==[1,2,3,4,5,6]
        assert not (await rows(fresh))[1][2] and not (await rows(fresh))[2][2]
        assert await confirm(two,old_ack[-1].sequence,fresh) is None
        assert await confirm(three,mixed_ack[-1].sequence,fresh) is None
        assert await confirm(alias,old_ack[-1].sequence,fresh)==old_ack[-1].sequence
        assert (await recover(fresh,board)).snapshot()==after.snapshot()
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await send(None,[{**old[0],"color":"#000000"}],fresh)
        with pytest.raises(InvalidInkOperation,match="stroke_identity_conflict"):
            await send(None,[begin("gc-old","gc-fresh-id")],fresh)
        undo = restore("gc-old","gc-undo",2)
        redo = {**erase("gc-old","gc-redo"),"generation":2}
        await send(None,[undo],fresh)
        assert (await recover(fresh,board)).get("gc-old").all_points()==[(0,0)]
        await send(None,[redo],fresh)
        assert await compact(fresh,board)
        state = await recover(fresh,board)
        assert state.get("gc-old") is None and state._tombstones["gc-old"]==2
        assert state.get("gc-offline").finished
        await audit_index(fresh,board)
    print("C3 fork suffix: physical q1 DELETE, atomic failure, concurrent suffix, exact retry and history PASS")


@pytest.mark.asyncio
async def test_c3_prune_observed_fork_suffix_window_preserves_unobserved(client):
    from ink_journal import confirm_queue_prefix, audit_index
    board = await fixture(client)
    pool = app.state.pool
    writer = uuid4()
    async def access(conn,target,actor):
        await authorize(conn,target,actor,None,None,False)
    for ordinal in range(1,36):
        request=f"q1_{writer}_{ordinal}_{uuid4()}"
        key=f"gc-window-{ordinal}"
        ack=await append_batch(pool,board,TEACHER,[begin(key,key+"-b"),finish(key,key+"-f",1)],
            authorize=authorize,request_id=request)
        if 2<=ordinal<=34:
            async with pool.acquire() as conn:
                assert await confirm_queue_prefix(conn,board,TEACHER,request,ack[-1].sequence,
                    authorize=access,observe=True)==ack[-1].sequence
    await append_batch(pool,board,TEACHER,[begin("gc-window-fork","gc-window-fork-b")],
        authorize=authorize,request_id=f"q1_{writer}_1_{uuid4()}")
    assert await compact(pool,board)
    async def ordinals():
        return [r["ordinal"] for r in await pool.fetch("""SELECT ordinal FROM ink_vnext_queue_batches
            WHERE board_id=$1 AND actor=$2 AND writer=$3 ORDER BY ordinal""",board,TEACHER,writer)]
    assert await ordinals()==[1,34,35]
    await append_batch(pool,board,TEACHER,[finish("gc-window-fork","gc-window-fork-f",1)],authorize=authorize)
    assert await compact(pool,board)
    assert await ordinals()==[1,35]
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==72
    await audit_index(pool,board)


@pytest.mark.asyncio
async def test_c3_pack_directly_observed_draws_after_fork_and_checkpoint(client):
    """A later fork cannot invalidate an exact previously observed D2 witness."""
    import os
    from ink_draw_receipts import draw_ids
    from ink_journal import confirm_queue_prefix, audit_index
    from test_ink_operations import restore

    board = await fixture(client)
    pool = app.state.pool
    writer = uuid4()
    one,two,three,four = (f"q1_{writer}_{n}_{uuid4()}" for n in range(1,5))
    fork_one,fork_three = (f"q1_{writer}_{n}_{uuid4()}" for n in (1,3))
    other = f"q1_{uuid4()}_1_{uuid4()}"
    def packet(request,key):
        first,last = draw_ids(board,TEACHER,None,request,2)
        return [begin(key,first),finish(key,last,1)]
    async def send(request,frames,db=pool):
        return await append_batch(db,board,TEACHER,frames,authorize=authorize,request_id=request)
    async def access(conn,target,actor):
        await authorize(conn,target,actor,None,None,False)
    async def confirm(request,through,db=pool):
        async with db.acquire() as conn:
            return await confirm_queue_prefix(conn,board,TEACHER,request,through,
                authorize=access,observe=True,authorize_writer=access,report_packing=True)
    async def details(frames,db=pool):
        return await db.fetchval("""SELECT count(*) FROM ink_vnext_receipts
            WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[])""",
            board,TEACHER,[f["op_id"] for f in frames])
    async def witnesses(db=pool):
        return [tuple(row) for row in await db.fetch("""SELECT ordinal,conflicted,retirement_observed,packed
            FROM ink_vnext_queue_batches WHERE board_id=$1 AND actor=$2 AND epoch=0 AND writer=$3
            ORDER BY ordinal""",board,TEACHER,writer)]

    old,second,unconfirmed,divergent,divergent_three,unforked,pending = (
        packet(req,key) for req,key in ((one,"historic-old"),(two,"historic-second"),
            (three,"historic-unconfirmed"),(fork_one,"historic-fork"),
            (fork_three,"historic-fork-three"),(other,"historic-other"),(four,"historic-offline")))
    first_ack=await send(one,old)
    assert await confirm(one,2)==(2,False,True)
    second_ack=await send(two,second)
    assert await confirm(two,4)==(4,False,True)
    third_ack=await send(three,unconfirmed)
    other_ack=await send(other,unforked)
    assert await confirm(other,other_ack[-1].sequence)==(other_ack[-1].sequence,False,True)
    fork_ack=await send(fork_one,divergent)
    fork_three_ack=await send(fork_three,divergent_three)
    await send(None,[erase("historic-old","historic-erase")])
    before=await recover(pool,board)
    assert before.get("historic-old") is None
    assert await confirm(two,4)==(None,False,False)
    assert await witnesses()==[(1,True,True,False),(2,False,True,False),(3,True,False,False)]
    assert all([await details(batch)==2 for batch in (old,second,unconfirmed,divergent,divergent_three,unforked)])

    # Failure in the witness UPDATE after the exact receipt DELETE must roll
    # back both deletion and the enclosing checkpoint/log compaction.
    async with pool.acquire() as conn:
        await conn.execute("""CREATE FUNCTION c3_fail_historic_pack() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN IF NEW.packed AND NOT OLD.packed THEN
                RAISE EXCEPTION 'injected historic packing failure';
            END IF; RETURN NEW; END; $$;
            CREATE TRIGGER c3_fail_historic_pack AFTER UPDATE ON ink_vnext_queue_batches
            FOR EACH ROW EXECUTE FUNCTION c3_fail_historic_pack();""")
    try:
        with pytest.raises(asyncpg.PostgresError,match="injected historic packing failure"):
            await compact(pool,board)
        assert await witnesses()==[(1,True,True,False),(2,False,True,False),(3,True,False,False)]
        assert await details(old)==await details(second)==2
        assert await pool.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",board)==0
        assert await pool.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",board)==before.sequence
        assert (await recover(pool,board)).snapshot()==before.snapshot()
    finally:
        async with pool.acquire() as conn:
            await conn.execute("""DROP TRIGGER c3_fail_historic_pack ON ink_vnext_queue_batches;
                DROP FUNCTION c3_fail_historic_pack();""")

    installed,new=await asyncio.gather(compact(pool,board),send(four,pending))
    assert installed and not any(r.duplicate for r in new)
    assert await witnesses()==[(1,True,True,True),(2,False,True,True),(3,True,False,False),(4,False,False,False)]
    assert await details(old)==await details(second)==0
    assert all([await details(batch)==2 for batch in (unconfirmed,divergent,divergent_three,unforked,pending)])
    after=await recover(pool,board)
    assert after.get("historic-old") is None and after.get("historic-offline").finished
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as fresh:
        for req,frames,ack in ((one,old,first_ack),(two,second,second_ack),(three,unconfirmed,third_ack),
                (fork_one,divergent,fork_ack),(fork_three,divergent_three,fork_three_ack),(other,unforked,other_ack),
                (four,pending,new)):
            retry=await send(req,frames,fresh)
            assert [(r.op_id,r.sequence,r.duplicate) for r in retry]==[(r.op_id,r.sequence,True) for r in ack]
        assert (await recover(fresh,board)).snapshot()==after.snapshot()
        assert await confirm(two,4,fresh)==(None,False,False)
        with pytest.raises(InkJournalError,match="draw_queue_scope_mismatch"):
            await send(None,old,fresh)
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await send(one,[{**old[0],"color":"#000000"},old[1]],fresh)
        with pytest.raises(asyncpg.CheckViolationError):
            # The existing rollback fence also covers this packing path.
            await fresh.execute("""INSERT INTO ink_vnext_receipts(board_id,actor,op_id,sequence,digest)
                VALUES($1,$2,$3,1,$4)""",board,TEACHER,old[0]["op_id"],"0"*64)
        await send(None,[restore("historic-old","historic-undo",2)],fresh)
        assert (await recover(fresh,board)).get("historic-old").all_points()==[(0,0)]
        await send(None,[{**erase("historic-old","historic-redo"),"generation":2}],fresh)
        assert await compact(fresh,board)
        state=await recover(fresh,board)
        assert state.get("historic-old") is None and state._tombstones["historic-old"]==2
        assert state.get("historic-offline").finished
        await audit_index(fresh,board)
    print("C3 historical D2: forked prefix, exact physical packing, rollback, concurrent suffix and recovery PASS")


@pytest.mark.asyncio
async def test_c3_bound_ink_edits_mixed_batch_packing_exact_replay_and_history(client):
    """Server compatibility first: the client does not yet allocate edit D2 IDs."""
    import os
    from ink_draw_receipts import draw_ids
    from ink_journal import confirm_queue_prefix, audit_index
    from test_ink_operations import translate, restore, cut_sweep, undo_cut

    board = await fixture(client)
    pool = app.state.pool
    writer = uuid4()
    one,two,three,four = (f"q1_{writer}_{n}_{uuid4()}" for n in range(1,5))
    def bind(request,frames,actor=STUDENT,epoch=None,target=board):
        return [{**f,"op_id":op_id} for f,op_id in
                zip(frames,draw_ids(target,actor,epoch,request,len(frames)))]
    async def send(request,frames,db=pool,actor=STUDENT):
        return await append_batch(db,board,actor,frames,authorize=authorize,request_id=request)
    async def access(conn,target,actor):
        await authorize(conn,target,actor,None,None,False)
    async def confirm(request,through,db=pool):
        async with db.acquire() as conn:
            return await confirm_queue_prefix(conn,board,STUDENT,request,through,
                authorize=access,observe=True,authorize_writer=access)
    async def details(db=pool):
        return await db.fetchval("""SELECT count(*) FROM ink_vnext_receipts
            WHERE board_id=$1 AND actor=$2 AND queue_bound""",board,STUDENT)

    initial = []
    for key in ("bound-move","bound-erase","bound-cut"):
        points=[[-10,0],[10,0]] if key=="bound-cut" else [[0,0]]
        initial += [begin(key,key+"-b",points),finish(key,key+"-f",len(points))]
    await send(None,initial,actor=TEACHER)
    edits = bind(one,[translate("bound-move",dx=8,dy=2),
        erase("bound-erase"),cut_sweep("bound-cut",children=["bound-left","bound-right"])])
    # Alternate actor, epoch, board, envelope, batch order and length cannot
    # create a fresh alias for a reserved ID. Failed requests change nothing.
    for req,frames,actor in ((None,edits,STUDENT),(two,edits,STUDENT),(one,edits,TEACHER),
        (one,bind(one,edits,epoch=1),STUDENT),(one,bind(one,edits,target=uuid4()),STUDENT),
        (one,list(reversed(edits)),STUDENT),(one,edits[:2],STUDENT),
        (one,[edits[0],{**edits[1],"op_id":"opaque-edit"},edits[2]],STUDENT)):
        with pytest.raises(InkJournalError,match="draw_queue_scope_mismatch"):
            await send(req,frames,actor=actor)
    # A rejected second operation rolls back the valid translate and its ID.
    bad = bind(one,[translate("bound-move",dx=8,dy=2),erase("missing")])
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        await send(one,bad)
    assert (await recover(pool,board)).sequence==6 and await details()==0
    assert not await pool.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_queue_batches WHERE board_id=$1)",board)

    ack=await send(one,edits)
    assert [r.sequence for r in ack]==[7,8,9] and not any(r.duplicate for r in ack)
    state=await recover(pool,board)
    assert state.get("bound-move").translation==(8,2)
    assert state.get("bound-erase") is None and state.get("bound-cut") is None
    assert set(state._strokes)=={"bound-move","bound-left","bound-right"}
    assert await compact(pool,board) and await details()==3
    assert await confirm(one,9)==9 and await details()==0
    assert await confirm(one,9)==9  # lost confirmation response
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==6
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",board)==0

    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as fresh:
        repeated=await send(one,edits,fresh)
        assert [(r.op_id,r.sequence,r.duplicate) for r in repeated]==[(r.op_id,r.sequence,True) for r in ack]
        assert (await recover(fresh,board)).snapshot()==state.snapshot()
        for request,frames in ((None,edits),(two,edits),(one,edits[:2])):
            with pytest.raises(InkJournalError,match="draw_queue_scope_mismatch"):
                await send(request,frames,fresh)
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await send(one,[{**edits[0],"dx":9},*edits[1:]],fresh)
        with pytest.raises(asyncpg.CheckViolationError):
            # A pre-compatibility binary cannot recreate a packed receipt.
            await fresh.execute("""INSERT INTO ink_vnext_receipts(board_id,actor,op_id,sequence,digest)
                VALUES($1,$2,$3,7,$4)""",board,STUDENT,edits[0]["op_id"],"0"*64)
        await fresh.execute("UPDATE board_members SET role='viewer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)
        with pytest.raises(PermissionError,match="read_only"):
            await send(one,edits,fresh)
        await fresh.execute("UPDATE board_members SET role='editor' WHERE board_id=$1 AND user_id=$2",board,STUDENT)

        # Undo from a new queue packet, then redo with new fragment IDs.
        undo=bind(two,[translate("bound-move",generation=2,dx=-8,dy=-2),
            restore("bound-erase"),undo_cut("bound-cut")])
        undone=await send(two,undo,fresh)
        assert [r.sequence for r in undone]==[10,11,12]
        restored=await recover(fresh,board)
        assert restored.get("bound-move").translation==(0,0)
        assert restored.get("bound-erase").generation==2
        assert restored.get("bound-cut").all_points()==[(-10,0),(10,0)]
        assert "bound-left" in restored._tombstones and "bound-right" in restored._tombstones
        assert await compact(fresh,board)
        redo=bind(three,[translate("bound-move",generation=3,dx=8,dy=2),
            {**erase("bound-erase"),"generation":2},
            cut_sweep("bound-cut",generation=2,children=["bound-left2","bound-right2"])])
        proof,redone=await asyncio.gather(confirm(two,12),send(three,redo,fresh))
        assert proof==12 and [r.sequence for r in redone]==[13,14,15]
        assert await details(fresh)==3
        assert await compact(fresh,board)
        assert await confirm(three,15,fresh)==15 and await details(fresh)==0
        # A new ordinary offline draw may still be applied exactly once.
        pending=bind(four,[begin("bound-offline","unused"),finish("bound-offline","unused2",1)])
        new=await send(four,pending,fresh)
        assert [r.sequence for r in new]==[16,17]
        for request,frames,expected in ((one,edits,ack),(two,undo,undone),(three,redo,redone),(four,pending,new)):
            retry=await send(request,frames,fresh)
            assert [(r.op_id,r.sequence,r.duplicate) for r in retry]==[(r.op_id,r.sequence,True) for r in expected]
        final=await recover(fresh,board)
        assert final.sequence==17 and final.get("bound-move").translation==(8,2)
        assert final.get("bound-erase") is None and final.get("bound-cut") is None
        assert final.get("bound-offline").finished
        assert set(final._strokes)=={"bound-move","bound-left2","bound-right2","bound-offline"}
        assert await compact(fresh,board)
        assert (await recover(fresh,board)).snapshot()==final.snapshot()
        await audit_index(fresh,board)
    print("C3 bound edits: mixed operation receipts physically packed, exact retries, undo/redo, fresh suffix PASS")


@pytest.mark.asyncio
async def test_single_append_combined_writes_rollback_at_queue_witness(client,monkeypatch):
    """Late failure must roll back both projections, log, receipt and stream counters."""
    import ink_journal as journal
    from ink_draw_receipts import draw_ids
    target=await fixture(client)
    pool=app.state.pool
    await append_batch(pool,target,TEACHER,[begin()],authorize=authorize)
    request=f"q1_{uuid4()}_1_{uuid4()}"
    operation=append(op=draw_ids(target,TEACHER,None,request,1)[0],points=[[-3,7],[9,-4]])
    async def submit():
        return (await append_batch(pool,target,TEACHER,[operation],authorize=authorize,request_id=request))[0]
    real=journal.record_processed_batch
    async def abort(conn,*args,**kwargs):
        await real(conn,*args,**kwargs)
        assert await conn.fetchval("SELECT head FROM ink_vnext_streams WHERE board_id=$1",target)==2
        raise RuntimeError("abort_after_queue_witness")
    with monkeypatch.context() as patch:
        patch.setattr(journal,"record_processed_batch",abort)
        with pytest.raises(RuntimeError,match="abort_after_queue_witness"):
            await submit()
    assert await pool.fetchval("SELECT point_count FROM ink_vnext_strokes WHERE board_id=$1",target)==1
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",target)==1
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",target)==1
    assert await pool.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE board_id=$1",target)==0
    await journal.audit_index(pool,target)
    receipt=await submit()
    assert receipt.sequence==2 and not receipt.duplicate
    assert await compact(pool,target)
    assert (await submit()).duplicate
    await append_batch(pool,target,TEACHER,[finish(offset=3)],authorize=authorize)
    restored=await recover(pool,target)
    assert restored.sequence==3 and restored.get("a").all_points()==[(0,0),(-3,7),(9,-4)]
    await journal.audit_index(pool,target)


@pytest.mark.asyncio
async def test_exact_terminal_sweep_has_no_receipt_but_preserves_q1_prefix(client, monkeypatch):
    import ink_journal as journal
    from ink_draw_receipts import draw_ids
    from ink_journal import InkRejectedSweep
    from ink_queue_prefix import read_processed_prefix
    from test_ink_operations import cut_sweep

    board = await fixture(client)
    pool = app.state.pool
    writer = uuid4()
    req1, req2, unknown = [f"q1_{writer}_{i}_{uuid4()}" for i in range(1,4)]
    lose_id = draw_ids(board, STUDENT, None, req1, 1)[0]
    follow_id = draw_ids(board, STUDENT, None, req2, 1)[0]
    await append_batch(pool, board, TEACHER, [begin(points=[[-90,0],[90,0]]), finish()], authorize=authorize)
    loser = cut_sweep(op=lose_id, children=["o1","o2"], x=40, end_x=40)
    await append_batch(pool, board, TEACHER, [cut_sweep(op="winner", children=["w1","w2"], x=-40,end_x=-40)], authorize=authorize)
    before = (await recover(pool, board)).snapshot()
    with pytest.raises(InvalidInkOperation, match="missing_or_stale_stroke"):
        await append_batch(pool, board, STUDENT, [loser], authorize=authorize, request_id=req1)
    with pytest.raises(InvalidInkOperation, match="missing_or_stale_stroke"):
        await append_batch(pool,board,STUDENT,[loser],authorize=authorize,request_id=req1,
            terminal_sweep=True,record_terminal_sweeps=False)
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_queue_batches WHERE request_id=$1)",req1)
    save_rejection = journal.record_rejected_sweep
    async def fail_before_commit(conn,*args,**kwargs):
        assert await save_rejection(conn,*args,**kwargs)
        assert await conn.fetchval("SELECT rejected_sweep FROM ink_vnext_queue_batches WHERE request_id=$1",req1)
        raise RuntimeError("abort_after_negative_durable_write")
    with monkeypatch.context() as patch:
        patch.setattr(journal,"record_rejected_sweep",fail_before_commit)
        with pytest.raises(RuntimeError,match="abort_after_negative_durable_write"):
            await append_batch(pool, board, STUDENT, [loser], authorize=authorize, request_id=req1, terminal_sweep=True)
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_queue_batches WHERE request_id=$1)",req1)
    assert (await recover(pool, board)).snapshot()==before
    dropped = await append_batch(pool, board, STUDENT, [loser], authorize=authorize, request_id=req1, terminal_sweep=True)
    assert dropped == InkRejectedSweep(before["sequence"])
    assert (await recover(pool, board)).snapshot() == before
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND op_id=$2", board, lose_id) == 0
        rejected_row=await conn.fetchrow("""SELECT receipt_through,rejected_observed_head
            FROM ink_vnext_queue_batches WHERE request_id=$1 AND rejected_sweep""",req1)
        assert tuple(rejected_row.values())==(0,dropped.observed_head)
        # Some rollback clients may not know the rejection column. Even
        # their positive-only watermark domain excludes the stored zero.
        assert await conn.fetchval("""SELECT count(*) FROM ink_vnext_queue_batches
            WHERE request_id=$1 AND receipt_through BETWEEN 1 AND 9007199254740991""",req1)==0
        assert await read_processed_prefix(conn, board, STUDENT, None, req1, dropped.observed_head) is None
    drawn = await append_batch(pool, board, STUDENT, [begin("new-stroke", follow_id, [[2,12]])], authorize=authorize, request_id=req2)
    assert not drawn[0].duplicate
    async with pool.acquire() as conn:
        assert await read_processed_prefix(conn, board, STUDENT, None, req2, drawn[0].sequence) == drawn[0].sequence
    await compact(pool, board)
    assert await append_batch(pool, board, STUDENT, [loser], authorize=authorize, request_id=req1, terminal_sweep=True) == dropped
    assert await append_batch(pool,board,STUDENT,[loser],authorize=authorize,request_id=req1,
        terminal_sweep=True,record_terminal_sweeps=False)==dropped
    with pytest.raises(InkJournalError, match="operation_id_conflict"):
        await append_batch(pool, board, STUDENT, [{**loser,"x":35}], authorize=authorize, request_id=req1, terminal_sweep=True)
    bad = cut_sweep(stroke="never-existed", op=draw_ids(board, STUDENT, None, unknown, 1)[0],children=["x1","x2"])
    with pytest.raises(InvalidInkOperation, match="missing_or_stale_stroke"):
        await append_batch(pool, board, STUDENT, [bad], authorize=authorize, request_id=unknown, terminal_sweep=True)
    fork=f"q1_{writer}_1_{uuid4()}"
    fork_op=draw_ids(board,STUDENT,None,fork,1)[0]
    forked=await append_batch(pool,board,STUDENT,[begin("forked-profile",fork_op,[[12,21]])],
        authorize=authorize,request_id=fork)
    assert not forked[0].duplicate
    assert await append_batch(pool,board,STUDENT,[loser],authorize=authorize,request_id=req1,terminal_sweep=True)==dropped
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_queue_batches WHERE request_id=$1)", unknown)
        assert not await read_processed_prefix(conn,board,STUDENT,None,req2,drawn[0].sequence)
        assert not await read_processed_prefix(conn,board,STUDENT,None,fork,forked[0].sequence)
        assert await conn.fetchval("SELECT conflicted FROM ink_vnext_queue_batches WHERE request_id=$1",req1)
        await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2", board, STUDENT)
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as revoked:
        await append_batch(pool, board, STUDENT, [loser], authorize=authorize, request_id=req1, terminal_sweep=True)
    assert revoked.value.status_code==404


@pytest.mark.asyncio
async def test_two_terminal_sweeps_roll_back_live_first_target_and_check_fresh_acl(client):
    from ink_draw_receipts import draw_ids
    from ink_journal import InkRejectedSweep
    from test_ink_operations import cut_sweep

    board=await fixture(client)
    pool=app.state.pool
    request=f"q1_{uuid4()}_1_{uuid4()}"
    first,second=draw_ids(board,STUDENT,None,request,2)
    for key,y in (("live-first",0),("lost-second",20)):
        await append_batch(pool,board,TEACHER,[begin(key,"start-"+key,[[-90,y],[90,y]]),
            finish(stroke=key,op="finish-"+key)],authorize=authorize)
    winner=cut_sweep(stroke="lost-second",op="winner-two-sweeps",children=["peerL","peerR"],x=-40,y=20,end_x=-40,end_y=20)
    await append_batch(pool,board,TEACHER,[winner],authorize=authorize)
    frame=[cut_sweep(stroke="live-first",op=first,children=["firstL","firstR"],x=5,end_x=5),
           cut_sweep(stroke="lost-second",op=second,children=["secondL","secondR"],x=35,y=20,end_x=35,end_y=20)]
    before=(await recover(pool,board)).snapshot()
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        await append_batch(pool,board,STUDENT,frame,authorize=authorize,request_id=request)
    with pytest.raises(InvalidInkOperation,match="missing_or_stale_stroke"):
        await append_batch(pool,board,STUDENT,frame,authorize=authorize,request_id=request,
            terminal_sweep=True,record_terminal_sweeps=False)
    assert (await recover(pool,board)).snapshot()==before
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_queue_batches WHERE request_id=$1)",request)
    result=await append_batch(pool,board,STUDENT,frame,authorize=authorize,request_id=request,terminal_sweep=True)
    assert result==InkRejectedSweep(before["sequence"])
    assert (await recover(pool,board)).snapshot()==before
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND op_id=ANY($2::text[])",board,[first,second])==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE request_id=$1 AND rejected_sweep",request)==1
    assert await compact(pool,board)
    assert await append_batch(pool,board,STUDENT,frame,authorize=authorize,request_id=request,terminal_sweep=True)==result
    assert await append_batch(pool,board,STUDENT,frame,authorize=authorize,request_id=request,
        terminal_sweep=True,record_terminal_sweeps=False)==result
    with pytest.raises(InkJournalError,match="operation_id_conflict"):
        await append_batch(pool,board,STUDENT,[frame[0],{**frame[1],"x":30}],
            authorize=authorize,request_id=request,terminal_sweep=True)
    async def authorize_both(conn,b,a,op,current,duplicate):
        await authorize(conn,b,a,op,current,duplicate)
        if op.stroke_id=="lost-second":
            raise PermissionError("second_permission_revoked")
    with pytest.raises(PermissionError,match="second_permission_revoked"):
        await append_batch(pool,board,STUDENT,frame,authorize=authorize_both,request_id=request,terminal_sweep=True)
    assert (await recover(pool,board)).snapshot()==before


@pytest.mark.asyncio
async def test_mixed_translation_on_opt_in_uses_one_atomic_receipted_group(client):
    from ink_draw_receipts import draw_ids
    from ink_journal import confirm_queue_prefix, read_page
    from ink_public_wire import public_page

    board=await fixture(client)
    pool=app.state.pool
    writer=uuid4()
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
        await conn.execute("UPDATE boards SET ink_vnext_native=true,ink_vnext_legacy_frozen=true,ink_vnext_pilot_epoch=1 WHERE id=$1",board)
        await conn.execute("""UPDATE ink_vnext_streams SET head=1,membership_head=1,checkpoint_sequence=1,
            checkpoint='{"sequence":1,"strokes":[],"tombstones":{}}',object_pose_checkpoint='[]',
            requires_pilot_epoch=true,mixed_order_auto=true,pilot_reserved_objects=0,
            pilot_reserved_points=0,pilot_reserved_bytes=128 WHERE board_id=$1""",board)
        await conn.execute("""INSERT INTO ink_vnext_imports(board_id,source_version,source_digest,object_order,object_pose_index_ready)
            VALUES($1,1,repeat('0',64),'[]',true)""",board)
        await conn.execute("""INSERT INTO ink_vnext_mixed_orders(board_id,revision,ink_head,legacy_version,object_order,membership_head,order_slots)
            VALUES($1,1,1,1,'[]',1,'[]')""",board)

    calls=[]
    may_move=True
    async def may_write(conn,target,actor,operation,current,duplicate):
        assert (target,actor)==(board,TEACHER)
        calls.append(("ink",duplicate))
    async def may_move_shape(conn,target,actor):
        assert (target,actor)==(board,TEACHER)
        calls.append(("shape",None))
        if not may_move:
            raise PermissionError("test_shape_access_revoked")
        return "owner","owner"
    async def read(conn,target,actor):
        assert target==board and actor in (TEACHER,STUDENT)

    async def submit(frames,request=None,*,allow=True):
        return await append_batch(pool,board,TEACHER,frames,authorize=may_write,authorize_object_motion=may_move_shape,
            pilot_epoch=1,request_id=request,allow_mixed_translation=allow)

    await submit([begin("ink","ink-start",[[0,0],[10,0]]),finish("ink","ink-end")])
    await submit([{"type":"object_set","op_id":"shape-start","object_id":"shape","generation":0,"x":10,"y":20,
        "body":{"kind":"shape","createdBy":str(TEACHER),"width":100,"height":40,
                "shapeType":"rectangle","text":"","color":"#123456"}}])

    def motion(ordinal,stroke_generation=1,shape_generation=1,*,reverse=False):
        request=f"q1_{writer}_{ordinal}_{uuid4()}"
        operations=[{"type":"translate","stroke_id":"ink","generation":stroke_generation,"dx":36,"dy":72},
            {"type":"object_translate","object_id":"shape","generation":shape_generation,"x":46,"y":92}]
        if reverse: operations.reverse()
        return request,[{**op,"op_id":key} for op,key in zip(operations,draw_ids(board,TEACHER,1,request,2))]
    async def state():
        room=await recover(pool,board)
        stroke,pose=room.get("ink"),room.object_poses["shape"]
        return room.sequence,stroke.generation,stroke.translation,pose.generation,(pose.x,pose.y)
    original=await state()
    request,pair=motion(1)
    with pytest.raises(InkJournalError,match="mixed_translation_not_enabled"):
        await submit(pair,request,allow=False)
    with pytest.raises(InkJournalError,match="mixed_translation_requires_bound_request"):
        await submit([{**op,"op_id":f"old-{i}"} for i,op in enumerate(pair)])
    with pytest.raises(InkJournalError,match="duplicate_object_motion_target"):
        await submit([pair[0],{**pair[1],"object_id":"ink"}],request)
    for reverse in (False,True):
        # The first member can write before the second fails, in either order.
        stale_q,stale_ops=motion(1,stroke_generation=2 if reverse else 1,
                                 shape_generation=1 if reverse else 2,reverse=reverse)
        with pytest.raises((InkJournalError,InvalidInkOperation),match="stale"):
            await submit(stale_ops,stale_q)
        assert await state()==original
    may_move=False
    with pytest.raises(PermissionError,match="test_shape_access_revoked"):
        await submit(pair,request)
    assert await state()==original
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_queue_batches WHERE board_id=$1)",board)
        assert not await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM ink_vnext_receipts
            WHERE board_id=$1 AND queue_bound)""",board)
    may_move=True
    receipts=await submit(pair,request)
    assert [(r.sequence,r.duplicate) for r in receipts]==[(original[0]+1,False),(original[0]+2,False)]
    final=(original[0]+2,2,(36,72),2,(46,92))
    assert await state()==final
    page=await read_page(pool,board,STUDENT,original[0],authorize=read,max_records=1)
    effects=public_page(page,STUDENT,object_motion=True)["batches"]
    assert [[op["effect"]["type"] for op in batch] for batch in effects]==[["transform_stroke","object_pose"]]
    assert all("own_op_id" not in op["effect"] for op in effects[0])
    calls.clear()
    assert [r.duplicate for r in (await submit(pair,request))]==[True,True]
    assert calls==[("ink",True),("shape",None)]
    assert await compact(pool,board)
    async with pool.acquire() as conn:
        assert await confirm_queue_prefix(conn,board,TEACHER,request,final[0],authorize=read,
            pilot_epoch=1,observe=True,authorize_writer=read)==final[0]
        assert await conn.fetchval("SELECT packed FROM ink_vnext_queue_batches WHERE board_id=$1",board)
    assert [r.duplicate for r in (await submit(pair,request))]==[True,True]
    may_move=False
    with pytest.raises(PermissionError,match="test_shape_access_revoked"):
        await submit(pair,request)
    assert await state()==final

    # Same immutable group on the socket adapter: a server without opt-in
    # declines without affecting the FIFO; an opted-in server echoes both
    # effects together and ACKs exactly the two bound IDs.
    from contextlib import asynccontextmanager
    from fastapi import WebSocketDisconnect
    from ink_room import InkRoom
    from ink_socket import SocketIdentity,_serve_ink_socket
    may_move=True
    next_request,next_pair=motion(2,stroke_generation=2,shape_generation=2)
    next_pair[1].update(x=82,y=164)
    class Socket:
        headers={"origin":"fixture://mixed-translation"}
        def __init__(self):
            self.inbox=asyncio.Queue()
            self.outbox=asyncio.Queue()
        async def accept(self):
            pass
        async def receive_text(self):
            packet=await self.inbox.get()
            if packet is None:
                raise WebSocketDisconnect()
            return json.dumps(packet)
        async def send_text(self,text):
            await self.outbox.put(json.loads(text))
        async def close(self,code):
            await self.outbox.put({"type":"close","code":code})

    async def socket_attempt(enabled):
        room=InkRoom(pool,board,object_motion=True,poll_seconds=1)
        @asynccontextmanager
        async def lease():
            yield room
        async def authenticate(token):
            assert token=="fixture"
            return SocketIdentity(TEACHER,read,may_write,pilot_epoch=1,
                authorize_object_motion=may_move_shape,authorize_retirement=read)
        ws=Socket()
        task=asyncio.create_task(_serve_ink_socket(ws,pool=pool,board_id=board,acquire_room=lease,
            allowed_origins=frozenset({ws.headers["origin"]}),authenticate=authenticate,allow_mixed_translation=enabled))
        async def receive():
            frame=await asyncio.wait_for(ws.outbox.get(),5)
            assert frame["type"]!="close",frame
            return frame
        try:
            ws.inbox.put_nowait({"type":"hello","protocol":"lektrus-ink-v1","token":"fixture",
                "board_id":str(board),"pilot_epoch":1,"after":final[0],"object_motion":True})
            ready=await receive()
            assert ready["type"]=="ready" and ready.get("mixed_translation") is (True if enabled else None),ready
            assert await receive()=={"type":"caught_up","sequence":final[0]}
            ws.inbox.put_nowait({"type":"submit","request_id":next_request,"operations":next_pair})
            if not enabled:
                assert await receive()=={"type":"rejected","request_id":next_request,"reason":"mixed_translation_not_enabled"}
                assert await state()==final
            else:
                responses={packet["type"]:packet for packet in [await receive(),await receive()]}
                assert [r["op_id"] for r in responses["ack"]["receipts"]]==[op["op_id"] for op in next_pair]
                assert [[op["effect"]["type"] for op in batch] for batch in responses["operations"]["batches"]]==[
                    ["transform_stroke","object_pose"]]
                assert await state()==(final[0]+2,3,(72,144),3,(82,164))
        finally:
            ws.inbox.put_nowait(None)
            await asyncio.wait_for(task,5)
            await room.aclose()

    await socket_attempt(False)
    await socket_attempt(True)

    # The shape can become locked after both clients selected it. A write to
    # the ink member preceding that rejection must leave no durable suffix.
    latest=await recover(pool,board)
    shape=latest.object_poses["shape"]
    await submit([{"type":"object_set","op_id":"shape-lock","object_id":"shape","generation":shape.generation,
        "x":shape.x,"y":shape.y,"body":{**json.loads(shape.body),"locked":True}}])
    locked_state=await state()
    lock_request,lock_pair=motion(3,stroke_generation=3,shape_generation=4)
    lock_pair[1].update(x=118,y=236)
    with pytest.raises(PermissionError,match="protected_object"):
        await submit(lock_pair,lock_request)
    assert await state()==locked_state
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_queue_batches WHERE board_id=$1 AND ordinal=3)",board)
        assert not await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM ink_vnext_receipts
            WHERE board_id=$1 AND op_id=ANY($2::text[]))""",board,[op["op_id"] for op in lock_pair])
