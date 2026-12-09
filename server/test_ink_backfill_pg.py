"""Disposable PostgreSQL acceptance for the frozen legacy import."""
import asyncio
import json
from pathlib import Path

import asyncpg
import pytest

from app import app, board_access
from ink_journal import append_batch, compact, recover, audit_index, read_page, InkJournalError
from ink_protocol_fence import set_legacy_freeze
from ink_legacy_backfill import backfill_frozen_ink
from test_ink_journal import fixture, authorize
from test_api import client, sign_in, TEACHER, STUDENT
from test_ink_operations import begin


@pytest.mark.asyncio
async def test_frozen_legacy_backfill_atomic_checkpoint_and_projection(client, monkeypatch):
    import ink_legacy_backfill as importer
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    url=f"/api/v1/boards/{board}/document"
    pen={"id":"old-pen","kind":"pen","createdBy":str(STUDENT),"x":10,"y":20,
         "width":20,"height":10,"rotation":90,"weight":3,"color":"#123456","text":"",
         "points":[{"x":0,"y":0},{"x":20,"y":10}]}
    marker={**pen,"id":"old-marker","kind":"marker","createdBy":str(TEACHER),
        "rotation":0,"weight":12.5,"points":[{"x":i/8,"y":i/16} for i in range(401)]}
    doc={"version":1,"title":"Backfill","items":[{"id":"note","kind":"text","text":"old"},marker],
         "ink":[{"after":0,"stroke":pen}]}
    result=await client.put(url,headers=owner,json={"expected_version":0,"document":doc})
    assert result.status_code==200,result.text
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
    async def backfill(session=teacher,version=1):
        return await backfill_frozen_ink(pool,board,session["access_token"],expected_version=version)
    async def counts():
        async with pool.acquire() as conn:
            return tuple(await conn.fetchrow("""SELECT head,checkpoint_sequence,point_count,stroke_count,
                guard_count,guard_revision,writer_mode FROM ink_vnext_streams WHERE board_id=$1""",board))
    with pytest.raises(ValueError,match="mixed_protocol_not_frozen"):
        await backfill()
    assert await set_legacy_freeze(pool,board,teacher["access_token"],expected_version=1,freeze=True)
    before=(await client.get(url,headers=owner)).json()
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await backfill(student)
    with pytest.raises(ValueError,match="mixed_document_changed"):
        await backfill(version=2)
    assert await counts()==(0,0,0,0,0,0,"frozen")
    # Simulate a defective last chunk in the test-only prepared projection.
    # The existing database CHECK constraint must roll back earlier inserts.
    real_prepare=importer.prepare_import
    def invalid_last_chunk(*args):
        *prefix,chunks=real_prepare(*args)
        chunks[-1]=(*chunks[-1][:3],"[]")
        return (*prefix,chunks)
    with monkeypatch.context() as patch:
        patch.setattr(importer,"prepare_import",invalid_last_chunk)
        with pytest.raises(asyncpg.CheckViolationError):
            await backfill()
    assert await counts()==(0,0,0,0,0,0,"frozen")
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_strokes WHERE board_id=$1",board)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_geometry WHERE board_id=$1",board)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_chunks WHERE board_id=$1",board)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_object_guards WHERE board_id=$1",board)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_imports WHERE board_id=$1",board)==0
    assert sorted(await asyncio.gather(backfill(),backfill()))==[False,True]
    assert await counts()==(1,1,403,2,1,1,"frozen")
    assert not await backfill()
    assert (await client.get(url,headers=owner)).json()==before
    room=await recover(pool,board)
    assert room.sequence==1 and room.get("old-pen").author==str(STUDENT)
    for got,want in zip(room.get("old-pen").all_points(),[(25,15),(15,35)]):
        assert got==pytest.approx(want,abs=1e-10)
    assert room.get("old-marker").raw_points()==[(10+i/8,20+i/16) for i in range(401)]
    assert room.get("old-marker").style.weight==12.5
    await audit_index(pool,board)
    assert not await compact(pool,board)
    async def read(conn,target,actor):
        await board_access(conn,target,actor)
    page=await read_page(pool,board,STUDENT,0,authorize=read)
    assert page.snapshot_required and page.head==1
    async with pool.acquire() as conn:
        record=await conn.fetchrow("SELECT source_version,source_digest,object_order FROM ink_vnext_imports WHERE board_id=$1",board)
        assert record["source_version"]==1 and len(record["source_digest"])==64
        assert json.loads(record["object_order"])==["old-pen","note","old-marker"]
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",board)==0
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==0
    with pytest.raises(InkJournalError,match="ink_protocol_write_disabled"):
        await append_batch(pool,board,TEACHER,[begin("no-write","no-write-b")],authorize=authorize)
    with pytest.raises(ValueError,match="protocol_stream_not_pristine"):
        await set_legacy_freeze(pool,board,teacher["access_token"],expected_version=1,freeze=False)
    assert await counts()==(1,1,403,2,1,1,"frozen")
