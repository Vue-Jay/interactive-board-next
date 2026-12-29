"""Forward pause + owner-scoped inventory, disposable PostgreSQL only."""
import os
from uuid import UUID, uuid4

import pytest
from app import app
from test_api import TEACHER, STUDENT, OUTSIDER, client, sign_in
from schema import apply_native_release_schema
from vnext_retirement_inventory import inventory
from admin_migration_clearance import PENDING_POLICY
from ink_legacy_writer_release import HISTORY_POLICY, PENDING_POLICY as REVERSE_POLICY
from ink_application_gateway import create_application_gateway
from ink_writer_admission import read_admission_on_connection


@pytest.mark.asyncio
async def test_retirement_pause_preserves_existing_vnext_and_legacy(client, monkeypatch):
    pool=app.state.pool
    monkeypatch.setenv("LEKTRUS_ADMIN_MIGRATION_ENABLED","true")
    monkeypatch.delenv("LEKTRUS_INK_VNEXT_PAUSE_NEW_BOARDS",raising=False)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET is_admin=true WHERE id=$1",OUTSIDER)
    _,owner=await sign_in(client,"teacher@example.test")
    _,admin=await sign_in(client,"outsider@example.test")
    # First create two genuinely ordinary boards with editable content.
    legacy=[]
    for title in ("Existing import", "Keep Legacy"):
        board=UUID((await client.post("/api/v1/boards",headers=owner,json={"title":title})).json()["id"])
        doc={"version":1,"title":title,"view":{"x":0,"y":0,"zoom":1},"items":[]}
        r=await client.put(f"/api/v1/boards/{board}/document",headers=owner,json={"expected_version":0,"document":doc})
        assert r.status_code==200,r.text
        legacy.append(board)
    imported,keep=legacy
    async with pool.acquire() as conn:
        identity=await conn.fetchrow("SELECT current_database() AS database,host(inet_server_addr()) AS address,inet_server_port() AS port")
        scope=dict(environment="isolated-test",expected_database=identity["database"],expected_address=identity["address"],expected_port=identity["port"])
        initial=await inventory(conn,TEACHER,**scope)
        assert initial["counts"]=={"legacy":2}
        with pytest.raises(ValueError,match="database_identity_mismatch"):
            await inventory(conn,TEACHER,**{**scope,"expected_database":"wrong-database"})
        await apply_native_release_schema(conn)
    gateway=create_application_gateway(pool,[],["http://127.0.0.1:5273"],legacy_busy=lambda _:False,
        new_boards=True,persistent_imports=True)
    monkeypatch.setattr(app.state,"ink_vnext_gateway",gateway)
    monkeypatch.setattr(app.state,"ink_vnext_creation_paused",False)
    try:
        native=UUID((await client.post("/api/v1/boards",headers=owner,json={"title":"Native only"})).json()["id"])
        prefix=lambda b:f"/api/v1/admin/boards/{b}/migration-"
        async def prepare(b):
            pre=(await client.get(prefix(b)+"preflight",headers=admin)).json()
            assert pre["status"]=="candidate",pre
            payload=dict(expected_version=pre["version"],expected_digest=pre["source_digest"],expected_attachment_digest=pre.get("attachment_digest"))
            preparation=(await client.post(prefix(b)+"prepare",headers=admin,json=payload)).json()
            assert preparation["status"]=="prepared",preparation
            confirmation=(await client.post(prefix(b)+"confirm",headers=admin,json=dict(payload,pending_policy=PENDING_POLICY))).json()
            assert confirmation["activation_available"] is True and confirmation["persistent_available"] is True,confirmation
            return payload,dict(payload,clearance_id=confirmation["clearance_id"])
        _,activation=await prepare(imported)
        active=(await client.post(prefix(imported)+"activate",headers=admin,json=activation)).json()
        assert active["status"]=="activated",active
        payload,stale_activation=await prepare(keep)
        assert not any(row["migration_forward_paused"] for row in (await client.get("/api/v1/admin/boards",headers=admin)).json())
        # Pause with a previously valid clearance, as on a deployment restart.
        monkeypatch.setenv("LEKTRUS_INK_VNEXT_PAUSE_NEW_BOARDS","true")
        monkeypatch.setattr(app.state,"ink_vnext_creation_paused",True)
        paths=[("GET", "preflight",None),("POST","prepare",payload),
               ("POST","confirm",dict(payload,pending_policy=PENDING_POLICY)),("POST","activate",stale_activation)]
        for method,path,body in paths:
            r=await client.request(method,prefix(keep)+path,headers=admin,**({"json":body} if body is not None else {}))
            assert r.status_code==200 and r.json()["reason"]=="migration_activation_disabled",r.text
            assert (await client.request(method,prefix(keep)+path,headers=owner,**({"json":body} if body is not None else {}))).status_code==403
        rows=(await client.get("/api/v1/admin/boards",headers=admin)).json()
        assert rows and all(row["migration_forward_paused"] for row in rows)
        async with pool.acquire() as conn:
            assert (await read_admission_on_connection(conn,keep))["state"]=="legacy"
            assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_streams WHERE board_id=$1)",keep)
        # Existing native and converted boards still have their real entry.
        for board in (native,imported):
            entry=await client.get(f"/api/v1/boards/{board}/ink-vnext/entry",headers=owner)
            assert entry.status_code==200,entry.text
        updated=await client.put(f"/api/v1/boards/{keep}/document",headers=owner,json={"expected_version":1,
            "document":{"version":1,"title":"Updated Legacy","view":{"x":0,"y":0,"zoom":1},"items":[]}})
        assert updated.status_code==200,updated.text
        new=await client.post("/api/v1/boards",headers=owner,json={"title":"New ordinary Legacy"})
        assert new.status_code==201 and not new.json().get("native_created")
        # Review and execute the real supported reverse path, despite pause.
        review=(await client.get(prefix(imported)+"rollback-preflight",headers=admin)).json()
        assert review["status"]=="candidate",review
        reverse=dict(expected_epoch=review["epoch"],expected_head=review["head"],expected_version=review["version"],
            expected_document_digest=review["document_digest"],expected_participant_digest=review["participant_digest"],
            history_policy=HISTORY_POLICY,pending_policy=REVERSE_POLICY)
        response=(await client.post(prefix(imported)+"rollback",headers=admin,json=reverse)).json()
        assert response["status"]=="restored",response
        # Native remains untouched, independently read from durable inventory.
        async with pool.acquire() as conn:
            extra=uuid4()
            await conn.execute("INSERT INTO boards(id,owner_id,title) VALUES($1,$2,'Excluded owner')",extra,STUDENT)
            await conn.execute("UPDATE boards SET deleted_at=now() WHERE id=$1",native)
            scoped=await inventory(conn,TEACHER,**scope)
            assert scoped["read_only"] and scoped["schema"]=="full" and scoped["identity"]["readonly"]=="on"
            by_id={r["board_id"]:r for r in scoped["boards"]}
            assert str(extra) not in by_id and len(by_id)==4
            assert by_id[str(native)]["classification"]=="native_vnext_review" and by_id[str(native)]["trashed"]
            assert by_id[str(native)]["owner_only_review"]
            assert by_id[str(imported)]["classification"]=="imported_or_transition"
            assert by_id[str(keep)]["classification"]=="legacy" and by_id[new.json()["id"]]["classification"]=="legacy"
            assert await conn.fetchval("SELECT count(*) FROM boards")==5
            assert "title" not in by_id[str(native)] and "document" not in by_id[str(native)]
    finally:
        await gateway.aclose()
        app.state.ink_vnext_gateway=None
