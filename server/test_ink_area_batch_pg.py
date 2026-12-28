"""Reproducible, disposable native board. No latency thresholds tied to one host."""
from pathlib import Path
from statistics import median
from time import perf_counter
from uuid import UUID

import asyncpg
import pytest

from app import app
from ink_application_gateway import create_application_gateway
from ink_operations import InvalidInkOperation
from ink_journal import InkJournalError, audit_index, read_page, recover
from ink_public_wire import public_page
from ink_room import InkRoom
from ink_write_diagnostics import _active
from test_api import client, sign_in, TEACHER, STUDENT
from test_ink_journal import fixture
from test_ink_operations import begin, finish, cut_sweep


@pytest.mark.asyncio
async def test_area_32_dependent_cuts(client, monkeypatch):
    pool = app.state.pool
    teacher, owner = await sign_in(client, "teacher@example.test")
    student, _ = await sign_in(client, "student@example.test")
    await fixture(client, writer_mode=None)
    await pool.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
    gateway = create_application_gateway(pool, [], ["http://127.0.0.1:5173"], legacy_busy=lambda _:False, new_boards=True)
    monkeypatch.setattr(app.state, "ink_vnext_gateway", gateway)
    board = UUID((await client.post("/api/v1/boards",headers=owner,json={"title":"Area chain"})).json()["id"])
    await pool.execute("INSERT INTO board_members(board_id,user_id,role) VALUES($1,$2,'editor')",board,STUDENT)
    room = InkRoom(pool, board, object_motion=True, poll_seconds=10)
    calls = []
    for method in ("execute","fetch","fetchrow","fetchval","executemany"):
        original = getattr(asyncpg.Connection,method)
        async def counted(self,sql,*args,_method=original,**kwargs):
            if _active.get() is not None:
                calls.append(_active.get()["phases"])
            return await _method(self,sql,*args,**kwargs)
        monkeypatch.setattr(asyncpg.Connection,method,counted)

    try:
        pen = await gateway.authenticate(board,teacher["access_token"])
        eraser = await gateway.authenticate(board,student["access_token"])
        async def submit(identity, frames):
            return await room.submit(identity.actor,frames,authorize=identity.write,pilot_epoch=1)
        timings, phases = [], []
        for n in range(12):
            key = f"line{n}"
            start = {**begin(key,key+"-b",[[i,n*40] for i in range(120)]),"weight":20}
            before = (await submit(pen,[start,finish(key,key+"-f",120)]))[-1].sequence
            cuts = []
            for i in range(32):
                child = f"{key}-{i}"
                cuts.append({**cut_sweep(cuts[-1]["children"][0] if cuts else key,child+"-cut",
                    offset=120,x=i*3,y=n*40+8+i%2,end_x=i*3+3,end_y=n*40+9-i%2,radius=4,children=[child]),"area":True})
            calls.clear()
            started = perf_counter()
            receipts = await submit(eraser,cuts)
            timings.append((perf_counter()-started)*1000)
            phases.append(calls[0])
            assert len(receipts)==32 and not any(r.duplicate for r in receipts)
            assert phases[-1]["authorize"]["count"]==32
            assert phases[-1]["cut_persist"]["count"]==1
            assert phases[-1]["stroke_lookup"]["count"]==1
            cached = await room._shared_page(TEACHER,before,pen.read)
            stored = await read_page(pool,board,TEACHER,before,authorize=pen.read)
            for actor in (TEACHER,STUDENT):
                assert public_page(cached,actor,object_motion=True)==public_page(stored,actor,object_motion=True)
        print("32 dependent sweeps: median/max ms",round(median(timings),2),round(max(timings),2),
              "driver calls",len(calls),"median phases",{
                  k:round(median(p[k]["total_ms"] for p in phases),2) for k in phases[0]})
        assert room.metrics()["page_fetches"]==0
        assert all(r.duplicate for r in await submit(eraser,cuts))
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await submit(eraser,[*cuts[:-1],{**cuts[-1],"radius":3}])
        # A colliding second child must not leave the first child, receipt
        # or page in the room. Include an already archived identity.
        one = {**cuts[-1],"stroke_id":child,"op_id":"stage","children":["staged"]}
        two = {**one,"stroke_id":"staged","op_id":"collision","children":["line0"]}
        with pytest.raises(InvalidInkOperation,match="stroke_identity_conflict"):
            await submit(eraser,[one,two])
        assert not await pool.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_receipts WHERE board_id=$1 AND op_id='stage')",board)
        assert not (await room._shared_page(TEACHER,receipts[-1].sequence,pen.read)).batches
        await pool.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",board,STUDENT)
        from fastapi import HTTPException
        with pytest.raises(HTTPException) as denied:
            await submit(eraser,cuts)
        assert denied.value.status_code==404
        await audit_index(pool,board)
        state = await recover(pool,board)
        assert len(state._strokes)==12 and len(state.get(child).style.masks)==32
    finally:
        await room.aclose()
        await gateway.aclose()
