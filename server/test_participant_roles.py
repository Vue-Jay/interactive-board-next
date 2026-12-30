"""Board-local roles stay fixed when account capabilities change."""
from copy import deepcopy
from uuid import UUID, uuid4
import pytest
from app import app
from test_api import client, sign_in, TEACHER, STUDENT, OUTSIDER

@pytest.mark.asyncio
async def test_participant_roles_and_self_service_teacher_activation(client):
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    _, observer = await sign_in(client, "outsider@example.test")
    board_id = (await client.post("/api/v1/boards",headers=owner,json={"title":"Lesson"})).json()["id"]
    root = "/api/v1/boards/"+board_id
    async def invite(email, kind):
        return await client.post(root+"/invitations",headers=owner,json={"email":email,"role":"viewer" if kind=="observer" else "editor","participant_role":kind})
    assert (await invite("student@example.test","student")).status_code == 200
    assert (await invite("outsider@example.test","observer")).status_code == 200
    assert (await invite("outsider@example.test","co_teacher")).status_code == 422
    assert (await client.get(root,headers=pupil)).json()["participant_role"] == "student"
    assert (await client.get(root,headers=observer)).json()["participant_role"] == "observer"
    assert (await client.get(root,headers=owner)).json()["participant_role"] == "owner"
    doc = {"version":1,"title":"Lesson","items":[{"id":"quiz","kind":"quiz","quizQuestions":[]}]}
    result=await client.put(root+"/document",headers=owner,json={"expected_version":0,"document":doc})
    assert result.status_code==200,result.text
    assignment_id = str(uuid4())
    result=await client.post("/api/v1/assignments",headers=owner,json={"id":assignment_id,"student_id":str(STUDENT),"board_id":board_id,"title":"Homework"})
    assert result.status_code==201,result.text
    activated=await client.post("/api/v1/account/role/teacher",headers=pupil)
    assert activated.status_code==200,activated.text
    assert activated.json()["role"]=="teacher"
    assert (await client.get(root,headers=pupil)).json()["participant_role"]=="student"
    assert next(x for x in (await client.get("/api/v1/boards",headers=pupil)).json() if x["id"]==board_id)["participant_role"]=="student"
    # A teacher account can still complete a pupil assignment on another teacher's board.
    result=await client.post("/api/v1/assignments/"+assignment_id+"/submit",headers=pupil,json={"content":"My answer"})
    assert result.status_code==200,result.text
    assert (await client.post("/api/v1/boards",headers=pupil,json={"title":"My teaching board"})).json()["participant_role"]=="owner"
    forged = deepcopy(doc)
    forged["items"].append({"id":"forged","kind":"quiz","createdBy":str(STUDENT)})
    assert (await client.put(root+"/document",headers=pupil,json={"expected_version":1,"document":forged})).status_code==403
    assert (await client.patch(root+"/document",headers=pupil,json={"expected_version":1,"delta":{"set":{"title":"Changed"}}})).status_code==403
    assert (await client.patch(root,headers=pupil,json={"title":"Changed"})).status_code==403
    assert (await client.delete(root,headers=pupil)).status_code==403
    assert (await client.get(root+"/access",headers=pupil)).status_code==403
    ink={"id":"ink","kind":"pen","createdBy":str(STUDENT)}
    result=await client.patch(root+"/document",headers=pupil,json={"expected_version":1,"delta":{"items":{"upsert":[ink]}}})
    assert result.status_code==200,result.text
    assert (await client.patch(root+"/document",headers=observer,json={"expected_version":2,"delta":{"items":{"upsert":[ink]}}})).status_code==403
    assert (await client.post("/api/v1/account/role/teacher",headers=observer)).status_code==200
    assert (await client.get(root,headers=observer)).json()["participant_role"]=="observer"
    assert (await invite("outsider@example.test","co_teacher")).status_code==200
    assert (await client.get(root,headers=observer)).json()["participant_role"]=="co_teacher"
    result=await client.patch(root+"/document",headers=observer,json={"expected_version":2,"delta":{"items":{"upsert":[{"id":"teacher-quiz","kind":"quiz","createdBy":str(OUTSIDER)}]}}})
    assert result.status_code==200,result.text
    assert (await client.get(root+"/access",headers=observer)).status_code==403

@pytest.mark.asyncio
async def test_guest_can_never_redeem_co_teacher_link(client):
    _, owner=await sign_in(client,"teacher@example.test")
    _, pupil=await sign_in(client,"student@example.test")
    board_id=(await client.post("/api/v1/boards",headers=owner,json={"title":"Guest lesson"})).json()["id"]
    root="/api/v1/boards/"+board_id
    link=(await client.post(root+"/share-links",headers=owner,json={"role":"editor","participant_role":"co_teacher","max_uses":1})).json()
    token=link["token"]
    assert (await client.post("/api/v1/auth/guest",json={"token":token,"name":"Guest"})).status_code==403
    assert (await client.post("/api/v1/share-links/redeem",headers=pupil,json={"token":token})).status_code==403
    assert (await client.get(root+"/share-links",headers=owner)).json()[0]["use_count"]==0
    assert (await client.post("/api/v1/account/role/teacher",headers=pupil)).status_code==200
    result=await client.post("/api/v1/share-links/redeem",headers=pupil,json={"token":token})
    assert result.status_code==200,result.text
    assert result.json()["participant_role"]=="co_teacher"
    student_link=(await client.post(root+"/share-links",headers=owner,json={"role":"editor","participant_role":"student"})).json()
    result=await client.post("/api/v1/auth/guest",json={"token":student_link["token"],"name":"Guest Learner"})
    assert result.status_code==200,result.text
    guest={"Authorization":"Bearer "+result.json()["access_token"]}
    assert (await client.get(root,headers=guest)).json()["participant_role"]=="student"
    diagnostic={"events":[{"event":"revision_presented","version":1,"session_id":"a"*32,"sequence":1}]}
    assert (await client.post(root+"/sync-journal",headers=guest,json=diagnostic)).status_code==200
    assert (await client.get(root+"/sync-journal",headers=guest)).status_code==403
    other_id=(await client.post("/api/v1/boards",headers=owner,json={"title":"Other lesson"})).json()["id"]
    assert (await client.post("/api/v1/boards/"+other_id+"/sync-journal",headers=guest,json=diagnostic)).status_code==404
    assert (await client.post(root+"/sync-journal",headers=guest,json={"events":[{"event":"revision_presented","text":"private content"}]})).status_code==422
    assert (await client.post("/api/v1/account/role/teacher",headers=guest)).status_code==403
    assert (await client.post(root+"/share-links",headers=owner,json={"role":"viewer","participant_role":"co_teacher"})).status_code==422


@pytest.mark.asyncio
async def test_student_and_guest_can_erase_shared_ink_but_not_locked_lesson(client):
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    _, observer = await sign_in(client, "outsider@example.test")
    board_id = (await client.post("/api/v1/boards", headers=owner, json={"title":"Shared ink"})).json()["id"]
    root = "/api/v1/boards/"+board_id
    for email,role,kind in [("student@example.test","editor","student"),("outsider@example.test","viewer","observer")]:
        invite=await client.post(root+"/invitations", headers=owner, json={"email":email,"role":role,"participant_role":kind})
        assert invite.status_code==200, invite.text
    link=(await client.post(root+"/share-links",headers=owner,json={"role":"editor","participant_role":"student"})).json()
    guest=await client.post("/api/v1/auth/guest",json={"token":link["token"],"name":"Guest Learner"})
    assert guest.status_code==200,guest.text
    guest_headers={"Authorization":"Bearer "+guest.json()["access_token"]}
    locked={"id":"lesson","kind":"text","text":"Protected task","locked":True,"createdBy":str(TEACHER)}
    teacher_ink={"id":"shared-pen","kind":"pen","createdBy":str(TEACHER),"points":[{"x":1,"y":2},{"x":3,"y":4}]}
    compact_stroke={"id":"shared-marker","kind":"marker","createdBy":str(TEACHER),"points":[{"x":10,"y":20},{"x":30,"y":40}]}
    document={"version":1,"items":[locked,teacher_ink],"ink":[{"after":1,"stroke":compact_stroke}]}
    saved=await client.put(root+"/document",headers=owner,json={"expected_version":0,"document":document})
    assert saved.status_code==200,saved.text
    for headers in (pupil,guest_headers):
        deleted=await client.patch(root+"/document",headers=headers,json={"expected_version":1,"delta":{"items":{"remove":["lesson"]}}})
        assert deleted.status_code==403,deleted.text
        moved=await client.patch(root+"/document",headers=headers,json={"expected_version":1,"delta":{"items":{"upsert":[{**locked,"x":10}]}}})
        assert moved.status_code==403,moved.text
        lock_ink=await client.patch(root+"/document",headers=headers,json={"expected_version":1,"delta":{"items":{"upsert":[{**teacher_ink,"locked":True}]}}})
        assert lock_ink.status_code==403,lock_ink.text
    erase_delta={"items":{"remove":["shared-pen"]}}
    assert (await client.patch(root+"/document",headers=observer,json={"expected_version":1,"delta":erase_delta})).status_code==403
    erased=await client.patch(root+"/document",headers=pupil,json={"expected_version":1,"delta":erase_delta})
    assert erased.status_code==200,erased.text
    compact_erase=await client.patch(root+"/document",headers=guest_headers,json={"expected_version":2,"delta":{"set":{"ink":[]}}})
    assert compact_erase.status_code==200,compact_erase.text
    actual=(await client.get(root+"/document",headers=owner)).json()
    assert actual["version"]==3
    assert actual["document"]["items"]==[locked] and actual["document"]["ink"]==[]


@pytest.mark.asyncio
async def test_shared_ink_eraser_in_both_directions(client):
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    _, colleague = await sign_in(client, "outsider@example.test")
    board_id = (await client.post("/api/v1/boards",headers=owner,json={"title":"Shared eraser matrix"})).json()["id"]
    root = "/api/v1/boards/"+board_id
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    assert (await client.post("/api/v1/account/role/teacher",headers=colleague)).status_code==200
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"outsider@example.test","role":"editor","participant_role":"co_teacher"})).status_code==200
    link=(await client.post(root+"/share-links",headers=owner,json={"role":"editor","participant_role":"student"})).json()
    guest=(await client.post("/api/v1/auth/guest",json={"token":link["token"],"name":"Guest Learner"})).json()
    guest_headers={"Authorization":"Bearer "+guest["access_token"]}
    locked={"id":"task","kind":"text","createdBy":str(TEACHER),"locked":True,"text":"Keep"}
    doc={"version":1,"items":[locked]}
    assert (await client.put(root+"/document",headers=owner,json={"expected_version":0,"document":doc})).status_code==200
    version=1
    roles=[(owner,str(TEACHER)),(pupil,str(STUDENT)),(colleague,str(OUTSIDER)),(guest_headers,guest["user"]["id"])]
    for writer,writer_id in roles:
        for eraser,eraser_id in roles:
            for kind in ("pen","marker"):
                original={"id":str(uuid4()),"kind":kind,"createdBy":writer_id,"points":[{"x":0,"y":0},{"x":20,"y":0}]}
                response=await client.patch(root+"/document",headers=writer,json={"expected_version":version,"delta":{"items":{"upsert":[original]}}})
                assert response.status_code==200,response.text
                version+=1
                fragment={**original,"id":str(uuid4()),"createdBy":eraser_id,"points":[{"x":0,"y":0},{"x":5,"y":0}]}
                response=await client.patch(root+"/document",headers=eraser,json={"expected_version":version,"delta":{"items":{"remove":[original["id"]],"upsert":[fragment]}}})
                assert response.status_code==200,response.text
                version+=1
                response=await client.patch(root+"/document",headers=writer,json={"expected_version":version,"delta":{"items":{"remove":[fragment["id"]]}}})
                assert response.status_code==200,response.text
                version+=1
    result=(await client.get(root+"/document",headers=owner)).json()
    assert result["document"]["items"]==[locked]
    assert result["version"]==version


@pytest.mark.asyncio
async def test_photo_permissions_and_peer_document_convergence(client):
    from document_delta import apply_delta
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    board_id = (await client.post("/api/v1/boards", headers=owner, json={"title":"Photo lesson"})).json()["id"]
    root = "/api/v1/boards/"+board_id
    url = root+"/document"
    invite = await client.post(root+"/invitations", headers=owner, json={"email":"student@example.test","role":"editor","participant_role":"student"})
    assert invite.status_code == 200, invite.text
    teacher_image = {"id":"teacher-photo","kind":"image","x":0,"y":0,"width":100,"height":100,"createdBy":str(TEACHER)}
    legacy_image = {"id":"legacy-photo","kind":"image"}
    initial = {"version":1,"items":[teacher_image,legacy_image]}
    saved = await client.put(url,headers=owner,json={"expected_version":0,"document":initial})
    assert saved.status_code == 200, saved.text
    crop = {"x":0.1,"y":0.1,"width":0.8,"height":0.8}
    for image in (teacher_image,legacy_image):
        attempt = await client.patch(url,headers=pupil,json={"expected_version":1,"delta":{"items":{"upsert":[{**image,"imageCrop":crop}]}}})
        assert attempt.status_code == 403, attempt.text
    forged = deepcopy(initial)
    forged["items"][0]["imageCrop"] = crop
    assert (await client.put(url,headers=pupil,json={"expected_version":1,"document":forged})).status_code == 403
    assert (await client.patch(url,headers=pupil,json={"expected_version":1,"delta":{"items":{"remove":["teacher-photo"]}}})).status_code == 403
    pupil_photo = {"id":"pupil-photo","kind":"image","createdBy":str(STUDENT)}
    moved = {**teacher_image,"x":40,"width":125}
    changes = [
        (pupil, {"items":{"upsert":[moved,pupil_photo]}}),
        (pupil, {"items":{"upsert":[{**pupil_photo,"imageCrop":crop}]}}),
        (owner, {"items":{"upsert":[{**moved,"imageCrop":crop}]}}),
        (owner, {"items":{"remove":["teacher-photo","legacy-photo"]}}),
    ]
    for version,(headers,delta) in enumerate(changes,1):
        result = await client.patch(url,headers=headers,json={"expected_version":version,"delta":delta})
        assert result.status_code == 200, result.text
    remote = (await client.get(url+"?since_version=1",headers=pupil)).json()
    assert remote["version"] == 5 and remote["base_version"] == 1
    reconstructed = initial
    for patch in remote["patches"]:
        reconstructed = apply_delta(reconstructed,patch)
    final = (await client.get(url,headers=owner)).json()["document"]
    assert reconstructed == final == {"version":1,"items":[{**pupil_photo,"imageCrop":crop}]}
    assert (await client.get(url,headers=pupil)).json()["document"] == final

@pytest.mark.asyncio
async def test_student_all_allowed_object_kinds_and_admin_sync_journal(client):
    _, owner=await sign_in(client,"teacher@example.test")
    _, pupil=await sign_in(client,"student@example.test")
    board_id=(await client.post("/api/v1/boards",headers=owner,json={"title":"Lesson"})).json()["id"]
    root="/api/v1/boards/"+board_id
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    original={"id":"teacher-shape","kind":"shape","createdBy":str(TEACHER),"x":0,"y":0}
    doc={"version":1,"title":"Lesson","items":[original]}
    assert (await client.put(root+"/document",headers=owner,json={"expected_version":0,"document":doc})).status_code==200
    kinds=("sticky","text","shape","image","pdf","connector","comment","fraction","instrument","pen","marker")
    objects=[{"id":"student-"+kind,"kind":kind,"createdBy":str(STUDENT),"x":1,"y":2} for kind in kinds]
    saved=await client.patch(root+"/document",headers=pupil,json={"expected_version":1,"delta":{"items":{"upsert":objects}}})
    assert saved.status_code==200,saved.text
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"]==[original,*objects]
    changed=[{**item,"x":10,"y":11} for item in objects]
    assert (await client.patch(root+"/document",headers=pupil,json={"expected_version":2,"delta":{"items":{"upsert":changed}}})).status_code==200
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"]==[original,*changed]
    assert (await client.patch(root+"/document",headers=pupil,json={"expected_version":3,"delta":{"items":{"remove":[item["id"] for item in changed]}}})).status_code==200
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"]==[original]
    assert (await client.post(root+"/sync-journal",headers=pupil,json={"events":[{"event":"object_change","added":len(objects),"version":1,"session_id":"a"*32,"sequence":1,"occurred_at_ms":123456789,"session_elapsed_ms":12,"build_id":"journal-test","platform":"web"},{"event":"state_checkpoint","version":4,"fingerprint":"a"*16,"local_fingerprint":"a"*16,"pending":False,"session_id":"a"*32,"sequence":2},{"event":"live_delivery_sample","live_type":"ink_motion","count":20,"max_ms":143,"uncertainty_ms":40,"window_ms":5000}]})).status_code==200
    assert (await client.post(root+"/sync-journal",headers=pupil,json={"events":[{"event":"object_change","text":"private lesson"}]})).status_code==422
    assert (await client.post(root+"/sync-journal",headers=pupil,json={"events":[{"event":"state_checkpoint","fingerprint":"raw lesson content"}]})).status_code==422
    assert (await client.get(root+"/sync-journal",headers=pupil)).status_code==403
    async with app.state.pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET is_admin=true WHERE id=$1",TEACHER)
    exported=await client.get(root+"/sync-journal",headers=owner)
    assert exported.status_code==200,exported.text
    payload=exported.json()
    assert payload["schema_version"]==2 and payload["latest_server_version"]==4
    assert payload["client_batch_interval_ms"]==15000 and not payload["possibly_truncated"]
    rows=payload["events"]
    assert any(row.get("occurred_at_ms")==123456789 and row.get("session_id")=="a"*32 and row.get("sequence")==1 for row in rows)
    assert any(row["event"]=="state_checkpoint" and row["fingerprint"]==row["local_fingerprint"] and not row["pending"] for row in rows)
    assert any(row["event"]=="live_delivery_sample" and row["uncertainty_ms"]==40 and row["max_ms"]==143 for row in rows)
    assert any(row["source"]=="server" and row.get("version")==4 and "pool_ms" in row["timings_ms"] and "broadcast_ms" in row["timings_ms"] for row in rows)
    assert any(row["source"]=="client" and row["event"]=="object_change" and row["actor_id"]==str(STUDENT) for row in rows)
    assert any(row["source"]=="server" and row["event"]=="save_ack" and row["version"]==4 for row in rows)

@pytest.mark.asyncio
async def test_student_interactive_teacher_objects_and_locked_content(client):
    _, owner=await sign_in(client,"teacher@example.test")
    _, pupil=await sign_in(client,"student@example.test")
    root="/api/v1/boards/"+(await client.post("/api/v1/boards",headers=owner,json={"title":"Interactive"})).json()["id"]
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    cases=[
      ({"kind":"sticky"},{"stickerInk":[{"id":"s","kind":"pen","points":[{"x":1,"y":2}],"color":"#112233","weight":2}]}),
      ({"kind":"pdf","pdfPage":1},{"pdfPage":2}),
      ({"kind":"instrument","instrumentScale":1},{"instrumentScale":2}),
      ({"kind":"connector","connectorStart":{"x":0,"y":0},"connectorEnd":{"x":1,"y":1}},{"connectorEnd":{"x":2,"y":2}}),
      ({"kind":"graph","graphPurpose":"coordinates","graphPoints":[]},{"graphPoints":[{"x":2,"y":3}],"graphXMin":-20,"graphXMax":20}),
      ({"kind":"graph","graphPurpose":"geometry","graphPoints":[]},{"graphRotationX":20,"graphRotationY":30}),
      ({"kind":"graph","graphFigureId":"chem-periodic"},{"sciencePeriodicHighlights":[1,2],"sciencePeriodicLayout":"long"}),
      ({"kind":"graph","graphFigureId":"physics-motion","graphPoints":[]},{"graphPoints":[{"x":1,"y":2}]}),
    ]
    originals=[{**before,"id":str(i),"createdBy":str(TEACHER),"text":"Teacher material"} for i,(before,after) in enumerate(cases)]
    locked={**originals[0],"id":"locked","locked":True}
    worksheet={"id":"worksheet","kind":"graph","graphPurpose":"geometry","subjectBoardEntries":[],"createdBy":str(TEACHER)}
    assert (await client.put(root+"/document",headers=owner,json={"expected_version":0,"document":{"version":1,"title":"Interactive","items":[*originals,locked,worksheet]}})).status_code==200
    updates=[{**item,**cases[i][1]} for i,item in enumerate(originals)]
    accepted=await client.patch(root+"/document",headers=pupil,json={"expected_version":1,"delta":{"items":{"upsert":updates}}})
    assert accepted.status_code==200,accepted.text
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["items"]==[*updates,locked,worksheet]
    for forbidden in ({**locked,**cases[0][1]},{**updates[1],"text":"Rewritten"},{**worksheet,"graphPoints":[{"x":1,"y":2}]},{**updates[4],"graphFigureId":"different"}):
        result=await client.patch(root+"/document",headers=pupil,json={"expected_version":2,"delta":{"items":{"upsert":[forbidden]}}})
        assert result.status_code==403,result.text


@pytest.mark.asyncio
async def test_board_metadata_permissions_are_role_local_on_all_write_paths(client):
    _, owner = await sign_in(client,"teacher@example.test")
    _, pupil = await sign_in(client,"student@example.test")
    _, peer = await sign_in(client,"outsider@example.test")
    board_id=(await client.post("/api/v1/boards",headers=owner,json={"title":"Original"})).json()["id"]
    root="/api/v1/boards/"+board_id
    org="/api/v1/organization/board"
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"outsider@example.test","role":"viewer","participant_role":"observer"})).status_code==200
    assert (await client.put(root+"/document",headers=owner,json={"expected_version":0,"document":{"version":1,"title":"Original","subject":"math","items":[]}})).status_code==200
    assert (await client.put(org,headers=owner,json={"board_id":board_id,"subject":"math","group_name":"9A"})).status_code==200
    assert (await client.post("/api/v1/account/role/teacher",headers=pupil)).status_code==200
    for denied in (pupil,peer):
        row=(await client.get(root+"/document",headers=owner)).json()
        assert (await client.patch(root,headers=denied,json={"title":"Forbidden"})).status_code==403
        assert (await client.put(org,headers=denied,json={"board_id":board_id,"subject":"Forbidden"})).status_code==403
        for key in ("title","subject"):
            assert (await client.patch(root+"/document",headers=denied,json={"expected_version":row["version"],"delta":{"set":{key:"Forbidden"}}})).status_code==403
            assert (await client.put(root+"/document",headers=denied,json={"expected_version":row["version"],"document":{**row["document"],key:"Forbidden"}})).status_code==403
    assert (await client.post("/api/v1/account/role/teacher",headers=peer)).status_code==200
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"outsider@example.test","role":"editor","participant_role":"co_teacher"})).status_code==200
    renamed=await client.patch(root,headers=peer,json={"title":"Co-teacher"})
    assert renamed.status_code==200,renamed.text
    assert renamed.json()["role"]=="editor" and renamed.json()["participant_role"]=="co_teacher"
    assert (await client.put(org,headers=peer,json={"board_id":board_id,"subject":"physics","group_name":"Forbidden"})).status_code==200
    row=(await client.get(root+"/document",headers=pupil)).json()
    assert row["document"]["title"]=="Co-teacher" and row["document"]["subject"]=="physics"
    organization=(await client.get("/api/v1/organization",headers=owner)).json()["boards"]
    assert next(x for x in organization if x["board_id"]==board_id)["group_name"]=="9A"
    assert (await client.delete(root,headers=peer)).status_code==403
    async with app.state.pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET is_admin=true WHERE id=$1",OUTSIDER)
    renamed=await client.patch(root,headers=peer,json={"title":"Admin"})
    assert renamed.status_code==200,renamed.text
    assert renamed.json()["role"]=="viewer"
    assert (await client.put(org,headers=peer,json={"board_id":board_id,"subject":"chemistry","group_name":"Forbidden"})).status_code==200
    row=(await client.get(root+"/document",headers=owner)).json()
    assert row["document"]["title"]=="Admin" and row["document"]["subject"]=="chemistry"
    saved=await client.patch(root+"/document",headers=owner,json={"expected_version":row["version"],"delta":{"set":{"title":"Owner","subject":"biology"}}})
    assert saved.status_code==200,saved.text
    assert (await client.get(root,headers=pupil)).json()["title"]=="Owner"
    organization=(await client.get("/api/v1/organization",headers=owner)).json()["boards"]
    assert next(x for x in organization if x["board_id"]==board_id)=={"board_id":board_id,"subject":"biology","group_name":"9A"}


@pytest.mark.asyncio
async def test_metadata_permissions_before_first_document_revision(client):
    _, owner = await sign_in(client,"teacher@example.test")
    _, pupil = await sign_in(client,"student@example.test")
    board_id=(await client.post("/api/v1/boards",headers=owner,json={"title":"Empty lesson"})).json()["id"]
    root="/api/v1/boards/"+board_id
    org="/api/v1/organization/board"
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    assert (await client.put(org,headers=owner,json={"board_id":board_id,"subject":"Математика","group_name":"9A"})).status_code==200
    row=(await client.get(root+"/document",headers=pupil)).json()
    assert row["version"]==0 and row["document"] is None and row["initial_subject"]=="Математика"
    doc={"version":1,"title":"Empty lesson","subject":"Математика","items":[]}
    assert (await client.put(root+"/document",headers=pupil,json={"expected_version":0,"document":{**doc,"subject":"Физика"}})).status_code==403
    saved=await client.put(root+"/document",headers=pupil,json={"expected_version":0,"document":doc})
    assert saved.status_code==200,saved.text
    assert (await client.get(root+"/document",headers=owner)).json()["document"]["subject"]=="Математика"
    link=(await client.post(root+"/share-links",headers=owner,json={"role":"editor","participant_role":"student"})).json()
    guest=(await client.post("/api/v1/auth/guest",json={"token":link["token"],"name":"Guest"})).json()
    guest_headers={"Authorization":"Bearer "+guest["access_token"]}
    assert (await client.patch(root,headers=guest_headers,json={"title":"Guest title"})).status_code==403
    assert (await client.put(org,headers=guest_headers,json={"board_id":board_id,"subject":"Guest subject"})).status_code==403
    assert (await client.patch(root+"/document",headers=guest_headers,json={"expected_version":1,"delta":{"set":{"title":"Guest title"}}})).status_code==403
    async with app.state.pool.acquire() as conn:
        await conn.execute("UPDATE board_members SET participant_role=NULL WHERE board_id=$1 AND user_id=$2",UUID(board_id),STUDENT)
    assert (await client.patch(root+"/document",headers=pupil,json={"expected_version":1,"delta":{"set":{"subject":"Legacy bypass"}}})).status_code==403


@pytest.mark.asyncio
async def test_student_normalized_ink_fast_path_preserves_permissions(client):
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    board_id = (await client.post("/api/v1/boards", headers=owner, json={"title": "Ink"})).json()["id"]
    root = "/api/v1/boards/" + board_id
    assert (await client.post(root+"/invitations", headers=owner, json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code == 200
    quiz = {"id":"quiz","kind":"quiz","locked":True,"createdBy":str(TEACHER),"quizQuestions":[]}
    ink = {"id":"a","kind":"pen","createdBy":str(STUDENT)}
    assert (await client.put(root+"/document", headers=owner, json={"expected_version":0,"document":{"version":1,"title":"Ink","items":[quiz]}})).status_code == 200
    async def patch(version, delta, headers=pupil):
        return await client.patch(root+"/document?version_only=true&ink_gesture=a", headers=headers, json={"expected_version":version,"delta":delta})
    # First delta normalizes the board; next ones take the fast route.
    assert (await patch(1, {"items":{"upsert":[ink]}})).status_code == 200
    for bad in (
        {"items":{"upsert":[{"id":"quiz","kind":"pen","createdBy":str(STUDENT)}]}},
        {"items":{"remove":["quiz"]}},
        {"items":{"upsert":[{"id":"forged","kind":"pen","createdBy":str(TEACHER)}]}},
        {"items":{"upsert":[{**ink,"locked":True}]}},
        {"set":{"title":"Spoof"},"items":{"upsert":[ink]}},
    ):
        result = await patch(2,bad)
        assert result.status_code == 403, result.text
    result = await patch(2,{"items":{"upsert":[{**ink,"color":"red"}]}})
    assert result.status_code == 200, result.text
    assert (await patch(2,{"items":{"remove":["a"]}})).status_code == 409
    assert (await patch(3,{"items":{"remove":["a"]}})).status_code == 200
    result = await client.get(root+"/document", headers=owner)
    assert result.json()["document"]["items"] == [quiz]


def test_sync_trace_schema_metadata_only():
    from board_sync_journal import SyncJournalEvent
    from pydantic import ValidationError
    trace={"trace_id":"a"*32+":1","action_at_ms":1800000000000,"sent_at_ms":1800000000020,
           "sender_clock":"server","sender_uncertainty_ms":12,"kind":"ink_motion","phase":"received",
           "sender_id":str(TEACHER),"server_received_at_ms":1800000000050,
           "server_relay_at_ms":1800000000054,"received_at_ms":1800000000090,"receiver_clock":"server",
           "receiver_uncertainty_ms":15}
    row=SyncJournalEvent.model_validate({"event":"action_trace_batch","traces":[trace]})
    assert row.traces[0].trace_id==trace["trace_id"]
    revision={"kind":"document_revision","trace_id":"revision:42","version":42,"phase":"applied","time_ms":1800000000090,"clock":"server","uncertainty_ms":15}
    assert SyncJournalEvent.model_validate({"event":"action_trace_batch","traces":[revision]}).traces[0].version==42
    with pytest.raises(ValidationError):
        SyncJournalEvent.model_validate({"event":"action_trace_batch","traces":[{**trace,"text":"private"}]})
    with pytest.raises(ValidationError):
        SyncJournalEvent.model_validate({"event":"action_trace_batch","traces":[trace]*33})


@pytest.mark.asyncio
async def test_unchanged_legacy_locked_ink_does_not_poison_student_saves(client):
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    board_id = (await client.post("/api/v1/boards",headers=owner,json={"title":"Legacy lesson"})).json()["id"]
    root = "/api/v1/boards/"+board_id
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    legacy={"id":"legacy","kind":"pen","createdBy":str(TEACHER),"locked":True}
    quiz={"id":"quiz","kind":"quiz","createdBy":str(TEACHER),"locked":True,"quizQuestions":[]}
    original={"version":1,"title":"Legacy lesson","ink":[],"items":[legacy,quiz]}
    assert (await client.put(root+"/document",headers=owner,json={"expected_version":0,"document":original})).status_code==200
    stroke={"id":"pupil","kind":"pen","createdBy":str(STUDENT)}
    doc={**original,"items":[legacy,quiz,stroke]}
    result=await client.put(root+"/document",headers=pupil,json={"expected_version":1,"document":doc})
    assert result.status_code==200,result.text
    for tampered in ({**legacy,"color":"red"},{**legacy,"createdBy":str(STUDENT)},{**legacy,"id":"forged"}):
        candidate={**doc,"items":[tampered,quiz,stroke]}
        result=await client.put(root+"/document",headers=pupil,json={"expected_version":2,"document":candidate})
        assert result.status_code==403,result.text
    result=await client.patch(root+"/document?version_only=true&ink_gesture=pupil",headers=pupil,
        json={"expected_version":2,"delta":{"items":{"upsert":[{**stroke,"color":"blue"}]}}})
    assert result.status_code==200,result.text
    final=(await client.get(root+"/document",headers=owner)).json()
    assert final["version"]==3 and final["document"]["items"]==[legacy,quiz,{**stroke,"color":"blue"}]


@pytest.mark.asyncio
async def test_student_guard_reports_exact_denial_without_changing_permissions(client):
    original={"version":1,"title":"Lesson","items":[{"id":"a","kind":"quiz","createdBy":str(TEACHER),"locked":True}]}
    cases=[({**original,"title":"Changed"},"protected_metadata"),
           ({**original,"items":[*original["items"],{"id":"new","kind":"pen","createdBy":str(TEACHER)}]},"new_item_author_or_kind"),
           ({**original,"items":[{**original["items"][0],"text":"forbidden"}]},"protected_object_fields"),
           ({**original,"items":[]},"protected_deletion"),
           (original,None)]
    import json
    async with app.state.pool.acquire() as conn:
        for candidate,reason in cases:
            args=(json.dumps(original),json.dumps(candidate),STUDENT)
            assert await conn.fetchval("SELECT lektrus_private.student_document_delta_denial($1::jsonb,$2::jsonb,$3)",*args)==reason
            assert await conn.fetchval("SELECT lektrus_private.student_document_delta_allowed($1::jsonb,$2::jsonb,$3)",*args)==(reason is None)


@pytest.mark.asyncio
async def test_object_motion_contract_matches_canonical_student_geometry_policy(client):
    """Compare sparse new-engine preparation to the installed legacy SQL guard."""
    import json
    from ink_object_motion import seed_object_pose, prepare_object_translations, project_object_motion

    async with app.state.pool.acquire() as conn:
        for kind in ("text","shape"):
            for author in (str(TEACHER),str(STUDENT),None):
                for locked in (False,True):
                    item={"id":"motion","kind":kind,"createdBy":author,"locked":locked,
                          "x":10,"y":20,"width":100,"height":40,"rotation":30,"text":"Lesson","color":"#123456"}
                    other={"id":"unchanged","kind":"quiz","createdBy":str(TEACHER),"locked":True}
                    before={"version":1,"title":"Lesson","items":[item,other]}
                    pose=seed_object_pose(item)
                    candidate={**item,"x":120,"y":140}
                    after={**before,"items":[candidate,other]}
                    args=(json.dumps(before),json.dumps(after),STUDENT)
                    allowed=await conn.fetchval(
                        "SELECT lektrus_private.student_document_delta_allowed($1::jsonb,$2::jsonb,$3)",*args)
                    assert allowed is (not locked)
                    frames=[{"type":"object_translate","op_id":"move","object_id":"motion",
                             "generation":1,"x":120,"y":140}]
                    if locked:
                        with pytest.raises(PermissionError,match="protected_object"):
                            prepare_object_translations({"motion":pose},frames,role="editor",participant="student")
                    else:
                        updated=prepare_object_translations({"motion":pose},frames,role="editor",participant="student")
                        assert project_object_motion(item,updated["motion"])==candidate
                    # Foreign content, ownership or lock edits are not a motion.
                    for extra in ({"text":"spoof"},{"createdBy":str(STUDENT)},{"locked":not locked}):
                        with pytest.raises(ValueError,match="invalid_object_motion_fields"):
                            prepare_object_translations({"motion":pose},[{**frames[0],**extra}],
                                                        role="editor",participant="student")
                    assert before["items"][0]==item and item["x"]==10


@pytest.mark.asyncio
async def test_named_modern_contour_student_response_and_teacher_fields(client):
    """The teacher's arbitrary worksheet title must not be a role gate."""
    _, owner = await sign_in(client, "teacher@example.test")
    _, pupil = await sign_in(client, "student@example.test")
    _, observer = await sign_in(client, "outsider@example.test")
    board_id = (await client.post("/api/v1/boards",headers=owner,json={"title":"Contour classroom fixture"})).json()["id"]
    root = "/api/v1/boards/" + board_id
    for email,role,participant in [("student@example.test","editor","student"),("outsider@example.test","viewer","observer")]:
        invited=await client.post(root+"/invitations",headers=owner,json={"email":email,"role":role,"participant_role":participant})
        assert invited.status_code==200,invited.text
    link=(await client.post(root+"/share-links",headers=owner,json={"role":"editor","participant_role":"student"})).json()
    guest=await client.post("/api/v1/auth/guest",json={"token":link["token"],"name":"Guest Contour"})
    assert guest.status_code==200,guest.text
    guest_headers={"Authorization":"Bearer "+guest.json()["access_token"]}
    diagram={"kind":"atlas","scope":"geography","mode":"contour","title":"Контурная карта","year":1914,
             "showLabels":False,"showGrid":False,"showEvents":False,"markers":[],"regionId":"world",
             "contourTask":"Раскрасьте страны","contourAssignment":{"allowFill":True,"showBorders":True},
             "contourMarks":[],"contourStrokes":[],"paintedCountries":{}}
    base={"id":"worksheet","kind":"graph","graphFigureId":"contour-atlas","graphPurpose":"geometry","createdBy":str(TEACHER),
          "locked":True,"x":10,"y":20,"width":800,"height":450,"text":diagram["title"],"schoolDiagram":diagram}
    doc={"version":1,"title":"Contour classroom fixture","items":[base]}
    saved=await client.put(root+"/document",headers=owner,json={"expected_version":0,"document":doc})
    assert saved.status_code==200,saved.text
    async def patch(headers,version,item):
        return await client.patch(root+"/document?version_only=true",headers=headers,json={"expected_version":version,"delta":{"items":{"upsert":[item]}}})
    renamed={**base,"text":"География: назови столицы","schoolDiagram":{**diagram,"title":"География: назови столицы"}}
    changed=await patch(owner,1,renamed)
    assert changed.status_code==200,changed.text
    colored={**renamed,"schoolDiagram":{**renamed["schoolDiagram"],"paintedCountries":{"FRA":"#112233"}}}
    assert (await patch(observer,2,colored)).status_code==403
    result=await patch(guest_headers,2,colored)
    assert result.status_code==200,result.text
    colored={**colored,"schoolDiagram":{**colored["schoolDiagram"],"paintedCountries":{"FRA":"#112233","DEU":"#445566"}}}
    result=await patch(pupil,3,colored)
    assert result.status_code==200,result.text
    # A legitimate response combined with forbidden teacher-field changes is
    # rejected, not a bypass. This includes role, figure and type spoofing.
    extra={**colored["schoolDiagram"],"paintedCountries":{**colored["schoolDiagram"]["paintedCountries"],"ESP":"#123456"}}
    attacks=[{**colored,"schoolDiagram":{**extra,key:value}} for key,value in (
        ("title","forged"),("contourTask","forged"),("regionId","asia"),("mode","political"),("scope","history"),
        ("contourAssignment",{"allowFill":False,"showBorders":False}),("showGrid",True),("kind","geo-training"))]
    attacks.extend([{**colored,"schoolDiagram":extra,"graphFigureId":"maps-atlas"},{**colored,"schoolDiagram":extra,"kind":"shape"},
                    {**colored,"schoolDiagram":extra,"createdBy":str(STUDENT)},{**colored,"schoolDiagram":extra,"locked":False}])
    for headers in (pupil,guest_headers):
        for bad in attacks:
            denied=await patch(headers,4,bad)
            assert denied.status_code==403,(denied.status_code,denied.text)
    actual=(await client.get(root+"/document",headers=owner)).json()
    assert actual["version"]==4 and actual["document"]["items"]==[colored]
    for headers in (pupil,guest_headers):
        actual_peer=(await client.get(root+"/document",headers=headers)).json()
        assert actual_peer["version"]==4 and actual_peer["document"]["items"]==[colored]
    # Strictly distinguish trusted existing canonical classroom items from
    # proposed response metadata or a coincidentally named ordinary map.
    import json
    async with app.state.pool.acquire() as conn:
        async def allowed(item):
            previous={**doc,"items":[item]};new={**item,"schoolDiagram":{**item["schoolDiagram"],"paintedCountries":{"FRA":"#112233"}}}
            after={**previous,"items":[new]}
            return await conn.fetchval("SELECT lektrus_private.student_document_delta_allowed($1::jsonb,$2::jsonb,$3)",json.dumps(previous),json.dumps(after),STUDENT)
        assert await allowed(base)
        legacy=deepcopy(base);legacy["schoolDiagram"].pop("scope")
        assert await allowed(legacy)
        for fig,mode,scope in [("maps-atlas","contour","geography"),("history-atlas","contour","geography"),
                               ("contour-atlas","political","geography"),("contour-atlas","contour","history")]:
            wrong={**base,"graphFigureId":fig,"schoolDiagram":{**diagram,"mode":mode,"scope":scope}}
            assert not await allowed(wrong)
        legacy["schoolDiagram"]["title"]="unscoped arbitrary title"
        assert not await allowed(legacy)
