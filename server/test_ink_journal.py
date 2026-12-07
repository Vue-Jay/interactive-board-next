"""Disposable PostgreSQL integration, never a production migration."""
import asyncio
import json
from pathlib import Path
from uuid import UUID

import asyncpg
import pytest

from app import app, board_access
from ink_journal import append_batch, compact, recover, InkJournalError
from ink_operations import InvalidInkOperation, InkReplay
from test_api import client, sign_in, TEACHER, STUDENT, OUTSIDER
from test_ink_operations import begin, append, finish, erase


async def authorize(conn, board_id, actor, op, current, duplicate):
    # Test admission adapter only. Actual protocol must add existing locks,
    # guest lifecycle, token/session revocation and all other policy checks.
    _, role = await board_access(conn, board_id, actor, lock=True)
    if role not in ("owner", "editor"):
        raise PermissionError("read_only")


async def fixture(client):
    _, owner = await sign_in(client,"teacher@example.test")
    board_id = UUID((await client.post("/api/v1/boards",headers=owner,json={"title":"ink vNext test"})).json()["id"])
    async with app.state.pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_journal.sql").read_text())
        await conn.execute("INSERT INTO ink_vnext_streams(board_id) VALUES($1)",board_id)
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
