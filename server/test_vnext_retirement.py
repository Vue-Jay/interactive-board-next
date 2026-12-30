"""Public runtime retirement: Legacy alone writes; archived data remains intact.

The historical writer/inventory helper remains available to seed and inspect
disposable fixtures. The API itself must never create or admit that writer.
"""
from uuid import UUID, uuid4

import pytest

from app import app
from test_api import TEACHER, STUDENT, OUTSIDER, client, sign_in
from ink_native_creation import initialize_native_board
from vnext_retirement_inventory import inventory


@pytest.fixture(autouse=True)
def stale_deployment_flags(monkeypatch):
    # A prior deployment may still supply every enabling flag. They cannot
    # switch the new service to the retired protocol. Schema install remains
    # explicit so a genuine historical archive can be restored.
    monkeypatch.setenv("LEKTRUS_APPLY_SCHEMA", "true")
    monkeypatch.setenv("LEKTRUS_INK_VNEXT_INSTALL_SCHEMA", "true")
    monkeypatch.setenv("LEKTRUS_INK_VNEXT_NEW_BOARDS", "true")
    monkeypatch.setenv("LEKTRUS_INK_VNEXT_PAUSE_NEW_BOARDS", "false")
    monkeypatch.setenv("LEKTRUS_ADMIN_MIGRATION_ENABLED", "true")
    monkeypatch.setenv("LEKTRUS_UNIFIED_BOARD_ONLY", "true")


def test_retired_public_routes_absent():
    paths = {route.path for route in app.routes}
    assert not any("/ink-vnext/" in path or "/migration-" in path for path in paths)
    assert "/api/v1/boards/{board_id}/document" in paths
    assert "/api/v1/boards/{board_id}/events" in paths
    assert "/api/v1/boards/{board_id}/legacy-rollback/entry" in paths


@pytest.mark.asyncio
async def test_retirement_keeps_legacy_and_archive_separate(client):
    pool = app.state.pool
    assert app.state.ink_vnext_gateway is None
    assert app.state.ink_vnext_creation_paused is True
    async with pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET is_admin=true WHERE id=$1", OUTSIDER)
        native = uuid4()
        async with conn.transaction():
            await conn.execute("INSERT INTO boards(id,owner_id,title) VALUES($1,$2,'Archived native')", native, TEACHER)
            await initialize_native_board(conn, native, TEACHER, "Archived native")
        archived = dict(await conn.fetchrow("""SELECT head,checkpoint,writer_mode
            FROM ink_vnext_streams WHERE board_id=$1""", native))
        source = await conn.fetchval("SELECT document FROM board_documents WHERE board_id=$1", native)

    _, owner = await sign_in(client, "teacher@example.test")
    _, admin = await sign_in(client, "outsider@example.test")
    _, student = await sign_in(client, "student@example.test")
    created = await client.post("/api/v1/boards", headers=owner, json={"title":"New Legacy"})
    assert created.status_code == 201 and not created.json().get("native_created"), created.text
    legacy = UUID(created.json()["id"])
    path = f"/api/v1/boards/{legacy}/document"
    entry = await client.get(path + "?entry_protocol=true", headers=owner)
    assert entry.status_code == 200 and entry.json()["writer_admission"] == {"state":"legacy","epoch":0,"version":0}
    document = {"version":1,"title":"New Legacy","view":{"x":0,"y":0,"zoom":1},"items":[]}
    saved = await client.put(path, headers=owner, json={"expected_version":0,"document":document})
    assert saved.status_code == 200, saved.text
    entry = await client.get(path + "?entry_protocol=true", headers=owner)
    assert entry.status_code == 200 and entry.json()["writer_admission"] == {"state":"legacy","epoch":0,"version":1}
    plain = await client.get(path, headers=owner)
    assert plain.status_code == 200 and plain.json()["document"]["title"] == document["title"]
    assert (await client.get(path, headers=student)).status_code == 404

    # Incomplete marker combinations can exist in a restored or manually
    # interrupted old database. They may not silently become Legacy writers.
    async with pool.acquire() as conn:
        native_only, frozen_only = uuid4(), uuid4()
        await conn.execute("""INSERT INTO boards(id,owner_id,title,ink_vnext_native,ink_vnext_legacy_frozen)
            VALUES($1,$3,'Incomplete native',true,false),($2,$3,'Incomplete frozen',false,true)""",
            native_only,frozen_only,TEACHER)
    for partial in (native_only,frozen_only):
        partial_path=f"/api/v1/boards/{partial}"
        for query in ("", "?entry_protocol=true", "?version_only=true"):
            assert (await client.get(partial_path+"/document"+query,headers=owner)).status_code==409
        assert (await client.put(partial_path+"/document",headers=owner,json={"expected_version":0,"document":document})).status_code==409
        assert (await client.patch(partial_path,headers=owner,json={"title":"Not Legacy"})).status_code==409
        assert (await client.post(partial_path+"/assets/test",headers={**owner,"Content-Type":"image/png"},content=b"x")).status_code==409
        async with pool.acquire() as conn:
            assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM board_documents WHERE board_id=$1)",partial)

    archived_path = f"/api/v1/boards/{native}/document"
    for query in ("", "?entry_protocol=true", "?version_only=true", "?since_version=1"):
        denied = await client.get(archived_path + query, headers=owner)
        assert denied.status_code == 409 and "document" not in denied.json(), denied.text
    assert (await client.get(archived_path, headers=student)).status_code == 404
    assert (await client.put(archived_path, headers=owner,
        json={"expected_version":1,"document":{**document,"title":"Must not overwrite"}})).status_code == 409
    assert (await client.patch(f"/api/v1/boards/{native}", headers=owner,
        json={"title":"Must not rename"})).status_code == 409

    # Frozen archives can never gain new assets or attachment decisions.
    assert (await client.post(f"/api/v1/boards/{native}/assets/archive-test",
        headers={**owner,"Content-Type":"image/png"},content=b"x")).status_code == 409
    assert (await client.get(f"/api/v1/boards/{native}/attachment-requests",headers=owner)).status_code == 409
    assert (await client.post(f"/api/v1/boards/{native}/attachment-requests",headers=owner,json={})).status_code == 405
    assert (await client.post(f"/api/v1/boards/{native}/attachment-requests/archived/decision",
        headers=owner,json={"approved":False})).status_code == 409

    for board in (legacy, native):
        prefix = f"/api/v1/boards/{board}/ink-vnext/"
        for endpoint in ("entry","metadata","presence","history"):
            assert (await client.get(prefix + endpoint, headers=owner)).status_code == 404
        for endpoint in ("replace","snapshot"):
            assert (await client.post(prefix + endpoint, headers=owner, json={})).status_code == 404
        migration = f"/api/v1/admin/boards/{board}/migration-"
        assert (await client.get(migration + "preflight", headers=admin)).status_code == 404
        for endpoint in ("prepare","confirm","activate","rollback"):
            assert (await client.post(migration + endpoint, headers=admin, json={})).status_code == 404

    async with pool.acquire() as conn:
        assert not await conn.fetchval("SELECT ink_vnext_native OR ink_vnext_legacy_frozen FROM boards WHERE id=$1", legacy)
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_streams WHERE board_id=$1)", legacy)
        assert dict(await conn.fetchrow("SELECT head,checkpoint,writer_mode FROM ink_vnext_streams WHERE board_id=$1", native)) == archived
        assert await conn.fetchval("SELECT document FROM board_documents WHERE board_id=$1", native) == source
        identity = await conn.fetchrow("SELECT current_database() AS database,host(inet_server_addr()) AS address,inet_server_port() AS port")
        scope = dict(environment="isolated-test", expected_database=identity["database"],
                     expected_address=identity["address"], expected_port=identity["port"])
        result = await inventory(conn, TEACHER, **scope)
        by_id = {row["board_id"]:row for row in result["boards"]}
        assert by_id[str(native)]["classification"] == "native_vnext_review"
        assert by_id[str(legacy)]["classification"] == "legacy"
    # Moving the old board to the ordinary trash must not destroy its source
    # nor its operation archive; restoring it must not reactivate the writer.
    assert (await client.delete(f"/api/v1/boards/{native}", headers=owner)).status_code == 200
    assert any(row["id"] == str(native) for row in (await client.get("/api/v1/boards/trash", headers=owner)).json())
    assert (await client.post(f"/api/v1/boards/{native}/restore", headers=owner)).status_code == 200
    assert (await client.get(archived_path, headers=owner)).status_code == 409
    async with pool.acquire() as conn:
        assert dict(await conn.fetchrow("SELECT head,checkpoint,writer_mode FROM ink_vnext_streams WHERE board_id=$1", native)) == archived
        assert await conn.fetchval("SELECT document FROM board_documents WHERE board_id=$1", native) == source
