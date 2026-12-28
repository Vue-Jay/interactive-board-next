"""Disposable PostgreSQL acceptance for the frozen legacy import."""
import asyncio
import json
from pathlib import Path
from uuid import UUID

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
    from ink_writer_admission import read_board_writer_admission
    async def admission(state,epoch,version=1,session=teacher):
        expected=dict(state=state,epoch=epoch,version=version)
        assert await read_board_writer_admission(pool,board,session["access_token"])==expected
        # The real normal-entry HTTP route must not supply a legacy snapshot
        # or delta for any migrated/frozen state, even to the owner.
        for query in ("entry_protocol=true&include_board=true",
                      "entry_protocol=true&since_version=1"):
            response=await client.get(url+"?"+query,headers={"Authorization":"Bearer "+session["access_token"]})
            if state=="legacy":
                assert response.status_code==200,response.text
                assert response.json()["writer_admission"]==expected
            else:
                assert response.status_code==409,response.text
                assert response.json()=={"detail":{"code":"ink_writer_admission_required",
                    "message":"Доска переведена на другой режим синхронизации. Обычный редактор недоступен.",
                    "admission":expected}}
                assert response.headers["cache-control"]=="no-store"
    await admission("legacy",0)
    async def backfill(session=teacher,version=1):
        return await backfill_frozen_ink(pool,board,session["access_token"],expected_version=version)
    async def counts():
        async with pool.acquire() as conn:
            return tuple(await conn.fetchrow("""SELECT head,checkpoint_sequence,point_count,stroke_count,
                guard_count,guard_revision,writer_mode FROM ink_vnext_streams WHERE board_id=$1""",board))
    with pytest.raises(ValueError,match="mixed_protocol_not_frozen"):
        await backfill()
    assert await set_legacy_freeze(pool,board,teacher["access_token"],expected_version=1,freeze=True)
    await admission("preparing",0)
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
    await admission("preparing",0)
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

    from ink_frozen_activation import activate_frozen_import
    from ink_protocol_fence import read_pilot_epoch, require_unversioned_stream, rotate_pilot_epoch
    from ink_pilot_source_grant import read_imported_pilot_config
    from ink_mixed_order import read_mixed_wire_order
    from test_ink_operations import erase, restore
    digest=record["source_digest"]
    async def activate(token=teacher["access_token"],version=1,source_digest=digest):
        return await activate_frozen_import(pool,board,token,expected_version=version,expected_digest=source_digest)
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await activate(student["access_token"])
    with pytest.raises(ValueError,match="mixed_document_changed"):
        await activate(version=2)
    with pytest.raises(ValueError,match="legacy_import_mismatch"):
        await activate(source_digest="0"*64)
    async def set_inventory(value):
        async with pool.acquire() as conn:
            await conn.execute("UPDATE ink_vnext_imports SET asset_inventory=$2::jsonb WHERE board_id=$1",
                               board,json.dumps(value))
    phantom=[{"id":"phantom","mime":"image/png","size":1,"sha256":"a"*64,"storage":str(board)}]
    await set_inventory(phantom)
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await activate()
    assert await counts()==(1,1,403,2,1,1,"frozen")
    await admission("preparing",0)
    await set_inventory([])
    # Valid JSON with damaged geometry must fail the independent locked audit.
    async with pool.acquire() as conn:
        old_bounds=await conn.fetchval("SELECT raw_bounds FROM ink_vnext_geometry WHERE board_id=$1 AND stroke_id='old-pen'",board)
        await conn.execute("UPDATE ink_vnext_geometry SET raw_bounds='[0,0,0,0]'::jsonb WHERE board_id=$1 AND stroke_id='old-pen'",board)
    from ink_geometry import InkGeometryError
    with pytest.raises(InkGeometryError,match="geometry_bounds"):
        await activate()
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_mixed_orders WHERE board_id=$1)",board)
        with pytest.raises(PermissionError):
            await read_pilot_epoch(conn,board)
        await conn.execute("UPDATE ink_vnext_geometry SET raw_bounds=$2::jsonb WHERE board_id=$1 AND stroke_id='old-pen'",board,old_bounds)
    assert await counts()==(1,1,403,2,1,1,"frozen")
    results=await asyncio.gather(activate(),activate(),return_exceptions=True)
    successes=[x for x in results if isinstance(x,dict)]
    assert len(successes)==1 and successes[0]["epoch"]==1
    assert sum(isinstance(x,ValueError) and str(x)=="mixed_protocol_not_frozen" for x in results)==1
    assert successes[0]["order"]["entries"]==[{"id":"old-pen","layer":"ink"},
        {"id":"note","layer":"legacy"},{"id":"old-marker","layer":"ink"}]
    async def wire_order():
        async with pool.acquire() as conn:
            assert await read_pilot_epoch(conn,board)==1
            result=await read_mixed_wire_order(conn,board,STUDENT,authorize=read)
            assert result["status"]=="ready"
            return [entry["id"] for entry in result["order"]["entries"]]
    await admission("pilot",1)
    await admission("pilot",1,session=student)
    source_grant=await read_imported_pilot_config(pool,board,teacher["access_token"])
    assert source_grant==await read_imported_pilot_config(pool,board,student["access_token"])
    assert source_grant["document"]==before["document"]
    assert source_grant["importedInkIds"]==["old-pen","old-marker"]
    assert source_grant["epoch"]==1 and source_grant["sourceDigest"]==digest
    assert source_grant["rasterAssets"]==[]
    # Exercise the actual application entry (not the disposable fixture URL).
    from ink_application_gateway import create_application_gateway
    entry_url=f"/api/v1/boards/{board}/ink-vnext/entry"
    assert (await client.get(entry_url,headers=owner)).status_code==404
    gateway=create_application_gateway(pool,frozenset({board}),["http://localhost"],
                                       legacy_busy=lambda _:False)
    app.state.ink_vnext_gateway=gateway
    try:
        response=await client.get(entry_url,headers=owner)
        assert response.status_code==200,response.text
        assert response.headers["cache-control"]=="no-store"
        assert response.json()==dict(protocol=1,board=str(board),account=str(TEACHER),
            admission=dict(state="pilot",epoch=1,version=1),canWrite=True,canObserve=False,source=source_grant)
        peer=await client.get(entry_url,headers={"Authorization":"Bearer "+student["access_token"]})
        assert peer.status_code==200 and peer.json()["account"]==str(STUDENT) and peer.json()["canWrite"] is True
        _,outside_headers=await sign_in(client,"outsider@example.test")
        assert (await client.get(entry_url,headers=outside_headers)).status_code in (403,404)
        assert (await client.get(entry_url.replace(str(board),str(UUID(int=999))),headers=owner)).status_code==404
        assert (await client.get(entry_url)).status_code==401
        # The actual authenticated gateway policy must not let a student
        # append to a teacher stroke or introduce a reserved identity.
        identity=await gateway.authenticate(board,student["access_token"])
        from ink_operations import InkOperation
        async with pool.acquire() as conn, conn.transaction():
            with pytest.raises(PermissionError,match="wrong_stroke_author"):
                await identity.write(conn,board,STUDENT,InkOperation("foreign","old-marker",1,"append"),
                                     {"author":TEACHER},False)
        before_policy=(await recover(pool,board)).snapshot()
        with pytest.raises(PermissionError,match="protected_object"):
            await append_batch(pool,board,STUDENT,[begin("note","reserved-id")],authorize=identity.write,pilot_epoch=1)
        assert (await recover(pool,board)).snapshot()==before_policy
    finally:
        app.state.ink_vnext_gateway=None
        await gateway.aclose()
    await set_inventory(phantom)
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await read_imported_pilot_config(pool,board,student["access_token"])
    await set_inventory([])
    outsider,_=await sign_in(client,"outsider@example.test")
    with pytest.raises(Exception) as no_admission:
        await read_board_writer_admission(pool,board,outsider["access_token"])
    assert isinstance(no_admission.value,PermissionError) or getattr(no_admission.value,"status_code",None) in (403,404)
    with pytest.raises(Exception) as denied:
        await read_imported_pilot_config(pool,board,outsider["access_token"])
    assert isinstance(denied.value,PermissionError) or getattr(denied.value,"status_code",None) in (403,404)
    async with pool.acquire() as conn:
        with pytest.raises(PermissionError,match="pilot_epoch_required"):
            await require_unversioned_stream(conn,board)
    assert await wire_order()==["old-pen","note","old-marker"]
    command=erase("old-pen","erase-imported")
    with pytest.raises(PermissionError,match="pilot_epoch_required"):
        await append_batch(pool,board,STUDENT,[command],authorize=authorize)
    with pytest.raises(PermissionError,match="invalid_pilot_epoch"):
        await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=True)
    await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=1)
    assert await wire_order()==["note","old-marker"]
    assert await read_imported_pilot_config(pool,board,student["access_token"])==source_grant
    with pytest.raises(PermissionError,match="pilot_epoch_required"):
        await append_batch(pool,board,STUDENT,[command],authorize=authorize)
    assert (await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=1))[0].duplicate
    await append_batch(pool,board,STUDENT,[restore("old-pen","restore-imported",generation=2)],authorize=authorize,pilot_epoch=1)
    assert await wire_order()==["old-pen","note","old-marker"]
    await append_batch(pool,board,STUDENT,[begin("new-pen","new-after-import")],authorize=authorize,pilot_epoch=1)
    assert await wire_order()==["old-pen","note","old-marker","new-pen"]
    assert await rotate_pilot_epoch(pool,board,teacher["access_token"],expected_epoch=1)==2
    assert await read_imported_pilot_config(pool,board,student["access_token"])=={**source_grant,"epoch":2}
    with pytest.raises(PermissionError,match="pilot_epoch_changed"):
        await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=1)
    assert (await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=2))[0].duplicate
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_imports SET source_digest=$2 WHERE board_id=$1",board,"0"*64)
    try:
        with pytest.raises(ValueError,match="pilot_source_mismatch"):
            await read_imported_pilot_config(pool,board,teacher["access_token"])
    finally:
        async with pool.acquire() as conn:
            await conn.execute("UPDATE ink_vnext_imports SET source_digest=$2 WHERE board_id=$1",board,digest)
    # The new stroke is deliberately unfinished: suspension must not drop
    # it, invent a finish receipt, or reset the original document.
    from ink_pilot_lifecycle import suspend_imported_pilot, read_suspended_recovery, resume_imported_pilot
    from test_ink_operations import finish
    token=teacher["access_token"]
    await append_batch(pool,board,STUDENT,[erase("old-marker","archive-before-pause")],authorize=authorize,pilot_epoch=2)
    before_pause=await recover(pool,board)
    assert not before_pause.get("new-pen").finished
    assert before_pause.get("old-marker") is None and "old-marker" in before_pause.snapshot()["archive"]
    with pytest.raises(PermissionError,match="protocol_owner_required"):
        await suspend_imported_pilot(pool,board,student["access_token"],expected_epoch=2)
    with pytest.raises(PermissionError,match="pilot_epoch_changed"):
        await suspend_imported_pilot(pool,board,token,expected_epoch=1)
    paused=await asyncio.gather(*(suspend_imported_pilot(pool,board,token,expected_epoch=2) for _ in range(2)),return_exceptions=True)
    expected={"epoch":3,"head":before_pause.sequence}
    assert paused.count(expected)==1
    await admission("suspended",3)
    assert sum(isinstance(x,ValueError) and str(x)=="pilot_lifecycle_state" for x in paused)==1
    with pytest.raises(InkJournalError,match="ink_protocol_write_disabled"):
        await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=2)
    with pytest.raises(PermissionError):
        await read_imported_pilot_config(pool,board,token)
    with pytest.raises(ValueError,match="protocol_stream_not_pristine"):
        await set_legacy_freeze(pool,board,token,expected_version=1,freeze=False)
    async def recovery(actor=token,head=before_pause.sequence):
        return await read_suspended_recovery(pool,board,actor,expected_epoch=3,expected_head=head)
    with pytest.raises(PermissionError,match="protocol_owner_required"):
        await recovery(student["access_token"])
    with pytest.raises(ValueError,match="pilot_head_changed"):
        await recovery(head=before_pause.sequence-1)
    await set_inventory(phantom)
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await recovery()
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await resume_imported_pilot(pool,board,token,expected_epoch=3,expected_head=before_pause.sequence)
    await admission("suspended",3)
    await set_inventory([])
    bundle=await recovery()
    from ink_legacy_rollback import read_legacy_rollback_candidate
    with pytest.raises(ValueError,match="rollback_unfinished_stroke"):
        await read_legacy_rollback_candidate(pool,board,token,expected_epoch=3,expected_head=before_pause.sequence)
    assert bundle["snapshot"]==before_pause.snapshot()
    assert bundle["source"]=={**source_grant,"epoch":3}
    assert [e["id"] for e in bundle["order"]["entries"]]==["old-pen","note","new-pen"]
    assert ["old-marker",False] in bundle["slots"]
    await compact(pool,board)
    assert await recovery()==bundle
    async def resume(head=before_pause.sequence):
        return await resume_imported_pilot(pool,board,token,expected_epoch=3,expected_head=head)
    with pytest.raises(ValueError,match="pilot_head_changed"):
        await resume(before_pause.sequence-1)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_mixed_orders SET order_slots='[]'::jsonb WHERE board_id=$1",board)
    with pytest.raises(ValueError,match="mixed_order_slots_corrupt"):
        await resume()
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_mixed_orders SET order_slots=$2::jsonb WHERE board_id=$1",board,json.dumps(bundle["slots"]))
    assert await resume()=={"epoch":4,"head":before_pause.sequence}
    await admission("pilot",4)
    assert (await recover(pool,board)).snapshot()==before_pause.snapshot()
    assert await read_imported_pilot_config(pool,board,token)=={**source_grant,"epoch":4}
    with pytest.raises(PermissionError,match="pilot_epoch_changed"):
        await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=2)
    assert (await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=4))[0].duplicate
    await append_batch(pool,board,STUDENT,[finish("new-pen","finish-after-resume",offset=1)],authorize=authorize,pilot_epoch=4)
    assert (await recover(pool,board)).get("new-pen").finished
    await append_batch(pool,board,STUDENT,[restore("old-marker","restore-after-resume",generation=2)],authorize=authorize,pilot_epoch=4)
    async with pool.acquire() as conn:
        final_order=await read_mixed_wire_order(conn,board,STUDENT,authorize=read)
    assert [e["id"] for e in final_order["order"]["entries"]]==["old-pen","note","old-marker","new-pen"]
    assert (await recover(pool,board)).get("old-marker").author==str(TEACHER)
    from test_ink_operations import translate, rotate
    await append_batch(pool,board,STUDENT,[translate("old-pen","move-for-rollback",generation=2,dx=30,dy=-10),
        rotate("old-pen","rotate-for-rollback",generation=3,x=3,y=4,millidegrees=37000)],authorize=authorize,pilot_epoch=4)
    await append_batch(pool,board,STUDENT,[erase("new-pen","erase-for-rollback")],authorize=authorize,pilot_epoch=4)
    final=await recover(pool,board)
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=4)=={"epoch":5,"head":final.sequence}
    async def candidate(actor=token):
        return await read_legacy_rollback_candidate(pool,board,actor,expected_epoch=5,expected_head=final.sequence)
    with pytest.raises(PermissionError,match="protocol_owner_required"):
        await candidate(student["access_token"])
    export=await candidate()
    assert export["readyForLegacyActivation"] is False and export["historyPolicy"]=="retained_in_vnext_not_legacy"
    assert export["archivedStrokeCount"]==1 and export["tombstoneCount"]==1
    assert export["sourceDigest"]==digest and export["head"]==final.sequence
    assert [i["id"] for i in export["document"]["items"]]==["old-pen","note","old-marker"]
    assert export["document"]["items"][1]==next(i for i in before["document"]["items"] if i["id"]=="note")
    manifest,roundtrip,export_digest=importer.legacy_checkpoint(export["document"])
    assert export["documentDigest"]==export_digest
    for key in ("old-pen","old-marker"):
        assert roundtrip.get(key).author==final.get(key).author
        assert roundtrip.get(key).style==final.get(key).style
        for got,want in zip(roundtrip.get(key).all_points(),final.get(key).all_points()):
            assert got==pytest.approx(want,rel=0,abs=1e-8)
    assert roundtrip.get("new-pen") is None
    await compact(pool,board)
    assert await candidate()==export
    assert (await recover(pool,board)).snapshot()==final.snapshot()
    await audit_index(pool,board)
    assert (await client.get(url,headers=owner)).json()==before
    async with pool.acquire() as conn:
        with pytest.raises(asyncpg.PostgresError,match="legacy_protocol_frozen"):
            await conn.execute("UPDATE board_documents SET version=version WHERE board_id=$1",board)

    from ink_legacy_rollback_stage import stage_legacy_rollback
    import board_history
    async def stage(actor=token,version=1,head=final.sequence,epoch=5,document_digest=export["documentDigest"]):
        return await stage_legacy_rollback(pool,board,actor,expected_epoch=epoch,expected_head=head,
            expected_source_version=version,expected_document_digest=document_digest)
    with pytest.raises(PermissionError,match="protocol_owner_required"):
        await stage(student["access_token"])
    with pytest.raises(ValueError,match="mixed_document_changed"):
        await stage(version=2)
    with pytest.raises(ValueError,match="pilot_head_changed"):
        await stage(head=final.sequence-1)
    with pytest.raises(PermissionError,match="pilot_epoch_changed"):
        await stage(epoch=4)
    with pytest.raises(ValueError,match="rollback_candidate_changed"):
        await stage(document_digest="0"*64)
    await set_inventory(phantom)
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await stage()
    assert (await client.get(url,headers=owner)).json()==before
    await admission("suspended",5)
    await set_inventory([])
    async def abort_history(*args,**kwargs):
        raise RuntimeError("injected_stage_failure")
    with monkeypatch.context() as patch:
        patch.setattr(board_history,"record_revision",abort_history)
        with pytest.raises(RuntimeError,match="injected_stage_failure"):
            await stage()
    assert (await client.get(url,headers=owner)).json()==before
    assert await candidate()==export
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_rollback_stages WHERE board_id=$1)",board)
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM board_history WHERE board_id=$1 AND version=2)",board)
        receipts=await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)
    installed={"version":2,"epoch":6,"head":final.sequence,"documentDigest":export["documentDigest"],
        "state":"staged","readyForLegacyActivation":False}
    results=await asyncio.gather(stage(),stage(),return_exceptions=True)
    assert results.count(installed)==1
    assert sum(isinstance(x,ValueError) and str(x)=="pilot_lifecycle_state" for x in results)==1
    saved=(await client.get(url,headers=owner)).json()
    assert saved["version"]==2 and saved["document"]==export["document"]
    await admission("rollback_staged",6,2)
    assert (await recover(pool,board)).snapshot()==final.snapshot()
    async with pool.acquire() as conn:
        row=await conn.fetchrow("SELECT * FROM ink_vnext_rollback_stages WHERE board_id=$1",board)
        assert json.loads(row["source_document"])==before["document"]
        assert row["source_digest"]==digest and row["document_digest"]==export["documentDigest"]
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==receipts
        assert await conn.fetchval("SELECT ink_vnext_legacy_frozen FROM boards WHERE id=$1",board)
        assert await conn.fetchval("SELECT ink_vnext_pilot_epoch FROM boards WHERE id=$1",board)==6
        assert await board_history.load_history_document(conn,board,1)==before["document"]
        assert await board_history.load_history_document(conn,board,2)==saved["document"]
        with pytest.raises(asyncpg.PostgresError,match="legacy_protocol_frozen"):
            await conn.execute("UPDATE board_documents SET version=version WHERE board_id=$1",board)
    with pytest.raises(ValueError,match="pilot_rollback_staged"):
        await set_legacy_freeze(pool,board,token,expected_version=2,freeze=False)
    with pytest.raises(ValueError,match="pilot_lifecycle_state"):
        await resume_imported_pilot(pool,board,token,expected_epoch=6,expected_head=final.sequence)
    with pytest.raises(InkJournalError,match="ink_protocol_write_disabled"):
        await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=6)
    stale=await client.put(url,headers=owner,json={"expected_version":1,"document":before["document"]})
    assert stale.status_code==409,stale.text
    assert (await client.get(url,headers=owner)).json()==saved

    from ink_legacy_writer_release import release_staged_legacy,issue_legacy_editor_grant,HISTORY_POLICY,PENDING_POLICY,document_digest
    policy=dict(history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY)
    async def release(actor=token,epoch=6,**overrides):
        return await release_staged_legacy(pool,board,actor,expected_epoch=epoch,expected_head=final.sequence,
            expected_version=2,expected_digest=export["documentDigest"],**{**policy,**overrides})
    with pytest.raises(PermissionError,match="protocol_owner_required"):
        await release(student["access_token"])
    with pytest.raises(ValueError,match="legacy_rollback_policy_required"):
        await release(pending_policy="replay")
    with pytest.raises(PermissionError,match="pilot_epoch_changed"):
        await release(epoch=5)
    await set_inventory(phantom)
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await release()
    assert (await client.get(url,headers=owner)).json()==saved
    await admission("rollback_staged",6,2)
    await set_inventory([])
    results=await asyncio.gather(release(),release(),return_exceptions=True)
    assert results.count(dict(epoch=7,version=2,head=final.sequence,state="grant_required"))==1
    await admission("rollback_grant_required",7,2)
    assert sum(isinstance(x,ValueError) and str(x)=="legacy_rollback_not_staged" for x in results)==1
    async def grant(actor=token,version=2,digest=export["documentDigest"]):
        return await issue_legacy_editor_grant(pool,board,actor,expected_epoch=7,expected_version=version,
            expected_digest=digest,**policy)
    with pytest.raises(ValueError,match="legacy_rollback_snapshot_changed"):
        await grant(version=1)
    await set_inventory(phantom)
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await grant()
    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_legacy_grants WHERE board_id=$1)",board)
    await set_inventory([])
    first=await grant()
    fresh=await grant()
    assert first["grant"]!=fresh["grant"] and fresh["document"]==saved["document"]
    # A stale application can learn version 2 but cannot acquire the new
    # grant via GET, retry or a normal legacy write.
    attempt={"expected_version":2,"document":before["document"]}
    for headers in (owner,{**owner,"X-Lektrus-Rollback-Grant":first["grant"]},
                    {**owner,"X-Lektrus-Rollback-Grant":"0"*64}):
        denied=await client.put(url,headers=headers,json=attempt)
        assert denied.status_code==409,denied.text
    _,second_session=await sign_in(client,"teacher@example.test")
    denied=await client.put(url,headers={**second_session,"X-Lektrus-Rollback-Grant":fresh["grant"]},json=attempt)
    assert denied.status_code==409,denied.text
    assert (await client.get(url,headers=owner)).json()==saved
    new_document={**fresh["document"],"items":[*fresh["document"]["items"],
        {**pen,"id":"fresh-legacy","createdBy":str(TEACHER)}]}
    accepted=await client.put(url,headers={**owner,"X-Lektrus-Rollback-Grant":fresh["grant"]},
        json={"expected_version":2,"document":new_document})
    assert accepted.status_code==200,accepted.text
    current=(await client.get(url,headers=owner)).json()
    assert current["version"]==3 and current["document"]==new_document
    # Real legacy websocket, with the same actual DB and authenticated
    # persistence path (ASGI transport, not a mocked save).
    incoming,outgoing=asyncio.Queue(),asyncio.Queue()
    path=f"/api/v1/boards/{board}/events"
    scope={"type":"websocket","path":path,"root_path":"","query_string":b"",
        "headers":[(b"origin",b"https://localhost")],"scheme":"ws",
        "client":("127.0.0.1",1),"server":("local",8000),"subprotocols":[]}
    task=asyncio.create_task(app(scope,incoming.get,outgoing.put))
    def send(frame):
        incoming.put_nowait({"type":"websocket.receive","text":json.dumps(frame)})
    async def receive(kind):
        while True:
            message=await asyncio.wait_for(outgoing.get(),10)
            assert message["type"]=="websocket.send",message
            frame=json.loads(message["text"])
            if frame["type"]==kind:
                return frame
    try:
        incoming.put_nowait({"type":"websocket.connect"})
        send({"type":"auth","token":token,"durable_ink_commits":True,"durable_object_commits":True})
        assert (await asyncio.wait_for(outgoing.get(),10))["type"]=="websocket.accept"
        assert (await receive("ready"))["version"]==3
        send({"type":"live_ink","client_id":"stale","stroke_id":"stale-visual",
              "kind":"pen","color":"#123456","weight":3,"offset":0,"points":[{"x":1,"y":1}],"finished":True})
        assert (await receive("event_error"))["reason"]=="legacy_protocol_frozen"
        ws_item={**pen,"id":"fresh-ws","createdBy":str(TEACHER)}
        frame={"type":"ink_commit","expected_version":3,"delta":{"items":{"upsert":[ws_item]}}}
        send({**frame,"request_id":"stale-no-grant"})
        assert (await receive("ink_commit_ack"))["status"]==409
        send({**frame,"request_id":"old-grant","rollback_grant":first["grant"]})
        assert (await receive("ink_commit_ack"))["status"]==409
        send({**frame,"request_id":"fresh-grant","rollback_grant":fresh["grant"]})
        ack=await receive("ink_commit_ack")
        assert ack.get("version")==4,ack
    finally:
        incoming.put_nowait({"type":"websocket.disconnect","code":1000})
        await asyncio.wait_for(task,10)
    current=(await client.get(url,headers=owner)).json()
    assert current["version"]==4 and current["document"]["items"][-1]==ws_item
    # Permission must not leak into a later pooled transaction or other table.
    denied=await client.put(url,headers=owner,json={"expected_version":4,"document":before["document"]})
    assert denied.status_code==409,denied.text
    async with pool.acquire() as conn:
        with pytest.raises(asyncpg.PostgresError,match="legacy_protocol_frozen"):
            await conn.execute("UPDATE board_documents SET version=version WHERE board_id=$1",board)
    with pytest.raises(InkJournalError,match="ink_protocol_write_disabled"):
        await append_batch(pool,board,STUDENT,[command],authorize=authorize,pilot_epoch=7)
    assert (await recover(pool,board)).snapshot()==final.snapshot()
    assert (await client.get(url,headers=owner)).json()==current


@pytest.mark.asyncio
async def test_frozen_backfill_preserves_absent_author(client):
    from ink_socket import snapshot_frames
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    url=f"/api/v1/boards/{board}/document"
    item={"id":"unowned","kind":"pen","x":0,"y":0,"width":20,"height":3,
          "weight":3,"color":"#123456","text":"","points":[{"x":0,"y":0},{"x":20,"y":0}]}
    result=await client.put(url,headers=owner,json={"expected_version":0,
        "document":{"version":1,"title":"Unowned","items":[item]}})
    assert result.status_code==200,result.text
    before=(await client.get(url,headers=owner)).json()
    assert before["document"]["items"][0].get("createdBy") is None
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,teacher["access_token"],expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,teacher["access_token"],expected_version=1)
    room=await recover(pool,board)
    assert room.get("unowned").author is None and room.get("unowned").finished
    frames=list(snapshot_frames(room))
    assert frames[1]["records"][0]["stroke"]["author"] is None
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT author IS NULL FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id='unowned'",board)
    await audit_index(pool,board)
    assert (await client.get(url,headers=owner)).json()==before
    assert not await backfill_frozen_ink(pool,board,teacher["access_token"],expected_version=1)


@pytest.mark.asyncio
async def test_isolated_unowned_ink_cut_restore_and_public_provenance(client):
    from ink_operations import InkReplay, InvalidInkOperation
    from ink_geometry import create_geometry
    from ink_public_wire import public_page
    from test_ink_operations import cut_circle, undo_cut, erase, restore
    board=await fixture(client)
    pool=app.state.pool
    # Seed a completed anonymous baseline in a disposable isolated test
    # stream, independently of the managed frozen-import activation path.
    points=[[-10,0],[10,0]]
    room=InkReplay.from_snapshot({"sequence":1,"tombstones":{},"strokes":[{
        "id":"a","generation":1,"author":None,"kind":"pen","color":"#123456",
        "weight":3,"points":points,"bounds":[-10,0,10,0],"finished":True}]})
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("""INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count,finished)
            VALUES($1,'a',1,NULL,2,true)""",board)
        await create_geometry(conn,board,"a",room.get("a").style,points)
        await conn.execute("""UPDATE ink_vnext_streams SET head=1,checkpoint_sequence=1,
            checkpoint=$2::jsonb,point_count=2,stroke_count=1 WHERE board_id=$1""",board,json.dumps(room.snapshot()))
    await audit_index(pool,board)
    async with pool.acquire() as conn:
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute("""INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count,finished)
                VALUES($1,'unfinished',1,NULL,1,false)""",board)
    async def read(conn,target,actor):
        await board_access(conn,target,actor)
    await append_batch(pool,board,STUDENT,[cut_circle()],authorize=authorize)
    cut=public_page(await read_page(pool,board,TEACHER,1,authorize=read),TEACHER)
    effect=cut["batches"][0][0]["effect"]
    assert effect["type"]=="replace_fragments" and len(effect["children"])==2
    assert all(c["author"] is None for c in effect["children"])
    assert "own_op_id" not in effect
    await audit_index(pool,board)
    assert await compact(pool,board)
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        await append_batch(pool,board,TEACHER,[undo_cut()],authorize=authorize)
    await append_batch(pool,board,STUDENT,[undo_cut()],authorize=authorize)
    restored=public_page(await read_page(pool,board,TEACHER,2,authorize=read),TEACHER)
    assert restored["batches"][0][0]["effect"]["stroke"]["author"] is None
    room=await recover(pool,board)
    assert room.get("a").author is None and room.get("a").raw_points()==[(-10,0),(10,0)]
    await append_batch(pool,board,TEACHER,[{**erase(),"generation":2}],authorize=authorize)
    await append_batch(pool,board,TEACHER,[restore(generation=3)],authorize=authorize)
    assert (await recover(pool,board)).get("a").author is None
    await append_batch(pool,board,STUDENT,[begin("new","new-b")],authorize=authorize)
    assert (await recover(pool,board)).get("new").author==str(STUDENT)
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND actor IS NULL",board)==0
    await audit_index(pool,board)


@pytest.mark.asyncio
async def test_frozen_mixed_projection_retains_hidden_and_grouped_ink(client):
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_mixed_manifest import reserve_legacy_nonink
    from ink_socket import snapshot_frames
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    url=f"/api/v1/boards/{board}/document"
    pen={"id":"live","kind":"pen","createdBy":str(STUDENT),"x":10,"y":20,
         "width":20,"height":10,"rotation":90,"weight":3,"color":"#123456","text":"",
         "points":[{"x":0,"y":0},{"x":20,"y":10}]}
    hidden={**pen,"id":"hidden","hidden":True}
    grouped={**pen,"id":"grouped","kind":"marker","groupId":"g"}
    note={"id":"note","kind":"text","groupId":"g","text":"group member"}
    doc={"version":1,"title":"Mixed layers","items":[note,pen],
         "ink":[{"after":0,"stroke":hidden},{"after":1,"stroke":grouped}]}
    result=await client.put(url,headers=owner,json={"expected_version":0,"document":doc})
    assert result.status_code==200,result.text
    before=(await client.get(url,headers=owner)).json()
    token=teacher["access_token"]
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    manifest,count=await reserve_legacy_nonink(pool,board,token,expected_version=1,expected_head=0)
    assert count==3 and manifest.reserved_ids==("hidden","note","grouped")
    assert manifest.retained_ink_ids==("hidden","grouped")
    with pytest.raises(ValueError,match="mixed_protocol_not_frozen"):
        await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    assert not await backfill_frozen_ink(pool,board,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    assert projection["sequence"]==1 and projection["source_version"]==1
    entries=projection["entries"]
    assert [entry["id"] for entry in entries]==["hidden","note","grouped","live"]
    assert [entry["layer"] for entry in entries]==["legacy","legacy","legacy","ink"]
    assert entries[0]["hidden"] and entries[0]["item"]==hidden
    assert entries[1]["groupId"]==entries[2]["groupId"]=="g"
    assert entries[2]["item"]==grouped
    assert entries[3]["stroke"]["author"]==str(STUDENT)
    room=await recover(pool,board)
    assert room.point_count==2 and room.get("hidden") is None and room.get("grouped") is None
    assert [record["id"] for frame in snapshot_frames(room) for record in frame.get("records",[])]==["live"]
    await audit_index(pool,board)
    assert (await client.get(url,headers=owner)).json()==before
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT guard_count FROM ink_vnext_streams WHERE board_id=$1",board)==3
        assert await conn.fetchval("SELECT guard_revision FROM ink_vnext_streams WHERE board_id=$1",board)==1
        assert json.loads(await conn.fetchval("SELECT retained_ink_ids FROM ink_vnext_imports WHERE board_id=$1",board))==["hidden","grouped"]
        assert {row["object_id"]:row["guard_type"] for row in await conn.fetch(
            "SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1",board)}=={
                "hidden":"nonink","note":"nonink","grouped":"nonink"}
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await read_frozen_mixed_projection(pool,board,student["access_token"],expected_version=1)
    with pytest.raises(ValueError,match="mixed_document_changed"):
        await read_frozen_mixed_projection(pool,board,token,expected_version=2)
    # A missing retained ID in otherwise valid provenance is detected, not
    # interpreted as an instruction to expose or duplicate the stroke.
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_imports SET retained_ink_ids='[]'::jsonb WHERE board_id=$1",board)
    try:
        with pytest.raises(ValueError,match="legacy_import_mismatch"):
            await read_frozen_mixed_projection(pool,board,token,expected_version=1)
        with pytest.raises(ValueError,match="legacy_import_mismatch"):
            await backfill_frozen_ink(pool,board,token,expected_version=1)
    finally:
        async with pool.acquire() as conn:
            await conn.execute("UPDATE ink_vnext_imports SET retained_ink_ids=$2::jsonb WHERE board_id=$1",
                               board,json.dumps(["hidden","grouped"]))
    assert await read_frozen_mixed_projection(pool,board,token,expected_version=1)==projection
    from ink_frozen_activation import activate_frozen_import
    grant=await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    assert grant["epoch"]==1
    assert [entry["id"] for entry in grant["order"]["entries"]]==["hidden","note","grouped","live"]
    from ink_pilot_source_grant import read_imported_pilot_config
    config=await read_imported_pilot_config(pool,board,student["access_token"])
    assert config["importedInkIds"]==["live"] and config["document"]==before["document"]
    for key in ("hidden","note","grouped"):
        with pytest.raises(PermissionError,match="protected_object"):
            await append_batch(pool,board,TEACHER,[begin(key,"collision-"+key)],authorize=authorize,pilot_epoch=1)
    assert (await recover(pool,board)).snapshot()==room.snapshot()
    from ink_pilot_lifecycle import suspend_imported_pilot
    from ink_legacy_rollback import read_legacy_rollback_candidate
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":room.sequence}
    candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=room.sequence)
    assert candidate["document"]["items"]==[hidden,note,grouped,pen]
    assert (await client.get(url,headers=owner)).json()==before


@pytest.mark.asyncio
@pytest.mark.parametrize("hidden",[False,True])
async def test_invalid_nested_sticker_ink_keeps_both_writers_closed(client,hidden):
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_frozen_activation import activate_frozen_import
    from ink_pilot_source_grant import read_source_on_connection,read_imported_pilot_config
    from ink_writer_admission import read_board_writer_admission
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    token=teacher["access_token"]
    url=f"/api/v1/boards/{board}/document"
    note={"id":"note","kind":"sticky","text":"Nested ink","x":10,"y":20,"width":200,"height":120,
          "color":"#fff3a6","hidden":hidden,"stickerInk":[{"id":"nested","kind":"marker",
          "color":"#123456","weight":0.04,"points":[{"x":0.1,"y":0.2},{"x":0.8,"y":0.7}]}]}
    # Duplicate sticker-local IDs are malformed, even on a hidden card.
    note["stickerInk"].append(dict(note["stickerInk"][0]))
    data={"version":1,"title":"Unsupported nested ink","view":{"x":0,"y":0,"zoom":1},"items":[note]}
    response=await client.put(url,headers=owner,json={"expected_version":0,"document":data})
    assert response.status_code==200,response.text
    before=(await client.get(url,headers=owner)).json()
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    assert projection["entries"][0]["item"]==before["document"]["items"][0]
    assert projection["entries"][0]["item"]["stickerInk"]==note["stickerInk"]
    snapshot=(await recover(pool,board)).snapshot()
    for _ in range(2):
        with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
            await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
        assert await read_board_writer_admission(pool,board,token)==dict(state="preparing",epoch=0,version=1)
        with pytest.raises(PermissionError,match="pilot_legacy_not_frozen"):
            await read_imported_pilot_config(pool,board,token)
        async with pool.acquire() as conn:
            # Even a direct reconstruction of the authenticated source cannot
            # bypass the same policy by using the already installed baseline.
            with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
                await read_source_on_connection(conn,board,0)
            assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_mixed_orders WHERE board_id=$1)",board)
            assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_receipts WHERE board_id=$1)",board)
        assert (await recover(pool,board)).snapshot()==snapshot
        assert (await client.get(url,headers=owner)).json()==before


@pytest.mark.asyncio
async def test_imported_pilot_combined_resource_limits_atomic(client,monkeypatch):
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_frozen_activation import activate_frozen_import
    from ink_pilot_lifecycle import suspend_imported_pilot,resume_imported_pilot
    from ink_legacy_rollback import read_legacy_rollback_candidate
    from ink_object_guards import set_object_guard
    from ink_operations import InvalidInkOperation
    from test_ink_operations import append,finish,erase
    import ink_journal
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    token=teacher["access_token"]
    url=f"/api/v1/boards/{board}/document"
    pen={"id":"live","kind":"pen","createdBy":str(TEACHER),"x":10,"y":20,
         "width":20,"height":10,"weight":3,"color":"#123456","text":"",
         "points":[{"x":0,"y":0},{"x":20,"y":10}]}
    hidden={**pen,"id":"hidden","hidden":True}
    note={"id":"note","kind":"text","text":"Reserved"}
    response=await client.put(url,headers=owner,json={"expected_version":0,"document":{
        "version":1,"title":"Combined capacity","items":[note,pen],
        "ink":[{"after":0,"stroke":hidden}]}})
    assert response.status_code==200,response.text
    before=(await client.get(url,headers=owner)).json()
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    async with pool.acquire() as conn:
        assert tuple(await conn.fetchrow("SELECT pilot_reserved_objects,pilot_reserved_points FROM ink_vnext_streams WHERE board_id=$1",board))==(2,2)
    # Use small journal limits to exercise the exact production branches
    # without allocating a half-million points or thousands of rows.
    monkeypatch.setattr(ink_journal,"MAX_LIVE_STROKES",4)
    monkeypatch.setattr(ink_journal,"MAX_BOARD_POINTS",6)
    async def send(*ops):
        return await append_batch(pool,board,TEACHER,list(ops),authorize=authorize,pilot_epoch=1)
    async def state():
        snapshot=(await recover(pool,board)).snapshot()
        async with pool.acquire() as conn:
            receipts=await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)
            order=await conn.fetchval("SELECT object_order FROM ink_vnext_mixed_orders WHERE board_id=$1",board)
        return snapshot,receipts,order
    old=await state()
    with pytest.raises(InvalidInkOperation,match="ink_capacity"):
        await send(begin("new","begin-new"),append("new","append-new",points=[[2,3],[4,5]]))
    assert await state()==old
    b=begin("new","begin-new")
    await send(b,append("new","append-new"))
    full=await state()
    with pytest.raises(InvalidInkOperation,match="ink_capacity"):
        await send(append("new","over-points",offset=2))
    with pytest.raises(InvalidInkOperation,match="ink_capacity"):
        await send(begin("extra","over-objects"))
    assert await state()==full
    receipts=await send(b)
    assert receipts[0].duplicate
    assert await state()==full
    await send(finish("new","finish-new"),erase("new","erase-new"))
    await send(begin("extra","begin-extra"),finish("extra","finish-extra",offset=1))
    after=await state()
    # Restoring archived ink must consume the same combined object budget.
    with pytest.raises(InvalidInkOperation,match="ink_capacity"):
        await send({"type":"restore","op_id":"restore-full","stroke_id":"new","generation":2,"erased_generation":1})
    assert await state()==after
    with pytest.raises(PermissionError,match="pilot_frozen_inventory"):
        await set_object_guard(pool,board,token,"unseen","reserve_nonink")
    assert await state()==after
    room=await recover(pool,board)
    assert room.point_count==3 and len(room.snapshot()["strokes"])==2
    await audit_index(pool,board)
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":room.sequence}
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_streams SET pilot_reserved_points=0 WHERE board_id=$1",board)
    with pytest.raises(ValueError,match="pilot_resource_reserve_mismatch"):
        await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=room.sequence)
    candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=room.sequence)
    assert candidate["document"]["items"][0]==hidden
    assert (await client.get(url,headers=owner)).json()==before
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_streams SET pilot_reserved_points=2 WHERE board_id=$1",board)
    assert await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=room.sequence)=={"epoch":3,"head":room.sequence}


@pytest.mark.asyncio
async def test_imported_pilot_encoded_capacity_atomic(client,monkeypatch):
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_frozen_activation import activate_frozen_import
    from ink_pilot_lifecycle import suspend_imported_pilot,resume_imported_pilot
    from ink_pilot_budget import pilot_encoded_upper_bound
    from ink_legacy_rollback import read_legacy_rollback_candidate
    from ink_operations import InvalidInkOperation
    from test_ink_operations import append,finish,erase
    import ink_journal
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    token=teacher["access_token"]
    url=f"/api/v1/boards/{board}/document"
    note={"id":"note","kind":"text","text":"Резерв 📌"}
    response=await client.put(url,headers=owner,json={"expected_version":0,"document":{
        "version":1,"title":"Encoded capacity","items":[note]}})
    assert response.status_code==200,response.text
    before=(await client.get(url,headers=owner)).json()
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    import ink_frozen_activation
    from ink_writer_admission import read_board_writer_admission
    with monkeypatch.context() as patch:
        patch.setattr(ink_frozen_activation,"MAX_DOCUMENT_BYTES",1)
        with pytest.raises(ValueError,match="pilot_encoded_capacity"):
            await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    assert await read_board_writer_admission(pool,board,token)==dict(state="preparing",epoch=0,version=1)
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT pilot_reserved_bytes FROM ink_vnext_streams WHERE board_id=$1",board) is None
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_mixed_orders WHERE board_id=$1)",board)
    assert (await client.get(url,headers=owner)).json()==before
    await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    async with pool.acquire() as conn:
        reserve=await conn.fetchval("SELECT pilot_reserved_bytes FROM ink_vnext_streams WHERE board_id=$1",board)
    assert reserve>len(note["text"].encode("utf-8"))
    monkeypatch.setattr(ink_journal,"MAX_DOCUMENT_BYTES",pilot_encoded_upper_bound(reserve,1,2))
    async def send(*ops):
        return await append_batch(pool,board,TEACHER,list(ops),authorize=authorize,pilot_epoch=1)
    async def state():
        snapshot=(await recover(pool,board)).snapshot()
        async with pool.acquire() as conn:
            receipts=await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)
            order=await conn.fetchval("SELECT object_order FROM ink_vnext_mixed_orders WHERE board_id=$1",board)
        return snapshot,receipts,order
    old=await state()
    # A row created before the audited reserve existed must fail closed;
    # neither a missing counter nor an operation retry may grant capacity.
    from ink_journal import InkJournalError
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_streams SET pilot_reserved_bytes=NULL WHERE board_id=$1",board)
    with pytest.raises(InkJournalError,match="pilot_encoded_reserve_invalid"):
        await send(begin("new","missing-reserve"))
    assert await state()==old
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_streams SET pilot_reserved_bytes=$2 WHERE board_id=$1",board,reserve)
    with pytest.raises(InvalidInkOperation,match="pilot_encoded_capacity"):
        await send(begin("new","begin-new"),append("new","append-new",points=[[2,3],[4,5]]))
    assert await state()==old
    b=begin("new","begin-new")
    await send(b,append("new","append-new"))
    full=await state()
    assert (await send(b))[0].duplicate
    with pytest.raises(InvalidInkOperation,match="pilot_encoded_capacity"):
        await send(append("new","over-bytes",offset=2))
    with pytest.raises(InvalidInkOperation,match="pilot_encoded_capacity"):
        await send(begin("extra","over-stroke-bytes"))
    assert await state()==full
    await send(finish("new","finish-new"),erase("new","erase-new"))
    await send(begin("extra","begin-extra"),finish("extra","finish-extra",offset=1))
    after=await state()
    with pytest.raises(InvalidInkOperation,match="pilot_encoded_capacity"):
        await send({"type":"restore","op_id":"restore-full","stroke_id":"new","generation":2,"erased_generation":1})
    assert await state()==after
    room=await recover(pool,board)
    await audit_index(pool,board)
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":room.sequence}
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_streams SET pilot_reserved_bytes=NULL WHERE board_id=$1",board)
    with pytest.raises(ValueError,match="pilot_resource_reserve_mismatch"):
        await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=room.sequence)
    candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=room.sequence)
    assert candidate["document"]["items"][0]==note
    assert (await client.get(url,headers=owner)).json()==before
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_streams SET pilot_reserved_bytes=$2 WHERE board_id=$1",board,reserve)
    assert await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=room.sequence)=={"epoch":3,"head":room.sequence}


@pytest.mark.asyncio
@pytest.mark.parametrize("hidden",[False,True])
async def test_valid_nested_sticker_ink_activation_and_exact_rollback(client,hidden):
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_frozen_activation import activate_frozen_import
    from ink_pilot_source_grant import read_imported_pilot_config
    from ink_pilot_lifecycle import suspend_imported_pilot,resume_imported_pilot
    from ink_legacy_rollback import read_legacy_rollback_candidate
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    token=teacher["access_token"]
    url=f"/api/v1/boards/{board}/document"
    note={"id":"note","kind":"sticky","text":"Local ink","x":10,"y":20,"width":200,"height":120,
          "rotation":90,"hidden":hidden,"locked":True,
          "stickerInk":[{"id":"local","kind":"marker","color":"#123456","weight":0.04,
                        "points":[{"x":-0.1,"y":0.2},{"x":1.2,"y":0.7}]}]}
    response=await client.put(url,headers=owner,json={"expected_version":0,"document":{
        "version":1,"title":"Nested ink","view":{"x":0,"y":0,"zoom":1},"items":[note]}})
    assert response.status_code==200,response.text
    before=(await client.get(url,headers=owner)).json()
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    grant=await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    assert grant["order"]["entries"]==[{"id":"note","layer":"legacy"}]
    config=await read_imported_pilot_config(pool,board,student["access_token"])
    assert config["document"]==before["document"] and config["importedInkIds"]==[]
    room=await recover(pool,board)
    assert room.point_count==0 and room.get("local") is None
    async with pool.acquire() as conn:
        assert tuple(await conn.fetchrow("SELECT pilot_reserved_objects,pilot_reserved_points FROM ink_vnext_streams WHERE board_id=$1",board))==(1,2)
    with pytest.raises(PermissionError,match="protected_object"):
        await append_batch(pool,board,TEACHER,[begin("note","collision")],authorize=authorize,pilot_epoch=1)
    # A standalone ID of the same spelling is a separate namespace.
    from test_ink_operations import finish
    await append_batch(pool,board,TEACHER,[begin("local","begin-local"),finish("local","finish-local",offset=1)],authorize=authorize,pilot_epoch=1)
    room=await recover(pool,board)
    assert room.point_count==1
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":room.sequence}
    candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=room.sequence)
    assert candidate["document"]["items"][0]==note and candidate["document"]["items"][1]["id"]=="local"
    assert (await client.get(url,headers=owner)).json()==before
    assert await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=room.sequence)=={"epoch":3,"head":room.sequence}


@pytest.mark.asyncio
async def test_frozen_attachment_inventory_is_board_scoped_atomic_and_read_only(client,tmp_path,monkeypatch):
    import base64
    import hashlib
    import assets
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_frozen_activation import activate_frozen_import
    from ink_writer_admission import read_board_writer_admission
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path/"private"))
    board=await fixture(client,writer_mode=None)
    other=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,student_headers=await sign_in(client,"student@example.test")
    _,outsider=await sign_in(client,"outsider@example.test")
    token=teacher["access_token"]
    # Tiny valid raster image; use existing authenticated upload API.
    body=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
    url=f"/api/v1/boards/{board}/assets/photo"
    wrong=f"/api/v1/boards/{other}/assets/photo"
    import io
    from PIL import Image
    different=io.BytesIO()
    Image.new("RGB",(2,1),"blue").save(different,format="PNG")
    other_body=different.getvalue()
    for endpoint,payload in ((url,body),(wrong,other_body)):
        response=await client.post(endpoint,content=payload,headers={**owner,"Content-Type":"image/png"})
        assert response.status_code==201,response.text
    assert (await client.get(wrong,headers=owner)).content==other_body
    assert other_body!=body
    note={"id":"image","kind":"image","assetId":"photo","name":"pic.png","mime":"image/png",
          "x":10,"y":20,"width":200,"height":120,"text":"","hidden":True}
    doc_url=f"/api/v1/boards/{board}/document"
    response=await client.put(doc_url,headers=owner,json={"expected_version":0,"document":{
        "version":1,"title":"Frozen attachment","view":{"x":0,"y":0,"zoom":1},
        "items":[note,{**note,"id":"copy","hidden":False}]}})
    assert response.status_code==200,response.text
    before=(await client.get(doc_url,headers=owner)).json()
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
        storage=await conn.fetchval("SELECT storage_name FROM board_assets WHERE board_id=$1 AND asset_id='photo'",board)
    path=assets.file_path(assets.assets_root(),board,storage)
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    async def counts():
        async with pool.acquire() as conn:
            return tuple(await conn.fetchrow("""SELECT head,guard_count,
                (SELECT count(*) FROM ink_vnext_imports WHERE board_id=$1) AS imports
                FROM ink_vnext_streams WHERE board_id=$1""",board))
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await backfill_frozen_ink(pool,board,student["access_token"],expected_version=1)
    path.unlink()
    with pytest.raises(ValueError,match="mixed_asset_file_missing"):
        await backfill_frozen_ink(pool,board,token,expected_version=1)
    assert await counts()==(0,0,0)
    path.write_bytes(b"x"*len(body))
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        await backfill_frozen_ink(pool,board,token,expected_version=1)
    assert await counts()==(0,0,0)
    path.write_bytes(body)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    assert await counts()==(1,2,1)
    assert not await backfill_frozen_ink(pool,board,token,expected_version=1)
    async with pool.acquire() as conn:
        inventory=json.loads(await conn.fetchval("SELECT asset_inventory FROM ink_vnext_imports WHERE board_id=$1",board))
        assert inventory==[{"id":"photo","mime":"image/png","size":len(body),
                           "sha256":hashlib.sha256(body).hexdigest(),"storage":str(storage)}]
        with pytest.raises(asyncpg.PostgresError,match="legacy_protocol_frozen"):
            await conn.execute("DELETE FROM board_assets WHERE board_id=$1 AND asset_id='photo'",board)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    assert [entry["item"] for entry in projection["entries"]]==before["document"]["items"]
    assert "asset_inventory" not in projection
    path.write_bytes(b"x"*len(body))
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    assert await counts()==(1,2,1)
    path.write_bytes(body)
    assert await read_frozen_mixed_projection(pool,board,token,expected_version=1)==projection
    # The activation fence must detect changed bytes and private inventory
    # before the bounded raster visual admission gate.
    path.write_bytes(b"x"*len(body))
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    path.write_bytes(body)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_imports SET asset_inventory='[]'::jsonb WHERE board_id=$1",board)
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_imports SET asset_inventory=$2::jsonb WHERE board_id=$1",board,json.dumps(inventory))
    assert await counts()==(1,2,1)
    # Decoder is part of the actual activation fence, not just a unit helper.
    import ink_pilot_raster_policy
    with monkeypatch.context() as patch:
        patch.setattr(ink_pilot_raster_policy,"MAX_IMAGE_PIXELS",0)
        with pytest.raises(ValueError,match="pilot_raster_pixel_capacity"):
            await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    assert await counts()==(1,2,1)
    assert await read_board_writer_admission(pool,board,token)==dict(state="preparing",epoch=0,version=1)
    activated=await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    assert activated["epoch"]==1
    assert await read_board_writer_admission(pool,board,token)==dict(state="pilot",epoch=1,version=1)
    from ink_pilot_source_grant import read_imported_pilot_config
    grant=await read_imported_pilot_config(pool,board,token)
    assert grant==await read_imported_pilot_config(pool,board,student["access_token"])
    assert grant["rasterAssets"]==[{k:v for k,v in inventory[0].items() if k!="storage"}]
    assert grant["document"]==before["document"]
    from ink_pilot_lifecycle import suspend_imported_pilot,resume_imported_pilot
    from ink_legacy_rollback import read_legacy_rollback_candidate
    from ink_legacy_rollback_stage import stage_legacy_rollback
    from ink_legacy_writer_release import release_staged_legacy,issue_legacy_editor_grant,HISTORY_POLICY,PENDING_POLICY
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":1}
    path.write_bytes(b"x"*len(body))
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=1)
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=1)
    path.write_bytes(body)
    candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=1)
    assert candidate["document"]["items"]==before["document"]["items"]
    assert (await client.get(doc_url,headers=owner)).json()==before
    stage=await stage_legacy_rollback(pool,board,token,expected_epoch=2,expected_head=1,
        expected_source_version=1,expected_document_digest=candidate["documentDigest"])
    policy=dict(history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY)
    args=dict(expected_epoch=stage["epoch"],expected_head=1,expected_version=stage["version"],
        expected_digest=candidate["documentDigest"],**policy)
    path.write_bytes(b"x"*len(body))
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        await release_staged_legacy(pool,board,token,**args)
    path.write_bytes(body)
    released=await release_staged_legacy(pool,board,token,**args)
    editor_args=dict(expected_epoch=released["epoch"],expected_version=stage["version"],
        expected_digest=candidate["documentDigest"],**policy)
    path.write_bytes(b"x"*len(body))
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        await issue_legacy_editor_grant(pool,board,token,**editor_args)
    path.write_bytes(body)
    editor=await issue_legacy_editor_grant(pool,board,token,**editor_args)
    assert editor["document"]==candidate["document"]
    assert (await client.get(doc_url,headers=owner)).json()["document"]==candidate["document"]
    assert (await client.get(url,headers=owner)).content==body
    assert (await client.get(url,headers=student_headers)).content==body
    assert (await client.get(url,headers=outsider)).status_code==404
    assert (await client.get(doc_url,headers=owner)).json()["version"]==stage["version"]
    assert (await client.get(wrong,headers=owner)).content==other_body


@pytest.mark.asyncio
async def test_frozen_pdf_preview_candidate_is_owner_scoped_and_never_activates(client,tmp_path,monkeypatch):
    import hashlib
    import io
    import assets
    from pypdf import PdfWriter
    from ink_frozen_activation import read_frozen_pdf_preview_candidate,activate_frozen_import
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_pilot_source_grant import read_controlled_writer_entry
    from ink_writer_admission import read_board_writer_admission

    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path/"private-pdf"))
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,student_headers=await sign_in(client,"student@example.test")
    outsider,outsider_headers=await sign_in(client,"outsider@example.test")
    token=teacher["access_token"]
    def pdf(width):
        writer=PdfWriter()
        writer.add_blank_page(width=width,height=30)
        writer.add_blank_page(width=40,height=30).rotate(90)
        stream=io.BytesIO()
        writer.write(stream)
        return stream.getvalue()
    body,other_body=pdf(40),pdf(50)
    assert body!=other_body
    item={"id":"pdf-one","kind":"pdf","assetId":"sheet","name":"sheet.pdf","mime":"application/pdf",
          "x":10,"y":20,"width":200,"height":120,"text":"","pdfPage":1}
    records=[]
    for payload,last_page in ((body,2),(other_body,3)):
        board=await fixture(client,writer_mode=None)
        asset_url=f"/api/v1/boards/{board}/assets/sheet"
        doc_url=f"/api/v1/boards/{board}/document"
        result=await client.post(asset_url,content=payload,headers={**owner,"Content-Type":"application/pdf"})
        assert result.status_code==201,result.text
        result=await client.put(doc_url,headers=owner,json={"expected_version":0,"document":{
            "version":1,"title":"Frozen PDF preview","view":{"x":0,"y":0,"zoom":1},
            "items":[item,{**item,"id":"pdf-two","pdfPage":2},
                     {**item,"id":"pdf-hidden","pdfPage":last_page,"hidden":True}]}})
        assert result.status_code==200,result.text
        before=(await client.get(doc_url,headers=owner)).json()
        async with pool.acquire() as conn:
            await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
            storage=await conn.fetchval("SELECT storage_name FROM board_assets WHERE board_id=$1 AND asset_id='sheet'",board)
        path=assets.file_path(assets.assets_root(),board,storage)
        assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
        assert await backfill_frozen_ink(pool,board,token,expected_version=1)
        projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
        records.append((board,asset_url,doc_url,before,path,storage,projection["source_digest"]))

    board,url,doc_url,before,path,storage,digest=records[0]
    args=dict(expected_version=1,expected_digest=digest)
    async def preview(session=teacher,**changes):
        return await read_frozen_pdf_preview_candidate(pool,board,session["access_token"],**{**args,**changes})
    grant=await preview()
    assert grant==await preview()
    assert grant["state"]=="preparing" and grant["epoch"]==0 and grant["canWrite"] is False
    assert grant["document"]==before["document"]
    assert grant["candidate"]=={
        "board":str(board),"author":str(TEACHER),"pilotEpoch":1,"legacyVersion":1,"sourceDigest":digest,
        "assets":[{"id":"sheet","mime":"application/pdf","size":len(body),"sha256":hashlib.sha256(body).hexdigest()}],
        "pdfEvidence":{"sheet":{"pageCount":2,"pages":{1:[40.,30.],2:[30.,40.]},"pixels":21600}}}
    assert str(storage) not in json.dumps(grant)
    assert (await client.get(url,headers=owner)).content==body
    assert (await client.get(records[1][1],headers=owner)).content==other_body
    assert (await client.get(url,headers=outsider_headers)).status_code in (403,404)
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await preview(student)
    with pytest.raises(ValueError,match="legacy_import_mismatch"):
        await preview(expected_digest="a"*64)
    with pytest.raises(ValueError,match="mixed_document_changed"):
        await preview(expected_version=2)
    with pytest.raises(ValueError,match="pilot_pdf_page_count"):
        await read_frozen_pdf_preview_candidate(pool,records[1][0],token,
            expected_version=1,expected_digest=records[1][-1])
    path.write_bytes(b"x"*len(body))
    try:
        with pytest.raises(ValueError,match="mixed_asset_digest"):
            await preview()
    finally:
        path.write_bytes(body)
    async with pool.acquire() as conn:
        original=await conn.fetchval("SELECT asset_inventory FROM ink_vnext_imports WHERE board_id=$1",board)
        await conn.execute("UPDATE ink_vnext_imports SET asset_inventory='[]'::jsonb WHERE board_id=$1",board)
    try:
        with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
            await preview()
    finally:
        async with pool.acquire() as conn:
            await conn.execute("UPDATE ink_vnext_imports SET asset_inventory=$2::jsonb WHERE board_id=$1",board,original)
    assert await preview()==grant
    # Existing controlled entry remains closed. Preview evidence is not a
    # capability, and ordinary activation still refuses even valid PDFs.
    for session in (teacher,student):
        entry=await read_controlled_writer_entry(pool,board,session["access_token"])
        assert entry["admission"]=={"state":"preparing","epoch":0,"version":1}
        assert entry["source"] is None
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        await activate_frozen_import(pool,board,token,**args)
    assert await read_board_writer_admission(pool,board,token)=={"state":"preparing","epoch":0,"version":1}
    async with pool.acquire() as conn:
        row=await conn.fetchrow("""SELECT head,writer_mode,mixed_order_auto,
            (SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1) AS operations,
            (SELECT count(*) FROM ink_vnext_mixed_orders WHERE board_id=$1) AS orders
            FROM ink_vnext_streams WHERE board_id=$1""",board)
        assert tuple(row)==(1,"frozen",False,0,0)
    assert (await client.get(doc_url,headers=owner)).json()==before
    assert path.read_bytes()==body


    # Explicit isolated PDF lifecycle. Ordinary activation/entry remain denied.
    from ink_pilot_source_grant import read_pdf_pilot_source_grant
    from ink_pilot_lifecycle import suspend_imported_pilot,resume_imported_pilot
    from ink_legacy_rollback import read_legacy_rollback_candidate
    from ink_legacy_rollback_stage import stage_legacy_rollback
    from ink_legacy_writer_release import release_staged_legacy,issue_legacy_editor_grant,HISTORY_POLICY,PENDING_POLICY
    with pytest.raises(ValueError,match="pilot_pdf_page_count"):
        await activate_frozen_import(pool,records[1][0],token,expected_version=1,
            expected_digest=records[1][-1],allow_pdf=True)
    assert await read_board_writer_admission(pool,records[1][0],token)==dict(state="preparing",epoch=0,version=1)
    async def active(session=teacher,epoch=1,**changes):
        return await read_pdf_pilot_source_grant(pool,board,session["access_token"],
            **{**args,"expected_epoch":epoch,**changes})
    with pytest.raises(PermissionError,match="pilot_pdf_epoch_changed"):
        await active()
    with pytest.raises(PermissionError,match="mixed_owner_required"):
        await activate_frozen_import(pool,board,student["access_token"],**args,allow_pdf=True)
    activated=await activate_frozen_import(pool,board,token,**args,allow_pdf=True)
    assert activated["epoch"]==1
    owner_grant=await active()
    assert owner_grant["attachmentGrant"]==grant["candidate"]
    assert owner_grant["canWrite"] is True
    student_grant=await active(student)
    assert student_grant["attachmentGrant"]=={**grant["candidate"],"author":student_grant["account"]}
    assert student_grant["account"]!=str(TEACHER)
    assert student_grant["attachmentGrant"]["author"]==student_grant["account"]
    assert student_grant["canWrite"] is True
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as denied:
        await active(outsider)
    assert denied.value.status_code in (401,403,404)
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        await read_controlled_writer_entry(pool,board,token)
    with pytest.raises(ValueError,match="pilot_pdf_source_mismatch"):
        await active(expected_digest="a"*64)
    path.write_bytes(b"x"*len(body))
    try:
        with pytest.raises(ValueError,match="mixed_asset_digest"):
            await active()
    finally:
        path.write_bytes(body)
    from test_ink_operations import append,finish
    commands=[begin("pdf-lesson-pen","pdf-begin",[[10,20]]),
              append("pdf-lesson-pen","pdf-append",1,[[30,40]]),
              finish("pdf-lesson-pen","pdf-finish",2)]
    await append_batch(pool,board,STUDENT,commands,authorize=authorize,pilot_epoch=1)
    final_snapshot=(await recover(pool,board)).snapshot()
    head=final_snapshot["sequence"]
    assert head==4
    assert (await active(student))["attachmentGrant"]==student_grant["attachmentGrant"]
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":head}
    with pytest.raises(PermissionError,match="pilot_pdf_epoch_changed"):
        await active()
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=head)
    path.write_bytes(b"x"*len(body))
    try:
        with pytest.raises(ValueError,match="mixed_asset_digest"):
            await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=head,allow_pdf=True)
    finally:
        path.write_bytes(body)
    assert await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=head,allow_pdf=True)=={"epoch":3,"head":head}
    assert (await active(epoch=3))["attachmentGrant"]=={**grant["candidate"],"pilotEpoch":3}
    with pytest.raises(PermissionError,match="pilot_pdf_epoch_changed"):
        await active()
    with pytest.raises(PermissionError):
        await append_batch(pool,board,STUDENT,commands,authorize=authorize,pilot_epoch=1)
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=3)=={"epoch":4,"head":head}
    with pytest.raises(InkJournalError,match="ink_protocol_write_disabled"):
        await append_batch(pool,board,STUDENT,commands,authorize=authorize,pilot_epoch=3)
    assert (await recover(pool,board)).snapshot()==final_snapshot
    candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=4,expected_head=head,allow_pdf=True)
    assert candidate["document"]["items"][:-1]==before["document"]["items"]
    from ink_legacy_backfill import legacy_checkpoint
    _,replayed,_=legacy_checkpoint(candidate["document"])
    assert replayed.get("pdf-lesson-pen").all_points()==[(10,20),(30,40)]
    assert replayed.get("pdf-lesson-pen").author==str(STUDENT)
    staged=await stage_legacy_rollback(pool,board,token,expected_epoch=4,expected_head=head,
        expected_source_version=1,expected_document_digest=candidate["documentDigest"],allow_pdf=True)
    policy=dict(history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY)
    release_args=dict(expected_epoch=staged["epoch"],expected_head=head,expected_version=staged["version"],
        expected_digest=candidate["documentDigest"],**policy)
    with pytest.raises(ValueError,match="pilot_raster_unsupported_mime"):
        await release_staged_legacy(pool,board,token,**release_args)
    path.write_bytes(b"x"*len(body))
    try:
        with pytest.raises(ValueError,match="mixed_asset_digest"):
            await release_staged_legacy(pool,board,token,**release_args,allow_pdf=True)
    finally:
        path.write_bytes(body)
    released=await release_staged_legacy(pool,board,token,**release_args,allow_pdf=True)
    editor_args=dict(expected_epoch=released["epoch"],expected_version=staged["version"],
        expected_digest=candidate["documentDigest"],**policy)
    with pytest.raises(ValueError,match="pilot_raster_unsupported_mime"):
        await issue_legacy_editor_grant(pool,board,token,**editor_args)
    editor=await issue_legacy_editor_grant(pool,board,token,**editor_args,allow_pdf=True)
    assert editor["document"]==candidate["document"]
    assert (await client.get(doc_url,headers=owner)).json()["document"]==candidate["document"]
    assert (await recover(pool,board)).snapshot()==final_snapshot
    assert (await client.get(url,headers=owner)).content==body
    assert path.read_bytes()==body


@pytest.mark.asyncio
async def test_frozen_activation_seeds_only_audited_object_poses_atomically(client,monkeypatch):
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_frozen_activation import activate_frozen_import
    from ink_object_motion import seed_object_pose
    import ink_object_pose_index as poses

    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    token=teacher["access_token"]
    url=f"/api/v1/boards/{board}/document"
    note={"id":"motion-note","kind":"text","text":"Lesson","x":10,"y":20,
          "width":100,"height":40,"rotation":30,"createdBy":str(STUDENT)}
    shape={**note,"id":"motion-shape","kind":"shape","locked":True,
           "createdBy":str(TEACHER),"x":-20,"y":40}
    hidden={**note,"id":"hidden-note","hidden":True}
    old={"id":"old-note","kind":"text","text":"No audited geometry"}
    pen={"id":"live-pen","kind":"pen","createdBy":str(TEACHER),"x":0,"y":0,
         "width":20,"height":10,"weight":3,"color":"#123456","text":"",
         "points":[{"x":0,"y":0},{"x":20,"y":10}]}
    response=await client.put(url,headers=owner,json={"expected_version":0,"document":{
        "version":1,"title":"Object pose index","items":[note,shape,hidden,old,pen]}})
    assert response.status_code==200,response.text
    original=(await client.get(url,headers=owner)).json()["document"]
    expected={item["id"]:seed_object_pose(item) for item in original["items"]
              if item["id"] in {"motion-note","motion-shape"}}
    assert set(expected)=={"motion-note","motion-shape"}
    assert expected["motion-note"].author==str(STUDENT)
    assert expected["motion-shape"].locked is True
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    async def activate():
        return await activate_frozen_import(pool,board,token,expected_version=1,
                                           expected_digest=projection["source_digest"])
    async def state():
        async with pool.acquire() as conn:
            return tuple(await conn.fetchrow("""SELECT i.object_pose_index_ready,s.writer_mode,s.head,
                b.ink_vnext_pilot_epoch,
                (SELECT count(*) FROM ink_vnext_object_poses WHERE board_id=s.board_id),
                (SELECT count(*) FROM ink_vnext_mixed_orders WHERE board_id=s.board_id),
                (SELECT count(*) FROM ink_vnext_operations WHERE board_id=s.board_id),
                (SELECT count(*) FROM ink_vnext_receipts WHERE board_id=s.board_id)
                FROM ink_vnext_streams s JOIN ink_vnext_imports i USING(board_id)
                JOIN boards b ON b.id=s.board_id WHERE s.board_id=$1""",board))
    assert await state()==(False,"frozen",1,0,0,0,0,0)
    real_seed=poses.seed_initial_pose_index
    async def abort_after_seed(conn,target,expected_poses):
        await real_seed(conn,target,expected_poses)
        assert await conn.fetchval("SELECT object_pose_index_ready FROM ink_vnext_imports WHERE board_id=$1",target)
        raise RuntimeError("abort_after_pose_seed")
    with monkeypatch.context() as patch:
        patch.setattr(poses,"seed_initial_pose_index",abort_after_seed)
        with pytest.raises(RuntimeError,match="abort_after_pose_seed"):
            await activate()
    assert await state()==(False,"frozen",1,0,0,0,0,0)
    assert (await client.get(url,headers=owner)).json()["document"]==original
    assert (await activate())["epoch"]==1
    assert await state()==(True,"isolated_test",1,1,2,1,0,0)
    async with pool.acquire() as conn:
        await poses.audit_initial_pose_index(conn,board,expected)
        assert await poses.read_object_poses(conn,board,["motion-note","hidden-note","live-pen","old-note"])=={
            "motion-note":expected["motion-note"]}
        assert await poses.read_object_poses(conn,board,["motion-shape"])=={
            "motion-shape":expected["motion-shape"]}
        with pytest.raises(ValueError,match="object_pose_index_not_pristine"):
            await poses.seed_initial_pose_index(conn,board,expected)
        # Simulate damaged projection without leaving corrupt rows behind.
        async with conn.transaction():
            await conn.execute("UPDATE ink_vnext_object_poses SET x=x+1 WHERE board_id=$1 AND object_id='motion-note'",board)
            with pytest.raises(ValueError,match="object_pose_index_mismatch"):
                await poses.audit_initial_pose_index(conn,board,expected)
            await conn.execute("UPDATE ink_vnext_object_poses SET x=x-1 WHERE board_id=$1 AND object_id='motion-note'",board)
            await poses.audit_initial_pose_index(conn,board,expected)
        with pytest.raises(asyncpg.CheckViolationError):
            await conn.execute("UPDATE ink_vnext_object_poses SET x='NaN'::double precision WHERE board_id=$1 AND object_id='motion-note'",board)
        await poses.audit_initial_pose_index(conn,board,expected)
    await audit_index(pool,board)
    assert (await recover(pool,board)).sequence==1
    assert (await client.get(url,headers=owner)).json()["document"]==original


@pytest.mark.asyncio
@pytest.mark.parametrize("raster",[False,True])
async def test_internal_object_motion_uses_one_journal_and_recovers_after_compaction(client,raster,tmp_path,monkeypatch):
    from ink_pilot_lifecycle import suspend_imported_pilot,resume_imported_pilot
    from ink_legacy_rollback import read_legacy_rollback_candidate
    from app import lookup_board_session_on_connection
    from test_ink_operations import finish
    from ink_object_pose_index import read_object_poses
    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    token=teacher["access_token"]
    url=f"/api/v1/boards/{board}/document"
    note={"id":"motion-note","kind":"text","text":"Lesson","x":10,"y":20,
          "width":100,"height":40,"rotation":30,"createdBy":str(TEACHER)}
    shape={**note,"id":"motion-shape","kind":"shape","createdBy":str(STUDENT)}
    if raster:
        import base64
        monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path/"motion-assets"))
        data=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
        asset_url=f"/api/v1/boards/{board}/assets/motion-photo"
        uploaded=await client.post(asset_url,headers={**owner,"Content-Type":"image/png"},content=data)
        assert uploaded.status_code==201,uploaded.text
        shape={**shape,"kind":"image","assetId":"motion-photo","name":"pic.png","mime":"image/png","text":"",
               "imageCrop":{"x":0.1,"y":0.1,"width":0.8,"height":0.8}}
    locked={**shape,"id":"motion-locked","locked":True}
    response=await client.put(url,headers=owner,json={"expected_version":0,"document":{
        "version":1,"title":"Motion journal","items":[note,shape,locked]}})
    assert response.status_code==200,response.text
    original=(await client.get(url,headers=owner)).json()["document"]
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    # Restart after the durable backfill, before the activation reply.
    from ink_frozen_activation import ensure_frozen_import
    assert await ensure_frozen_import(pool,board,token,expected_version=1)
    assert not await ensure_frozen_import(pool,board,token,expected_version=1)
    with pytest.raises(PermissionError,match="protocol_owner_required"):
        await ensure_frozen_import(pool,board,student["access_token"],expected_version=1)
    with pytest.raises(ValueError,match="mixed_document_changed"):
        await ensure_frozen_import(pool,board,token,expected_version=2)
    async def authorize_motion(conn,target,actor):
        assert target==board and actor==STUDENT
        _,role=await board_access(conn,target,actor,lock=True)
        fresh=await lookup_board_session_on_connection(conn,target,student["access_token"])
        if fresh["id"]!=actor or fresh["role"]!=role:
            raise PermissionError("session_mismatch")
        return role,fresh["participant_role"]
    def move(key,op,generation=1,x=120,y=140):
        return dict(type="object_translate",object_id=key,op_id=op,generation=generation,x=x,y=y)
    async def send(*frames,epoch=1):
        return await append_batch(pool,board,STUDENT,list(frames),authorize=authorize,
                                  authorize_object_motion=authorize_motion,pilot_epoch=epoch)
    a=move("motion-note","move-a")
    b=move("motion-shape","move-b",x=-50)
    with pytest.raises(InkJournalError,match="object_motion_not_enabled"):
        await append_batch(pool,board,STUDENT,[a],authorize=authorize,pilot_epoch=1)
    with pytest.raises(PermissionError,match="protected_object"):
        await send(a,move("motion-locked","locked"))
    assert (await recover(pool,board)).sequence==1
    async with pool.acquire() as conn:
        assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==0
        assert (await read_object_poses(conn,board,["motion-note"]))["motion-note"].x==10
    receipts=await send(a,b)
    assert [r.sequence for r in receipts]==[2,3] and not any(r.duplicate for r in receipts)
    assert all(r.duplicate for r in await send(a,b))
    with pytest.raises(PermissionError,match="pilot_epoch_changed"):
        await send(a,epoch=2)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE board_members SET role='viewer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)
    with pytest.raises(PermissionError):
        await send(a)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE board_members SET role='editor' WHERE board_id=$1 AND user_id=$2",board,STUDENT)
    assert (await send(a))[0].duplicate
    assert (await recover(pool,board)).sequence==3
    with pytest.raises(InkJournalError,match="operation_id_conflict"):
        await send({**a,"x":121})
    with pytest.raises(ValueError,match="stale_object_motion_generation"):
        await send(move("motion-note","stale"))
    await append_batch(pool,board,TEACHER,[begin("new-pen","pen-start"),finish("new-pen","pen-end",offset=1)],
                       authorize=authorize,pilot_epoch=1)
    c=move("motion-note","move-c",generation=2,x=220)
    assert (await send(c))[0].sequence==6
    room=await recover(pool,board)
    assert room.sequence==6 and room.get("new-pen") is not None
    assert room.object_poses["motion-note"].generation==3 and room.object_poses["motion-note"].x==220
    assert room.object_poses["motion-shape"].x==-50
    async with pool.acquire() as conn:
        indexed=await read_object_poses(conn,board,["motion-note","motion-shape","motion-locked"])
        assert indexed==room.object_poses
        order=await conn.fetchrow("SELECT object_order,membership_head FROM ink_vnext_mixed_orders WHERE board_id=$1",board)
        assert json.loads(order["object_order"])==["motion-note","motion-shape","motion-locked","new-pen"]
        assert order["membership_head"]==4
    await audit_index(pool,board)
    async def read(conn,target,actor):
        await board_access(conn,target,actor)
    page=await read_page(pool,board,STUDENT,1,authorize=read,max_records=1)
    assert [record.sequence for record in page.batches[0]]==[2,3]
    assert json.loads(page.batches[0][0].payload_json)==a
    assert await compact(pool,board)
    import os
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as restarted:
        recovered=await recover(restarted,board)
        assert recovered.snapshot()==room.snapshot() and recovered.object_poses==room.object_poses
        duplicate=await append_batch(restarted,board,STUDENT,[a],authorize=authorize,
                                     authorize_object_motion=authorize_motion,pilot_epoch=1)
        assert duplicate[0].duplicate and duplicate[0].sequence==2
        await audit_index(restarted,board)
    assert (await send(a))[0].duplicate
    await audit_index(pool,board)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ink_vnext_object_poses SET x=x+1 WHERE board_id=$1 AND object_id='motion-note'",board)
        with pytest.raises(ValueError,match="object_pose_index_mismatch"):
            await audit_index(pool,board)
        with pytest.raises(ValueError,match="object_pose_index_mismatch"):
            await ensure_frozen_import(pool,board,token,expected_version=1)
        await conn.execute("UPDATE ink_vnext_object_poses SET x=x-1 WHERE board_id=$1 AND object_id='motion-note'",board)
    # Lost reply after real writes and compact must preserve both receipts
    # and the current pose, including when a different writer moved it.
    assert not await ensure_frozen_import(pool,board,token,expected_version=1)
    assert all(r.duplicate for r in await send(a,b))
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":6}
    with pytest.raises(ValueError,match="pilot_lifecycle_state"):
        await ensure_frozen_import(pool,board,token,expected_version=1)
    with pytest.raises(ValueError,match="object_motion_delivery_not_enabled"):
        await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=6)
    exported=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=6)
    original_by_id={item["id"]:item for item in original["items"]}
    assert exported["document"]["items"][:3]==[
        {**original_by_id["motion-note"],"x":220,"y":140},
        {**original_by_id["motion-shape"],"x":-50,"y":140},
        original_by_id["motion-locked"]]
    assert (await client.get(url,headers=owner)).json()["document"]==original
    if raster:
        assert (await client.get(asset_url,headers=owner)).content==data
        assert recovered.object_poses.scope_version==2


@pytest.mark.asyncio
async def test_motion_capable_gateway_real_websocket_delivery_and_reconnect(client, monkeypatch):
    import socket
    import uvicorn
    import websockets
    from fastapi import FastAPI,WebSocket
    from ink_legacy_backfill import read_frozen_mixed_projection
    from ink_frozen_activation import activate_frozen_import
    from ink_application_gateway import create_application_gateway
    from ink_socket import PROTOCOL

    board=await fixture(client,writer_mode=None)
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    token=teacher["access_token"]
    url=f"/api/v1/boards/{board}/document"
    note={"id":"motion-note","kind":"text","text":"Lesson","x":10,"y":20,
          "width":100,"height":40,"rotation":30,"createdBy":str(TEACHER)}
    shape={**note,"id":"motion-shape","kind":"shape","locked":True}
    response=await client.put(url,headers=owner,json={"expected_version":0,"document":{
        "version":1,"title":"Motion socket","items":[note,shape]}})
    assert response.status_code==200,response.text
    original=(await client.get(url,headers=owner)).json()["document"]
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
    from ink_pilot_lifecycle import suspend_imported_pilot,resume_imported_pilot
    from ink_pilot_source_grant import read_controlled_writer_entry
    from ink_legacy_rollback import read_legacy_rollback_candidate
    from uuid import uuid4
    other=uuid4()
    with pytest.raises(ValueError,match="object_motion_board_not_allowlisted"):
        create_application_gateway(pool,{board},["https://lektrus.example"],
                                   legacy_busy=lambda _:False,object_motion_boards={other})
    gateway=create_application_gateway(pool,{board,other},["https://lektrus.example"],
                                        legacy_busy=lambda _:False,object_motion_boards={board})
    assert gateway.object_motion_boards==frozenset({board})
    async with gateway.registry.lease(other) as ordinary_room:
        assert ordinary_room.object_motion is False
    async with gateway.registry.lease(board) as motion_room:
        assert motion_room.object_motion is True
    await gateway.aclose()
    gateway=create_application_gateway(pool,{board},["https://lektrus.example"],
                                        legacy_busy=lambda _:False,object_motion_boards={board},new_boards=True)
    monkeypatch.setattr(app.state,"ink_vnext_gateway",gateway)
    entry_url=f"/api/v1/boards/{board}/ink-vnext/entry"
    # History exposes only registered server commit summaries, never raw telemetry.
    history_url=f"/api/v1/boards/{board}/ink-vnext/history"
    event={"event":"vnext_commit_batch","engine":"vnext","epoch":1,"count":2,
           "first_ink_sequence":1,"last_ink_sequence":2,"private_debug":"not public"}
    async with pool.acquire() as conn:
        for source,data,age in [("server",event,0),("client",event,0),("server",{**event,"count":0},0),
                ("server",{**event,"epoch":2},0),("server",event,8)]:
            await conn.execute("""INSERT INTO board_sync_journal(board_id,actor_id,source,event,created_at)
                VALUES($1,$2,$3,$4::jsonb,now()-$5::int*interval '1 day')""",board,STUDENT,source,json.dumps(data),age)
    assert (await client.get(history_url)).status_code==401
    for session in (teacher,student):
        response=await client.get(history_url,headers={"Authorization":"Bearer "+session["access_token"]})
        assert response.status_code==200,response.text
        assert response.headers["cache-control"]=="no-store"
        summary=response.json()
        assert summary["complete"] is False and summary["retention_days"]==7
        assert len(summary["entries"])==1
        row=summary["entries"][0]
        assert set(row)=={"id","recorded_at","author","operation_count","first_sequence","last_sequence"}
        assert row["operation_count"]==2 and row["first_sequence"]==1 and row["last_sequence"]==2
    for session in (teacher,student):
        response=await client.get(entry_url,headers={"Authorization":"Bearer "+session["access_token"]})
        assert response.status_code==200,response.text
        grant=response.json()
        assert grant["objectMotion"] is True and grant["canWrite"] is True
        assert grant["source"]["document"]==original
        assert grant["admission"]["epoch"]==1
        assert response.headers["cache-control"]=="no-store"
    old_grant=await read_controlled_writer_entry(pool,board,token,object_motion=False)
    assert "objectMotion" not in old_grant
    # A genuinely expired signed bearer cannot obtain a fresh board grant.
    # A still-valid refresh session can renew it without changing the account,
    # writer epoch, board or negotiated capability.
    import app as app_module
    with monkeypatch.context() as short:
        short.setattr(app_module,"ACCESS_SECONDS",-1)
        expired,expired_headers=await sign_in(client,"student@example.test")
    denied=await client.get(entry_url,headers=expired_headers)
    assert denied.status_code==401,denied.text
    renewed=await client.post("/api/v1/auth/refresh",json={"refresh_token":expired["refresh_token"]})
    assert renewed.status_code==200,renewed.text
    fresh=renewed.json()
    assert fresh["user"]["id"]==expired["user"]["id"] and fresh["access_token"]!=expired["access_token"]
    granted=await client.get(entry_url,headers={"Authorization":"Bearer "+fresh["access_token"]})
    assert granted.status_code==200,granted.text
    assert granted.json()["objectMotion"] is True and granted.json()["admission"]["epoch"]==1
    assert (await client.get(entry_url,headers=expired_headers)).status_code==401
    assert (await client.post("/api/v1/auth/refresh",json={"refresh_token":expired["refresh_token"]})).status_code==401
    isolated=FastAPI()
    @isolated.websocket("/ink/{target}")
    async def route(ws: WebSocket,target: UUID):
        await gateway.serve(ws,target)
    async def recv(ws):
        return json.loads(await asyncio.wait_for(ws.recv(),5))
    async def hello(ws,session,after=None,capability=True):
        await ws.send(json.dumps({"type":"hello","protocol":PROTOCOL,
            "token":session["access_token"],"after":after,"board_id":str(board),"pilot_epoch":1,
            **({"object_motion":True} if capability else {})}))
    async def initial(ws,session,cursors=False):
        if cursors:
            await ws.send(json.dumps({"type":"hello","protocol":PROTOCOL,"token":session["access_token"],
                "after":None,"board_id":str(board),"pilot_epoch":1,"object_motion":True,"cursor_exchange":True}))
        else:await hello(ws,session)
        ready=await recv(ws)
        assert ready=={"type":"ready","protocol":PROTOCOL,"pilot_epoch":1,
                       **({"cursor_exchange":True,"focus_view":True,"physical_previews":True} if cursors else {}),
                       "board_id":str(board),"object_motion":True,"queue_retirement_observation":True,"draw_receipts":2,"edit_receipts":2,"object_receipts":2,"layered_receipts":2}
        header=await recv(ws)
        assert header["type"]=="snapshot_begin" and header["object_count"]==2
        sequence=header["sequence"]
        poses={}
        while True:
            frame=await recv(ws)
            assert frame["sequence"]==sequence
            if frame["type"]=="snapshot_end":
                break
            if frame["type"]=="object_pose_part":
                for p in frame["records"]:
                    assert p["id"] not in poses
                    poses[p["id"]]=p
        assert (await recv(ws))=={"type":"caught_up","sequence":sequence}
        assert len(poses)==2
        return poses,sequence
    async def until(ws,kind):
        for _ in range(12):
            frame=await recv(ws)
            if frame["type"]==kind:
                return frame
        raise AssertionError("missing "+kind)
    def motion(op,generation,x,y,key="motion-note"):
        return dict(type="object_translate",op_id=op,object_id=key,generation=generation,x=x,y=y)
    async def submit(ws,request,frame):
        await ws.send(json.dumps({"type":"submit","request_id":request,"operations":[frame]}))
    with socket.socket() as listener:
        listener.bind(("127.0.0.1",0))
        listener.listen(128)
        port=listener.getsockname()[1]
        server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
        server.install_signal_handlers=lambda:None
        task=asyncio.create_task(server.serve(sockets=[listener]))
        uri=f"ws://127.0.0.1:{port}/ink/{board}"
        try:
            for _ in range(100):
                if server.started:
                    break
                if task.done():
                    await task
                await asyncio.sleep(.05)
            assert server.started
            async with websockets.connect(uri,origin="https://lektrus.example") as old:
                await hello(old,teacher,capability=False)
                with pytest.raises(websockets.exceptions.ConnectionClosed) as denied:
                    await recv(old)
                assert denied.value.code==4403
            # Explicitly opted-in clients exchange focus on the same socket;
            # an ordinary student cannot command a teacher even with forged wire input.
            async with websockets.connect(uri,origin="https://lektrus.example") as pupil:
                await initial(pupil,student,cursors=True)
                async with websockets.connect(uri,origin="https://lektrus.example") as owner_ws:
                    await initial(owner_ws,teacher,cursors=True)
                    for peer in (pupil,owner_ws):
                        await peer.send(json.dumps({"type":"watch_physics"}))
                        await peer.send(json.dumps({"type":"ping"}))
                        await until(peer,"pong")
                    preview=dict(type="physical_preview",id="forces",generation=2,part="block",
                                 kind="body",position=[90,30])
                    await pupil.send(json.dumps(preview))
                    assert (await until(owner_ws,"physical_previews"))["samples"]==[preview]
                    await pupil.send(json.dumps(dict(preview,position=None)))
                    assert (await until(owner_ws,"physical_previews"))["samples"]==[dict(preview,position=None)]
                    assert (await recover(pool,board)).sequence==1
                    target=str(student["user"]["id"])
                    owner_id=str(teacher["user"]["id"])
                    await pupil.send(json.dumps({"type":"focus_view","targets":[owner_id],"center":[10,20],"zoom":2}))
                    await pupil.send(json.dumps({"type":"ping"}));await until(pupil,"pong")
                    await owner_ws.send(json.dumps({"type":"cursor_exchange","position":None}))
                    assert "focus" not in await until(owner_ws,"cursor_exchange")
                    await owner_ws.send(json.dumps({"type":"focus_view","targets":[target],"center":[50,60],"zoom":2}))
                    await owner_ws.send(json.dumps({"type":"ping"}));await until(owner_ws,"pong")
                    await pupil.send(json.dumps({"type":"cursor_exchange","position":None}))
                    command=(await until(pupil,"cursor_exchange"))["focus"]
                    assert command["sender_id"]==owner_id and command["center"]==[50,60] and command["zoom"]==2
                    await asyncio.sleep(.2)
                    await pupil.send(json.dumps({"type":"cursor_exchange","position":None}))
                    assert "focus" not in await until(pupil,"cursor_exchange")
            async with websockets.connect(uri,origin="https://lektrus.example") as writer:
                start,seq=await initial(writer,student)
                assert seq==1 and start["motion-note"]=={"id":"motion-note","generation":1,"x":10,"y":20}
                async with websockets.connect(uri,origin="https://lektrus.example") as peer:
                    assert (await initial(peer,teacher))==(start,1)
                    a=motion("private-move",1,120,140)
                    await submit(writer,"move",a)
                    expected={"type":"object_pose","id":"motion-note","generation":2,"x":120,"y":140}
                    pair={}
                    for _ in range(4):
                        frame=await recv(writer)
                        pair[frame["type"]]=frame
                        if {"ack","operations"}<=set(pair):
                            break
                    assert pair["ack"]["receipts"]==[{"op_id":"private-move","sequence":2,"duplicate":False}]
                    assert pair["operations"]["batches"]==[[{"sequence":2,"effect":{**expected,"own_op_id":"private-move"}}]]
                    peer_page=await until(peer,"operations")
                    assert peer_page["batches"]==[[{"sequence":2,"effect":expected}]]
                    # Ack may arrive after the writer's own operations; use
                    # the peer and durable state to assert committed delivery.
                    await submit(writer,"retry",a)
                    assert (await until(writer,"ack"))["receipts"]==[
                        {"op_id":"private-move","sequence":2,"duplicate":True}]
                    assert (await recover(pool,board)).sequence==2
                    await submit(peer,"move-back",motion("teacher-move",2,220,240))
                    assert (await until(peer,"ack"))["receipts"][0]["sequence"]==3
                    delivered=await until(writer,"operations")
                    # No duplicate delivery: the first new frame is the teacher's.
                    assert delivered["batches"]==[[{"sequence":3,"effect":{
                        "type":"object_pose","id":"motion-note","generation":3,"x":220,"y":240}}]]
                assert await compact(pool,board)
                async with websockets.connect(uri,origin="https://lektrus.example") as peer:
                    # Stale cursor below compacted prefix must resnapshot.
                    await hello(peer,teacher,after=1)
                    assert (await recv(peer))["type"]=="ready"
                    header=await recv(peer)
                    assert header=={"type":"snapshot_begin","sequence":3,"stroke_count":0,"object_count":2}
                    packet=await recv(peer)
                    poses={p["id"]:p for p in packet["records"]}
                    assert poses["motion-note"]=={"id":"motion-note","generation":3,"x":220,"y":240}
                    assert poses["motion-shape"]==start["motion-shape"]
                    assert (await recv(peer))["type"]=="snapshot_end"
                    assert (await recv(peer))=={"type":"caught_up","sequence":3}
                await submit(writer,"locked",motion("locked-attempt",1,1,2,"motion-shape"))
                assert (await until(writer,"rejected"))["reason"]=="forbidden"
            # Retain exact same-epoch replay after real prefix cleanup in the
            # managed mixed-object gateway as well. A stale earlier absolute
            # position must not overwrite the teacher's later movement.
            async with pool.acquire() as conn:
                assert await conn.fetchval("SELECT checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",board)==3
                assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",board)==0
                receipt_count=await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)
                assert await conn.fetchval("SELECT sequence FROM ink_vnext_receipts WHERE board_id=$1 AND actor=$2 AND op_id='private-move'",board,STUDENT)==2
            async with websockets.connect(uri,origin="https://lektrus.example") as retry:
                poses,seq=await initial(retry,student)
                assert seq==3 and poses["motion-note"]=={"id":"motion-note","generation":3,"x":220,"y":240}
                await submit(retry,"move",a)
                assert (await until(retry,"ack"))["receipts"]==[
                    {"op_id":"private-move","sequence":2,"duplicate":True}]
            async with pool.acquire() as conn:
                assert await conn.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",board)==0
                assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==receipt_count
            await audit_index(pool,board)
            state=await recover(pool,board)
            assert state.sequence==3
            assert state.object_poses["motion-note"].generation==3
            assert (state.object_poses["motion-note"].x,state.object_poses["motion-note"].y)==(220,240)
            print("C3 managed mixed socket: compacted same-epoch old motion receipt, later pose unchanged PASS")
            metadata_url=f"/api/v1/boards/{board}/ink-vnext/metadata?epoch=1"
            student_headers={"Authorization":"Bearer "+student["access_token"]}
            assert (await client.get(metadata_url)).status_code==401
            assert (await client.patch(metadata_url,headers=student_headers,json={"title":"Forged"})).status_code==403
            changed=await client.patch(metadata_url,headers=owner,json={"title":"New motion title","subject":"Math","background":{"mode":"grid","color":"#123456","opacity":35},"backgroundShared":False})
            assert changed.status_code==200,changed.text
            assert changed.json()["revision"]==1 and changed.json()["background"]["mode"]=="grid"
            assert (await client.get(metadata_url,headers=student_headers)).json()==changed.json()
            assert (await client.patch(metadata_url.replace("epoch=1","epoch=2"),headers=owner,json={"title":"Wrong epoch"})).status_code==409
            assert (await client.patch(metadata_url,headers=owner,json={"background":{"opacity":101}})).status_code==422
            assert (await client.get(f"/api/v1/boards/{board}",headers=owner)).json()["title"]=="New motion title"
            assert (await client.get(entry_url,headers=owner)).json()["source"]["document"]==original
            assert (await client.get(url,headers=owner)).json()["document"]==original
        finally:
            server.should_exit=True
            await gateway.aclose()
            await asyncio.wait_for(task,10)
    # A default-off application gateway cannot silently bind a moved stream
    # at its current cursor and render the old frozen source.
    old_gateway=create_application_gateway(pool,frozenset({board}),["https://lektrus.example"],
                                             legacy_busy=lambda _:False)
    try:
        with pytest.raises(PermissionError,match="object_motion_delivery_not_enabled"):
            await old_gateway.authenticate(board,token)
        monkeypatch.setattr(app.state,"ink_vnext_gateway",old_gateway)
        response=await client.get(entry_url,headers=owner)
        assert response.status_code==403,response.text
    finally:
        await old_gateway.aclose()
    # Owner must explicitly select motion-capable resume. Audit first,
    # preserve journal, and invalidate every prior epoch.
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":3}
    with pytest.raises(ValueError,match="object_motion_delivery_not_enabled"):
        await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=3)
    with pytest.raises(PermissionError):
        await resume_imported_pilot(pool,board,student["access_token"],expected_epoch=2,expected_head=3,object_motion=True)
    assert await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=3,object_motion=True)=={"epoch":3,"head":3}
    with pytest.raises(ValueError,match="mixed_gateway_requires_imported_motion"):
        create_application_gateway(pool,{board},["https://lektrus.example"],
                                   legacy_busy=lambda _:False,new_boards=True)
    resumed=create_application_gateway(pool,{board},["https://lektrus.example"],
                                       legacy_busy=lambda _:False,object_motion_boards={board},new_boards=True)
    try:
        monkeypatch.setattr(app.state,"ink_vnext_gateway",resumed)
        response=await client.get(entry_url,headers=owner)
        assert response.status_code==200,response.text
        assert response.json()["objectMotion"] is True and response.json()["admission"]["epoch"]==3
        assert response.json().get("nativeBoard") is not True
        assert response.json()["importedEditor"] is True
        assert response.json()["source"]["document"]==original
        fresh=await client.post("/api/v1/boards",headers=owner,json={"title":"New beside imported"})
        assert fresh.status_code==201,fresh.text
        new_board=UUID(fresh.json()["id"])
        new_grant=await client.get(f"/api/v1/boards/{new_board}/ink-vnext/entry",headers=owner)
        assert new_grant.status_code==200,new_grant.text
        assert new_grant.json()["nativeBoard"] is True
        assert new_grant.json()["admission"]=={"state":"pilot","epoch":1,"version":1}
        assert new_grant.json()["source"]["document"]["items"]==[]
        assert await resumed.allows_board(board) and await resumed.allows_board(new_board)
        for target in (board,new_board):
            assert (await resumed.authenticate(target,token)).actor==TEACHER
            assert (await client.get(f"/api/v1/boards/{target}/document?entry_protocol=true",headers=owner)).status_code==409
        async with resumed.registry.lease(board) as imported_room, resumed.registry.lease(new_board) as native_room:
            assert imported_room is not native_room
            assert imported_room.object_motion and native_room.object_motion
            assert resumed.stats()["connections"]==2
        # A mistaken native ID in the imported scope must not receive the
        # old renderer grant or be authenticated through that route.
        overlap=create_application_gateway(pool,{new_board},["https://lektrus.example"],
            legacy_busy=lambda _:False,object_motion_boards={new_board},new_boards=True)
        try:
            assert not await overlap.allows_board(new_board)
            with pytest.raises(PermissionError,match="native_board_in_imported_scope"):
                await overlap.authenticate(new_board,token)
        finally:
            await overlap.aclose()
        assert (await recover(pool,board)).object_poses["motion-note"].generation==3
        await audit_index(pool,board)
        assert await suspend_imported_pilot(pool,board,token,expected_epoch=3)=={"epoch":4,"head":3}
        reverse=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=4,expected_head=3)
        assert reverse["document"]["items"][0]=={**original["items"][0],"x":220,"y":240}
        assert reverse["document"]["items"][1]==original["items"][1]
        assert (await client.get(url,headers=owner)).json()["document"]==original
        from ink_legacy_rollback_stage import stage_legacy_rollback
        from ink_legacy_writer_release import release_staged_legacy,issue_legacy_editor_grant,HISTORY_POLICY,PENDING_POLICY
        stage=await stage_legacy_rollback(pool,board,token,expected_epoch=4,expected_head=3,
            expected_source_version=1,expected_document_digest=reverse["documentDigest"])
        assert stage["version"]==2 and stage["epoch"]==5
        assert (await client.get(url,headers=owner)).json()["document"]==reverse["document"]
        policy=dict(history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY)
        released=await release_staged_legacy(pool,board,token,expected_epoch=5,expected_head=3,
            expected_version=2,expected_digest=reverse["documentDigest"],**policy)
        grant=await issue_legacy_editor_grant(pool,board,token,expected_epoch=released["epoch"],expected_version=2,
            expected_digest=reverse["documentDigest"],**policy)
        assert grant["document"]==reverse["document"]
        assert (await recover(pool,board)).object_poses["motion-note"].generation==3
        await audit_index(pool,board)
        assert (await client.get(entry_url,headers=owner)).status_code==409
        assert (await client.get(f"/api/v1/boards/{new_board}/ink-vnext/entry",headers=owner)).status_code==200
        assert (await recover(pool,new_board)).sequence==1
        print("Mixed gateway: imported and native admission coexist, imported rollback leaves native active PASS")
    finally:
        await resumed.aclose()

@pytest.mark.asyncio
async def test_native_new_board_atomic_admission_without_allowlist(client, monkeypatch, tmp_path):
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path))
    from ink_application_gateway import create_application_gateway
    from ink_writer_admission import read_board_writer_admission
    import ink_native_creation
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,member=await sign_in(client,"student@example.test")
    prior=await fixture(client,writer_mode=None)
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    gateway=create_application_gateway(pool,[],["http://127.0.0.1:5173"],legacy_busy=lambda board:False,new_boards=True)
    assert app.state.ink_vnext_gateway is None
    app.state.ink_vnext_gateway=gateway
    try:
        # Even a failed initializer must not expose a catalogue-only board.
        real=ink_native_creation.initialize_native_board
        async def fail(conn,board,actor,title):
            await real(conn,board,actor,title)
            raise RuntimeError("native_creation_test_abort")
        with monkeypatch.context() as patch:
            patch.setattr(ink_native_creation,"initialize_native_board",fail)
            with pytest.raises(RuntimeError,match="native_creation_test_abort"):
                await client.post("/api/v1/boards",headers=owner,json={"title":"native abort"})
        async with pool.acquire() as conn:
            assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM boards WHERE title='native abort')")
        result=await client.post("/api/v1/boards",headers=owner,json={"title":"Native fresh lesson"})
        assert result.status_code==201,result.text
        board=UUID(result.json()["id"])
        assert gateway.boards==frozenset() and await gateway.allows_board(board)
        assert not await gateway.allows_board(prior)
        assert await read_board_writer_admission(pool,board,teacher["access_token"])=={"state":"pilot","epoch":1,"version":1}
        assert (await recover(pool,board)).sequence==1
        await audit_index(pool,board)
        url=f"/api/v1/boards/{board}"
        assert (await client.get(url+"/document?entry_protocol=true&include_board=true",headers=owner)).status_code==409
        grant=await client.get(url+"/ink-vnext/entry",headers=owner)
        assert grant.status_code==200,grant.text
        assert grant.json()["nativeBoard"] is True and grant.json()["source"]["document"]["items"]==[]
        assert grant.json()["canWrite"] is True and grant.json()["objectMotion"] is True
        assert (await client.get(url+"/ink-vnext/entry",headers=member)).status_code in (401,404)
        # Server-side membership, no manual addition to gateway board IDs.
        async with pool.acquire() as conn:
            await conn.execute("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'editor','student')",board,STUDENT)
        joined=await client.get(url+"/ink-vnext/entry",headers=member)
        assert joined.status_code==200,joined.text
        assert joined.json()["canWrite"] is True and joined.json()["account"]==str(STUDENT)
        async def edit(conn,target,actor):
            _,role=await board_access(conn,target,actor,lock=True)
            participant=await conn.fetchval("SELECT participant_role FROM board_members WHERE board_id=$1 AND user_id=$2",target,actor)
            return role,participant
        async def submit(frame,actor=STUDENT):
            return (await append_batch(pool,board,actor,[frame],authorize=authorize,
                authorize_object_motion=edit,pilot_epoch=1))[0]
        body=dict(kind="shape",shapeType="rectangle",createdBy=str(STUDENT),width=130,height=75,text="",color="#6064d4")
        shape=dict(type="object_set",object_id="square",op_id="create",generation=0,x=130,y=200,body=body)
        for invalid in (dict(body,createdBy=str(TEACHER)),dict(body,locked=True),dict(body,assetId="foreign"),
                        dict(body,width=-1),dict(body,color="url(bad)")):
            with pytest.raises(InkJournalError):
                await submit(dict(shape,body=invalid))
        assert (await submit(shape)).sequence==2
        with pytest.raises(InkJournalError,match="stale_native_generation"):
            await submit(dict(shape,op_id="reuse"))
        with pytest.raises(PermissionError,match="protected_object"):
            await append_batch(pool,board,STUDENT,[begin("square","alias")],authorize=authorize,pilot_epoch=1)
        hide=dict(shape,op_id="hide",generation=1,body=dict(body,hidden=True))
        assert (await submit(hide)).sequence==3
        assert await compact(pool,board)
        assert (await submit(shape)).sequence==2
        assert json.loads((await recover(pool,board)).object_poses["square"].body)["hidden"]
        assert (await submit(dict(shape,op_id="redo",generation=2))).sequence==4
        import io
        from PIL import Image
        png=io.BytesIO()
        Image.new("RGB",(20,10),"#4c42dc").save(png,format="PNG")
        async def upload(asset):
            response=await client.post(url+"/assets/"+asset,headers={**member,"content-type":"image/png"},content=png.getvalue())
            assert response.status_code==201,response.text
        await upload("student-pic")
        request=dict(type="attachment_request",request_id="student-request",asset_id="student-pic",
            name="student.png",mime="image/png",kind="image",width=100,height=50)
        registered=await client.post(url+"/attachment-requests",headers=member,json=request)
        assert registered.status_code==201 and registered.json()["durable"],registered.text
        assert (await client.post(url+"/attachment-requests",headers=member,json=request)).json()==registered.json()
        assert (await client.get(url+"/attachment-requests",headers=owner)).json()["requests"]==[registered.json()]
        image=dict(kind="image",createdBy=str(TEACHER),width=100,height=50,text="",assetId="student-pic",
            name="student.png",mime="image/png",imageSourceAspect=2)
        approved=dict(shape,object_id="approved-media-student-request",op_id="approve",body=image)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(approved,body=dict(image,createdBy=str(STUDENT))))
        with pytest.raises(InkJournalError,match="attachment_request_identity_conflict"):
            await submit(dict(approved,object_id="bypass"),actor=TEACHER)
        denied=await client.post(url+"/attachment-requests/student-request/decision",headers=owner,json={"approved":True,"x":130,"y":200})
        assert denied.status_code==409,denied.text
        assert (await submit(approved,actor=TEACHER)).sequence==5
        assert (await submit(approved,actor=TEACHER)).sequence==5
        decisions=(await client.get(url+"/attachment-requests",headers=member)).json()
        assert not decisions["requests"] and decisions["results"][0]["approved"] is True
        assert (await recover(pool,board)).object_poses[approved["object_id"]].author==str(TEACHER)
        await upload("reject-pic")
        rejected_request=dict(request,request_id="reject-request",asset_id="reject-pic")
        assert (await client.post(url+"/attachment-requests",headers=member,json=rejected_request)).status_code==201
        rejected=await client.post(url+"/attachment-requests/reject-request/decision",headers=owner,json={"approved":False})
        assert rejected.status_code==200 and rejected.json()["result"]["approved"] is False
        async def invite(role):
            link=await client.post(url+"/share-links",headers=owner,json={"role":role})
            assert link.status_code==201,link.text
            entered=await client.post("/api/v1/auth/guest",json={"token":link.json()["token"],"name":"Guest pupil"})
            assert entered.status_code==200,entered.text
            return {"Authorization":"Bearer "+entered.json()["access_token"]}
        guest=await invite("editor")
        viewer=await invite("viewer")
        for headers in (owner,member,guest,viewer):
            presence=await client.get(url+"/ink-vnext/presence",headers=headers)
            assert presence.status_code==200 and presence.json()==[],presence.text
        for headers in (guest,viewer):
            for path in ("/ink-vnext/presence","/attachment-requests"):
                assert (await client.get(f"/api/v1/boards/{prior}"+path,headers=headers)).status_code==404
            assert (await client.get(url+"/sync-journal",headers=headers)).status_code==403
            own_queue=await client.get(url+"/attachment-requests",headers=headers)
            assert own_queue.json()=={"requests":[],"results":[]},own_queue.text
        guest_request=dict(request,request_id="guest-request",asset_id="guest-pic")
        assert (await client.post(url+"/attachment-requests",headers=viewer,json=guest_request)).status_code==403
        posted=await client.post(url+"/assets/guest-pic",headers={**guest,"content-type":"image/png"},content=png.getvalue())
        assert posted.status_code==201,posted.text
        requested=await client.post(url+"/attachment-requests",headers=guest,json=guest_request)
        assert requested.status_code==201,requested.text
        for headers,expected in ((owner,[requested.json()]),(guest,[requested.json()]),(member,[]),(viewer,[])):
            assert (await client.get(url+"/attachment-requests",headers=headers)).json()["requests"]==expected
        decision_url=url+"/attachment-requests/guest-request/decision"
        for headers in (guest,viewer,member):
            assert (await client.post(decision_url,headers=headers,json={"approved":False})).status_code==403
        guest_decision=await client.post(decision_url,headers=owner,json={"approved":False})
        assert guest_decision.status_code==200,guest_decision.text
        assert (await client.get(url+"/attachment-requests",headers=guest)).json()=={
            "requests":[],"results":[guest_decision.json()["result"]]}
        with pytest.raises(InkJournalError,match="attachment_requires_approval"):
            await submit(dict(approved,object_id="approved-media-reject-request",op_id="late-approve",body=dict(image,assetId="reject-pic")),actor=TEACHER)
        assert (await recover(pool,board)).sequence==5
        sticky=dict(shape,op_id="sticky-add",object_id="sticky",body=dict(
            kind="sticky",text="lesson",createdBy=str(STUDENT),width=180,height=90,color="#fff3a6"))
        formula=dict(sticky,op_id="formula-add",object_id="formula",body=dict(sticky["body"],kind="formula",text="x"))
        async def group(second):
            return await append_batch(pool,board,STUDENT,[sticky,second],authorize=authorize,
                authorize_object_motion=edit,pilot_epoch=1)
        with pytest.raises(PermissionError,match="protected_object"):
            await group(formula)
        with pytest.raises(InkJournalError,match="stale_native_generation"):
            await group(dict(shape,op_id="stale"))
        untouched=await recover(pool,board)
        assert untouched.sequence==5 and "sticky" not in untouched.object_poses
        other=dict(sticky,op_id="another-add",object_id="another")
        assert [r.sequence for r in await group(other)]==[6,7]
        assert await compact(pool,board)
        assert [r.sequence for r in await group(other)]==[6,7]
        assert (await recover(pool,board)).sequence==7
        from ink_draw_receipts import draw_ids
        from ink_journal import confirm_queue_prefix
        from uuid import uuid4
        writer=uuid4()
        one,two=[f"q1_{writer}_{i}_{uuid4()}" for i in (1,2)]
        bodies=[dict(sticky,object_id="later1"),dict(sticky,object_id="later2")]
        additions=[dict(f,op_id=k) for f,k in zip(bodies,draw_ids(board,STUDENT,1,one,2))]
        motion=[dict(type="object_translate",object_id="later1",generation=1,x=210,y=90,
                     op_id=draw_ids(board,STUDENT,1,two,1)[0])]
        async def send_group(req,ops):
            return await append_batch(pool,board,STUDENT,ops,authorize=authorize,
                authorize_object_motion=edit,pilot_epoch=1,request_id=req)
        async def observe(req,seq):
            async with pool.acquire() as conn:
                return await confirm_queue_prefix(conn,board,STUDENT,req,seq,authorize=edit,
                    pilot_epoch=1,observe=True,authorize_writer=edit)
        assert [r.sequence for r in await send_group(one,additions)]==[8,9]
        assert await compact(pool,board)
        assert await observe(two,10) is None
        assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND queue_bound",board)==2
        assert await observe(one,9)==9
        assert await observe(one,9)==9
        assert await pool.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1 AND queue_bound",board)==0
        assert all(r.duplicate for r in await send_group(one,additions))
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await send_group(one,[additions[0],dict(additions[1],x=320)])
        assert (await send_group(two,motion))[0].sequence==10
        assert await compact(pool,board)
        assert await observe(two,10)==10
        assert (await send_group(two,motion))[0].duplicate
        assert all(r.duplicate for r in await send_group(one,additions))
        restored=await recover(pool,board)
        assert restored.sequence==10 and restored.object_poses["later1"].x==210
        table=dict(shape,op_id="table-add",object_id="table",body=dict(kind="table",createdBy=str(TEACHER),
            width=440,height=260,text="",tableRows=2,tableCols=2,tableCells=["A","B","1","2"],fontSize=13))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(table,body=dict(table["body"],createdBy=str(STUDENT))))
        for bad in (dict(table["body"],tableRows=True),dict(table["body"],tableCells=["A"]),
                    dict(table["body"],tableAlign="bad"),dict(table["body"],tableCells=["x"*2001,"B","1","2"])):
            with pytest.raises(InkJournalError):
                await submit(dict(table,body=bad),actor=TEACHER)
        assert (await submit(table,actor=TEACHER)).sequence==11
        changed=dict(table,op_id="table-edit",generation=1,body=dict(table["body"],tableCells=["A","B","3","4"]))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(changed)
        assert (await submit(changed,actor=TEACHER)).sequence==12
        moved=dict(type="object_translate",object_id="table",op_id="table-move",generation=2,x=500,y=400)
        assert (await submit(moved)).sequence==13
        assert await compact(pool,board)
        recovered=(await recover(pool,board)).object_poses["table"]
        assert recovered.x==500 and json.loads(recovered.body)["tableCells"]==["A","B","3","4"]
        frame=dict(shape,op_id="frame-add",object_id="frame",body=dict(kind="frame",createdBy=str(TEACHER),
            width=640,height=420,text="Slide",color="#8b8f9a",presentationOrder=0))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(frame,body=dict(frame["body"],createdBy=str(STUDENT))))
        for bad in (dict(frame["body"],presentationOrder=-1),dict(frame["body"],notes=[]),dict(frame["body"],text="x"*121)):
            with pytest.raises(InkJournalError):
                await submit(dict(frame,body=bad),actor=TEACHER)
        assert (await submit(frame,actor=TEACHER)).sequence==14
        changed=dict(frame,op_id="frame-edit",generation=1,body=dict(frame["body"],notes="Lesson notes",presentationOrder=1))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(changed)
        assert (await submit(changed,actor=TEACHER)).sequence==15
        moved=dict(type="object_translate",object_id="frame",op_id="frame-move",generation=2,x=500,y=400)
        assert (await submit(moved)).sequence==16
        assert await compact(pool,board)
        recovered=(await recover(pool,board)).object_poses["frame"]
        assert recovered.x==500 and json.loads(recovered.body)["notes"]=="Lesson notes"
        line=dict(shape,op_id="line-add",object_id="line",body=dict(kind="connector",createdBy=str(STUDENT),
            width=144,height=44,text="",color="#5355c9",weight=3,connectorStyle="double",connectorRouting="elbow",
            arrowHeadStyle="triangle",arrowHeadSize=8,connectorStart={"x":12,"y":12},connectorEnd={"x":132,"y":32}))
        for bad in (dict(line["body"],connectorEnd={"x":145,"y":32}),dict(line["body"],weight=0),
                    dict(line["body"],connectorStartBinding={"itemId":"missing","nx":1,"ny":1}),
                    dict(line["body"],connectorStartBinding={"itemId":"line","nx":1,"ny":1})):
            with pytest.raises(InkJournalError):
                await submit(dict(line,body=bad))
        assert (await submit(line)).sequence==17
        changed=dict(line,op_id="line-edit",generation=1,body=dict(line["body"],connectorEnd={"x":100,"y":32}))
        assert (await submit(changed)).sequence==18
        moved=dict(type="object_translate",object_id="line",op_id="line-move",generation=2,x=500,y=400)
        assert (await submit(moved,actor=TEACHER)).sequence==19
        assert await compact(pool,board)
        recovered=(await recover(pool,board)).object_poses["line"]
        assert recovered.x==500 and json.loads(recovered.body)["connectorEnd"]["x"]==100
        binding={"itemId":"table","nx":1,"ny":0.5}
        bound=dict(changed,op_id="line-bind",generation=3,x=500,y=400,body=dict(changed["body"],connectorStartBinding=binding))
        assert (await submit(bound)).sequence==20
        with pytest.raises(InkJournalError):
            await submit(dict(moved,op_id="bound-move",generation=4,x=501),actor=TEACHER)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(bound,op_id="hide-table-forbidden",object_id="table",generation=3))
        table_before=(await recover(pool,board)).object_poses["table"]
        table_body=json.loads(table_before.body)
        hide=dict(type="object_set",object_id="table",op_id="anchor-hide",generation=table_before.generation,
            x=table_before.x,y=table_before.y,body=dict(table_body,hidden=True))
        assert (await submit(hide,actor=TEACHER)).sequence==21
        assert (await submit(dict(hide,op_id="anchor-restore",generation=table_before.generation+1,body=table_body),actor=TEACHER)).sequence==22
        assert await compact(pool,board)
        recovered=(await recover(pool,board)).object_poses["line"]
        assert recovered.generation==4 and json.loads(recovered.body)["connectorStartBinding"]==binding
        # Native locks are durable, teacher-only, and pure transitions.
        before_lock=(await recover(pool,board)).object_poses["square"]
        lock_body=json.loads(before_lock.body)
        locking=dict(shape,op_id="lock-native",generation=before_lock.generation,x=before_lock.x,y=before_lock.y,body=dict(lock_body,locked=True))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(locking)
        with pytest.raises(InkJournalError,match="invalid_native_lock_change"):
            await submit(dict(locking,x=before_lock.x+1),actor=TEACHER)
        assert (await submit(locking,actor=TEACHER)).sequence==23
        assert (await submit(locking,actor=TEACHER)).sequence==23
        locked_pose=(await recover(pool,board)).object_poses["square"]
        assert locked_pose.locked and json.loads(locked_pose.body)["locked"]
        assert await compact(pool,board)
        assert (await recover(pool,board)).object_poses["square"]==locked_pose
        await audit_index(pool,board)
        unlocking=dict(locking,op_id="unlock-native",generation=locked_pose.generation,body=lock_body)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(unlocking)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(type="object_translate",object_id="square",op_id="locked-native-move",generation=locked_pose.generation,x=before_lock.x+1,y=before_lock.y),actor=TEACHER)
        with pytest.raises(InkJournalError,match="invalid_native_lock_change"):
            await submit(dict(unlocking,body=dict(lock_body,text="bypass")),actor=TEACHER)
        assert (await submit(unlocking,actor=TEACHER)).sequence==24
        assert not (await recover(pool,board)).object_poses["square"].locked
        cover_body=dict(kind="cover",createdBy=str(TEACHER),width=170,height=180,text="",color="#5355c9",fontSize=17,coverOpen=False,coverOpacity=1)
        cover=dict(shape,object_id="cover",op_id="cover-add",body=cover_body)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(cover,body=dict(cover_body,createdBy=str(STUDENT))))
        for bad in (dict(cover_body,coverOpacity=1.1),dict(cover_body,coverOpen="true"),dict(cover_body,color="url(bad)")):
            with pytest.raises(InkJournalError,match="invalid_native_cover"):
                await submit(dict(cover,body=bad),actor=TEACHER)
        assert (await submit(cover,actor=TEACHER)).sequence==25
        opened=dict(cover,op_id="cover-open",generation=1,body=dict(cover_body,coverOpen=True,coverOpacity=0))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(opened)
        assert (await submit(opened,actor=TEACHER)).sequence==26
        assert (await submit(dict(cover,op_id="cover-close",generation=2),actor=TEACHER)).sequence==27
        checklist_body=dict(kind="checklist",createdBy=str(TEACHER),width=340,height=260,text="Tasks",color="#5355c9",fontSize=15,checklistItems=["One","Two"],checklistDone=[False,False])
        checklist=dict(shape,object_id="checklist",op_id="checklist-add",body=checklist_body)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(checklist,body=dict(checklist_body,createdBy=str(STUDENT))))
        for bad in (dict(checklist_body,checklistDone=[False]),dict(checklist_body,checklistDone=[1,False])):
            with pytest.raises(InkJournalError,match="invalid_native_checklist"):
                await submit(dict(checklist,body=bad),actor=TEACHER)
        assert (await submit(checklist,actor=TEACHER)).sequence==28
        answer=dict(checklist,op_id="checklist-answer",generation=1,body=dict(checklist_body,checklistDone=[True,False]))
        for bad in (dict(answer,body=dict(answer["body"],text="changed")),dict(answer,x=answer["x"]+10),dict(answer,body=dict(answer["body"],hidden=True))):
            with pytest.raises(PermissionError,match="protected_object"):
                await submit(bad)
        assert (await submit(answer)).sequence==29
        assert (await submit(answer)).sequence==29
        assert (await submit(dict(checklist,op_id="checklist-undo",generation=2))).sequence==30
        quiz_body=dict(kind="quiz",createdBy=str(TEACHER),width=380,height=310,text="Question",color="#5355c9",fontSize=15,quizOptions=["A","B"],quizCorrect=0,quizRevealed=False)
        quiz=dict(shape,object_id="quiz",op_id="quiz-add",body=quiz_body)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(quiz,body=dict(quiz_body,createdBy=str(STUDENT))))
        for bad in (dict(quiz_body,quizCorrect=2),dict(quiz_body,quizSelected=3)):
            with pytest.raises(InkJournalError,match="invalid_native_quiz"):
                await submit(dict(quiz,body=bad),actor=TEACHER)
        assert (await submit(quiz,actor=TEACHER)).sequence==31
        quiz_answer=dict(quiz,op_id="quiz-answer",generation=1,body=dict(quiz_body,quizSelected=1))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(quiz_answer,body=dict(quiz_answer["body"],quizCorrect=1)))
        assert (await submit(quiz_answer)).sequence==32
        assert (await submit(quiz_answer)).sequence==32
        card_body=dict(kind="flashcard",createdBy=str(TEACHER),width=360,height=250,text="Front",color="#5355c9",fontSize=18,flashcardBack="Back",flashcardFlipped=False)
        card=dict(shape,object_id="flashcard",op_id="card-add",body=card_body)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(card,body=dict(card_body,createdBy=str(STUDENT))))
        with pytest.raises(InkJournalError,match="invalid_native_flashcard"):
            await submit(dict(card,body=dict(card_body,flashcardMastery="invalid")),actor=TEACHER)
        assert (await submit(card,actor=TEACHER)).sequence==33
        card_answer=dict(card,op_id="card-answer",generation=1,body=dict(card_body,flashcardFlipped=True,flashcardMastery="known"))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(card_answer,body=dict(card_answer["body"],flashcardBack="changed")))
        assert (await submit(card_answer)).sequence==34
        graph_body=dict(kind="graph",createdBy=str(TEACHER),width=520,height=340,text="Graph",color="#4267ce",graphPurpose="geometry",graphFigureId="free",graphPoints=[{"x":0,"y":0,"label":"A"},{"x":2,"y":3,"label":"B"}],graphSegments=[{"a":0,"b":1,"kind":"segment","label":"","measure":True}])
        graph=dict(shape,object_id="graph",op_id="graph-add",body=graph_body)
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(graph,body=dict(graph_body,createdBy=str(STUDENT))))
        with pytest.raises(InkJournalError,match="invalid_native_science"):
            await submit(dict(graph,body=dict(graph_body,graphFigureId="chem-atom")),actor=TEACHER)
        for bad in (dict(graph_body,graphFigureId="unknown-math"),dict(graph_body,graphSegments=[{"a":0,"b":5,"kind":"segment"}]),dict(graph_body,graphXMin=10,graphXMax=0)):
            with pytest.raises(InkJournalError,match="invalid_native_math"):
                await submit(dict(graph,body=bad),actor=TEACHER)
        assert (await submit(graph,actor=TEACHER)).sequence==35
        moved=dict(graph,op_id="graph-point",generation=1,body=dict(graph_body,graphPoints=[{"x":0,"y":0,"label":"A"},{"x":4,"y":3,"label":"B"}]))
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(moved,body=dict(moved["body"],text="changed")))
        assert (await submit(moved)).sequence==36
        fraction_body=dict(kind="fraction",createdBy=str(TEACHER),width=360,height=250,text="Fraction",color="#5074dc",fractionMode="circle",fractionNumerator=3,fractionDenominator=4)
        fraction=dict(shape,object_id="fraction",op_id="fraction-add",body=fraction_body)
        with pytest.raises(InkJournalError,match="invalid_native_math"):
            await submit(dict(fraction,body=dict(fraction_body,fractionNumerator=5)),actor=TEACHER)
        assert (await submit(fraction,actor=TEACHER)).sequence==37
        chart_body=dict(kind="graph",createdBy=str(TEACHER),width=480,height=340,text="Chart",color="#4774d7",graphFigureId="lektrus-chart",chartStyle="bar",chartEntries=[{"label":"A","value":12}])
        chart=dict(shape,object_id="chart",op_id="chart-add",body=chart_body)
        assert (await submit(chart,actor=TEACHER)).sequence==38
        with pytest.raises(PermissionError,match="protected_object"):
            await submit(dict(chart,op_id="chart-edit",generation=1,body=dict(chart_body,chartEntries=[{"label":"A","value":15}])))
        science_base=dict(kind="graph",createdBy=str(TEACHER),width=540,height=365,text="Science",color="#4267ce",graphPurpose="geometry",graphAxisMode="none",graphPoints=[],graphSegments=[])
        examples=[
            ("physics-forces",{"scienceMechanics":{"version":1,"bodies":[{"id":"b","kind":"block","x":100,"y":100,"width":40,"height":40,"mass":2,"label":"Body"}],"supports":[],"forces":[],"grid":True,"labels":True}}),
            ("physics-optics",{"scienceOptics":{"version":1,"elements":[],"rays":[],"grid":True,"labels":True,"normals":True}}),
            ("physics-circuit-free",{"scienceCircuit":{"version":1,"components":[],"junctions":[],"wires":[],"showGrid":True,"snap":True}}),
            ("chem-atom",{"scienceAtomModel":{"atomicNumber":8,"mode":"shell","labelX":0,"labelY":0,"showElectronConfiguration":True}}),
            ("chem-periodic",{"sciencePeriodicHighlights":[8,1],"sciencePeriodicLayout":"school","sciencePeriodicShowNames":True}),
        ]
        for sequence,(figure,model) in enumerate(examples,39):
            body=dict(science_base,graphFigureId=figure,**model)
            cmd=dict(shape,object_id=figure,op_id=figure+"-add",body=body)
            with pytest.raises(PermissionError,match="protected_object"):
                await submit(dict(cmd,body=dict(body,createdBy=str(STUDENT))))
            with pytest.raises(InkJournalError,match="invalid_native_science"):
                await submit(dict(cmd,body=dict(body,scienceLabBench={})),actor=TEACHER)
            assert (await submit(cmd,actor=TEACHER)).sequence==sequence
            with pytest.raises(PermissionError,match="protected_object"):
                await submit(dict(cmd,op_id=figure+"-edit",generation=1,body=dict(body,text="tampered")))
        motion_base=dict(kind="graph",createdBy=str(TEACHER),width=500,height=360,text="Motion",color="#4267ce",graphPurpose="coordinates",graphAxisMode="both",graphType="linear",graphXMin=0,graphXMax=12,graphYMin=-5,graphYMax=10,graphPoints=[{"x":0,"y":1,"id":"a"},{"x":2,"y":3,"id":"b"}],graphSegments=[],graphConnectPoints=True,graphShowCurve=False)
        motion_figures=["physics-motion","physics-speed","physics-accelerated-speed","physics-acceleration","physics-braking","physics-rest"]
        for sequence,figure in enumerate(motion_figures,44):
            body=dict(motion_base,graphFigureId=figure)
            cmd=dict(shape,object_id=figure,op_id=figure+"-add",body=body)
            with pytest.raises(PermissionError,match="protected_object"):
                await submit(dict(cmd,body=dict(body,createdBy=str(STUDENT))))
            for bad in (dict(body,graphPoints=[{"x":1,"y":1},{"x":1,"y":2}]),dict(body,graphXMin=-1),dict(body,graphPoints=[{"x":-1,"y":2}]),dict(body,graphPoints=[{"x":1,"y":1,"id":"a"},{"x":2,"y":2,"id":"a"}])):
                with pytest.raises(InkJournalError,match="invalid_native_math"):
                    await submit(dict(cmd,body=bad),actor=TEACHER)
            assert (await submit(cmd,actor=TEACHER)).sequence==sequence
            with pytest.raises(PermissionError,match="protected_object"):
                await submit(dict(cmd,op_id=figure+"-edit",generation=1,body=dict(body,graphPoints=[{"x":2,"y":9}])))
        motion_edit=dict(shape,object_id="physics-motion",op_id="motion-edit",generation=1,body=dict(motion_base,graphFigureId="physics-speed",graphPoints=[{"x":1,"y":3,"id":"a"}]))
        assert (await submit(motion_edit,actor=TEACHER)).sequence==50
        assert (await submit(motion_edit,actor=TEACHER)).sequence==50
        assert await compact(pool,board)
        recovered=await recover(pool,board)
        for figure in motion_figures:
            expected=motion_edit["body"] if figure=="physics-motion" else dict(motion_base,graphFigureId=figure)
            assert json.loads(recovered.object_poses[figure].body)==expected
        for figure,model in examples:
            assert json.loads(recovered.object_poses[figure].body)==dict(science_base,graphFigureId=figure,**model)
        assert json.loads(recovered.object_poses["graph"].body)==moved["body"]
        assert json.loads(recovered.object_poses["fraction"].body)==fraction_body
        assert json.loads(recovered.object_poses["chart"].body)==chart_body
        assert json.loads((await recover(pool,board)).object_poses["quiz"].body)==quiz_answer["body"]
        assert json.loads((await recover(pool,board)).object_poses["flashcard"].body)==card_answer["body"]
        assert json.loads((await recover(pool,board)).object_poses["checklist"].body)==checklist_body
        assert json.loads((await recover(pool,board)).object_poses["cover"].body)==cover_body
        await audit_index(pool,board)
        denied=await client.put(url+"/document",headers=owner,json={"expected_version":1,"document":{"version":1,"title":"forbidden","items":[]}})
        assert denied.status_code==409,denied.text
        async with pool.acquire() as conn:
            await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)
        observed=await client.get(url+"/ink-vnext/entry",headers=member)
        assert observed.status_code==200 and observed.json()["canWrite"] is False
        with pytest.raises(PermissionError,match="read_only"):
            await submit(shape)
        with pytest.raises(PermissionError,match="read_only"):
            await send_group(one,additions)
        assert (await client.get(f"/api/v1/boards/{prior}/document?entry_protocol=true",headers=owner)).status_code==200
        # Old socket must be refused even after a restart without the native
        # gateway, not merely when this process has an enabled gateway.
        app.state.ink_vnext_gateway=None
        incoming,outgoing=asyncio.Queue(),asyncio.Queue()
        scope={"type":"websocket","path":url+"/events","root_path":"","query_string":b"",
            "headers":[(b"origin",b"https://localhost")],"scheme":"ws",
            "client":("127.0.0.1",1),"server":("local",8000),"subprotocols":[]}
        task=asyncio.create_task(app(scope,incoming.get,outgoing.put))
        try:
            incoming.put_nowait({"type":"websocket.connect"})
            incoming.put_nowait({"type":"websocket.receive","text":json.dumps({"type":"auth","token":teacher["access_token"]})})
            assert (await asyncio.wait_for(outgoing.get(),10))["type"]=="websocket.accept"
            closed=await asyncio.wait_for(outgoing.get(),10)
            assert closed["type"]=="websocket.close" and closed["code"]==4403,closed
        finally:
            incoming.put_nowait({"type":"websocket.disconnect","code":1000})
            await asyncio.wait_for(task,10)
    finally:
        app.state.ink_vnext_gateway=None
        await gateway.aclose()


@pytest.mark.asyncio
async def test_native_authority_reversible_after_object_and_attachment(client, monkeypatch, tmp_path):
    import io
    from PIL import Image
    from ink_application_gateway import create_application_gateway
    from ink_pilot_lifecycle import suspend_imported_pilot, resume_imported_pilot
    from ink_legacy_rollback import read_legacy_rollback_candidate
    from ink_legacy_rollback_stage import stage_legacy_rollback
    from ink_legacy_writer_release import release_staged_legacy,issue_legacy_editor_grant,HISTORY_POLICY,PENDING_POLICY
    pool=app.state.pool
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path))
    teacher,owner=await sign_in(client,"teacher@example.test")
    _,member=await sign_in(client,"student@example.test")
    token=teacher["access_token"]
    async with pool.acquire() as conn:
        for name in ("ink_journal.sql","ink_protocol_fence.sql"):
            await conn.execute((Path(__file__).with_name("experimental_sql")/name).read_text())
    gateway=create_application_gateway(pool,[],["http://127.0.0.1:5173"],legacy_busy=lambda board:False,new_boards=True)
    monkeypatch.setattr(app.state,"ink_vnext_gateway",gateway)
    try:
        async def create():
            result=await client.post("/api/v1/boards",headers=owner,json={"title":"Native rollback"})
            assert result.status_code==201,result.text
            return UUID(result.json()["id"])
        board,other=await create(),await create()
        url=f"/api/v1/boards/{board}"
        async with pool.acquire() as conn:
            await conn.execute("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'editor','student')",board,STUDENT)
        png=io.BytesIO()
        Image.new("RGB",(20,10),"#4c42dc").save(png,format="PNG")
        upload={**owner,"content-type":"image/png"}
        assert (await client.post(url+"/assets/pic",headers=upload,content=b"broken")).status_code==422
        assert (await client.post(url+"/assets/pic",headers=upload,content=png.getvalue())).status_code==201
        assert (await client.get(f"/api/v1/boards/{other}/assets/pic",headers=owner)).status_code==404
        async def edit(conn,target,actor):
            _,role=await board_access(conn,target,actor,lock=True)
            return role,"owner"
        async def submit(target,frame):
            return await append_batch(pool,target,TEACHER,[frame],authorize=authorize,
                authorize_object_motion=edit,pilot_epoch=1)
        body=dict(kind="image",assetId="pic",mime="image/png",name="pic.png",createdBy=str(TEACHER),width=100,height=50,text="")
        photo=dict(type="object_set",object_id="photo",op_id="insert",generation=0,x=50,y=70,body=body)
        with pytest.raises(InkJournalError,match="missing_native_asset"):
            await submit(other,photo)
        await submit(board,photo)
        await submit(board,dict(type="object_translate",object_id="photo",op_id="move",generation=1,x=180,y=160))
        note=dict(kind="text",createdBy=str(TEACHER),width=130,height=75,text="Проверка",color="#6064d4")
        await submit(board,dict(photo,object_id="note",op_id="write",body=note))
        from pypdf import PdfWriter
        pdf=io.BytesIO()
        writer=PdfWriter()
        writer.add_blank_page(width=200,height=300)
        writer.add_blank_page(width=300,height=200)
        writer.write(pdf)
        pdf_url=url+"/assets/lesson-pdf"
        assert (await client.post(pdf_url,headers={**owner,"content-type":"application/pdf"},content=b"broken")).status_code==422
        assert (await client.post(pdf_url,headers={**owner,"content-type":"application/pdf"},content=pdf.getvalue())).status_code==201
        assert (await client.get(pdf_url,headers=owner)).content==pdf.getvalue()
        pdf_body=dict(kind="pdf",assetId="lesson-pdf",mime="application/pdf",name="lesson.pdf",
            createdBy=str(TEACHER),width=200,height=300,text="",pdfPage=1)
        pdf_frame=dict(photo,object_id="pdf",op_id="pdf-insert",body=pdf_body)
        with pytest.raises(InkJournalError,match="missing_native_pdf_page"):
            await submit(board,dict(pdf_frame,body=dict(pdf_body,pdfPage=3)))
        await submit(board,pdf_frame)
        with pytest.raises(InkJournalError,match="missing_native_pdf_page"):
            await submit(board,dict(pdf_frame,generation=1,op_id="invalid-page",body=dict(pdf_body,pdfPage=3)))
        await submit(board,dict(pdf_frame,generation=1,op_id="page-two",body=dict(pdf_body,pdfPage=2)))
        student_png=io.BytesIO()
        Image.new("RGB",(24,12),"#d33a2a").save(student_png,format="PNG")
        student_url=url+"/assets/student-rollback"
        assert (await client.post(student_url,headers={**member,"content-type":"image/png"},content=student_png.getvalue())).status_code==201
        request=dict(type="attachment_request",request_id="rollback-request",asset_id="student-rollback",
            name="student.png",mime="image/png",kind="image",width=100,height=50)
        assert (await client.post(url+"/attachment-requests",headers=member,json=request)).status_code==201
        student_body=dict(body,assetId="student-rollback",name="student.png",imageSourceAspect=2)
        await submit(board,dict(photo,object_id="approved-media-rollback-request",op_id="student-approved",body=student_body))
        assert await compact(pool,board)
        fence=await suspend_imported_pilot(pool,board,token,expected_epoch=1)
        assert fence=={"head":7,"epoch":2}
        await resume_imported_pilot(pool,board,token,expected_epoch=2,expected_head=7,object_motion=True)
        assert await suspend_imported_pilot(pool,board,token,expected_epoch=3)=={"head":7,"epoch":4}
        candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=4,expected_head=7)
        assert candidate["document"]["items"]==[dict(body,id="photo",x=180,y=160),dict(note,id="note",x=50,y=70),dict(pdf_body,id="pdf",x=50,y=70,pdfPage=2),dict(student_body,id="approved-media-rollback-request",x=50,y=70)]
        stage=await stage_legacy_rollback(pool,board,token,expected_epoch=4,expected_head=7,
            expected_source_version=1,expected_document_digest=candidate["documentDigest"])
        policy=dict(history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY)
        async def release():
            return await release_staged_legacy(pool,board,token,expected_epoch=stage["epoch"],expected_head=7,
                expected_version=2,expected_digest=candidate["documentDigest"],**policy)
        file=next(p for p in (tmp_path/str(board)).iterdir() if p.read_bytes()==png.getvalue())
        file.write_bytes(bytes(len(png.getvalue())))
        with pytest.raises(ValueError,match="mixed_asset_digest"):
            await release()
        file.write_bytes(png.getvalue())
        released=await release()
        grant=await issue_legacy_editor_grant(pool,board,token,expected_epoch=released["epoch"],expected_version=2,
            expected_digest=candidate["documentDigest"],**policy)
        assert grant["document"]==candidate["document"]
        updated=dict(grant["document"],items=[grant["document"]["items"][0],dict(grant["document"]["items"][1],text="После отката"),grant["document"]["items"][2],grant["document"]["items"][3]])
        payload={"expected_version":2,"document":updated}
        assert (await client.put(url+"/document",headers=owner,json=payload)).status_code==409
        saved=await client.put(url+"/document",headers={**owner,"X-Lektrus-Rollback-Grant":grant["grant"]},json=payload)
        assert saved.status_code==200,saved.text
        assert (await client.get(url+"/document",headers=owner)).json()["document"]==updated
        assert (await client.get(url+"/assets/pic",headers=owner)).content==png.getvalue()
        assert (await client.get(pdf_url,headers=owner)).content==pdf.getvalue()
        assert (await client.get(student_url,headers=member)).content==student_png.getvalue()
        assert (await client.get(url+"/attachment-requests",headers=member)).json()["results"][0]["approved"] is True
        assert (await recover(pool,board)).sequence==7
        await audit_index(pool,board)
    finally:
        await gateway.aclose()


@pytest.mark.parametrize("prior_digest",["fc32cc8590baf454b9034caf28de5e857dc19d52cd0d7d6a153c7693590b3e6f",
    "14cc8f37ad974e3b17716270c90c882e3f735d36b076d05e453d92124de3068f",
    "8eb4fbd11447b7326b11d708545bcc2af583b29b0f248a677f451c9595b41844",
    "ef80918afdd1c491dc9e35c182ea0bfa572f653d5b14d95bad9bc5741aea4109",
    "1cd28cd1a7816b27ebac4c1c36f5f7a373a66349f642ddf3b5868755da0b7750",
    "8f87dcfa0d8106141af6ad8b60148055a618d0afcec9d58bcaa1d1dede830218",
    "9d7a272c387f48442cdbdcce9dacc266ffd5788a100fdd861c1d8a703f8520c1",
    "88f193742b5eb2226f355a128abb45b796d20920497feb9a2792dd2c72005087",
    "6b85c20afe5f4735b8eabd7eafbbc4f32fa8fa056349c8e59b35e26c332504b0",
    "1789b043c8eb4b847fd984f3c59b9e4872ba294a640608c61e56e8c9125e5e33"])
@pytest.mark.asyncio
async def test_native_pose_kind_upgrade_is_exact_and_repeatable(client,prior_digest):
    from schema import apply_native_release_schema
    async with app.state.pool.acquire() as conn:
        # Keep the prior schema simulation local to this test, even when
        # running inside a suite which has already installed an unversioned fixture.
        txn=conn.transaction()
        await txn.start()
        try:
            await conn.execute("CREATE TEMP TABLE lektrus_native_schema_versions (version integer PRIMARY KEY,digest text,applied_at timestamptz)")
            await conn.execute("""CREATE TEMP TABLE ink_vnext_object_poses (
                kind text NOT NULL CONSTRAINT ink_vnext_object_poses_kind_check
                CHECK(kind IN ('text','shape','image','pdf')))""")
            await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('pdf')")
            await conn.execute("INSERT INTO lektrus_native_schema_versions VALUES(1,repeat('0',64),now())")
            with pytest.raises(RuntimeError, match="requires_explicit_upgrade"):
                await apply_native_release_schema(conn)
            await conn.execute("UPDATE lektrus_native_schema_versions SET digest=$1",prior_digest)
            if not prior_digest.startswith("fc32"):
                await conn.execute("""ALTER TABLE ink_vnext_object_poses DROP CONSTRAINT ink_vnext_object_poses_kind_check,
                    ADD CONSTRAINT ink_vnext_object_poses_kind_check CHECK(kind IN ('text','shape','image','pdf','formula','sticky','table','frame'))""")
                await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('formula'),('sticky')")
                if prior_digest.startswith(("8eb4","ef80")):
                    await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('table')")
                if prior_digest.startswith("ef80"):
                    await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('frame')")
            assert await apply_native_release_schema(conn)
            if prior_digest.startswith("fc32"):
                await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('formula'),('sticky')")
            if not prior_digest.startswith(("8eb4","ef80")):
                await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('table')")
            if not prior_digest.startswith("ef80"):
                await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('frame')")
            await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('connector'),('cover'),('checklist'),('quiz'),('flashcard'),('graph'),('fraction')")
            await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('instrument'),('linkmedia'),('comment')")
            assert not await apply_native_release_schema(conn)
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_object_poses")==15
            with pytest.raises(asyncpg.CheckViolationError):
                await conn.execute("INSERT INTO ink_vnext_object_poses VALUES('unknown')")
        finally:
            await txn.rollback()


@pytest.mark.asyncio
@pytest.mark.parametrize("historical", [False, True])
async def test_editable_admin_import_roundtrip(client,tmp_path,monkeypatch,historical):
    """A real legacy table and a new attachment share one journal and undo fence."""
    import io
    from PIL import Image
    from admin_migration_clearance import PENDING_POLICY
    from ink_legacy_writer_release import HISTORY_POLICY, PENDING_POLICY as REVERSE_POLICY
    from ink_application_gateway import create_application_gateway
    from test_api import OUTSIDER
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path/"assets"))
    monkeypatch.setenv("LEKTRUS_ADMIN_MIGRATION_ENABLED","true")
    pool=app.state.pool
    board=await fixture(client,writer_mode=None)
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
        await conn.execute("UPDATE account_users SET is_admin=true WHERE id=$1",OUTSIDER)
    _,owner=await sign_in(client,"teacher@example.test")
    _,admin=await sign_in(client,"outsider@example.test")
    url=f"/api/v1/boards/{board}"
    prefix=f"/api/v1/admin/boards/{board}/migration-"
    table=dict(kind="table",createdBy=str(TEACHER),width=130,height=75,text="",
               tableRows=1,tableCols=1,tableCells=["До"],locked=True)
    if historical:
        del table["createdBy"]
    doc=dict(version=1,title="Таблица",view=dict(x=0,y=0,zoom=1),items=[dict(table,id="t",x=5,y=10)])
    if historical:
        old=io.BytesIO()
        Image.new("RGB",(20,10),"#4466ff").save(old,format="PNG")
        old_url=url+"/assets/optimized"
        assert (await client.post(old_url,headers={**owner,"content-type":"image/png"},content=old.getvalue())).status_code==201
        legacy_image=dict(kind="image",id="legacy",assetId="optimized",name="old.jpg",mime="image/jpeg",
                          x=10,y=30,width=100,height=50,text="")
        extra=[
            dict(kind="instrument",id="ruler",instrumentType="ruler",instrumentScale=1.5,rotation=35),
            dict(kind="linkmedia",id="media",mediaUrl="https://example.test/lesson"),
            dict(kind="comment",id="note",resolved=True,commentTargetId="t"),
            dict(kind="sticky",id="sticky",stickerInk=[]),
            dict(kind="frame",id="frame",presentationOrder=2),
            dict(kind="formula",id="math"),
        ]
        historical_items=[dict(item,x=5,y=7,width=130,height=75,text="") for item in extra]
        # Exceeds a normal 64 KiB snapshot frame. Nested stroke IDs have
        # their own scope and must never collide with standalone items.
        annotation = dict(id="ink",kind="pen",color="#112233",weight=.02,
                          points=[dict(x=i/4000,y=.5) for i in range(4000)])
        note = dict(id="paper",kind="sticky",x=5,y=10,width=180,height=90,text="",rotation=30,
                    color="#fff3a6",stickerInk=[annotation])
        stroke = dict(id="ink",kind="pen",x=10,y=20,width=104,height=4,text="",weight=4,
                      color="#224466",points=[dict(x=2,y=2),dict(x=102,y=2)])
        link = dict(id="linked",kind="connector",x=102,y=10,width=100,height=100,text="",
                    connectorStart=dict(x=12,y=12),connectorEnd=dict(x=88,y=88),
                    connectorStartBinding=dict(itemId="ink",nx=1,ny=.5))
        historical_items.extend([note,stroke,link])
        doc["items"].extend([legacy_image,*historical_items])
    saved=await client.put(url+"/document",headers=owner,json=dict(expected_version=0,document=doc))
    assert saved.status_code==200,saved.text
    gateway=create_application_gateway(pool,set(),["http://127.0.0.1:5173"],legacy_busy=lambda _:False,
                                       new_boards=True,persistent_imports=True)
    monkeypatch.setattr(app.state,"ink_vnext_gateway",gateway)
    from board_engine import inventory,require_unified
    async with pool.acquire() as conn:
        with pytest.raises(RuntimeError,match="not_ready: legacy"):
            await require_unified(conn)
        await conn.execute("UPDATE boards SET deleted_at=now() WHERE id=$1",board)
        assert [r async for r in inventory(conn)]==[{"board":str(board),"trashed":True,"reason":"legacy"}]
        await conn.execute("UPDATE boards SET deleted_at=NULL WHERE id=$1",board)
    check=(await client.get(prefix+"preflight",headers=admin)).json()
    assert check.get("editable_objects") is True,check
    payload=dict(expected_version=1,expected_digest=check["source_digest"],expected_attachment_digest=check.get("attachment_digest"))
    assert (await client.post(prefix+"prepare",headers=admin,json=payload)).json()["status"]=="prepared"
    confirmed=(await client.post(prefix+"confirm",headers=admin,json=dict(payload,pending_policy=PENDING_POLICY))).json()
    result=await client.post(prefix+"activate",headers=admin,json=dict(payload,clearance_id=confirmed["clearance_id"]))
    assert result.json().get("editable_objects") is True,result.text
    async with pool.acquire() as conn:
        await require_unified(conn)
    entry=await client.get(url+"/ink-vnext/entry",headers=owner)
    assert entry.json().get("editableImport") is True,entry.text
    if historical:
        assert entry.json()["source"]["document"]["items"][1]==dict(legacy_image,mime="image/png")
        assert entry.json()["source"]["sourceDigest"]==check["source_digest"]
    async def edit(conn,target,actor):
        _,role=await board_access(conn,target,actor,lock=True)
        return role,"owner" if actor==TEACHER else "student"
    async def submit(frame,actor=TEACHER):
        return (await append_batch(pool,board,actor,[frame],authorize=authorize,
                                    authorize_object_motion=edit,pilot_epoch=1))[0]
    change=dict(type="object_set",object_id="t",op_id="unlock",generation=1,x=5,y=10,body=dict(table,locked=False))
    with pytest.raises(PermissionError):
        await submit(change,STUDENT)
    assert (await submit(change)).sequence==2
    with pytest.raises(InkJournalError,match="stale_native_generation"):
        await submit(dict(change,op_id="stale"))
    changed=dict(change["body"],tableCells=["После"])
    assert (await submit(dict(change,op_id="edit",generation=2,body=changed))).sequence==3
    png=io.BytesIO()
    Image.new("RGB",(20,10),"#4c42dc").save(png,format="PNG")
    media=url+"/assets/new-pic"
    upload=await client.post(media,headers={**owner,"content-type":"image/png"},content=png.getvalue())
    assert upload.status_code==201,upload.text
    image=dict(kind="image",createdBy=str(TEACHER),width=100,height=50,text="",assetId="new-pic",
               name="new.png",mime="image/png",imageSourceAspect=2)
    assert (await submit(dict(change,object_id="photo",op_id="insert",generation=0,body=image))).sequence==4
    if historical:
        from ink_socket import snapshot_packets, MAX_INPUT_BYTES
        room=await recover(pool,board)
        packets=list(snapshot_packets(room,object_motion=True))
        assert max(len(packet.encode()) for packet in packets) in range(65537, MAX_INPUT_BYTES+1)
        paper=json.loads(room.object_poses["paper"].body)
        assert paper["stickerInk"]==[annotation] and set(room._strokes)=={"ink"}
        edited=dict(paper,stickerInk=[dict(annotation,points=annotation["points"][:100])])
        erase=dict(change,object_id="paper",op_id="nested",body=edited)
        with pytest.raises(PermissionError):
            await submit(erase,STUDENT)
        assert (await submit(erase)).sequence==5
        assert (await submit(erase)).sequence==5
        async with pool.acquire() as conn:
            assert await conn.fetchval("SELECT pilot_reserved_points FROM ink_vnext_streams WHERE board_id=$1",board)==100
        assert (await submit(dict(erase,op_id="undo-nested",generation=2,body=paper))).sequence==6
        arrow=json.loads(room.object_poses["linked"].body)
        assert (await submit(dict(change,op_id="style",object_id="linked",x=102,body=dict(arrow,color="#123456")))).sequence==7
        historical_items[-1]=dict(link,color="#123456")
        async with pool.acquire() as conn:
            assert await conn.fetchval("SELECT pilot_reserved_points FROM ink_vnext_streams WHERE board_id=$1",board)==4000
    assert await compact(pool,board)
    await audit_index(pool,board)
    assert (await client.get(url+"/document",headers=owner)).json()["document"]["items"]==doc["items"]
    review=(await client.get(prefix+"rollback-preflight",headers=admin)).json()
    assert review.get("status")=="candidate",review
    reverse=dict(expected_epoch=1,expected_head=7 if historical else 4,expected_version=1,expected_document_digest=review["document_digest"],
                 expected_participant_digest=review["participant_digest"],history_policy=HISTORY_POLICY,pending_policy=REVERSE_POLICY)
    released=await client.post(prefix+"rollback",headers=admin,json=reverse)
    assert released.json().get("status")=="restored",released.text
    restored=(await client.get(url+"/document",headers=owner)).json()["document"]["items"]
    expected=[dict(changed,id="t",x=5,y=10),dict(image,id="photo",x=5,y=10)]
    if historical:
        expected[1:1]=[dict(legacy_image,mime="image/png"),*historical_items]
        assert (await client.get(old_url,headers=owner)).content==old.getvalue()
    assert restored==expected
    assert (await client.get(media,headers=owner)).content==png.getvalue()


@pytest.mark.asyncio
async def test_native_snapshot_private_history_copy(client, monkeypatch, tmp_path):
    import io
    from PIL import Image
    from ink_application_gateway import create_application_gateway
    from test_ink_operations import finish, erase
    import ink_native_snapshot

    monkeypatch.setenv("LEKTRUS_ASSETS_DIR", str(tmp_path))
    pool = app.state.pool
    teacher, owner = await sign_in(client,"teacher@example.test")
    _, student = await sign_in(client,"student@example.test")
    prior = await fixture(client, writer_mode=None)
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
    gateway = create_application_gateway(pool,[],["http://127.0.0.1:5173"],legacy_busy=lambda _:False,new_boards=True)
    monkeypatch.setattr(app.state, "ink_vnext_gateway", gateway)
    try:
        board = UUID((await client.post("/api/v1/boards",headers=owner,json={"title":"Lesson"})).json()["id"])
        url = f"/api/v1/boards/{board}"
        copy = url+"/ink-vnext/snapshot?epoch=1"
        history = url+"/ink-vnext/history"
        async with pool.acquire() as conn:
            await conn.execute("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'editor','student')",board,STUDENT)
        assert (await client.post(copy,headers=student)).status_code == 403
        assert (await client.post(copy.replace(str(board),str(prior)),headers=owner)).status_code == 409
        assert (await client.post(copy[:-1]+"2",headers=owner)).status_code == 409
        assert "snapshot" not in (await client.get(history,headers=student)).json()
        with monkeypatch.context() as patch:
            patch.setattr(app.state,"ink_vnext_creation_paused",True)
            assert (await client.post(copy,headers=owner)).status_code == 409

        async def edit(conn,target,actor):
            return "owner","owner"

        async def submit(*frames):
            await append_batch(pool,board,TEACHER,list(frames),authorize=authorize,
                               authorize_object_motion=edit,pilot_epoch=1)

        async def event(first,last):
            data = dict(event="vnext_commit_batch",engine="vnext",epoch=1,count=last-first+1,
                        first_ink_sequence=first,last_ink_sequence=last)
            async with pool.acquire() as conn:
                return await conn.fetchval("""INSERT INTO board_sync_journal(board_id,actor_id,source,event)
                    VALUES($1,$2,'server',$3::jsonb) RETURNING id""",board,TEACHER,json.dumps(data))

        body = dict(kind="shape",shapeType="rectangle",createdBy=str(TEACHER),width=130,height=75,text="",color="#6064d4")
        shape = dict(type="object_set",object_id="square",op_id="create",generation=0,x=130,y=200,body=body)
        await submit(shape)
        await submit(begin(points=[[1,2],[5,7]]), finish())
        partial, good = await event(3,3), await event(3,4)
        await submit(erase())
        await submit(dict(shape,op_id="hide",generation=1,body=dict(body,hidden=True)))
        summary = (await client.get(history,headers=owner)).json()
        assert summary["snapshot"] == {"epoch":1,"checkpoint":1}
        assert (await client.post(copy+f"&entry={partial}",headers=owner)).status_code == 409
        assert (await client.post(copy+"&entry=9999999",headers=owner)).status_code == 409
        result = await client.post(copy+f"&entry={good}",headers=owner)
        assert result.status_code == 201, result.text
        target = UUID(result.json()["id"])
        assert result.json()["sequence"] == 4 and target != board
        entry = f"/api/v1/boards/{target}/ink-vnext/entry"
        assert (await client.get(entry,headers=student)).status_code == 404
        assert (await client.get(entry,headers=owner)).json()["nativeBoard"]
        await audit_index(pool,target)
        room = await recover(pool,target)
        assert room.sequence == 1 and room.get("a").finished
        assert room.get("a").raw_points() == [(1,2),(5,7)]
        assert json.loads(room.object_poses["square"].body) == body
        async with pool.acquire() as conn:
            assert json.loads(await conn.fetchval("SELECT object_order FROM ink_vnext_mixed_orders WHERE board_id=$1",target)) == ["square","a"]
        await append_batch(pool,target,TEACHER,[dict(shape,op_id="new",generation=1,x=900)],
                           authorize=authorize,authorize_object_motion=edit,pilot_epoch=1)
        assert (await recover(pool,target)).object_poses["square"].x == 900
        original = await recover(pool,board)
        assert original.sequence == 6 and not original.get("a") and original.object_poses["square"].x == 130
        assert await compact(pool,board)
        assert (await client.post(copy+f"&entry={good}",headers=owner)).status_code == 409
        await submit(begin("b","b1"))
        assert (await client.post(copy,headers=owner)).status_code == 409
        await submit(finish("b","b2",1))
        from ink_object_guards import set_object_guard
        assert await set_object_guard(pool,board,teacher["access_token"],"b","lock_ink")

        png = io.BytesIO()
        Image.new("RGB",(20,10),"#4c42dc").save(png,format="PNG")
        upload = await client.post(url+"/assets/pic",headers={**student,"content-type":"image/png"},content=png.getvalue())
        assert upload.status_code == 201, upload.text
        request = dict(type="attachment_request",request_id="student-request",asset_id="pic",
                       name="student.png",mime="image/png",kind="image",width=100,height=50)
        assert (await client.post(url+"/attachment-requests",headers=student,json=request)).status_code == 201
        image = dict(kind="image",createdBy=str(TEACHER),width=100,height=50,text="",assetId="pic",
                     name="student.png",mime="image/png",imageSourceAspect=2)
        await submit(dict(shape,object_id="approved-media-student-request",op_id="approve",body=image))
        files = {f for f in tmp_path.rglob("*") if f.is_file()}
        with monkeypatch.context() as patch:
            original_copy = ink_native_snapshot.copy_file
            def reject(*args):
                original_copy(*args)
                raise OSError("test read error")
            patch.setattr(ink_native_snapshot, "copy_file", reject)
            assert (await client.post(copy,headers=owner)).status_code == 409
        assert {f for f in tmp_path.rglob("*") if f.is_file()} == files
        async with pool.acquire() as conn:
            assert await conn.fetchval("SELECT count(*) FROM boards WHERE owner_id=$1",TEACHER) == 3
        latest = await client.post(copy,headers=owner)
        assert latest.status_code == 201, latest.text
        current = UUID(latest.json()["id"])
        await audit_index(pool,current)
        async with pool.acquire() as conn:
            assert await conn.fetchval("SELECT guard_type FROM ink_vnext_object_guards WHERE board_id=$1 AND object_id='b'",current) == "locked_ink"
        assert set((await recover(pool,current)).object_poses) == {"approved-media-student-request"}
        assert (await client.get(f"/api/v1/boards/{current}/assets/pic",headers=owner)).content == png.getvalue()
        assert (await client.get(f"/api/v1/boards/{current}/assets/pic",headers=student)).status_code == 404
    finally:
        await gateway.aclose()


@pytest.mark.asyncio
async def test_five_independent_native_lessons(client, monkeypatch):
    from ink_test_five_pairs import run_five_pairs
    stats = await run_five_pairs(client, monkeypatch, rounds=10, interval=.05)
    assert stats["peer_ms"]["n"] == stats["ack_ms"]["n"] == 100
    print("Five native lessons over loopback", stats)


@pytest.mark.asyncio
async def test_committed_ink_room_cache(client, monkeypatch):
    from fastapi import HTTPException
    from uuid import uuid4
    from ink_application_gateway import create_application_gateway
    from ink_draw_receipts import draw_ids
    from ink_operations import InvalidInkOperation
    from ink_public_wire import public_page
    from ink_room import InkRoom
    from test_ink_journal import authorize_read
    from test_ink_operations import append, finish

    pool = app.state.pool
    _, owner = await sign_in(client,"teacher@example.test")
    await fixture(client, writer_mode=None)
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
    gateway = create_application_gateway(pool,[],["http://127.0.0.1:5173"],legacy_busy=lambda _:False,new_boards=True)
    monkeypatch.setattr(app.state, "ink_vnext_gateway", gateway)
    room = None
    try:
        board = UUID((await client.post("/api/v1/boards",headers=owner,json={"title":"Draw cache"})).json()["id"])
        await pool.execute("INSERT INTO board_members(board_id,user_id,role) VALUES($1,$2,'editor')",board,STUDENT)
        room = InkRoom(pool,board,object_motion=True,poll_seconds=10)

        async def submit(*frames, request=None):
            return await room.submit(TEACHER,list(frames),authorize=authorize,pilot_epoch=1,request_id=request)

        await submit(begin())
        await submit(append())
        await submit(finish())
        with pytest.raises(InvalidInkOperation,match="stroke_offset_or_finished"):
            await submit(begin("bad","bad-start"),finish("bad","bad-end",3))
        assert not (await room._shared_page(STUDENT,4,authorize_read)).batches
        request = f"q1_{uuid4()}_1_{uuid4()}"
        first,last = draw_ids(board,TEACHER,1,request,2)
        pair = [begin("b",first),finish("b",last,1)]
        assert [r.sequence for r in await submit(*pair,request=request)] == [5,6]
        assert all(r.duplicate for r in await submit(*pair,request=request))
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await submit(begin("b",first,[[5,6]]),pair[1],request=request)

        for actor in (TEACHER,STUDENT):
            cached = await room._shared_page(actor,1,authorize_read)
            stored = await read_page(pool,board,actor,1,authorize=authorize_read)
            assert cached.next_sequence == stored.next_sequence == 6
            assert public_page(cached,actor,object_motion=True) == public_page(stored,actor,object_motion=True)
        assert room.metrics()["page_fetches"] == 0
        await pool.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",board,STUDENT)
        with pytest.raises(HTTPException) as denied:
            await room._shared_page(STUDENT,1,authorize_read)
        assert denied.value.status_code == 404
        assert await compact(pool,board)
        assert (await room._shared_page(TEACHER,1,authorize_read)).snapshot_required
    finally:
        if room is not None:
            await room.aclose()
        await gateway.aclose()


@pytest.mark.asyncio
async def test_mixed_selection_atomic_retry_and_history(client, monkeypatch):
    from ink_application_gateway import create_application_gateway
    from test_ink_operations import finish, erase
    pool = app.state.pool
    _, owner = await sign_in(client,"teacher@example.test")
    await fixture(client, writer_mode=None)
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
    gateway = create_application_gateway(pool,[],["http://127.0.0.1:5173"],legacy_busy=lambda _:False,new_boards=True)
    monkeypatch.setattr(app.state, "ink_vnext_gateway", gateway)
    try:
        board = UUID((await client.post("/api/v1/boards",headers=owner,json={"title":"Mixed"})).json()["id"])
        async def edit(conn,target,actor):
            return "owner","owner"

        async def submit(*frames, motion=edit, ink=authorize):
            return await append_batch(pool,board,TEACHER,list(frames),authorize=ink,
                                      authorize_object_motion=motion,pilot_epoch=1)

        body = dict(kind="shape",shapeType="rectangle",createdBy=str(TEACHER),width=130,height=75,text="",color="#6064d4")
        shape = dict(type="object_set",object_id="square",op_id="create",generation=0,x=130,y=200,body=body)
        pen = [begin(points=[[1,2],[5,7]]),finish()]
        with pytest.raises(InkJournalError,match="object_motion_not_enabled"):
            await submit(*pen,shape,motion=None)
        with pytest.raises(InkJournalError,match="duplicate_object_motion_target"):
            await submit(dict(shape,object_id="a"),*pen)
        created = await submit(*pen,shape)
        assert [r.sequence for r in created] == [2,3,4]
        assert [r.sequence for r in await submit(*pen,shape)] == [2,3,4]
        async def denied(*args):
            raise PermissionError("revoked")
        for policy in [dict(motion=denied),dict(ink=denied)]:
            with pytest.raises(PermissionError,match="revoked"):
                await submit(*pen,shape,**policy)
        translate = dict(type="translate",stroke_id="a",generation=1,op_id="shift",dx=5,dy=-3)
        move = dict(type="object_translate",object_id="square",generation=1,op_id="move",x=135,y=197)
        with pytest.raises(ValueError):
            await submit(move,dict(translate,generation=99))
        with pytest.raises(InkJournalError,match="partial_mixed_retry"):
            await submit(shape,erase())
        assert (await recover(pool,board)).sequence==4
        await submit(move,translate)
        await audit_index(pool,board)
        hide=dict(shape,op_id="hide",generation=2,x=135,y=197,body=dict(body,hidden=True))
        await submit(hide,dict(erase(),generation=2))
        restore=dict(type="restore",stroke_id="a",op_id="restore",generation=3,erased_generation=2)
        await submit(restore,dict(hide,op_id="show",generation=3,body=body))
        room=await recover(pool,board)
        assert room.sequence==10 and room.object_poses["square"].x==135
        assert room._strokes["a"].generation==3
        await audit_index(pool,board)
        reshaped=dict(type="reshape",stroke_id="a",generation=3,op_id="scale",kind="pen",color="#abcdef",
                      points=[[11,12],[13,15]],weight=4,translation=[0,0],rotation=0)
        square=dict(shape,generation=4,op_id="scale-note",body=dict(body,rotation=90),x=11,y=12)
        for wrong in (dict(reshaped,points=[[10,20]]),dict(reshaped,kind="marker"),
                      dict(reshaped,generation=1),dict(reshaped,translation=[10000000,0])):
            with pytest.raises(ValueError):
                await submit(square,wrong)
        assert (await recover(pool,board)).sequence==10
        assert [r.sequence for r in await submit(square,reshaped)]==[11,12]
        assert all(r.duplicate for r in await submit(square,reshaped))
        layers=dict(order=["square","a"],groups=[["square","pair"],["a","pair"]],hidden=["square"])
        change=dict(type="layout",op_id="layer",revision=0,layout=layers)
        async def pupil(*args):
            return "editor","student"
        with pytest.raises(PermissionError):
            await submit(change,motion=pupil)
        for order in (["missing"],["a","a"]):
            with pytest.raises(InkJournalError):
                await submit(dict(change,layout=dict(layers,order=order)))
        assert (await submit(change))[0].sequence==13
        assert (await submit(change))[0].duplicate
        with pytest.raises(PermissionError):
            await submit(change,motion=pupil)
        with pytest.raises(InkJournalError,match="stale_layout"):
            await submit(dict(change,op_id="stale"))
        await audit_index(pool,board)
        assert await compact(pool,board)
        room=await recover(pool,board)
        assert room.layout==dict(revision=13,data=layers)
        from ink_snapshot_cache import pack_snapshot
        from ink_socket import snapshot_packets
        def packets(view):
            return snapshot_packets(view,object_motion=True)
        cached=pack_snapshot(room,packets,include_object_poses=True)
        streamed=pack_snapshot(room,packets,include_object_poses=True,max_bytes=0)
        assert json.loads(cached.frames[0])["layout"]==streamed.view.layout==room.layout
        assert room.get("a").all_points()==[(11,12),(13,15)]
        assert room.get("a").style.weight==4 and room.get("a").generation==4
        assert json.loads(room.object_poses["square"].body)["rotation"]==90
        copy=await client.post(f"/api/v1/boards/{board}/ink-vnext/snapshot?epoch=1",headers=owner)
        assert copy.status_code==201,copy.text
        other=UUID(copy.json()["id"])
        assert (await recover(pool,other)).layout==dict(revision=1,data=layers)
        await submit(dict(change,revision=13,op_id="show-layer",layout=dict(layers,hidden=[])))
        assert (await recover(pool,board)).layout["data"]["hidden"]==[]
        paired=dict(order=["square","a","copy","copyshape"],hidden=[],
                    groups=layers["groups"]+[["copy","pair2"],["copyshape","pair2"]])
        bundle=[begin("copy","a-copy",[[1,2],[5,7]]),finish("copy","finish-copy",2),
                dict(shape,op_id="copyshape",object_id="copyshape"),
                dict(change,op_id="copy-layout",revision=14,layout=paired)]
        assert [r.sequence for r in await submit(*bundle)]==[15,16,17,18]
        assert all(r.duplicate for r in await submit(*bundle))
        assert (await recover(pool,board)).layout==dict(revision=18,data=paired)
        entry=dict(id="task",kind="task",subject="physics",title="",prompt="2+2",answer="",solution="4",revealed=False)
        worksheet=dict(kind="graph",createdBy=str(TEACHER),width=820,height=470,text="",color="#4267ce",
                       graphFigureId="subject-board-physics",graphPurpose="geometry",graphAxisMode="none",
                       graphGrid=False,graphSnap=False,graphPoints=[],graphSegments=[],subjectBoardEntries=[entry])
        task=dict(shape,object_id="task",op_id="task-add",body=worksheet)
        await submit(task)
        async def answer(**fields):
            changed=dict(worksheet,subjectBoardEntries=[dict(entry,**fields)])
            op=dict(task,op_id="answer",generation=1,body=changed)
            return await append_batch(pool,board,STUDENT,[op],authorize=authorize,
                                      authorize_object_motion=pupil,pilot_epoch=1)
        for invalid in [dict(prompt="0"),dict(solution="5"),dict(revealed=True),dict(id="new")]:
            with pytest.raises(PermissionError,match="protected_object"):
                await answer(**invalid)
        assert (await answer(answer="4"))[0].sequence==20
        assert (await answer(answer="4"))[0].duplicate
        saved=json.loads((await recover(pool,board)).object_poses["task"].body)
        assert saved["subjectBoardEntries"]==[dict(entry,answer="4")]
        block=dict(id="b",kind="block",x=100,y=100,width=40,height=40,mass=2,label="Body")
        model=dict(bodies=[block],supports=[],forces=[],version=1,grid=True,labels=True)
        science=dict(worksheet,graphFigureId="physics-forces",scienceMechanics=model)
        del science["subjectBoardEntries"]
        physics=dict(shape,object_id="forces",op_id="new-model",body=science)
        await submit(physics)
        async def move_part(**fields):
            changed=dict(science,scienceMechanics=dict(model,bodies=[dict(block,**fields)]))
            op=dict(physics,op_id="drag-block",generation=1,body=changed)
            return await append_batch(pool,board,STUDENT,[op],authorize=authorize,
                                      authorize_object_motion=pupil,pilot_epoch=1)
        for invalid in [dict(mass=4),dict(label="Other"),dict(id="new")]:
            with pytest.raises(PermissionError,match="protected_object"):
                await move_part(**invalid)
        assert (await move_part(x=150,y=125))[0].sequence==22
        from ink_draw_receipts import draw_ids
        from uuid import uuid4
        request=f"q1_{uuid4()}_1_{uuid4()}"
        first,last=draw_ids(board,TEACHER,1,request,2)
        frame=dict(shape,op_id=first,object_id="frame",body=dict(kind="frame",text="Frame",
                   createdBy=str(TEACHER),width=500,height=500,presentationOrder=1,color="#6064d4"))
        layer=dict(change,op_id=last,revision=18,layout=dict(paired,order=["frame",*paired["order"],"task","forces"]))
        async def submit_frame(layout=layer,policy=edit):
            return await append_batch(pool,board,TEACHER,[frame,layout],authorize=authorize,
                                      authorize_object_motion=policy,pilot_epoch=1,request_id=request)
        assert [r.sequence for r in await submit_frame()]==[23,24]
        assert all(r.duplicate for r in await submit_frame())
        with pytest.raises(PermissionError):
            await submit_frame(policy=pupil)
        with pytest.raises(InkJournalError,match="operation_id_conflict"):
            await submit_frame(dict(layer,revision=24))
        assert (await recover(pool,board)).layout==dict(revision=24,data=layer["layout"])
        await audit_index(pool,board)
    finally:
        await gateway.aclose()


@pytest.mark.asyncio
async def test_native_replace_owner_backup_and_rollback(client,monkeypatch):
    from ink_application_gateway import create_application_gateway
    from test_ink_operations import finish
    pool = app.state.pool
    _, owner = await sign_in(client,"teacher@example.test")
    _, student = await sign_in(client,"student@example.test")
    await fixture(client, writer_mode=None)
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql") / "ink_protocol_fence.sql").read_text())
    gateway = create_application_gateway(pool,[],["http://127.0.0.1:5173"],legacy_busy=lambda _:False,new_boards=True)
    monkeypatch.setattr(app.state, "ink_vnext_gateway", gateway)
    try:
        board = UUID((await client.post("/api/v1/boards",headers=owner,json={"title":"Original"})).json()["id"])
        async with pool.acquire() as conn:
            await conn.execute("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'editor','student')",board,STUDENT)
            count=await conn.fetchval("SELECT count(*) FROM boards")
        await append_batch(pool,board,TEACHER,[begin(points=[[2,3],[9,9]]),finish()],authorize=authorize,pilot_epoch=1)
        url=f"/api/v1/boards/{board}/ink-vnext/replace?epoch=1&head=3&revision=0"
        note=dict(id="note",kind="text",text="Hello",width=100,height=40,x=0,y=0,createdBy=str(STUDENT))
        pen=dict(id="line",kind="pen",text="",width=20,height=20,x=5,y=6,color="#123456",weight=3,
                 points=[dict(x=0,y=0),dict(x=20,y=20)])
        doc=dict(version=1,title="Imported",items=[note,pen])
        assert (await client.post(url,headers=student,json=doc)).status_code==403
        for stale in ("head=2","epoch=2","revision=1"):
            key=stale.split("=")[0]
            other=url.replace(key+"="+dict(head="3",epoch="1",revision="0")[key],stale)
            assert (await client.post(other,headers=owner,json=doc)).status_code==409
        image=dict(id="photo",kind="image",assetId="missing",mime="image/png",name="A",width=12,height=12,text="",x=0,y=0)
        invalid=dict(doc,items=[dict(note,id=f"x{i}") for i in range(35)]+[image])
        assert (await client.post(url,headers=owner,json=invalid)).status_code==409
        assert (await recover(pool,board)).sequence==3
        async with pool.acquire() as conn:
            assert await conn.fetchval("SELECT count(*) FROM boards")==count
        result=await client.post(url,headers=owner,json=doc)
        assert result.status_code==200,result.text
        target=UUID(result.json()["backup"]["id"])
        assert result.json()["metadata"]["title"]=="Imported"
        assert result.json()["sequence"]==7
        assert (await client.post(url,headers=owner,json=doc)).status_code==409
        assert set((await recover(pool,target))._strokes)=={"a"}
        new=await recover(pool,board)
        assert len(new._strokes)==1 and "a" not in new._strokes
        assert next(iter(new.object_poses.values())).author==str(TEACHER)
        await audit_index(pool,board)
        assert (await client.get(f"/api/v1/boards/{board}/ink-vnext/entry",headers=student)).status_code==200
        assert (await client.get(f"/api/v1/boards/{target}/ink-vnext/entry",headers=student)).status_code==404
        initial="/ink-vnext/replace?epoch=1&head=1&revision=0&initial=true"
        # A nonempty copy can have a head of one as well.
        assert (await client.post(f"/api/v1/boards/{target}"+initial,headers=owner,json=doc)).status_code==409
        fresh=await client.post("/api/v1/boards",headers=owner,json={"title":"New"})
        assert fresh.json()["native_created"] is True
        fresh_url=f"/api/v1/boards/{fresh.json()['id']}"+initial
        arrow=dict(id="arrow",kind="connector",x=5,y=6,width=100,height=100,text="",locked=True,
                   connectorStart=dict(x=12,y=12),connectorEnd=dict(x=88,y=88),
                   connectorStartBinding=dict(itemId="note",nx=1,ny=.5))
        seeded=await client.post(fresh_url,headers=owner,json=dict(doc,items=[arrow,dict(pen,groupId="g"),dict(note,groupId="g",hidden=True)]))
        assert seeded.status_code==200,seeded.text
        assert seeded.json()["backup"] is None
        imported=await recover(pool,UUID(fresh.json()["id"]))
        poses=imported.object_poses
        line=next(v for v in poses.values() if v.kind=="connector")
        key=next(k for k,v in poses.items() if v.kind=="text")
        layout=imported.layout["data"]
        groups=dict(layout["groups"])
        assert layout["hidden"]==[key] and groups[key]!="g"
        assert groups[next(iter(imported._strokes))]==groups[key]
        assert line.locked and key!="note" and json.loads(line.body)["connectorStartBinding"]["itemId"]==key
        assert (await client.post(fresh_url,headers=owner,json=doc)).status_code==409
    finally:
        await gateway.aclose()


@pytest.mark.asyncio
async def test_unified_only_clean_start_routes_and_template(client,monkeypatch,tmp_path):
    import io
    import os
    import sys
    from PIL import Image
    from board_engine import require_unified
    from ink_application_gateway import create_application_gateway
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path/"assets"))
    pool=app.state.pool
    async with pool.acquire() as conn:
        for name in ("ink_journal","ink_protocol_fence"):
            await conn.execute((Path(__file__).with_name("experimental_sql")/(name+".sql")).read_text())
    _,owner=await sign_in(client,"teacher@example.test")
    gateway=create_application_gateway(pool,[],["http://127.0.0.1:5173"],legacy_busy=lambda _:False,new_boards=True)
    monkeypatch.setattr(app.state,"ink_vnext_gateway",gateway)
    try:
        async def create(title):
            return (await client.post("/api/v1/boards",headers=owner,json={"title":title})).json()["id"]
        source,target=await create("Source"),await create("Template copy")
        png=io.BytesIO()
        Image.new("RGB",(20,10),"#4c42dc").save(png,format="PNG")
        upload=await client.post(f"/api/v1/boards/{source}/assets/pic",headers={**owner,"content-type":"image/png"},content=png.getvalue())
        assert upload.status_code==201,upload.text
        image=dict(id="i",kind="image",assetId="pic",mime="image/png",name="A",width=20,height=10,text="",x=0,y=0)
        doc=dict(version=1,title="Content",items=[image])
        base="/api/v1/board-templates"
        template=await client.post(base,headers=owner,json=dict(board_id=source,title="Image",document=doc))
        assert template.status_code==201,template.text
        copied=await client.post(f"{base}/{template.json()['id']}/copy-assets",headers=owner,json=dict(board_id=target))
        assert copied.status_code==200,copied.text
        seed=f"/api/v1/boards/{target}/ink-vnext/replace?epoch=1&head=1&revision=0&initial=true"
        result=await client.post(seed,headers=owner,json=doc)
        assert result.status_code==200,result.text
        async with pool.acquire() as conn:
            await require_unified(conn)
        await audit_index(pool,UUID(target))
        # Fresh process so import-time route registration is exercised.
        program="""
import asyncio
from app import app
async def check():
    async with app.router.lifespan_context(app):
        routes = [r for r in app.routes if hasattr(r,"path")]
        paths = {r.path for r in routes}
        assert "/api/v1/boards/{board_id}/ink-vnext/events" in paths
        assert "/api/v1/boards/{board_id}/events" not in paths
        assert not any("/legacy-rollback/" in p or "/pilot/" in p for p in paths)
        assert not any(r.path.endswith("/document") and r.methods & {"PUT","PATCH"} for r in routes)
asyncio.run(check())
"""
        proc=await asyncio.create_subprocess_exec(sys.executable,"-c",program,cwd=Path(__file__).parent,
            env={**os.environ,"LEKTRUS_UNIFIED_BOARD_ONLY":"true","LEKTRUS_INK_VNEXT_NEW_BOARDS":"true",
                 "LEKTRUS_APPLY_SCHEMA":"false","LEKTRUS_INK_VNEXT_INSTALL_SCHEMA":"false"})
        assert await asyncio.wait_for(proc.wait(),30)==0
    finally:
        await gateway.aclose()
