"""Real Chromium contexts + native WebSocket + disposable PostgreSQL.

The ink-only gateway is mounted on a separate test ASGI application. No
production board routes or migrations are used. Timing is input dispatch to
DOM + two frame opportunities, not a physical display/pixel latency claim.
"""
import re
import asyncio
from contextlib import AsyncExitStack
import json
import os
from pathlib import Path
import socket
from time import perf_counter
from uuid import uuid4

import httpx
import pytest
import uvicorn

from app import app
from ink_board_identity import create_ink_authenticator
from ink_test_role_policy import allow_unlocked_test_ink
from ink_test_touch_dispatch import TouchDispatch
from ink_test_observer_geometry import (OBSERVER_STROKE_COVERAGE, OBSERVER_LINE_X, OBSERVER_LINE_Y,
    OBSERVER_CUT_X, OBSERVER_CUT_SWEEP, OBSERVER_ERASER_RADIUS, OBSERVER_PROBE_XS, observer_cut_candidates)
from ink_journal import audit_index, recover, compact, append_batch, MAX_TAIL
from ink_room_registry import InkRoomRegistry
from ink_test_network import calibrate, delayed_port
from ink_test_netem import kernel_netem
from ink_compare_profiles import COMPARISON_PROFILES, SUSTAINED_PROFILE, ComparisonRoutes
from ink_test_phase_trace import PhaseTrace, calibrate_clock
from ink_test_same_operation import same_operation_trace
from ink_test_cpu_layout import H5CpuLayout
from ink_test_classroom import seed_browser_students
from ink_test_guard_browser import GuardWireMetrics, guard_window, guarded_gestures
from ink_test_guard_roles import guarded_role_transitions
import ink_room
from ink_pilot_gateway import InkPilotGateway
from ink_operations import InvalidInkOperation, MAX_LIVE_STROKES
from test_api import client, sign_in, TEACHER, STUDENT
from test_ink_journal import fixture, authorize
from test_ink_operations import begin, finish, translate

pytestmark=pytest.mark.skipif(os.environ.get("LEKTRUS_RUN_BROWSER_SYNC")!="1",
                             reason="isolated Chromium acceptance requires browser CI")
ROOT=Path(__file__).resolve().parent.parent


async def assert_blocked_boardapp_download(page, config, rows, expected_head):
    """Actual browser download; compare memory and untouched IndexedDB bytes."""
    button=page.get_by_role("button",name="Выгрузить несохранённые операции",exact=True)
    async with page.expect_download(timeout=15000) as event:
        await button.click()
    download=await event.value
    assert download.suggested_filename==f"lektrus-recovery-blocked-{config['mixedOrder']['epoch']}.json"
    data=json.loads((await download.path()).read_text(encoding="utf-8"))
    scope={"account":config["author"],"board":config["board"],"writer":config["writer"],
           "epoch":config["mixedOrder"]["epoch"]}
    assert data["format"]=="lektrus-ink-blocked-recovery-v1"
    assert all(data[k]==v for k,v in scope.items())
    assert data["durable"]=={"status":"read","data":{**scope,"batches":rows}}
    memory=data["memory"]
    assert memory["blockedReason"] and memory["sequence"]==expected_head
    assert len(memory["draw"])==1
    draw=memory["draw"][0]
    ops=[op for row in rows for op in json.loads(row["wire"])["operations"]]
    assert ops[0]["type"]=="begin" and ops[-1]["type"]=="finish"
    assert all(op["stroke_id"]==draw["stroke"]["id"] for op in ops)
    assert all(op["type"]=="append" for op in ops[1:-1])
    points=list(ops[0]["points"])
    for op in ops[1:-1]:
        assert op["offset"]==len(points)
        points.extend(op["points"])
    assert len(points)>=2 and len({tuple(p) for p in points})>=2
    assert ops[-1]["offset"]==len(points)==draw["queued"]==draw["stroke"]["count"]
    assert draw["points"]==points and draw["stroke"]["finished"] is True
    assert draw["stroke"]["author"]==config["author"] and "tail" not in draw["stroke"]
    assert config["token"] not in json.dumps(data) and config["url"] not in json.dumps(data)
    assert await page.evaluate("config=>window.networkInk.durableRows(config)",config)==rows


@pytest.mark.asyncio
@pytest.mark.parametrize("background_count,participant_count,sustain_seconds,rtt_ms,jitter_ms,loss_percent,erase_seconds,guarded,mixed",
                         [(*case,False) for case in [(0,2,0,0,0,0,0,False),(1000,5,60,0,0,0,0,False),(2700,5,300,0,0,0,0,False),
                          (5000,5,60,0,0,0,0,False),(9995,5,60,0,0,0,0,False),
                          (2700,5,60,80,0,0,0,False),(2700,5,60,150,15,0,0,False),(2700,5,60,80,0,1,0,False),
                          (2700,30,60,0,0,0,0,False),(2700,5,0,0,0,0,300,False),
                          (2700,30,60,0,0,0,0,True), (2700,2,60,0,0,0,0,False),
                          (2700,2,60,80,0,0,0,False)]]+[(1000,2,0,0,0,0,0,False,True)],
                         ids=["empty-two","loaded-1k-five-1min","loaded-five-5min","loaded-5k-five-1min",
                              "loaded-10k-total-five-1min","loaded-2700-rtt80","loaded-2700-rtt150-jitter15",
                              "loaded-2700-kernel-rtt80-loss1","loaded-2700-thirty-1min",
                              "loaded-2700-erase-five-5min","guarded-2700-thirty-1min",
                              "loaded-2700-two-1min","loaded-2700-two-rtt80-1min","mixed-1k-two"])
async def test_two_real_ink_browser_sessions(client,tmp_path,monkeypatch,background_count,participant_count,sustain_seconds,
                                             rtt_ms,jitter_ms,loss_percent,erase_seconds,guarded,mixed,same_operation_trace):
    from fastapi import FastAPI, WebSocket
    from playwright.async_api import async_playwright

    print(f"ink scenario: {background_count} background strokes, {participant_count} contexts, "
          f"{sustain_seconds}s drawing, {erase_seconds}s erasing, RTT {rtt_ms}ms, jitter {jitter_ms}ms, loss {loss_percent}%, guards {guarded}",flush=True)
    # The stream-delay cases use separate application echo calibration.
    # The kernel-loss case instead samples the actual browser TCP sockets.
    network={"configured_rtt_ms":rtt_ms,"one_way_jitter_ms":jitter_ms,
             "configured_loss_percent":loss_percent,
             "echo_rtt_ms":await calibrate(rtt_ms,jitter_ms) if rtt_ms and not loss_percent else None,
             "kernel":{} if loss_percent else None}
    # Use the same correlated point oracle for the individual-lesson and
    # classroom profiles. The original 80ms five-context trace is unchanged.
    phase_trace=PhaseTrace(participant_count=participant_count) if (
        (rtt_ms==80 and jitter_ms==0 and not loss_percent)
        or (participant_count in (2,30) and sustain_seconds==60 and not rtt_ms)) else None
    if phase_trace:
        phase_trace.install(monkeypatch,ink_room)
    board=await fixture(client,writer_mode=None if mixed else "isolated_test")
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,student_headers=await sign_in(client,"student@example.test")
    spectators=[]
    for uid,email in await seed_browser_students(pool,board,TEACHER,STUDENT,participant_count):
        auth,_=await sign_in(client,email)
        spectators.append((uid,auth,"#336699"))
    print(f"ink classroom fixture: {participant_count} authenticated accounts; "
          f"owner plan {'pro' if participant_count>6 else 'free'}",flush=True)
    # Real indexed geometry, journal and SVG nodes, with 20 points each.
    # Background rows start below the gesture area; many are off viewport.
    seed_tail=0
    for start in range(0,0 if mixed else background_count,16):
        operations=[]
        for i in range(start,min(start+16,background_count)):
            key=f"load-base-{i}"
            x,y=10+(i%90)*8,460+(i//90)*4
            points=[[x+j/4,y+j%2] for j in range(20)]
            operations.extend([begin(key,key+"-begin",points),finish(key,key+"-end",20)])
        await append_batch(pool,board,TEACHER,operations,authorize=authorize)
        seed_tail+=len(operations)
        # Seeding precedes the room's automatic compactor. Use the same
        # half-tail threshold; never increase/bypass the journal's hard cap.
        if seed_tail>=MAX_TAIL//2:
            await compact(pool,board)
            seed_tail=0
    if background_count and not mixed:
        await compact(pool,board)
    mixed_config=None
    if mixed:
        from ink_protocol_fence import set_legacy_freeze
        from ink_legacy_backfill import backfill_frozen_ink, read_frozen_mixed_projection
        from ink_frozen_activation import activate_frozen_import
        legacy_items=[{"id":"mixed-back","kind":"text","text":"Back\nsecond","x":20,"y":30,"width":200,"height":60,"fontSize":18,"textList":"bullet","groupId":"static-group","locked":True},
                      {"id":"mixed-front","kind":"shape","shapeType":"triangle","color":"#6064d4","text":"","x":100,"y":30,"width":100,"height":80,"groupId":"static-group"},
                      {"id":"mixed-hidden","kind":"text","text":"Hidden static fixture","x":300,"y":30,"width":100,"height":50,"hidden":True,"locked":True},
                      {"id":"mixed-sticky","kind":"sticky","text":"Plain note <safe>","color":"#f2df77","x":580,"y":60,"width":150,"height":90,"fontSize":18,"fontWeight":"bold","textAlign":"center","groupId":"static-group","locked":True,"rotation":90,
                       "stickerInk":[{"id":"sticker-marker","kind":"marker","color":"#aa3300","weight":0.1,"points":[{"x":-0.2,"y":0.25},{"x":1.2,"y":0.75}]},
                                     {"id":"sticker-dot","kind":"pen","color":"#123456","weight":0.05,"points":[{"x":0.5,"y":0.5}]}]},
                      {"id":"mixed-frame","kind":"frame","text":"Lesson frame","color":"#396a90","x":560,"y":50,"width":190,"height":130,"notes":"Keep speaker notes","presentationOrder":2}]
        import io
        from PIL import Image
        monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path/"mixed-assets"))
        # Two visibly distinct halves: crop must paint only the blue half.
        bitmap=Image.new("RGB",(4,2),(255,0,0))
        bitmap.paste((0,0,255),(2,0,4,2))
        raster_file=io.BytesIO();bitmap.save(raster_file,format="PNG")
        raster_bytes=raster_file.getvalue()
        raster_url=f"/api/v1/boards/{board}/assets/mixed-photo"
        uploaded=await client.post(raster_url,headers={**owner,"Content-Type":"image/png"},content=raster_bytes)
        assert uploaded.status_code==201,uploaded.text
        raster={"id":"mixed-image","kind":"image","assetId":"mixed-photo","name":"fixture.png",
            "mime":"image/png","text":"","x":320,"y":160,"width":72,"height":72,
            "imageSourceAspect":2,"imageCrop":{"x":.5,"y":0,"width":.5,"height":1},"locked":True}
        legacy_items.extend([raster,{**raster,"id":"mixed-hidden-image","hidden":True}])
        old_ink=[]
        for i in range(background_count):
            key=f"load-base-{i}"
            x,y=10+(i%90)*8,460+(i//90)*4
            old_ink.append({"after":1,"stroke":{"id":key,"kind":"pen","createdBy":str(TEACHER),
                "x":x,"y":y,"width":5,"height":2,"weight":4,"color":"#123456","text":"",
                "points":[{"x":j/4,"y":j%2} for j in range(20)]}})
        retained=[
            {"id":"mixed-marker","kind":"marker","groupId":"static-group","createdBy":str(STUDENT),
             "x":410,"y":25,"width":40,"height":20,"rotation":90,"weight":8,"color":"#aa3300","text":"",
             "points":[{"x":2,"y":3},{"x":38,"y":17}]},
            {"id":"mixed-dot","kind":"pen","groupId":"static-group","createdBy":str(TEACHER),
             "x":470,"y":30,"width":10,"height":10,"rotation":0,"weight":6,"color":"#123456","text":"",
             "points":[{"x":5,"y":5}]},
            {"id":"mixed-hidden-ink","kind":"pen","hidden":True,"createdBy":str(TEACHER),
             "x":500,"y":30,"width":20,"height":10,"rotation":-37,"weight":4,"color":"#123456","text":"",
             "points":[{"x":0,"y":0},{"x":20,"y":10}]}]
        old_ink.extend({"after":len(legacy_items),"stroke":stroke} for stroke in retained)
        reserved_ids=tuple(item["id"] for item in legacy_items)+tuple(stroke["id"] for stroke in retained)
        response=await client.put(f"/api/v1/boards/{board}/document",headers=owner,
            json={"expected_version":0,"document":{"version":1,"title":"Mixed acceptance",
                "view":{"x":0,"y":0,"zoom":1},"items":legacy_items,"ink":old_ink}})
        assert response.status_code==200,response.text
        owner_doc=await client.get(f"/api/v1/boards/{board}/document",headers=owner)
        student_doc=await client.get(f"/api/v1/boards/{board}/document",headers=student_headers)
        assert owner_doc.status_code==student_doc.status_code==200
        saved=owner_doc.json()
        assert saved["version"]==1 and saved["document"]==student_doc.json()["document"]
        import asyncpg
        async with pool.acquire() as conn:
            await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
        token=teacher["access_token"]
        assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
        assert await backfill_frozen_ink(pool,board,token,expected_version=1)
        projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
        grant=await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=projection["source_digest"])
        imported=[entry["id"] for entry in grant["order"]["entries"] if entry["layer"]=="ink"]
        assert imported==[f"load-base-{i}" for i in range(background_count)]
        assert [e["id"] for e in grant["order"]["entries"]]==["mixed-back",*imported,*reserved_ids[1:]]
        assert (await recover(pool,board)).point_count==background_count*20
        async with pool.acquire() as conn:
            with pytest.raises(asyncpg.PostgresError,match="legacy_protocol_frozen"):
                await conn.execute("UPDATE board_documents SET version=version WHERE board_id=$1",board)
        from ink_pilot_source_grant import read_imported_pilot_config
        mixed_config=await read_imported_pilot_config(pool,board,token)
        assert mixed_config==await read_imported_pilot_config(pool,board,student["access_token"])
        assert mixed_config["document"]==saved["document"] and mixed_config["importedInkIds"]==imported
        assert mixed_config["epoch"]==grant["epoch"]
        # All frozen objects retain reserved identity, even hidden ones.
        # A forged begin cannot turn any of them into editable ink.
        protected_snapshot=(await recover(pool,board)).snapshot()
        for key in reserved_ids:
            with pytest.raises(PermissionError,match="protected_object"):
                await append_batch(pool,board,TEACHER,[begin(key,"static-collision-"+key)],authorize=authorize,pilot_epoch=grant["epoch"])
        assert (await recover(pool,board)).snapshot()==protected_snapshot
        async with pool.acquire() as conn:
            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",board)==0
            assert {row["object_id"]:row["guard_type"] for row in await conn.fetch(
                "SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1",board)}=={
                    key:"nonink" for key in reserved_ids}
        async def assert_static_slots(surface):
            assert await surface.locator('[data-mixed-layer="legacy"]').count()==len(reserved_ids)
            for key in ("mixed-back","mixed-front"):
                slot=surface.locator(f'[data-mixed-id="{key}"]')
                assert await slot.get_attribute("data-mixed-group")=="static-group"
                assert await slot.locator(f'[data-board-pilot-object="{key}"]').count()==1
            hidden=surface.locator('[data-mixed-id="mixed-hidden"]')
            assert await hidden.count()==1 and await hidden.get_attribute("display")=="none"
            assert await hidden.locator("*").count()==0
            assert await surface.locator('[data-board-pilot-object="mixed-back"] .object-lock-badge').count()==1
            assert await surface.locator('[data-board-pilot-object="mixed-front"] .object-lock-badge').count()==0
            for key,kind in (("mixed-marker","marker"),("mixed-dot","pen")):
                slot=surface.locator(f'[data-mixed-id="{key}"]')
                assert await slot.get_attribute("data-mixed-group")=="static-group"
                assert await slot.locator(f'[data-retained-ink="{kind}"]').count()==1
                assert await slot.locator('[data-ink-id]').count()==0
            hidden_ink=surface.locator('[data-mixed-id="mixed-hidden-ink"]')
            assert await hidden_ink.get_attribute("display")=="none" and await hidden_ink.locator("*").count()==0
            marker=surface.locator('[data-board-pilot-object="mixed-marker"]')
            assert await marker.get_attribute("opacity")=="0.32"
            line=marker.locator("polyline")
            assert await line.get_attribute("points")=="2,3 38,17"
            assert await line.get_attribute("stroke-width")=="8"
            assert await line.get_attribute("stroke")=="#aa3300"
            world=await marker.evaluate("""g=>{const m=g.transform.baseVal.consolidate().matrix;
                return Array.from(g.querySelector("polyline").points,p=>{
                    const q=new DOMPoint(p.x,p.y).matrixTransform(m);return [q.x,q.y]})}""")
            assert world==[[437,17],[423,53]]
            dot=surface.locator('[data-board-pilot-object="mixed-dot"]')
            assert await dot.get_attribute("opacity")=="1"
            assert await dot.locator("circle").get_attribute("r")=="3"
            note=surface.locator('[data-board-pilot-object="mixed-sticky"]')
            assert await note.locator(".text-display").text_content()=="Plain note <safe>"
            assert await note.locator(".text-display").evaluate("e=>getComputedStyle(e).fontWeight")=="700"
            assert await note.evaluate("e=>getComputedStyle(e).backgroundColor")=="rgb(242, 223, 119)"
            assert await note.locator(".object-lock-badge").count()==1
            assert await note.locator("safe").count()==0
            nested=note.locator('[data-sticker-ink="sticker-marker"]')
            assert await nested.get_attribute("opacity")=="0.32"
            line=nested.locator("polyline")
            assert await line.get_attribute("points")=="-30,22.5 180,67.5"
            assert await line.get_attribute("stroke-width")=="9"
            assert await line.get_attribute("stroke-linecap")=="round"
            assert await note.locator('[data-sticker-ink="sticker-dot"] circle').get_attribute("r")=="2.25"
            assert await note.locator("[data-ink-id]").count()==0
            assert await note.locator(".sticker-ink-layer").evaluate("e=>getComputedStyle(e).overflow")=="visible"
            frame=surface.locator('[data-board-pilot-object="mixed-frame"]')
            assert await frame.locator(".frame-title").text_content()=="Lesson frame"
            assert await frame.evaluate("e=>getComputedStyle(e).borderTopColor")=="rgb(57, 106, 144)"
            assert await frame.evaluate("""e=>{const s=getComputedStyle(e),title=e.querySelector(".frame-title");
                return s.backgroundColor!=="rgb(255, 255, 255)"&&parseFloat(getComputedStyle(title).top)<0&&
                       getComputedStyle(e.parentElement).overflow==="visible"}""")
            assert await frame.locator("button,input,textarea").count()==0
            hidden_image=surface.locator('[data-mixed-id="mixed-hidden-image"]')
            assert await hidden_image.get_attribute("display")=="none" and await hidden_image.locator("*").count()==0
            visible=surface.locator('[data-board-pilot-object="mixed-image"] img[data-pilot-raster-id="mixed-photo"]')
            assert await visible.count()==1
            pixels=await visible.evaluate("""async img=>{
                await img.decode();const c=document.createElement("canvas");c.width=4;c.height=2;
                const ctx=c.getContext("2d");ctx.drawImage(img,0,0);
                return {src:img.getAttribute("src"),width:img.naturalWidth,height:img.naturalHeight,
                    left:Array.from(ctx.getImageData(0,0,1,1).data),right:Array.from(ctx.getImageData(3,0,1,1).data),
                    crop:[img.style.left,img.style.width]};
            }""")
            assert pixels["src"].startswith("blob:") and (pixels["width"],pixels["height"])==(4,2)
            assert pixels["left"]==[255,0,0,255] and pixels["right"]==[0,0,255,255]
            assert pixels["crop"]==["-100%","200%"]
        print("Frozen legacy source imported and activated: exact identities, order, original document retained",flush=True)
    print(f"ink scene prepared: {background_count} background strokes, mixed={mixed}",flush=True)
    # Keep the Vite fixture and ASGI gateway on separate loopback ports.
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1",0))
        web_port=reservation.getsockname()[1]
    origin=f"http://127.0.0.1:{web_port}"
    url=origin+"/tests/fixtures/ink-vnext-network.html"
    registry=InkRoomRegistry(pool,max_rooms=1,max_connections=participant_count+1,max_room_connections=participant_count+1,
                             room_options={"poll_seconds":.05,"send_timeout":3})

    authenticate=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink)

    gateway=InkPilotGateway(registry,boards=frozenset({board}),allowed_origins=frozenset({origin}),
                            authenticate=authenticate,require_frozen_legacy=mixed)
    isolated=FastAPI()
    @isolated.websocket("/ink")
    async def route(ws: WebSocket):
        await gateway.serve(ws,board)
    if mixed:
        # Test-only mount: actual legacy HTTP routes, same disposable DB.
        from fastapi import Header, HTTPException
        from fastapi.responses import JSONResponse
        from ink_pilot_source_grant import read_controlled_writer_entry
        @isolated.get("/test/writer-admission")
        async def controlled_admission(authorization: str = Header(default="")):
            if not authorization.startswith("Bearer "):
                raise HTTPException(401,"Admission denied")
            try:
                entry=await read_controlled_writer_entry(pool,board,authorization[7:])
            except (ValueError, PermissionError):
                raise HTTPException(409,"Admission unavailable")
            return JSONResponse(entry,headers={"Cache-Control":"no-store"})
        from fastapi.middleware.cors import CORSMiddleware
        isolated.add_middleware(CORSMiddleware,allow_origins=[origin],
            allow_methods=["GET","PUT","OPTIONS"],allow_headers=["Authorization","Content-Type","X-Lektrus-Rollback-Grant"])
        isolated.mount("/",app)

    cpu_layout=H5CpuLayout(os.environ.get("LEKTRUS_H5_CPU_LAYOUT","shared") if participant_count==30 else "shared")
    async with AsyncExitStack() as resources:
        resources.enter_context(cpu_layout)
        listener=resources.enter_context(socket.socket())
        listener.bind(("127.0.0.1",0))
        listener.listen(128)
        port=listener.getsockname()[1]
        netem=None
        if loss_percent:
            # Do not proxy or discard stream bytes. The kernel delivers/retransmits
            # native TCP data while only the isolated gateway port is impaired.
            assert jitter_ms==0
            netem=resources.enter_context(kernel_netem(port,rtt_ms,loss_percent))
        else:
            port=await resources.enter_async_context(delayed_port(port,rtt_ms,jitter_ms))
        ws_url=f"ws://127.0.0.1:{port}/ink"
        server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
        server.install_signal_handlers=lambda:None
        server_task=asyncio.create_task(server.serve(sockets=[listener]))
        vite=None
        log_path=tmp_path/"vite-ink.log"
        with log_path.open("wb") as log:
            try:
                with cpu_layout.children():
                    vite=await asyncio.create_subprocess_exec("node","node_modules/vite/bin/vite.js",
                        "--host","127.0.0.1","--port",str(web_port),"--strictPort",cwd=ROOT,
                        stdout=log,stderr=asyncio.subprocess.STDOUT)
                async with httpx.AsyncClient(timeout=2) as http:
                    for _ in range(150):
                        if server_task.done():
                            await server_task
                            pytest.fail("gateway exited")
                        if vite.returncode is not None:
                            pytest.fail(log_path.read_text())
                        try:
                            if server.started and (await http.get(url)).status_code==200:
                                break
                        except httpx.HTTPError:
                            pass
                        await asyncio.sleep(.1)
                    else:
                        pytest.fail("gateway/Vite startup failed: "+log_path.read_text())
                async with cpu_layout.playwright(async_playwright()) as pw:
                    browser=await pw.chromium.launch(args=["--no-sandbox","--disable-dev-shm-usage",
                        "--disable-background-timer-throttling","--disable-renderer-backgrounding",
                        "--disable-backgrounding-occluded-windows"])
                    pages=[]
                    try:
                        contexts=[await browser.new_context(viewport={"width":800,"height":600}) for _ in range(participant_count)]
                        pages=[await c.new_page() for c in contexts]
                        a,b=pages[:2]
                        guard_metrics=[GuardWireMetrics() for _ in pages] if guarded else []
                        for metric,page in zip(guard_metrics,pages):
                            metric.attach(page)
                        guard_evidence=None
                        configs=[{"author":str(uid),"board":str(board),"writer":"browser-writer","url":ws_url,
                                  "token":auth["access_token"],"color":color,"guardMetadata":guarded,"mixedOrder":mixed_config}
                                 for uid,auth,color in [(TEACHER,teacher,"#123456"),(STUDENT,student,"#aa3300"),*spectators]]
                        async def open_page(page,config):
                            await page.goto(url)
                            await page.wait_for_function("window.networkInk")
                            await page.evaluate("config=>window.networkInk.open(config)",config)
                            await page.wait_for_function("window.networkInk.status()?.writable",timeout=15000)
                            if mixed:
                                await page.wait_for_function("window.networkInk.mixedReady()",timeout=15000)
                                assert await page.locator('[data-board-pilot-object="mixed-back"] .text-list-line').count()==2
                                assert await page.locator('[data-board-pilot-object="mixed-front"] .shape-vector path').count()==1
                                await assert_static_slots(page)
                        assert len({config["author"] for config in configs})==participant_count
                        assert len({config["token"] for config in configs})==participant_count
                        # The classroom case targets sustained concurrency, not a
                        # 30-way cold snapshot burst. Admit in bounded waves, then
                        # keep all independent browser contexts connected.
                        if participant_count==30:
                            for start in range(0,participant_count,5):
                                await asyncio.gather(*(open_page(page,config) for page,config in
                                    zip(pages[start:start+5],configs[start:start+5])))
                                print(f"ink classroom admission: {start+5}/{participant_count}",flush=True)
                        else:
                            await asyncio.gather(*(open_page(page,config) for page,config in zip(pages,configs)))
                        # A full nested Playwright argument expands every
                        # coordinate into protocol value descriptors. That
                        # Python serialization shares this test's ASGI loop.
                        # Transfer canonical JSON text instead; keep every
                        # coordinate and decode outside the server event loop.
                        initial_json=await a.evaluate("JSON.stringify(window.networkInk.view())")
                        initial=await asyncio.to_thread(json.loads,initial_json)
                        assert len(initial)==background_count
                        for page in pages:
                            await page.wait_for_function("n=>window.networkInk.dom().length===n",arg=background_count)
                            assert await page.evaluate("JSON.stringify(window.networkInk.view())")==initial_json
                        def pool_window():
                            values=registry._entries[board].room.metrics()
                            return {"timings":{key:value for key,value in values["timings"].items()
                                               if key.startswith(("read_","send_"))},
                                    "attempts":{key:value["count"] for key,value in values["attempts"].items()}}
                        async def assert_classroom_online():
                            stats=gateway.stats()
                            assert stats["connections"]==participant_count,stats
                            assert stats["socket_tasks"]==participant_count,stats
                            assert stats["handshakes"]==0 and stats["active_rooms"]==1,stats
                            assert all(await asyncio.gather(*(page.evaluate("""()=>{
                                const s=window.networkInk.status();
                                return s.state==='online'&&s.recovered&&s.writable
                            }""") for page in pages)))
                            return stats
                        classroom=None
                        if participant_count==30:
                            classroom={"admitted":await assert_classroom_online(),
                                       "pool_max_size":pool.get_max_size(),"online_checkpoints":0,
                                       "cpu_layout":cpu_layout.metadata()}
                        print(f"ink all {participant_count} contexts admitted and scene matched",flush=True)
                        pool_windows={"admitted":pool_window()}
                        if netem:
                            network["kernel"]["admitted"]=netem.snapshot()
                            assert network["kernel"]["admitted"]["tcp_endpoints"]>=2*participant_count
                        async def assert_mixed():
                            if not mixed:
                                return None
                            from ink_mixed_order import read_mixed_wire_order
                            from app import board_access
                            async def read_access(conn,target,actor):
                                await board_access(conn,target,actor)
                            async with pool.acquire() as conn:
                                result=await read_mixed_wire_order(conn,board,TEACHER,authorize=read_access)
                            assert result["status"]=="ready"
                            committed=result["order"]
                            for page in pages:
                                await page.wait_for_function("""expected=>window.networkInk.mixedReady()&&
                                    window.networkInk.mixedOrder()?.revision===expected.revision&&
                                    window.networkInk.mixedOrder()?.legacyVersion===expected.legacyVersion&&
                                    JSON.stringify(window.networkInk.mixedDom())===JSON.stringify(expected.entries)""",
                                    arg=committed,timeout=15000)
                                assert await page.evaluate("window.networkInk.errors()")==[]
                            return committed
                        mixed_initial=await assert_mixed()
                        async def view(page):
                            return await page.evaluate("window.networkInk.view(false)")
                        async def all_peers(strokes,removed=()):
                            await asyncio.gather(*(page.wait_for_function("""({strokes,removed})=>
                              JSON.stringify(window.networkInk.view(false))===JSON.stringify(strokes)&&
                              window.networkInk.probe(strokes.map(s=>s.id)).every(s=>s&&s.drawn)&&
                              removed.every(id=>window.networkInk.absent(id))""",
                              arg={"strokes":strokes,"removed":list(removed)},timeout=15000) for page in pages))
                        def geometry(strokes):
                            # Redo may allocate new fragment IDs/generations.
                            return sorted(json.dumps({k:v for k,v in s.items() if k not in ("id","generation")},
                                                     sort_keys=True) for s in strokes)
                        async def settled(page):
                            await page.wait_for_function("""()=>{
                              const s=window.networkInk.status();
                              return s.writable&&!s.pointer&&!s.pendingDraw&&!s.move&&!s.erase&&!s.history.pending&&!s.inFlight
                            }""",timeout=15000)
                        async def matching():
                            await asyncio.gather(settled(a),settled(b))
                            for _ in range(150):
                                x,y=await asyncio.gather(view(a),view(b))
                                if x==y:
                                    state=await recover(pool,board)
                                    if (len(x)+background_count==len(state._strokes) and all(
                                        state.get(v["id"]) is not None and v["generation"]==state.get(v["id"]).generation and
                                        v["finished"]==state.get(v["id"]).finished and
                                        v["points"]==[list(p) for p in state.get(v["id"]).raw_points()] and
                                        v["translation"]==list(state.get(v["id"]).translation) for v in x)):
                                        await assert_mixed()
                                        return x
                                await asyncio.sleep(.05)
                            pytest.fail("browser/store mismatch")
                        async def wait_peer(page,author,count,finished=False):
                            await page.wait_for_function("""([author,count,finished])=>window.networkInk.view(false).some(
                              s=>s.author===author&&s.points.length>=count&&s.finished===finished)""",
                                arg=[author,count,finished],timeout=10000)
                            stroke=next(s for s in await view(page) if s["author"]==author and s["finished"]==finished)
                            await page.wait_for_function("id=>window.networkInk.dom().some(s=>s.id===id)",arg=stroke["id"])
                            if mixed:
                                await page.wait_for_function("""([id,n])=>{
                                    const s=window.networkInk.probe([id])[0];
                                    return s&&s.count>=n&&s.drawn;
                                }""",arg=[stroke["id"],count],timeout=10000)
                            assert await page.evaluate("([id,n])=>window.networkInk.painted(id,n)",[stroke["id"],count])
                            return stroke["id"]
                        # Keep both buttons held. Bidirectional effects must
                        # arrive before either browser finishes the stroke.
                        await asyncio.gather(a.mouse.move(50,80),b.mouse.move(50,240))
                        # Initial full-scene comparisons are outside the timed
                        # gesture. Recheck admission after that work, not only
                        # when the initial snapshot first became writable.
                        await asyncio.gather(*(settled(page) for page in pages))
                        if mixed:
                            await a.evaluate("window.networkInk.holdMixedSubmits()")
                        await asyncio.gather(a.mouse.down(),b.mouse.down())
                        assert await asyncio.gather(a.evaluate("window.networkInk.status().pointer"),
                                                    b.evaluate("window.networkInk.status().pointer"))==["draw","draw"]
                        started=perf_counter()
                        await asyncio.gather(a.mouse.move(80,80),b.mouse.move(80,240))
                        if mixed:
                            # Hold the real outbound submit briefly: own ink must
                            # already paint even though no server begin exists.
                            pending_id=next(s["id"] for s in await view(a) if s["author"]==str(TEACHER))
                            await a.wait_for_function("""id=>window.networkInk.localPendingNode(id)&&
                                window.networkInk.probe([id])[0]?.drawn""",arg=pending_id,timeout=5000)
                            assert await b.evaluate("id=>window.networkInk.absent(id)",pending_id)
                            await a.evaluate("id=>window.networkInk.rememberLocalNode(id)",pending_id)
                            await a.evaluate("window.networkInk.releaseMixedSubmits()")
                            # Exclude artificial withholding from the peer latency sample.
                            started=perf_counter()
                        aid,bid=await asyncio.gather(wait_peer(b,str(TEACHER),2),wait_peer(a,str(STUDENT),2))
                        if mixed:
                            assert aid==pending_id
                            await a.wait_for_function("id=>window.networkInk.adoptedLocalNode(id)",arg=aid,timeout=10000)
                        first_ms=(perf_counter()-started)*1000
                        if mixed:
                            await assert_mixed()
                            request_counts=await asyncio.gather(*(page.evaluate("window.networkInk.mixedRequests()") for page in pages))
                        samples=[first_ms]
                        for step in range(1,9):
                            started=perf_counter()
                            await asyncio.gather(a.mouse.move(80+step*20,80),b.mouse.move(80+step*20,240))
                            await asyncio.gather(wait_peer(b,str(TEACHER),2+step),wait_peer(a,str(STUDENT),2+step))
                            samples.append((perf_counter()-started)*1000)
                        assert await asyncio.gather(a.evaluate("window.networkInk.status().pointer"),b.evaluate("window.networkInk.status().pointer"))==["draw","draw"]
                        # Continuous input burst with no peer/ACK wait between
                        # samples. The paced round above cannot expose an
                        # accumulating outgoing queue or delayed peer repaint.
                        started=perf_counter()
                        for step in range(64):
                            await asyncio.gather(a.mouse.move(260+step,80+step%2),
                                                 b.mouse.move(260+step,240+step%2))
                        await asyncio.gather(wait_peer(b,str(TEACHER),74),
                                             wait_peer(a,str(STUDENT),74))
                        burst_ms=(perf_counter()-started)*1000
                        if mixed:
                            assert await asyncio.gather(*(page.evaluate("window.networkInk.mixedRequests()") for page in pages))==request_counts
                        if netem:
                            network["kernel"]["after_burst"]=netem.snapshot()
                        assert await asyncio.gather(a.evaluate("window.networkInk.status().pointer"),
                                                    b.evaluate("window.networkInk.status().pointer"))==["draw","draw"]
                        await asyncio.gather(a.mouse.up(),b.mouse.up())
                        strokes=await matching()
                        assert len(strokes)==2 and all(s["finished"] and len(s["points"])==74 for s in strokes)
                        for stroke in strokes:
                            y=80 if stroke["author"]==str(TEACHER) else 240
                            assert stroke["points"]==([[50,y],[80,y]]+
                                [[80+step*20,y] for step in range(1,9)]+
                                [[260+step,y+step%2] for step in range(64)])
                        # Group motion visible before mouse-up, then exact durable end.
                        await a.evaluate("ids=>window.networkInk.move(ids)",[aid,bid])
                        if mixed:
                            await a.evaluate("window.networkInk.holdMixedSubmits()")
                        await a.mouse.move(80,80);await a.mouse.down();await a.mouse.move(100,100)
                        if mixed:
                            await a.wait_for_function("ids=>window.networkInk.localMovePreview(ids,20,20)",arg=[aid,bid],timeout=5000)
                            assert await b.evaluate("ids=>window.networkInk.probe(ids).every(s=>s.translation[0]===0&&s.translation[1]===0)",[aid,bid])
                            await a.evaluate("window.networkInk.releaseMixedSubmits()")
                        await asyncio.gather(*(page.wait_for_function("""ids=>
                          window.networkInk.probe(ids).every(s=>s&&s.translation[0]===20&&s.translation[1]===20&&
                            s.transform==='translate(20 20) rotate(0)')""",
                          arg=[aid,bid],timeout=10000) for page in pages))
                        assert await a.evaluate("window.networkInk.status().pointer")=="move"
                        await a.mouse.move(110,110);await a.mouse.up()
                        assert all(s["translation"]==[30,30] for s in await matching())
                        # Erase a section of the other participant's stroke.
                        await b.evaluate("window.networkInk.cut(5)")
                        if mixed:
                            await b.evaluate("window.networkInk.holdMixedSubmits()")
                        await b.mouse.move(150,90);await b.mouse.down();await b.mouse.move(150,130)
                        if mixed:
                            await b.wait_for_function("id=>window.networkInk.localCutPreview(id)",arg=aid,timeout=5000)
                            assert not await a.evaluate("id=>window.networkInk.absent(id)",aid)
                            await b.evaluate("window.networkInk.releaseMixedSubmits()")
                        await asyncio.gather(*(page.wait_for_function("id=>window.networkInk.absent(id)",
                            arg=aid,timeout=10000) for page in pages))
                        await a.wait_for_function("window.networkInk.view(false).length===3",timeout=10000)
                        while_cutting=await view(a)
                        await all_peers(while_cutting,removed=[aid])
                        await assert_mixed()
                        assert await b.evaluate("window.networkInk.status().pointer")=="cut"
                        await b.mouse.up()
                        cut=await matching()
                        assert len(cut)==3 and not any(s["id"]==aid for s in cut)
                        assert geometry(cut)==geometry(while_cutting)
                        await b.evaluate("window.networkInk.undo()")
                        undone=await matching()
                        assert len(undone)==2
                        await all_peers(undone,removed=[s["id"] for s in cut if s["id"]!=bid])
                        await b.evaluate("window.networkInk.redo()")
                        redone=await matching()
                        assert len(redone)==3
                        assert geometry(redone)==geometry(cut)
                        await all_peers(redone,removed=[aid])
                        await b.evaluate("window.networkInk.undo()")
                        undone=await matching()
                        assert len(undone)==2
                        await all_peers(undone,removed=[s["id"] for s in redone if s["id"]!=bid])
                        # Disconnect during active drawing; retain exact local
                        # samples in IDB, resume with the original operation IDs.
                        await a.evaluate("window.networkInk.draw('#123456')")
                        await a.mouse.move(400,400);await a.mouse.down()
                        await a.mouse.move(420,420)
                        await a.evaluate("window.networkInk.pauseReconnect()")
                        await a.wait_for_function("window.networkInk.status().state!=='online'")
                        await a.mouse.move(440,440);await a.mouse.up()
                        await a.evaluate("window.networkInk.resume()")
                        restored=await matching()
                        assert len(restored)==3
                        new=next(s for s in restored if s["id"] not in (aid,bid))
                        assert new["points"]==[[400,400],[420,420],[440,440]]
                        sustained=None
                        if sustain_seconds:
                            await asyncio.gather(a.evaluate("window.networkInk.draw('#123456')"),
                                                 b.evaluate("window.networkInk.draw('#aa3300')"))
                            await asyncio.gather(a.mouse.move(50,330),b.mouse.move(50,370))
                            await asyncio.gather(a.mouse.down(),b.mouse.down())
                            long_ids=await asyncio.gather(wait_peer(b,str(TEACHER),1),wait_peer(a,str(STUDENT),1))
                            expected=[[[50,330]],[[50,370]]]
                            checkpoints=[]
                            phase_offsets=[]
                            if phase_trace:
                                before_clocks=await asyncio.gather(*(calibrate_clock(page) for page in pages))
                                await asyncio.gather(*(page.evaluate("([ids,own])=>window.networkInk.phaseStart(ids,own)",
                                    [long_ids,long_ids[i] if i<2 else None]) for i,page in enumerate(pages)))
                                phase_trace.active=True
                            if classroom is not None:
                                classroom["before_sustain"]=await assert_classroom_online()
                                reads_before=await asyncio.gather(*(page.evaluate("window.networkInk.outboxReads()") for page in pages))
                                assert all(n>0 for n in reads_before),reads_before # probe sees actual initial IDB reads
                                classroom_before=registry._entries[board].room.metrics()
                            guard_before=[m.snapshot() for m in guard_metrics]
                            cpu_before=cpu_layout.sample() if classroom is not None else None
                            started=perf_counter()
                            next_progress=started+30
                            step=0
                            while perf_counter()-started<sustain_seconds:
                                step+=1
                                points=[[50+step%650,330+step%2],[50+step%650,370+step%2]]
                                dispatched=perf_counter()
                                await asyncio.gather(a.mouse.move(*points[0]),b.mouse.move(*points[1]))
                                for sequence,point in zip(expected,points):
                                    sequence.append(point)
                                if step%20==0:
                                    # Probe only the two active IDs: a whole-scene
                                    # read on every sample would distort the load.
                                    await asyncio.gather(*(page.wait_for_function("""([ids,n])=>
                                      window.networkInk.probe(ids).every(s=>s&&s.count===n&&!s.finished&&s.drawn)
                                      """,arg=[long_ids,step+1],timeout=15000) for page in pages))
                                    assert all(await asyncio.gather(*(page.evaluate("""async ([ids,n])=>
                                      (await Promise.all(ids.map(id=>window.networkInk.painted(id,n)))).every(Boolean)
                                      """,[long_ids,step+1]) for page in pages)))
                                    checkpoints.append((perf_counter()-dispatched)*1000)
                                    if phase_trace:
                                        phase_offsets.append(step)
                                    if classroom is not None:
                                        # Outside the timed peer-frame barrier:
                                        # verify all 30 live sessions throughout.
                                        await assert_classroom_online()
                                        classroom["online_checkpoints"]+=1
                                    if perf_counter()>=next_progress:
                                        print(f"ink sustained: {perf_counter()-started:.1f}/{sustain_seconds}s, "
                                              f"{step+1} points/writer, {len(checkpoints)} checkpoints",flush=True)
                                        next_progress=perf_counter()+30
                                    assert await asyncio.gather(a.evaluate("window.networkInk.status().pointer"),
                                                                b.evaluate("window.networkInk.status().pointer"))==["draw","draw"]
                                    if step==20:
                                        # One cheap ID count, after the timed
                                        # sample: never flatten the full scene
                                        # during continuous input just to count.
                                        assert await asyncio.gather(*(page.evaluate("window.networkInk.size()")
                                            for page in pages))==[background_count+5]*participant_count
                                await asyncio.sleep(.1)
                            elapsed=perf_counter()-started
                            if cpu_before is not None:
                                classroom["cpu_window"]=cpu_layout.window(cpu_before,cpu_layout.sample())
                            if guarded:
                                guard_evidence={"unchanged_refresh_window":guard_window(
                                    guard_before,[m.snapshot() for m in guard_metrics],elapsed)}
                                print("guarded unchanged refresh window:",json.dumps(guard_evidence),flush=True)
                            if classroom is not None:
                                # Snapshot only twice, outside the timed input
                                # checkpoints. Cumulative maxima are not window
                                # maxima and must never be subtracted.
                                classroom_after=registry._entries[board].room.metrics()
                                counter_keys=("authorized_reads","idle_pages","cache_hits","page_fetches","covered_wakeups")
                                timing_keys=("read_admission","payload_admission","send_admission",
                                             "read_pool","read_held","read_release","send_pool","send_held","send_release")
                                classroom["delivery_window"]={
                                    "seconds":round(elapsed,2),
                                    "writer_moves":step*2,
                                    "admission":classroom_after["pool_admission"],
                                    "counts":{k:classroom_after[k]-classroom_before[k] for k in counter_keys},
                                    "timings":{k:{field:round(classroom_after["timings"].get(k,{}).get(field,0)
                                        -classroom_before["timings"].get(k,{}).get(field,0),3)
                                        for field in ("count","total_ms","failed")}
                                        for k in timing_keys},
                                }
                            await asyncio.gather(a.mouse.up(),b.mouse.up())
                            restored=await matching()
                            assert len(restored)==5
                            for key,points in zip(long_ids,expected):
                                stroke=next(s for s in restored if s["id"]==key)
                                assert stroke["finished"] and stroke["points"]==points
                            assert elapsed>=sustain_seconds and len(checkpoints)>=10
                            ordered=sorted(checkpoints)
                            def percentile(fraction):
                                return round(ordered[min(len(ordered)-1,int((len(ordered)-1)*fraction))],1)
                            sustained={"background_strokes":background_count,"background_points":background_count*20,
                                       "live_strokes":background_count+len(restored),
                                       "connected_sessions":participant_count,"writers":2,"seconds":round(elapsed,2),
                                       "points_per_writer":len(expected[0]),"checkpoints":len(checkpoints),
                                       "paired_dispatch_to_all_peer_frame_ms":{"p50":percentile(.5),"p95":percentile(.95),
                                           "p99":percentile(.99),"max":round(max(checkpoints),1)}}
                            if classroom is not None:
                                classroom["after_sustain"]=await assert_classroom_online()
                                assert classroom["online_checkpoints"]==len(checkpoints)
                                reads_after=await asyncio.gather(*(page.evaluate("window.networkInk.outboxReads()") for page in pages))
                                read_deltas=[after-before for before,after in zip(reads_before,reads_after)]
                                assert all(n>0 for n in read_deltas[:2]),read_deltas
                                # Passive observers must not scan local durable
                                # queues in response to foreign drawing.
                                assert read_deltas[2:]==[0]*(participant_count-2),read_deltas
                                classroom["outbox_prefix_reads"]={"writers":read_deltas[:2],
                                    "passive_contexts":participant_count-2,"passive_total":sum(read_deltas[2:])}
                            if phase_trace:
                                phase_trace.active=False
                                captures=await asyncio.gather(*(page.evaluate("window.networkInk.phaseEnd()") for page in pages))
                                after_clocks=await asyncio.gather(*(calibrate_clock(page) for page in pages))
                                sustained["correlated_phases"]=phase_trace.summarize(long_ids,
                                    [config["author"] for config in configs],phase_offsets,captures,before_clocks,after_clocks)
                                # Existing bounded server transaction diagnostics, now
                                # from the same measured two/five/thirty-context run.
                                sustained["server_write_evidence"]=registry._entries[board].room._write_diagnostics.metrics()
                        sustained_erase=None
                        if erase_seconds:
                            # Single held pointer for five minutes. Thirty
                            # cuts deliberately fit the existing 32-op atomic
                            # gesture history cap. Alternate complete removal
                            # and partial cuts with exact analytical geometry.
                            targets=[]
                            for i in range(30):
                                x=32+24*i
                                key=f"erase-target-{i:02d}"
                                half=15 if i%2 else 2
                                points=[[x,180-half],[x,180],[x,180+half]]
                                targets.append((key,x,points))
                            for start in range(0,len(targets),16):
                                ops=[]
                                for key,x,points in targets[start:start+16]:
                                    ops.extend([begin(key,key+"-begin",points),finish(key,key+"-end",3)])
                                await append_batch(pool,board,TEACHER,ops,authorize=authorize)
                            seeded=await matching()
                            assert len(seeded)==len(restored)+30
                            await all_peers(seeded)
                            original=restored
                            target_ids=[key for key,_,_ in targets]
                            await asyncio.gather(*(page.evaluate("ids=>window.networkInk.watchErase(ids)",target_ids)
                                for page in pages))
                            await b.evaluate("window.networkInk.cut(5)")
                            await b.mouse.move(20,180);await b.mouse.down()
                            assert await b.evaluate("window.networkInk.status().pointer")=="cut"
                            started=perf_counter()
                            erase_samples=[]
                            expected_fragments=[]
                            erased=[]
                            wiggles=0
                            for i,(key,x,points) in enumerate(targets):
                                gap=x+12
                                dispatched=perf_counter()
                                await b.mouse.move(gap,180)
                                erased.append(key)
                                if i%2:
                                    source=next(s for s in seeded if s["id"]==key)
                                    for fragment in ([[x,165],[x,173.5]],[[x,186.5],[x,195]]):
                                        expected_fragments.append({**source,"points":fragment})
                                remaining=[s for s in seeded if s["id"] not in erased]
                                expected_count=len(remaining)+len(expected_fragments)
                                await a.wait_for_function("""([id,n])=>window.networkInk.absent(id)&&
                                    window.networkInk.view(false).length===n""",arg=[key,expected_count],timeout=15000)
                                current=await view(a)
                                assert geometry(current)==geometry(remaining+expected_fragments)
                                await all_peers(current,removed=erased)
                                erase_samples.append((perf_counter()-dispatched)*1000)
                                # Keep sampling the held pointer between cuts,
                                # within a gap safely outside either neighbor.
                                deadline=started+(i+1)*erase_seconds/len(targets)
                                while perf_counter()<deadline:
                                    wiggles+=1
                                    await b.mouse.move(gap+(1 if wiggles%2 else -1),180)
                                    await asyncio.sleep(.1)
                                await b.mouse.move(gap,180)
                                assert await b.evaluate("window.networkInk.status().pointer")=="cut"
                                reports=await asyncio.gather(*(page.evaluate("window.networkInk.eraseReport()")
                                    for page in pages))
                                assert all(report["violations"]==0 and report["storeRemoved"]==i+1
                                           and report["svgRemoved"]==i+1 for report in reports),reports
                                if (i+1)%3==0:
                                    print(f"ink erase sustained: {perf_counter()-started:.1f}/{erase_seconds}s, "
                                          f"{i+1}/30 cuts, {wiggles} gap samples",flush=True)
                            elapsed=perf_counter()-started
                            assert elapsed>=erase_seconds and wiggles>=300
                            await b.mouse.up()
                            cut_final=await matching()
                            assert geometry(cut_final)==geometry(original+expected_fragments)
                            await all_peers(cut_final,removed=target_ids)
                            reports=await asyncio.gather(*(page.evaluate("window.networkInk.stopEraseWatch()") for page in pages))
                            assert all(report["violations"]==0 and report["storeRemoved"]==30
                                       and report["svgRemoved"]==30 for report in reports),reports
                            # One Undo restores the whole gesture; one Redo
                            # removes the originals and reconstructs geometry.
                            await b.evaluate("window.networkInk.undo()")
                            undo_final=await matching()
                            assert geometry(undo_final)==geometry(seeded)
                            assert {s["id"] for s in undo_final}=={s["id"] for s in seeded}
                            await all_peers(undo_final,removed=[s["id"] for s in cut_final
                                if s["id"] not in {v["id"] for v in seeded}])
                            await b.evaluate("window.networkInk.redo()")
                            restored=await matching()
                            assert geometry(restored)==geometry(cut_final)
                            await all_peers(restored,removed=target_ids)
                            ordered=sorted(erase_samples)
                            sustained_erase={"seconds":round(elapsed,2),"targets":30,"full_cuts":15,
                                "partial_cuts":15,"gap_samples":wiggles,"peers":participant_count,
                                "resurrections":sum(report["violations"] for report in reports),
                                "one_gesture_undo_redo":True,
                                "dispatch_to_all_peer_geometry_ms":{"p50":round(ordered[14],1),
                                    "p95":round(ordered[27],1),"max":round(ordered[-1],1)}}
                        if erase_seconds:
                            # Dense meaningful cuts, rather than gap movement.
                            # 100 teacher dots, one student pointer, one atomic
                            # undo/redo transaction each. The 30-cut soak above
                            # remains intact.
                            dense_ids=[f"erase-dense-{i:03d}" for i in range(100)]
                            for start in range(0,len(dense_ids),16):
                                frames=[]
                                for i,key in enumerate(dense_ids[start:start+16],start):
                                    frames.extend([begin(key,key+"-begin",[[30+7*i,210]]),finish(key,key+"-end",1)])
                                await append_batch(pool,board,TEACHER,frames,authorize=authorize)
                            dense_seed=await matching()
                            await all_peers(dense_seed)
                            prior=restored
                            await asyncio.gather(*(page.evaluate("ids=>window.networkInk.watchErase(ids)",dense_ids) for page in pages))
                            await b.evaluate("window.networkInk.cut(1)")
                            await b.mouse.move(26,210);await b.mouse.down()
                            dense_start=perf_counter()
                            for i,key in enumerate(dense_ids):
                                await b.mouse.move(30+7*i,210)
                                if (i+1)%10==0:
                                    await asyncio.gather(*(page.wait_for_function(
                                        "ids=>ids.every(id=>window.networkInk.absent(id))",
                                        arg=dense_ids[:i+1],timeout=15000) for page in pages))
                                    assert await b.evaluate("window.networkInk.status().pointer")=="cut"
                            assert await b.evaluate("window.networkInk.status().pointer")=="cut"
                            await all_peers(prior,removed=dense_ids)
                            dense_elapsed=perf_counter()-dense_start
                            await b.mouse.up()
                            assert await matching()==prior
                            reports=await asyncio.gather(*(page.evaluate("window.networkInk.stopEraseWatch()") for page in pages))
                            assert all(r["violations"]==0 and r["storeRemoved"]==100 and r["svgRemoved"]==100 for r in reports)
                            await b.evaluate("window.networkInk.undo()")
                            dense_undo=await matching()
                            assert geometry(dense_undo)==geometry(dense_seed)
                            assert {s["id"] for s in dense_undo}=={s["id"] for s in dense_seed}
                            await all_peers(dense_undo)
                            await b.evaluate("window.networkInk.redo()")
                            restored=await matching()
                            assert restored==prior
                            await all_peers(restored,removed=dense_ids)
                            sustained_erase["dense"]={"targets":100,"seconds":round(dense_elapsed,2),
                                "one_gesture_undo_redo":True,"resurrections":0}
                        print("ink gestures verified; starting final audit and reload",flush=True)
                        pool_windows["after_gesture"]=pool_window()
                        if netem:
                            kernel=network["kernel"]
                            kernel["after_gesture"]=netem.snapshot()
                            # A configured loss rate alone is not evidence that
                            # the gesture traffic actually experienced packet loss.
                            assert kernel["after_gesture"]["qdisc_drops"]>kernel["admitted"]["qdisc_drops"]
                            assert kernel["after_gesture"]["tcp_retrans_since_previous"]+kernel["after_burst"]["tcp_retrans_since_previous"]>0
                            assert kernel["after_gesture"]["tcp_endpoints"]>=2*participant_count
                        capacity_checked=False
                        if background_count==9995:
                            assert background_count+len(restored)==MAX_LIVE_STROKES==10000
                            before=await recover(pool,board)
                            original=before.get(aid)
                            assert original is not None
                            # A valid transform prefix followed by an over-cap
                            # begin must roll back together. Exercise the real
                            # journal API separately from the five browser peers.
                            rejected=[translate(aid,"capacity-shift",original.generation,dx=1,dy=0),
                                      begin("capacity-extra","capacity-begin",[[0,0]])]
                            with pytest.raises(InvalidInkOperation,match="^ink_capacity$"):
                                await append_batch(pool,board,TEACHER,rejected,authorize=authorize)
                            after=await recover(pool,board)
                            assert after.sequence==before.sequence and after.point_count==before.point_count
                            assert len(after._strokes)==MAX_LIVE_STROKES and after.get("capacity-extra") is None
                            unchanged=after.get(aid)
                            assert unchanged is not None and unchanged.generation==original.generation
                            assert unchanged.translation==original.translation
                            async with pool.acquire() as conn:
                                assert await conn.fetchval("""SELECT count(*) FROM ink_vnext_receipts
                                    WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[])""",
                                    board,TEACHER,["capacity-shift","capacity-begin"])==0
                            capacity_checked=True
                        # Reload one actual context after compaction; compare
                        # the full snapshot with the other browser and database.
                        pool_windows["before_reload"]=pool_window()
                        await compact(pool,board)
                        await a.evaluate("window.networkInk.close()")
                        await open_page(a,configs[0])
                        assert await matching()==restored
                        pool_windows["after_reload"]=pool_window()
                        await audit_index(pool,board)
                        pool_windows["after_audit"]=pool_window()
                        mixed_final=await assert_mixed()
                        complete_json=await a.evaluate("JSON.stringify(window.networkInk.view())")
                        def unchanged_background():
                            complete=json.loads(complete_json)
                            return [s for s in complete if s["id"].startswith("load-base-")]==initial
                        assert await asyncio.to_thread(unchanged_background)
                        for page in pages:
                            await settled(page)
                            await page.wait_for_function("""expected=>JSON.stringify(window.networkInk.view())===expected""",
                                                         arg=complete_json,timeout=15000)
                            assert await page.evaluate("window.networkInk.errors()")==[]
                        if guarded:
                            guard_evidence["gestures"]=await guarded_gestures(pool,board,teacher,student,pages,configs,
                                open_page,settled,matching,all_peers,aid,bid)
                            print("ink-vnext real browser guard evidence:",json.dumps(guard_evidence),flush=True)
                        # Bounded room diagnostics separate pool acquisition
                        # from time holding a connection for auth/watermarks.
                        # Not a public endpoint; do not include tokens/payloads.
                        if classroom is not None:
                            classroom["after_reload"]=await assert_classroom_online()
                        room_metrics=registry._entries[board].room.metrics()
                        assert room_metrics["idle_pages"]>0
                        assert room_metrics["timings"]["snapshot_total"]["count"]>=participant_count+1
                        assert room_metrics["attempt_overflow"]==0
                        pool_windows["after_comparison"]=pool_window()
                        if netem:
                            network["kernel"]["after_comparison"]=netem.snapshot()
                        assert "initial" in room_metrics["contexts"] and "live" in room_metrics["contexts"]
                        assert "resume" in room_metrics["contexts"]
                        if guarded:
                            guard_evidence["roles"]=await guarded_role_transitions(pool,board,gateway,registry,pages,configs,
                                open_page,settled,matching,all_peers)
                            print("ink-vnext real browser role evidence:",json.dumps(guard_evidence["roles"]),flush=True)
                        await asyncio.gather(*(page.evaluate("force=>window.networkInk.close(force)",guarded) for page in pages))
                        if mixed:
                            for _ in range(500):
                                if gateway.stats()["connections"]==0:
                                    break
                                await asyncio.sleep(.01)
                            else:
                                pytest.fail("fixture sockets did not release before BoardApp admission")
                            from ink_test_board_navigation import check_board_navigation
                            await check_board_navigation(client,pool,browser,origin,url,configs[0],configs[1],owner,board,gateway)
                            from ink_test_pdf_preview import check_frozen_pdf_preview
                            await check_frozen_pdf_preview(client,pool,browser,origin,url,configs[0],configs[1],owner)
                            # Exercise the actual BoardApp component entry, not
                            # merely the imperative network fixture. The legacy
                            # component tree must not mount in pilot mode.
                            # After a real authorized order lookup, inject a single
                            # unavailable control response. No operation, token,
                            # DB state or authorization is changed by the fault.
                            import ink_socket
                            read_real_order=ink_socket.read_mixed_wire_order
                            order_reads=[]
                            async def unavailable_once(conn,target,actor,*,authorize):
                                result=await read_real_order(conn,target,actor,authorize=authorize)
                                if target==board and actor==TEACHER:
                                    order_reads.append((perf_counter(),result["status"]))
                                    if len(order_reads)==1:
                                        assert result["status"]=="ready"
                                        return {"status":"unavailable","order":None}
                                return result
                            sockets=[]
                            def observed_order_socket(ws):
                                if ws.url==configs[0]["url"]:
                                    sockets.append(ws.url)
                            a.on("websocket",observed_order_socket)
                            order_head=(await recover(pool,board)).sequence
                            with monkeypatch.context() as patch:
                                patch.setattr(ink_socket,"read_mixed_wire_order",unavailable_once)
                                await a.evaluate("config=>window.networkInk.openControlledBoardApp(config)",configs[0])
                                pilot=a.locator('[data-board-ink-pilot="true"]')
                                await pilot.wait_for(timeout=60000)
                                await a.get_by_role("button",name="Карандаш",exact=True).wait_for(timeout=30000)
                                await a.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot] [role="status"]')?.textContent==="Готово" """,timeout=30000)
                            a.remove_listener("websocket",observed_order_socket)
                            assert len(order_reads)==2 and all(status=="ready" for _,status in order_reads)
                            assert order_reads[1][0]-order_reads[0][0]>=.20
                            assert len(sockets)==1 and (await recover(pool,board)).sequence==order_head
                            print("Actual BoardApp mixed-order transient unavailable: delayed authorized retry, same socket, unchanged durable head PASS",flush=True)
                            assert await pilot.locator('[data-board-pilot-object="mixed-back"] .text-list-line').count()==2
                            assert await pilot.locator('[data-board-pilot-object="mixed-front"] .shape-vector path').count()==1
                            observer_config={**configs[1],"writer":"observer-retained-test"}
                            observer_seed=await b.evaluate("config=>window.networkInk.seedRetainedEpochs(config)",observer_config)
                            async with pool.acquire() as conn:
                                assert await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="UPDATE 1"
                            # A real browser with an intercepted asset GET denial
                            # must never open the socket or expose an old image.
                            denied_sockets=[]
                            def observe_denied_socket(ws):
                                if ws.url==observer_config["url"]:
                                    denied_sockets.append(ws.url)
                            denied_gets=[]
                            async def deny_asset(route):
                                if route.request.method!="GET":
                                    await route.continue_()
                                    return
                                denied_gets.append(route.request.url)
                                await route.fulfill(status=403,headers={"Access-Control-Allow-Origin":origin})
                            await b.route("**"+raster_url,deny_asset)
                            b.on("websocket",observe_denied_socket)
                            try:
                                await b.evaluate("config=>window.networkInk.openControlledBoardApp(config)",observer_config)
                                denied_view=b.locator('[data-board-ink-observer="true"]')
                                await denied_view.get_by_text("Доступ закрыт",exact=True).wait_for(timeout=30000)
                                assert denied_sockets==[] and len(denied_gets)==1
                                assert await denied_view.locator("img[data-pilot-raster-id],[data-ink-id]").count()==0
                                await denied_view.get_by_role("button",name="Выйти",exact=True).click()
                                await denied_view.wait_for(state="detached",timeout=15000)
                            finally:
                                await b.unroute("**"+raster_url,deny_asset)
                                b.remove_listener("websocket",observe_denied_socket)
                            # Fail if the observer touches a writer database or lock.
                            await b.evaluate("""()=>{
                                const open=IDBFactory.prototype.open,lock=LockManager.prototype.request;
                                window.__observerStorage={opens:0,locks:0,restore:()=>{
                                    IDBFactory.prototype.open=open;LockManager.prototype.request=lock}};
                                IDBFactory.prototype.open=function(name,...args){
                                    if(name==="lektrus-ink-vnext-outbox"){window.__observerStorage.opens++;throw Error("observer_opened_outbox")}
                                    return open.call(this,name,...args)};
                                LockManager.prototype.request=function(name,...args){
                                    if(name.startsWith("lektrus-ink-writer:")){window.__observerStorage.locks++;throw Error("observer_requested_lock")}
                                    return lock.call(this,name,...args)};
                            }""")
                            observer_frames=[]
                            def observe_viewer_socket(ws):
                                if ws.url==observer_config["url"]:
                                    ws.on("framesent",lambda raw:observer_frames.append(json.loads(raw)["type"]))
                            b.on("websocket",observe_viewer_socket)
                            await b.evaluate("config=>window.networkInk.openControlledBoardApp(config)",observer_config)
                            peer=b.locator('[data-board-ink-observer="true"]')
                            await peer.wait_for(timeout=60000)
                            await peer.get_by_text("Только просмотр",exact=True).wait_for(timeout=30000)
                            assert await peer.get_by_role("button").count()==1
                            assert await b.locator('[data-board-ink-pilot]').count()==0
                            for surface in (pilot,peer):
                                assert await surface.locator('[data-mixed-layer="ink"] [data-ink-id^="load-base-"]').count()==background_count
                                await assert_static_slots(surface)
                                assert await surface.locator('[data-ink-id="load-base-0"]').count()==1
                            # Inspect painted, cropped pixels in both actual BoardApp surfaces.
                            for surface in (pilot,peer):
                                image=surface.locator('[data-board-pilot-object="mixed-image"] .media-host')
                                screenshot=Image.open(io.BytesIO(await image.screenshot()))
                                pixel=screenshot.convert("RGB").getpixel((screenshot.width//2,screenshot.height//2))
                                assert pixel==(0,0,255),("cropped raster painted pixel",pixel)
                            print("Actual BoardApp static legacy slots: raster bytes and painted crop, grouped and locked visuals, hidden identity without content, reserved collisions rejected PASS",flush=True)
                            raster_head=(await recover(pool,board)).sequence
                            for surface in (pilot,peer):
                                svg=surface.get_by_label("Тестовая доска")
                                img=surface.locator('img[data-pilot-raster-id="mixed-photo"]')
                                source=await img.get_attribute("src")
                                assert source.startswith("blob:")
                                for _ in range(40):
                                    await svg.press("ArrowRight")
                                await surface.locator('img[data-pilot-raster-id="mixed-photo"]:not([src])').wait_for(state="attached",timeout=10000)
                                assert await img.count()==1
                                await svg.press("Home")
                                await surface.locator('img[data-pilot-raster-id="mixed-photo"][src]').wait_for(state="attached",timeout=10000)
                                assert await img.get_attribute("src")==source
                                await assert_static_slots(surface)
                                image=surface.locator('[data-board-pilot-object="mixed-image"] .media-host')
                                screenshot=Image.open(io.BytesIO(await image.screenshot()))
                                assert screenshot.convert("RGB").getpixel((screenshot.width//2,screenshot.height//2))==(0,0,255)
                            assert (await recover(pool,board)).sequence==raster_head
                            print("Actual BoardApp raster viewport: pan away and home in both roles, original URL/crop and no navigation writes PASS",flush=True)
                            before_pilot=await recover(pool,board)
                            bounds=await pilot.get_by_label("Тестовая доска").bounding_box()
                            assert bounds and bounds["width"]>200 and bounds["height"]>200
                            x,y=bounds["x"]+50,bounds["y"]+80
                            async def pilot_draw(start_x,start_y,previous):
                                await a.mouse.move(start_x,start_y);await a.mouse.down()
                                await a.mouse.move(start_x+50,start_y+30)
                                # The peer must see the real new stroke while
                                # the local pointer is still held.
                                await peer.locator('[data-ink-id]').nth(len(previous._strokes)).wait_for(timeout=15000)
                                assert await peer.locator('[data-ink-id]').count()==len(previous._strokes)+1
                                await a.mouse.up()
                                for _ in range(200):
                                    after=await recover(pool,board)
                                    added=set(after._strokes)-set(previous._strokes)
                                    if len(added)==1:
                                        key=next(iter(added))
                                        if after.get(key).finished:
                                            await pilot.locator(f'[data-mixed-id="{key}"] [data-ink-id="{key}"]').wait_for(timeout=15000)
                                            return key,after
                                    await asyncio.sleep(.05)
                                pytest.fail("BoardApp pilot drawing not committed")
                            key,first_pilot=await pilot_draw(x,y,before_pilot)
                            await peer.locator(f'[data-ink-id="{key}"]').wait_for(timeout=15000)
                            observer_head=(await recover(pool,board)).sequence
                            # Real pointer and keyboard input must not create edits.
                            box=await peer.get_by_label("Тестовая доска").bounding_box()
                            await b.mouse.move(box["x"]+50,box["y"]+80)
                            await b.mouse.down();await b.mouse.move(box["x"]+100,box["y"]+100);await b.mouse.up()
                            await b.keyboard.press("Control+z")
                            assert (await recover(pool,board)).sequence==observer_head
                            assert "hello" in observer_frames and "mixed_order" in observer_frames
                            assert set(observer_frames)<={"hello","mixed_order","ping"}
                            assert await b.evaluate("window.__observerStorage.opens===0&&window.__observerStorage.locks===0")
                            # Revoke membership while connected; the read surface must clear.
                            async with pool.acquire() as conn:
                                assert await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="DELETE 1"
                            await peer.get_by_text("Доступ закрыт",exact=True).wait_for(timeout=30000)
                            assert await peer.locator('[data-mixed-id]').count()==0
                            await peer.get_by_role("button",name="Выйти",exact=True).click()
                            await peer.wait_for(state="detached",timeout=15000)
                            b.remove_listener("websocket",observe_viewer_socket)
                            await b.evaluate("window.__observerStorage.restore()")
                            assert await b.evaluate("config=>window.networkInk.durableRows(config)",observer_config)==[observer_seed["previous"]]
                            assert (await recover(pool,board)).sequence==observer_head
                            async with pool.acquire() as conn:
                                await conn.execute("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'editor','student')",board,STUDENT)
                            print("Actual BoardApp observer: live held stroke, no writer DB/lock/submit, revocation clears view, retained FIFO unchanged PASS",flush=True)
                            await b.evaluate("config=>window.networkInk.openControlledBoardApp(config)",configs[1])
                            peer=b.locator('[data-board-ink-pilot="true"]')
                            await peer.wait_for(timeout=60000)
                            await b.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot] [role="status"]')?.textContent==="Готово" """,timeout=30000)
                            second_key,_=await pilot_draw(x,y+100,first_pilot)
                            await a.get_by_role("button",name="Перемещение",exact=True).click()
                            async def pilot_hit(id):
                                # Toolbar wrapping can change the surface's
                                # screen origin. Hit the actual rendered path.
                                return await pilot.locator(f'[data-ink-id="{id}"] path').first.evaluate("""path=>{
                                    const p=path.getPointAtLength(path.getTotalLength()/2);
                                    const screen=new DOMPoint(p.x,p.y).matrixTransform(path.getScreenCTM());
                                    const id=path.closest("[data-ink-id]").getAttribute("data-ink-id");
                                    const hit=document.elementFromPoint(screen.x,screen.y)?.closest("[data-ink-id]");
                                    if(hit?.getAttribute("data-ink-id")!==id)throw Error("pilot_stroke_not_hittable:"+id);
                                    return [screen.x,screen.y];
                                }""")
                            await a.keyboard.down("Shift")
                            try:
                                await a.mouse.click(*await pilot_hit(key))
                                await a.mouse.click(*await pilot_hit(second_key))
                            finally:
                                await a.keyboard.up("Shift")
                            await pilot.locator('[data-pilot-selection-count="2"]').wait_for(timeout=5000)
                            mx,my=await pilot_hit(key)
                            await a.mouse.move(mx,my);await a.mouse.down()
                            await a.mouse.move(mx+20,my+20)
                            for id in (key,second_key):
                                await peer.locator(f'[data-ink-id="{id}"][transform="translate(20 20) rotate(0)"]').wait_for(timeout=15000)
                            await a.mouse.up()
                            for _ in range(200):
                                moved=await recover(pool,board)
                                if all(tuple(moved.get(id).translation)==(20,20) for id in (key,second_key)):
                                    break
                                await asyncio.sleep(.05)
                            else:
                                pytest.fail("BoardApp pilot group move not committed")
                            for id in (key,second_key):
                                await pilot.locator(f'[data-ink-id="{id}"][transform="translate(20 20) rotate(0)"]').wait_for(timeout=15000)
                            for id in (key,second_key):
                                await peer.locator(f'[data-ink-id="{id}"][transform="translate(20 20) rotate(0)"]').wait_for(timeout=15000)
                            # Exercise the imported identity itself, not only
                            # strokes created after the new protocol started.
                            # Move the first bottom-row source stroke upward.
                            imported_key="load-base-0"
                            mx,my=await pilot_hit(imported_key)
                            await a.mouse.move(mx,my);await a.mouse.down()
                            await a.mouse.move(mx+20,my-30)
                            await peer.locator(f'[data-ink-id="{imported_key}"][transform="translate(20 -30) rotate(0)"]').wait_for(timeout=15000)
                            await a.mouse.up()
                            for _ in range(200):
                                if tuple((await recover(pool,board)).get(imported_key).translation)==(20,-30):
                                    break
                                await asyncio.sleep(.05)
                            else:
                                pytest.fail("imported stroke move not committed")
                            for surface in (pilot,peer):
                                assert await surface.locator(f'[data-ink-id="{imported_key}"]').count()==1
                            assert await pilot.get_by_role("alert").count()==0
                            assert await peer.get_by_role("alert").count()==0
                            await b.get_by_role("button",name="Выйти",exact=True).click(timeout=15000)
                            await peer.wait_for(state="detached",timeout=15000)
                            print("Two actual BoardApp pilots on imported source: unique ink, live peer drawing, group move, disposal PASS",flush=True)
                            # Reopen the same real student as an observer. The
                            # previous editor group-move acceptance stays intact.
                            async with pool.acquire() as conn:
                                assert await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="UPDATE 1"
                            await b.evaluate("""url=>{
                                const original=WebSocket.prototype.send;
                                window.__observerWire={socket:null,hellos:[],kinds:[],restore:()=>{WebSocket.prototype.send=original}};
                                WebSocket.prototype.send=function(data){
                                    if(this.url===url&&typeof data==="string"){
                                        const frame=JSON.parse(data),state=window.__observerWire;
                                        state.kinds.push(frame.type);
                                        if(frame.type==="hello"){state.socket=this;state.hellos.push(frame.after)}
                                    }
                                    return Reflect.apply(original,this,[data]);
                                };
                            }""",observer_config["url"])
                            await b.evaluate("config=>window.networkInk.openControlledBoardApp(config)",{**observer_config,"holdReconnect":True})
                            viewer=b.locator('[data-board-ink-observer="true"]')
                            await viewer.get_by_text("Только просмотр",exact=True).wait_for(timeout=30000)
                            # The teacher's original selected imported stroke
                            # must not accidentally join this two-stroke move.
                            await a.get_by_role("button",name="Карандаш",exact=True).click()
                            await a.get_by_role("button",name="Перемещение",exact=True).click()
                            await a.keyboard.down("Shift")
                            try:
                                for ident in (key,second_key):
                                    await a.mouse.click(*await pilot_hit(ident))
                            finally:
                                await a.keyboard.up("Shift")
                            await pilot.locator('[data-pilot-selection-count="2"]').wait_for(timeout=5000)
                            mx,my=await pilot_hit(key)
                            await a.mouse.move(mx,my);await a.mouse.down()
                            await a.mouse.move(mx+20,my+20)
                            try:
                                await viewer.wait_for(state="visible")
                                await b.wait_for_function("""ids=>ids.every(id=>document.querySelector(
                                    '[data-board-ink-observer] [data-ink-id="'+CSS.escape(id)+'"]')?.getAttribute("transform")==="translate(40 40) rotate(0)")""",
                                    arg=[key,second_key],timeout=15000)
                            finally:
                                await a.mouse.up()
                            for _ in range(200):
                                moved=await recover(pool,board)
                                if all(tuple(moved.get(ident).translation)==(40,40) for ident in (key,second_key)):
                                    break
                                await asyncio.sleep(.05)
                            else:
                                pytest.fail("observer group move not committed")
                            # A real socket disconnect, deterministic pause of
                            # next token callback only. No fake geometry.
                            old_raster_url=await viewer.locator("img[data-pilot-raster-id]").get_attribute("src")
                            await b.evaluate("window.__observerWire.socket.close(4000)")
                            await b.wait_for_function("typeof window.__releaseControlledReconnect==='function'",timeout=10000)
                            assert await viewer.locator('svg[aria-label="Тестовая доска"] > g').evaluate("g=>getComputedStyle(g).visibility")=="hidden"
                            assert await viewer.locator("img[data-pilot-raster-id]").get_attribute("src") is None
                            assert await b.evaluate("async url=>{try{await fetch(url);return false}catch{return true}}",old_raster_url)
                            await a.get_by_role("button",name="Карандаш",exact=True).click()
                            bounds=await pilot.get_by_label("Тестовая доска").bounding_box()
                            assert bounds["width"]>OBSERVER_LINE_X[1]+20 and bounds["height"]>OBSERVER_LINE_Y+40
                            sx,sy=bounds["x"]+OBSERVER_LINE_X[0],bounds["y"]+OBSERVER_LINE_Y
                            before_offline=await recover(pool,board)
                            await a.mouse.move(sx,sy);await a.mouse.down()
                            await a.mouse.move(bounds["x"]+OBSERVER_LINE_X[1],sy,steps=14);await a.mouse.up()
                            for _ in range(200):
                                after_offline=await recover(pool,board)
                                new=set(after_offline._strokes)-set(before_offline._strokes)
                                if len(new)==1 and after_offline.get(next(iter(new))).finished:
                                    offline_key=next(iter(new));break
                                await asyncio.sleep(.05)
                            else:
                                pytest.fail("offline observer fixture stroke not committed")
                            await b.evaluate("()=>{window.__releaseControlledReconnect();delete window.__releaseControlledReconnect}")
                            await viewer.get_by_text("Только просмотр",exact=True).wait_for(timeout=30000)
                            await assert_static_slots(viewer)
                            assert await viewer.locator("img[data-pilot-raster-id]").get_attribute("src")!=old_raster_url
                            # A painted horizontal line can have a zero-height
                            # SVG bounding box; locator visibility is not a
                            # reliable test of its rendered stroke.
                            await viewer.locator(f'[data-ink-id="{offline_key}"]').wait_for(state="attached",timeout=15000)
                            await b.wait_for_function(OBSERVER_STROKE_COVERAGE,arg={
                                "ids":[offline_key],"xs":OBSERVER_PROBE_XS,"y":OBSERVER_LINE_Y,
                                "expected":[True,True,True]},timeout=15000)
                            hello_after=await b.evaluate("window.__observerWire.hellos")
                            assert len(hello_after)==2 and hello_after[0] is None
                            assert isinstance(hello_after[1],int) and 0<=hello_after[1]<=before_offline.sequence
                            # Cut the new horizontal stroke at its center while
                            # held. Require actual confirmed fragments, no stale
                            # source or a duplicate slot on observer DOM.
                            await a.get_by_role("button",name="Ластик",exact=True).click()
                            bounds=await pilot.get_by_label("Тестовая доска").bounding_box()
                            cx,cy=bounds["x"]+OBSERVER_CUT_X,bounds["y"]+OBSERVER_LINE_Y
                            # Validate the swept area against ALL actual live
                            # strokes, not an assumed empty region of the fixture.
                            scene={ident:(stroke.all_points(),stroke.style.weight)
                                for ident,stroke in after_offline._strokes.items()}
                            start=(OBSERVER_CUT_X,OBSERVER_LINE_Y-OBSERVER_CUT_SWEEP)
                            end=(OBSERVER_CUT_X,OBSERVER_LINE_Y+OBSERVER_CUT_SWEEP)
                            expected=observer_cut_candidates(scene,start,end,OBSERVER_ERASER_RADIUS)
                            envelope=observer_cut_candidates(scene,start,end,OBSERVER_ERASER_RADIUS,margin=1)
                            assert expected=={offline_key:2},("observer_cut_fixture_overlap",expected)
                            assert set(envelope)=={offline_key},("observer_cut_fixture_margin",envelope)
                            await a.mouse.move(cx,cy-OBSERVER_CUT_SWEEP);await a.mouse.down()
                            # One complete swept segment across the stroke;
                            # avoid successive overlapping subcuts in this
                            # exact two-fragment acceptance case.
                            await a.mouse.move(cx,cy+OBSERVER_CUT_SWEEP)
                            try:
                                await viewer.locator(f'[data-ink-id="{offline_key}"]').wait_for(state="detached",timeout=15000)
                                for _ in range(200):
                                    cut=await recover(pool,board)
                                    added=set(cut._strokes)-set(after_offline._strokes)
                                    if cut.get(offline_key) is None:
                                        removed=set(after_offline._strokes)-set(cut._strokes)
                                        lineage=set(cut._cut_children.get(offline_key,()))
                                        assert removed=={offline_key} and len(added)==2 and lineage==added, (
                                            "observer cut durable membership",{"removed":sorted(removed),
                                            "added_count":len(added),"lineage_count":len(lineage),
                                            "head_before":after_offline.sequence,"head_after":cut.sequence,
                                            "new_bounds":[cut.get(ident).bounds for ident in sorted(added)[:8]]})
                                        break
                                    await asyncio.sleep(.05)
                                else:
                                    pytest.fail("observer cut not committed: "
                                        +str({"head_before":after_offline.sequence,"head_after":cut.sequence,
                                              "added_count":len(added),"writer_alert":await pilot.get_by_role("alert").all_text_contents()}))
                                for ident in added:
                                    await viewer.locator(f'[data-ink-id="{ident}"]').wait_for(state="attached",timeout=15000)
                                assert set(cut._strokes)==(set(after_offline._strokes)-{offline_key})|added
                                for ident,old in after_offline._strokes.items():
                                    if ident==offline_key:
                                        continue
                                    current=cut.get(ident)
                                    assert (current.author,current.style,current.generation,current.finished,
                                        current.translation,current.rotation,current.raw_points())==(
                                        old.author,old.style,old.generation,old.finished,
                                        old.translation,old.rotation,old.raw_points()),("observer cut unrelated stroke changed",ident)
                                assert await viewer.locator('[data-ink-id]').count()==len(cut._strokes)
                                # Same painted coverage oracle before and after
                                # the cut, with exact source/fragment membership.
                                await b.wait_for_function(OBSERVER_STROKE_COVERAGE,arg={
                                    "ids":sorted(added),"xs":OBSERVER_PROBE_XS,"y":OBSERVER_LINE_Y,
                                    "expected":[True,False,True]},timeout=15000)
                            finally:
                                await a.mouse.up()
                            from playwright.async_api import expect
                            await expect(pilot.get_by_role("button",name="Выйти",exact=True)).to_be_enabled(timeout=15000)
                            observer_promotion_head=(await recover(pool,board)).sequence
                            # Promotion on the server is not permission to
                            # turn an existing receive-only client into writer.
                            async with pool.acquire() as conn:
                                assert await conn.execute("UPDATE board_members SET role='editor',participant_role='student' WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="UPDATE 1"
                            assert await viewer.get_by_role("button").count()==1
                            await b.mouse.move(150,200);await b.mouse.down();await b.mouse.move(250,220);await b.mouse.up()
                            await b.keyboard.press("Control+z")
                            assert set(await b.evaluate("window.__observerWire.kinds"))<={"hello","mixed_order","ping"}
                            assert (await recover(pool,board)).sequence==observer_promotion_head
                            await viewer.get_by_role("button",name="Выйти",exact=True).click()
                            await viewer.wait_for(state="detached",timeout=15000)
                            await b.evaluate("window.__observerWire.restore()")
                            assert await b.evaluate("config=>window.networkInk.durableRows(config)",observer_config)==[observer_seed["previous"]]
                            print("Actual BoardApp observer: held group move and cut, hidden offline catch-up, promotion never opens writer, FIFO unchanged PASS",flush=True)
                            # Reopen the receive-only client with its server
                            # membership changed back to viewer. Both cameras
                            # are local even while sharing the same live scene.
                            async with pool.acquire() as conn:
                                assert await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="UPDATE 1"
                            await b.evaluate("config=>window.networkInk.openControlledBoardApp(config)",observer_config)
                            await viewer.get_by_text("Только просмотр",exact=True).wait_for(timeout=30000)
                            camera_head=(await recover(pool,board)).sequence
                            a_svg=pilot.get_by_label("Тестовая доска")
                            b_svg=viewer.get_by_label("Тестовая доска")
                            a_world=a_svg.locator(":scope > g")
                            b_world=b_svg.locator(":scope > g")
                            home="translate(0 0) scale(1)"
                            assert await a_world.get_attribute("transform")==home
                            assert await b_world.get_attribute("transform")==home
                            b_box=await b_svg.bounding_box()
                            await b.mouse.move(b_box["x"]+200,b_box["y"]+150)
                            await b.mouse.wheel(0,-200)
                            await b.wait_for_function("""()=>document.querySelector('[data-board-ink-observer] svg > g')?.getAttribute("transform")!=="translate(0 0) scale(1)" """)
                            assert await a_world.get_attribute("transform")==home
                            before_pan=await b_world.get_attribute("transform")
                            await b.mouse.down(button="middle")
                            await b.mouse.move(b_box["x"]+240,b_box["y"]+170)
                            await b.mouse.up(button="middle")
                            assert await b_world.get_attribute("transform")!=before_pan
                            await b_svg.focus()
                            await b.keyboard.press("Home")
                            assert await b_world.get_attribute("transform")==home
                            # Actual Chromium touch injection, not synthetic DOM
                            # pointer events (pointer capture must really work).
                            async def touch_navigation(page,svg,world):
                                cdp=await page.context.new_cdp_session(page)
                                # Read the actual root CTM AFTER enabling touch
                                # emulation: browser viewport/layout may change.
                                screen=None
                                def pt(i,x,y):
                                    a,b,c,d,e,f=screen
                                    return {"id":i,"x":a*x+c*y+e,"y":b*x+d*y+f}
                                dispatch=TouchDispatch(cdp)
                                touch=dispatch.send
                                async def matrix():
                                    return await world.evaluate("g=>{const m=g.transform.baseVal.consolidate().matrix;return [m.a,m.e,m.f]}")
                                async def root_matrix():
                                    return await svg.evaluate("s=>{const m=s.getScreenCTM();return [m.a,m.b,m.c,m.d,m.e,m.f]}")
                                async def require_matrix(expected,phase):
                                    # Allow at most a CSS pixel of input quantization,
                                    # never a multi-pixel anchor drift. Wait for ALL
                                    # components, not only the scale of a split event.
                                    try:
                                        await page.wait_for_function("""({expected})=>{
                                            const g=document.querySelector('[data-board-ink-pilot] svg[aria-label="Тестовая доска"] > g,[data-board-ink-observer] svg[aria-label="Тестовая доска"] > g');
                                            const m=g?.transform.baseVal.consolidate()?.matrix;
                                            return m&&Math.abs(m.a-expected[0])<.01&&Math.abs(m.e-expected[1])<=1&&Math.abs(m.f-expected[2])<=1;
                                        }""",arg={"expected":expected},timeout=5000)
                                    except Exception as exc:
                                        raise AssertionError(("touch_camera",phase,{"expected":expected,
                                            "actual":await matrix(),"root_before":screen,"root_after":await root_matrix(),
                                            "events":await svg.evaluate("s=>s.__touchCameraTrace||[]")})) from exc
                                try:
                                    await cdp.send("Emulation.setTouchEmulationEnabled",{"enabled":True,"maxTouchPoints":2})
                                    await page.evaluate("async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}")
                                    screen=await root_matrix()
                                    await svg.evaluate("""s=>{
                                        s.__touchCameraTrace=[];
                                        s.__touchCameraTraceListener=e=>{
                                            if(e.pointerType!=="touch")return;
                                            const m=s.getScreenCTM();
                                            s.__touchCameraTrace.push([e.type,e.pointerId,e.clientX,e.clientY,m?.e,m?.f]);
                                            if(s.__touchCameraTrace.length>24)s.__touchCameraTrace.shift();
                                        };
                                        for(const name of ["pointerdown","pointermove","pointerup","pointercancel"])
                                            document.addEventListener(name,s.__touchCameraTraceListener,true);
                                    }""")
                                    await touch("touchStart",[pt(1,200,150)])
                                    await touch("touchMove",[pt(1,240,170)])
                                    await require_matrix([1,40,20],"one_finger_pan")
                                    await touch("touchStart",[pt(1,240,170),pt(2,340,170)])
                                    await touch("touchMove",[pt(1,190,170),pt(2,390,170)])
                                    await require_matrix([2,-210,-130],"pinch_anchor")
                                    # CDP touchEnd lists the RELEASED contact.
                                    await touch("touchEnd",[pt(1,190,170)])
                                    await touch("touchMove",[pt(2,410,180)])
                                    await require_matrix([2,-190,-120],"remaining_contact")
                                    await touch("touchCancel",[])
                                    await svg.focus()
                                    await page.keyboard.press("Home")
                                    assert await world.get_attribute("transform")==home
                                    # Force a real layout shift DURING a captured
                                    # touch, without changing its screen position.
                                    # The next delta must not include the new SVG
                                    # offset. Restore the fixture style even on failure.
                                    screen=await root_matrix()
                                    old_margin=await svg.evaluate("s=>s.style.marginTop")
                                    await touch("touchStart",[pt(1,200,150)])
                                    try:
                                        await svg.evaluate("s=>{s.style.marginTop='17.2px'}")
                                        shifted=await root_matrix()
                                        assert abs(shifted[5]-screen[5])>=16,("fixture_layout_not_shifted",screen,shifted)
                                        await touch("touchMove",[pt(1,230,160)])
                                        await require_matrix([1,30,10],"layout_shift_while_held")
                                    finally:
                                        try:
                                            await dispatch.cancel_active()
                                        finally:
                                            await svg.evaluate("(s,old)=>{s.style.marginTop=old}",old_margin)
                                    await svg.focus()
                                    await page.keyboard.press("Home")
                                    assert await world.get_attribute("transform")==home
                                finally:
                                    # CDP rejects cancellation after the final contact
                                    # has already been released. Keep real gesture
                                    # assertions strict; only cleanup is idempotent.
                                    try:
                                        await dispatch.cancel_active()
                                    finally:
                                        try:
                                            await cdp.send("Emulation.setTouchEmulationEnabled",{"enabled":False})
                                            await svg.evaluate("""s=>{
                                                if(s.__touchCameraTraceListener)for(const name of ["pointerdown","pointermove","pointerup","pointercancel"])
                                                    document.removeEventListener(name,s.__touchCameraTraceListener,true);
                                                delete s.__touchCameraTrace;delete s.__touchCameraTraceListener;
                                            }""")
                                        finally:
                                            await cdp.detach()
                            await touch_navigation(b,b_svg,b_world)
                            hand=pilot.get_by_role("button",name="Рука (касания)",exact=True)
                            await hand.click()
                            assert await hand.get_attribute("aria-pressed")=="true"
                            await touch_navigation(a,a_svg,a_world)
                            await hand.click()
                            assert await hand.get_attribute("aria-pressed")=="false"
                            assert await a_world.get_attribute("transform")==home
                            assert await b_world.get_attribute("transform")==home
                            assert (await recover(pool,board)).sequence==camera_head
                            print("Actual BoardApp touch camera: captured one-finger pan, two-finger pinch, rebase, cancellation, no navigation writes PASS",flush=True)
                            # Zoom writer about a fixed anchor. Use real CTM to
                            # dispatch exact world-space points on transformed SVG.
                            await a.get_by_role("button",name="Карандаш",exact=True).click()
                            a_box=await a_svg.bounding_box()
                            await a.mouse.move(a_box["x"]+360,a_box["y"]+210)
                            await a.mouse.wheel(0,-200)
                            await a.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot] svg > g')?.getAttribute("transform")!=="translate(0 0) scale(1)" """)
                            assert await b_world.get_attribute("transform")==home
                            assert (await recover(pool,board)).sequence==camera_head
                            camera_points=await a_world.evaluate("""g=>[[350,210],[390,230]].map(([x,y])=>{
                                const p=new DOMPoint(x,y).matrixTransform(g.getScreenCTM());return [p.x,p.y]})""")
                            held_view=await a_world.get_attribute("transform")
                            before_camera_draw=await recover(pool,board)
                            await a.mouse.move(*camera_points[0]);await a.mouse.down()
                            try:
                                # Wheel during active ink must not change its
                                # camera coordinate system or interrupt input.
                                await a.mouse.wheel(0,200)
                                await a.mouse.move(*camera_points[1])
                                await b.wait_for_function("""previous=>{
                                    const root=document.querySelector('[data-board-ink-observer]');
                                    const world=root?.querySelector('svg[aria-label="Тестовая доска"] > g');
                                    if(root?.dataset.inkObserverState!=="online"||!world)return false;
                                    const known=new Set(previous),nodes=Array.from(world.querySelectorAll('[data-ink-id]'));
                                    const added=nodes.filter(n=>!known.has(n.getAttribute('data-ink-id')));
                                    if(nodes.length!==known.size+1||added.length!==1)return false;
                                    return [[350,210],[390,230]].every(([x,y])=>{
                                        const point=new DOMPoint(x,y).matrixTransform(world.getScreenCTM());
                                        return Array.from(added[0].querySelectorAll('path')).some(path=>{
                                            const matrix=path.getScreenCTM();
                                            return matrix&&getComputedStyle(path).visibility==="visible"&&
                                                path.isPointInStroke(point.matrixTransform(matrix.inverse()));
                                        });
                                    });
                                }""",arg=list(before_camera_draw._strokes),timeout=15000)
                                assert await a_world.get_attribute("transform")==held_view
                            finally:
                                await a.mouse.up()
                            for _ in range(200):
                                camera_draw=await recover(pool,board)
                                ids=set(camera_draw._strokes)-set(before_camera_draw._strokes)
                                if len(ids)==1 and camera_draw.get(next(iter(ids))).finished:
                                    actual=camera_draw.get(next(iter(ids))).raw_points();break
                                await asyncio.sleep(.05)
                            else:
                                pytest.fail("zoomed writer stroke not committed")
                            assert len(actual)==2 and all(abs(x-ex)<=1 and abs(y-ey)<=1
                                for (x,y),(ex,ey) in zip(actual,[(350,210),(390,230)])),actual
                            await a_svg.focus()
                            await a.keyboard.press("Home")
                            assert await a_world.get_attribute("transform")==home
                            await viewer.get_by_role("button",name="Выйти",exact=True).click()
                            await viewer.wait_for(state="detached",timeout=15000)
                            async with pool.acquire() as conn:
                                assert await conn.execute("UPDATE board_members SET role='editor',participant_role='student' WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="UPDATE 1"
                            print("Actual BoardApp camera: independent pan/zoom, no navigation writes, held gesture stable, exact world points PASS",flush=True)
                            # Reopen the same observer with the actual legacy
                            # account-scoped control preference key.
                            async with pool.acquire() as conn:
                                assert await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="UPDATE 1"
                            controls_key="lektrus.controls.v1."+observer_config["author"]
                            old_controls=await b.evaluate("key=>localStorage.getItem(key)",controls_key)
                            custom_controls=json.dumps({"wheel":"scroll","zoomSpeed":2,"panSpeed":2,
                                "invertZoom":True,"horizontalShift":True})
                            controls_head=(await recover(pool,board)).sequence
                            try:
                                await b.evaluate("([key,value])=>localStorage.setItem(key,value)",[controls_key,custom_controls])
                                await b.evaluate("config=>window.networkInk.openControlledBoardApp(config)",observer_config)
                                await viewer.get_by_text("Только просмотр",exact=True).wait_for(timeout=30000)
                                await assert_static_slots(viewer)
                                rect=await b_svg.bounding_box()
                                await b.mouse.move(rect["x"]+200,rect["y"]+150)
                                await b.keyboard.down("Shift")
                                try:
                                    await b.mouse.wheel(0,60)
                                finally:
                                    await b.keyboard.up("Shift")
                                await b.wait_for_function("""()=>document.querySelector('[data-board-ink-observer] svg > g')?.getAttribute("transform")==="translate(-120 0) scale(1)" """,timeout=5000)
                                assert await a_world.get_attribute("transform")==home
                                await b_svg.focus()
                                await b.keyboard.press("Home")
                                await b.keyboard.down("Control")
                                try:
                                    await b.mouse.wheel(0,100)
                                finally:
                                    await b.keyboard.up("Control")
                                await b.wait_for_function("""()=>{const m=document.querySelector('[data-board-ink-observer] svg > g')?.transform.baseVal.consolidate()?.matrix;
                                    return m&&Math.abs(m.a-Math.exp(.4))<.001&&Math.abs((200-m.e)/m.a-200)<=1&&Math.abs((150-m.f)/m.a-150)<=1}""",timeout=5000)
                                assert (await recover(pool,board)).sequence==controls_head
                                assert await a_world.get_attribute("transform")==home
                                assert await b.evaluate("key=>localStorage.getItem(key)",controls_key)==custom_controls
                                await viewer.get_by_role("button",name="Выйти",exact=True).click()
                                await viewer.wait_for(state="detached",timeout=15000)
                            finally:
                                await b.evaluate("([key,value])=>value===null?localStorage.removeItem(key):localStorage.setItem(key,value)",[controls_key,old_controls])
                                async with pool.acquire() as conn:
                                    assert await conn.execute("UPDATE board_members SET role='editor',participant_role='student' WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="UPDATE 1"
                            print("Actual BoardApp saved controls: account scroll/Shift, Ctrl inverted zoom, independent view, no durable writes PASS",flush=True)
                            await a.get_by_role("button",name="Выйти",exact=True).click(timeout=15000)
                            await pilot.wait_for(state="detached",timeout=15000)
                            await audit_index(pool,board)
                            assert (await client.get(f"/api/v1/boards/{board}/document",headers=owner)).json()==saved
                            # Seed exact durable old queues after the real pilot
                            # releases its writer lock, then suspend the pilot.
                            seeded=await a.evaluate("config=>window.networkInk.seedRetainedEpochs(config)",configs[0])
                            from ink_pilot_lifecycle import suspend_imported_pilot, resume_imported_pilot
                            epoch_head=(await recover(pool,board)).sequence
                            assert await suspend_imported_pilot(pool,board,teacher["access_token"],expected_epoch=1)=={"epoch":2,"head":epoch_head}
                            recovery_sockets=[]
                            def observed_recovery_socket(ws):
                                if ws.url==configs[0]["url"]:
                                    recovery_sockets.append(ws.url)
                            a.on("websocket",observed_recovery_socket)
                            await a.evaluate("config=>window.networkInk.openControlledBoardApp(config)",configs[0])
                            recovery=a.locator('[data-controlled-entry="recovery"]')
                            await recovery.wait_for(timeout=15000)
                            assert await a.locator('[data-board-ink-pilot],section[aria-label="Доска"]').count()==0
                            assert await recovery.get_by_label("Старые черновики",exact=True).count()==1
                            await recovery.get_by_label("Несохранённые операции нового движка",exact=True).click()
                            await recovery.get_by_role("button",name="Проверить очереди операций",exact=True).click()
                            for epoch,expected,label in [(None,seeded["legacy"],"Выгрузить очередь без эпохи"),
                                    (1,seeded["previous"],"Выгрузить очередь эпохи 1")]:
                                async with a.expect_download(timeout=15000) as downloaded:
                                    await recovery.get_by_role("button",name=label,exact=True).click()
                                file=await downloaded.value
                                assert file.suggested_filename==f"lektrus-recovery-{epoch if epoch is not None else 'unversioned'}.json"
                                payload=json.loads((await file.path()).read_text(encoding="utf-8"))
                                assert payload==dict(account=configs[0]["author"],board=configs[0]["board"],
                                    writer=configs[0]["writer"],epoch=epoch,batches=[expected])
                            assert await recovery.locator('[data-ink-retained-recovery] button').count()==3
                            assert recovery_sockets==[]
                            a.remove_listener("websocket",observed_recovery_socket)
                            await recovery.get_by_role("button",name="Выйти",exact=True).click()
                            await recovery.wait_for(state="detached",timeout=15000)
                            assert (await recover(pool,board)).sequence==epoch_head
                            await a.evaluate("config=>window.networkInk.open(config)",configs[0])
                            await a.wait_for_function("window.networkInk.status()?.state==='blocked'",timeout=15000)
                            assert await a.evaluate("window.networkInk.durableRows()")==[seeded["previous"]]
                            assert await a.evaluate("window.networkInk.size()")==0
                            assert (await recover(pool,board)).sequence==epoch_head
                            await a.evaluate("window.networkInk.close(true)")
                            assert await resume_imported_pilot(pool,board,teacher["access_token"],expected_epoch=2,expected_head=epoch_head)=={"epoch":3,"head":epoch_head}
                            fresh_grant=await read_imported_pilot_config(pool,board,teacher["access_token"])
                            assert fresh_grant=={**mixed_config,"epoch":3}
                            fresh_config={**configs[0],"mixedOrder":fresh_grant}
                            # Old epoch cannot open either editor even when the new epoch is active.
                            await a.evaluate("config=>window.networkInk.openControlledBoardApp(config)",configs[0])
                            await recovery.wait_for(timeout=15000)
                            assert await a.locator('[data-board-ink-pilot],section[aria-label="Доска"]').count()==0
                            await recovery.get_by_role("button",name="Выйти",exact=True).click()
                            await recovery.wait_for(state="detached",timeout=15000)
                            # Rejected credentials must not expose local recovery.
                            await a.evaluate("config=>window.networkInk.openControlledBoardApp(config)",{**fresh_config,"token":"invalid"})
                            await recovery.wait_for(timeout=15000)
                            assert await recovery.get_by_label("Старые черновики",exact=True).count()==0
                            assert await recovery.get_by_label("Несохранённые операции нового движка",exact=True).count()==0
                            await recovery.get_by_role("button",name="Выйти",exact=True).click()
                            await recovery.wait_for(state="detached",timeout=15000)
                            assert (await recover(pool,board)).sequence==epoch_head
                            print("Controlled entry: authenticated suspended/stale recovery and denied credentials never mount a writer PASS",flush=True)
                            print("Recovery-only entry: exact unversioned/epoch FIFO downloads, no socket or foreign writer, denied credentials hidden PASS",flush=True)
                            await a.evaluate("config=>window.networkInk.open(config)",fresh_config)
                            await a.wait_for_function("window.networkInk.status()?.writable",timeout=15000)
                            assert await a.evaluate("window.networkInk.durableRows()")==[]
                            retained=await a.evaluate("window.networkInk.retainedEpochs()")
                            assert {row["epoch"]:row["count"] for row in retained}=={None:1,1:1}
                            assert (await a.evaluate("window.networkInk.readRetainedEpoch(1)"))["batches"]==[seeded["previous"]]
                            assert (await a.evaluate("window.networkInk.readRetainedEpoch(null)"))["batches"]==[seeded["legacy"]]
                            assert (await recover(pool,board)).sequence==epoch_head
                            # New input is legal only in the newly granted epoch.
                            await a.mouse.move(60,70);await a.mouse.down();await a.mouse.move(90,80);await a.mouse.up()
                            await settled(a)
                            assert (await recover(pool,board)).sequence>epoch_head
                            assert await a.evaluate("window.networkInk.durableRows()")==[]
                            assert (await a.evaluate("window.networkInk.readRetainedEpoch(1)"))["batches"]==[seeded["previous"]]
                            # Keep the original admitted idle teacher socket.
                            # Independently mount the real student BoardApp and
                            # hold ONLY its submit frames after admission. The
                            # actual local IndexedDB commit still runs; this is
                            # deterministic fault injection, not network timing.
                            recovery_config={**configs[1],"mixedOrder":fresh_grant}
                            await b.evaluate("config=>window.networkInk.openBoardAppPilot(config)",recovery_config)
                            recovery_pilot=b.locator('[data-board-ink-pilot="true"]')
                            await recovery_pilot.wait_for(timeout=30000)
                            await b.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot] [role="status"]')?.textContent==="Готово" """,timeout=30000)
                            export_button=recovery_pilot.get_by_role("button",name="Выгрузить несохранённые операции",exact=True)
                            assert await export_button.count()==0
                            assert await b.evaluate("config=>window.networkInk.durableRows(config)",recovery_config)==[]
                            await b.evaluate("""url=>{
                                const original=WebSocket.prototype.send;
                                window.__heldRecoverySubmits=[];
                                WebSocket.prototype.send=function(data){
                                    if(this.url===url&&typeof data==="string"&&JSON.parse(data).type==="submit"){
                                        if(window.__heldRecoverySubmits.length>=8)throw Error("recovery_submit_limit");
                                        window.__heldRecoverySubmits.push(data);return;
                                    }
                                    return Reflect.apply(original,this,[data]);
                                };
                            }""",recovery_config["url"])
                            bounds=await recovery_pilot.get_by_label("Тестовая доска").bounding_box()
                            assert bounds and bounds["width"]>200 and bounds["height"]>200
                            rx,ry=bounds["x"]+50,bounds["y"]+80
                            await b.mouse.move(rx,ry)
                            await b.mouse.down()
                            await b.mouse.move(rx+80,ry+40,steps=8)
                            await b.mouse.up()
                            # The four-batch transport window may be full.
                            # Require durable finish, not its actual submission.
                            await b.wait_for_function("""async config=>
                                (await window.networkInk.durableRows(config)).some(row=>
                                    JSON.parse(row.wire).operations.some(op=>op.type==="finish"))""",
                                arg=recovery_config,timeout=10000)
                            pending=await b.evaluate("config=>window.networkInk.durableRows(config)",recovery_config)
                            held=await b.evaluate("window.__heldRecoverySubmits")
                            assert pending and held and held==[row["wire"] for row in pending[:len(held)]]
                            live_head=(await recover(pool,board)).sequence
                            assert live_head>epoch_head
                            pending_id=json.loads(pending[0]["wire"])["operations"][0]["stroke_id"]
                            assert (await recover(pool,board)).get(pending_id) is None
                            assert await suspend_imported_pilot(pool,board,teacher["access_token"],expected_epoch=3)=={"epoch":4,"head":live_head}
                            await a.wait_for_function("window.networkInk.status()?.state==='blocked'",timeout=15000)
                            await b.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot] [role="status"]')?.textContent==="Доступ закрыт" """,timeout=15000)
                            assert await recovery_pilot.get_by_role("button",name="Карандаш",exact=True).is_disabled()
                            assert await recovery_pilot.locator('[data-ink-id]').count()==0
                            await assert_blocked_boardapp_download(b,recovery_config,pending,live_head)
                            # Re-read after the document is destroyed: neither
                            # the download nor teardown may delete pending rows.
                            await b.reload()
                            await b.wait_for_function("!!window.networkInk",timeout=30000)
                            assert await b.evaluate("config=>window.networkInk.durableRows(config)",recovery_config)==pending
                            after_block=await recover(pool,board)
                            assert after_block.sequence==live_head and after_block.get(pending_id) is None
                            print("Actual BoardApp blocked recovery download: complete memory, exact current epoch FIFO, no replay, reload preservation PASS",flush=True)
                            await a.evaluate("window.networkInk.close(true)")
                            from ink_legacy_rollback import read_legacy_rollback_candidate
                            candidate=await read_legacy_rollback_candidate(pool,board,teacher["access_token"],
                                expected_epoch=4,expected_head=live_head)
                            # The real legacy document parser must accept the
                            # reverse projection; compare all point coordinates.
                            parsed=await a.evaluate("""async raw=>{
                                const {parseDocument}=await import("/src/boardModel.ts");
                                return JSON.stringify(parseDocument(raw).items.map(i=>({
                                    id:i.id,kind:i.kind,createdBy:i.createdBy??null,
                                    points:i.points??null,x:i.x,y:i.y,rotation:i.rotation??0,
                                    hidden:i.hidden===true,groupId:i.groupId??null,locked:i.locked===true
                                })));
                            }""",json.dumps(candidate["document"]))
                            expected=[dict(id=i["id"],kind=i["kind"],createdBy=i.get("createdBy"),
                                points=i.get("points"),x=i["x"],y=i["y"],rotation=i.get("rotation",0),
                                hidden=i.get("hidden",False),groupId=i.get("groupId") or None,
                                locked=i.get("locked",False) if i["kind"] not in ("pen","marker") else False)
                                for i in candidate["document"]["items"]]
                            assert json.loads(parsed)==expected
                            frozen_static={i["id"]:i for i in saved["document"]["items"]+
                                [e["stroke"] for e in saved["document"].get("ink",[])] if i["id"] in reserved_ids}
                            assert set(frozen_static)==set(reserved_ids)
                            assert {i["id"]:i for i in candidate["document"]["items"] if i["id"] in frozen_static}==frozen_static
                            assert candidate["readyForLegacyActivation"] is False
                            assert (await client.get(f"/api/v1/boards/{board}/document",headers=owner)).json()==saved
                            print("Reverse legacy candidate: real document parser, exact item order and local points PASS",flush=True)
                            assert await resume_imported_pilot(pool,board,teacher["access_token"],expected_epoch=4,expected_head=live_head)=={"epoch":5,"head":live_head}
                            await audit_index(pool,board)
                            print("Pilot suspension/resume: stale and live sockets denied, real IndexedDB old queues retained, fresh input committed PASS",flush=True)
                            # Install the exact reviewed candidate without
                            # opening either writer. Real legacy HTTP reads
                            # from both participants must see the new version.
                            from ink_legacy_rollback_stage import stage_legacy_rollback
                            assert await suspend_imported_pilot(pool,board,teacher["access_token"],
                                expected_epoch=5)=={"epoch":6,"head":live_head}
                            installed=await stage_legacy_rollback(pool,board,teacher["access_token"],
                                expected_epoch=6,expected_head=live_head,expected_source_version=saved["version"],
                                expected_document_digest=candidate["documentDigest"])
                            assert installed["version"]==saved["version"]+1 and installed["epoch"]==7
                            assert installed["readyForLegacyActivation"] is False
                            legacy_url=f"/api/v1/boards/{board}/document"
                            restored=(await client.get(legacy_url,headers=owner)).json()
                            assert restored["version"]==installed["version"] and restored["document"]==candidate["document"]
                            peer_document=(await client.get(legacy_url,headers=student_headers)).json()
                            assert peer_document["version"]==restored["version"] and peer_document["document"]==restored["document"]
                            stale=await client.put(legacy_url,headers=owner,json={
                                "expected_version":saved["version"],"document":saved["document"]})
                            assert stale.status_code==409,stale.text
                            assert (await recover(pool,board)).sequence==live_head
                            assert (await client.get(raster_url,headers=owner)).content==raster_bytes
                            assert (await client.get(raster_url,headers=student_headers)).content==raster_bytes
                            print("Reverse legacy stage: installed exact reviewed document and raster bytes, stale save rejected, both writers closed PASS",flush=True)
                            from ink_legacy_writer_release import release_staged_legacy,issue_legacy_editor_grant,HISTORY_POLICY,PENDING_POLICY
                            policy=dict(history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY)
                            released=await release_staged_legacy(pool,board,teacher["access_token"],
                                expected_epoch=installed["epoch"],expected_head=live_head,expected_version=installed["version"],
                                expected_digest=installed["documentDigest"],**policy)
                            grant=await issue_legacy_editor_grant(pool,board,teacher["access_token"],
                                expected_epoch=released["epoch"],expected_version=installed["version"],
                                expected_digest=installed["documentDigest"],**policy)
                            config=dict(**grant,board=str(board),actor=str(TEACHER),token=teacher["access_token"],
                                apiOrigin=f"http://127.0.0.1:{port}")
                            old_cache=await a.evaluate("config=>window.networkInk.openRollbackEditor(config)",config)
                            await a.locator('section[aria-label="Доска"]').wait_for(timeout=30000)
                            assert await a.locator('[data-object="stale-draft-object"]').count()==0
                            await a.get_by_label("Старые черновики",exact=True).click()
                            await a.get_by_role("button",name="Проверить черновики",exact=True).click()
                            export=a.get_by_role("button",name="Выгрузить старые черновики JSON",exact=True)
                            async with a.expect_download(timeout=15000) as downloaded:
                                await export.click()
                            download=await downloaded.value
                            assert download.suggested_filename==f"lektrus-legacy-retained-{board}.json"
                            retained_file=json.loads((await download.path()).read_text(encoding="utf-8"))
                            assert retained_file=={"format":"lektrus-legacy-retained-recovery-v1",
                                "board":str(board),"account":str(TEACHER),"records":{
                                    "indexedWorkingCopy":{"status":"present","raw":old_cache["stale"]},
                                    "localWorkingCopy":{"status":"present","raw":old_cache["fallback"]},
                                    "attachmentPending":{"status":"present","raw":old_cache["pending"]},
                                    "attachmentDecisions":{"status":"present","raw":old_cache["decisions"]}}}
                            await a.get_by_label("Старые черновики",exact=True).click()
                            assert await a.locator('[data-object="stale-draft-object"]').count()==0
                            await a.locator('[data-interface-control="pen"]:visible').first.click()
                            canvas=a.locator('section[aria-label="Доска"]')
                            rect=await canvas.bounding_box()
                            await a.mouse.move(rect["x"]+rect["width"]*.65,rect["y"]+rect["height"]*.55)
                            await a.mouse.down()
                            await a.mouse.move(rect["x"]+rect["width"]*.75,rect["y"]+rect["height"]*.65,steps=8)
                            await a.mouse.up()
                            for _ in range(150):
                                row=(await client.get(legacy_url,headers=owner)).json()
                                if row["version"]>installed["version"] and len(row["document"]["items"])+len(row["document"].get("ink",[]))>len(candidate["document"]["items"]):
                                    break
                                await asyncio.sleep(.1)
                            else:
                                pytest.fail("fresh rollback BoardApp drawing not committed")
                            ids={i["id"] for i in row["document"]["items"]}
                            ids.update(e["stroke"]["id"] for e in row["document"].get("ink",[]))
                            assert "stale-draft-object" not in ids
                            assert set(i["id"] for i in candidate["document"]["items"])<ids
                            resumed_static={i["id"]:i for i in row["document"]["items"]+
                                [e["stroke"] for e in row["document"].get("ink",[])] if i["id"] in frozen_static}
                            assert set(resumed_static)==set(frozen_static)
                            for key,item in frozen_static.items():
                                for field in ("hidden","groupId","locked"):
                                    assert resumed_static[key].get(field)==item.get(field),(key,field)
                                if item["kind"] in ("pen","marker"):
                                    for field in ("x","y","width","height","rotation","weight","color","points","createdBy"):
                                        assert resumed_static[key].get(field)==item.get(field),(key,field)
                                if item["kind"]=="image":
                                    for field in ("assetId","mime","name","imageCrop","imageSourceAspect","x","y","width","height"):
                                        assert resumed_static[key].get(field)==item.get(field),(key,field)
                                if item["kind"] in ("sticky","frame"):
                                    for field in ("text","color","notes","presentationOrder","stickerInk","rotation"):
                                        assert resumed_static[key].get(field)==item.get(field),(key,field)
                            print("Reverse legacy static metadata: exact source bodies, parser and fresh legacy save preserve group/visibility/lock PASS",flush=True)
                            assert await a.evaluate("""async ({oldKey,stale})=>{
                                const {readScopedBoardCache}=await import("/src/boardDraftStorage.ts");
                                return await readScopedBoardCache(oldKey)===stale;
                            }""",old_cache)
                            assert await a.evaluate("""config=>JSON.parse(localStorage.getItem(
                                "lektrus.attachment.pending."+config.board+"."+config.actor))[0].requestId==="stale-attachment" """,config)
                            assert await a.evaluate("""({config,old})=>
                                localStorage.getItem(old.oldKey)===old.fallback&&
                                localStorage.getItem("lektrus.attachment.pending."+config.board+"."+config.actor)===old.pending&&
                                localStorage.getItem("lektrus.attachment.decisions."+config.board+"."+config.actor)===old.decisions
                            """,{"config":config,"old":old_cache})
                            assert (await recover(pool,board)).sequence==live_head
                            print("Fresh rollback legacy recovery download: exact four old records, independent divergent copies, no adoption or deletion PASS",flush=True)
                            await a.evaluate("window.rollbackTestExit()")
                            print("Fresh legacy BoardApp: old draft and attachment queue retained, new drawing committed with scoped grant PASS",flush=True)
                        for _ in range(1500):
                            if gateway.stats()["connections"]==0:
                                break
                            await asyncio.sleep(.01)
                        else:
                            pytest.fail("ink sockets did not release their room leases")
                        closed_metrics=registry._entries[board].room.metrics()
                        if classroom is not None:
                            classroom["closed"]=gateway.stats()
                            assert classroom["closed"]["socket_tasks"]==0
                            assert classroom["closed"]["connections"]==0
                        assert closed_metrics["attempt_overflow"]==0
                        pool_windows["closed"]=pool_window()
                        windows=list(pool_windows.values())
                        for before,after in zip(windows,windows[1:]):
                            assert all(after["timings"][key]["count"]>=value["count"]
                                       for key,value in before["timings"].items())
                        print("ink-vnext real browser paired input-to-frame-opportunity ms:",
                              json.dumps({"samples":[round(v,1) for v in samples],
                                          "max":round(max(samples),1),"count":len(samples),
                                          "unpaced_burst":{"samples_per_writer":64,
                                              "dispatch_and_peer_frame_ms":round(burst_ms,1)},"sustained":sustained,
                                          "capacity_rejection_checked":capacity_checked,"network":network,
                                          "classroom":classroom,"sustained_erase":sustained_erase,
                                          "guard_metadata":guard_evidence,
                                          "mixed_order":{"initial":mixed_initial is not None,"final":mixed_final is not None,
                                                         "local_node_adoption":mixed,"local_move_cut_preview":mixed},
                                          "room":room_metrics,"room_after_close":closed_metrics,
                                          "pool_windows":pool_windows}))
                    except Exception:
                        print("ink network profile",json.dumps(network))
                        for index,page in enumerate(pages):
                            try:
                                diagnostic=await page.evaluate("""()=>({status:window.networkInk?.status(),
                                  errors:window.networkInk?.errors(),admissions:window.networkInk?.admissions(),
                                  active:window.networkInk?.view(false).map(
                                    s=>({id:s.id,author:s.author,count:s.points.length,finished:s.finished}))})""")
                                print("ink browser failure",index,json.dumps(diagnostic))
                            except Exception as error:
                                print("ink browser diagnostic unavailable",index,str(error))
                        entry=registry._entries.get(board)
                        if entry is not None:
                            print("ink room failure diagnostics",json.dumps(entry.room.metrics()))
                        raise
                    finally:
                        await browser.close()
            finally:
                await gateway.aclose()
                server.should_exit=True
                await asyncio.wait_for(server_task,10)
                if vite is not None and vite.returncode is None:
                    vite.terminate()
                    try:
                        await asyncio.wait_for(vite.wait(),5)
                    except asyncio.TimeoutError:
                        vite.kill();await vite.wait()


@pytest.mark.asyncio
@pytest.mark.parametrize("crash_target",["gateway","browser"])
async def test_real_browser_recovers_after_gateway_process_death(client,tmp_path,crash_target):
    """SIGKILL after COMMIT; either gateway or persistent student browser dies."""
    import signal
    import sys
    from playwright.async_api import async_playwright

    board=await fixture(client)
    pool=app.state.pool
    teacher,_=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1",0))
        port=reservation.getsockname()[1]
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1",0))
        web_port=reservation.getsockname()[1]
    origin=f"http://127.0.0.1:{web_port}"
    url=origin+"/tests/fixtures/ink-vnext-network.html"
    health_url=f"http://127.0.0.1:{port}/health"
    processes=[]
    logs=[]
    async def stop(process):
        if process.returncode is None:
            process.kill()
            assert await asyncio.wait_for(process.wait(),5)==-signal.SIGKILL

    async with httpx.AsyncClient(timeout=2) as http:
        async def start_gateway(crash):
            log=(tmp_path/("gateway-first.log" if crash else "gateway-restarted.log")).open("wb")
            logs.append(log)
            process=await asyncio.create_subprocess_exec(sys.executable,"-u",
                str(Path(__file__).with_name("ink_test_socket_crash_worker.py")),
                stdin=asyncio.subprocess.PIPE,stdout=log,stderr=asyncio.subprocess.STDOUT)
            processes.append(process)
            config={"board":str(board),"victim":str(STUDENT),"origin":origin,"port":port,"crash":crash,
                    "browser_crash":crash_target=="browser"}
            process.stdin.write((json.dumps(config)+"\n").encode())
            await process.stdin.drain()
            process.stdin.close()
            for _ in range(150):
                assert process.returncode is None,Path(log.name).read_text()
                try:
                    response=await http.get(health_url)
                    if response.status_code==200:
                        assert response.json()["pid"]==process.pid
                        return process,Path(log.name)
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(.1)
            pytest.fail("gateway startup timed out: "+Path(log.name).read_text())

        async def markers(path,point):
            for _ in range(150):
                records=[json.loads(line[len("INK_SOCKET_TEST "):])
                         for line in path.read_text().splitlines()
                         if line.startswith("INK_SOCKET_TEST ") and line.endswith("}")]
                found=[r for r in records if r["point"]==point]
                if found:
                    return found
                await asyncio.sleep(.1)
            pytest.fail("missing crash marker: "+path.read_text())

        try:
            first,first_log=await start_gateway(True)
            web_log=(tmp_path/"vite-restart.log").open("wb")
            logs.append(web_log)
            vite=await asyncio.create_subprocess_exec("node","node_modules/vite/bin/vite.js",
                "--host","127.0.0.1","--port",str(web_port),"--strictPort",cwd=ROOT,
                stdout=web_log,stderr=asyncio.subprocess.STDOUT)
            processes.append(vite)
            for _ in range(150):
                assert vite.returncode is None,Path(web_log.name).read_text()
                try:
                    if (await http.get(url)).status_code==200:
                        break
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(.1)
            else:
                pytest.fail("Vite startup timed out")
            async with async_playwright() as pw:
                if crash_target=="browser":
                    await _check_browser_process_recovery(pw,tmp_path,board,pool,teacher,student,url,
                        f"ws://127.0.0.1:{port}/ink",first,first_log,markers,http,health_url)
                    return
                browser=await pw.chromium.launch(args=["--no-sandbox","--disable-dev-shm-usage",
                    "--disable-background-timer-throttling","--disable-renderer-backgrounding",
                    "--disable-backgrounding-occluded-windows"])
                try:
                    contexts=[await browser.new_context(viewport={"width":800,"height":600}) for _ in range(2)]
                    a,b=[await context.new_page() for context in contexts]
                    pages=[a,b]
                    sent_submits=[]
                    def capture_submit(payload):
                        if isinstance(payload,str) and json.loads(payload).get("type")=="submit":
                            sent_submits.append(payload)
                    b.on("websocket",lambda ws:ws.on("framesent",capture_submit))
                    configs=[{"author":str(uid),"board":str(board),"writer":"crash-writer",
                        "url":f"ws://127.0.0.1:{port}/ink","token":auth["access_token"],"color":color}
                        for uid,auth,color in [(TEACHER,teacher,"#123456"),(STUDENT,student,"#aa3300")]]
                    async def open_page(page,config):
                        await page.goto(url)
                        await page.wait_for_function("window.networkInk")
                        await page.evaluate("config=>window.networkInk.open(config)",config)
                        await page.wait_for_function("window.networkInk.status()?.writable",timeout=15000)
                        await page.evaluate("window.restartSentinel=crypto.randomUUID()")
                        return await page.evaluate("window.restartSentinel")
                    sentinels=await asyncio.gather(*(open_page(p,c) for p,c in zip(pages,configs)))
                    # Establish one confirmed point before the interrupted append.
                    await b.mouse.move(100,100)
                    await b.mouse.down()
                    await a.wait_for_function("window.networkInk.view(false).length===1",timeout=15000)
                    await b.wait_for_function("window.networkInk.status().inFlight===0",timeout=15000)
                    key=await a.evaluate("window.networkInk.view(false)[0].id")
                    await b.mouse.move(120,100)
                    barrier=(await markers(first_log,"committed_before_ack"))[0]
                    assert len(barrier["frames"])==1 and barrier["frames"][0]["type"]=="append"
                    assert barrier["frames"][0]["stroke_id"]==key
                    assert await b.evaluate("window.networkInk.status().inFlight")>=1
                    assert await b.evaluate("window.networkInk.status().pointer")=="draw"
                    # Capture actual pending IndexedDB rows; exact bytes must
                    # survive socket reset, not just an in-memory retry.
                    read_queue="""()=>new Promise((resolve,reject)=>{
                        const r=indexedDB.open('lektrus-ink-vnext-outbox',1);
                        r.onerror=()=>reject(r.error);
                        r.onsuccess=()=>{const db=r.result;
                            const tx=db.transaction('queue','readonly');
                            const q=tx.objectStore('queue').getAll();
                            q.onsuccess=()=>resolve(q.result.map(x=>x.wire));
                            q.onerror=()=>reject(q.error);tx.oncomplete=()=>db.close();
                        };
                    })"""
                    wires=await b.evaluate(read_queue)
                    assert len(wires)==1
                    assert json.loads(wires[0])["operations"]==barrier["frames"]
                    assert len(sent_submits)==2 and sent_submits[-1]==wires[0]
                    before_restart_sends=list(sent_submits)
                    assert first.returncode is None
                    await stop(first)
                    for page in pages:
                        await page.wait_for_function("!window.networkInk.status().writable",timeout=15000)
                    before=await recover(pool,board)
                    assert before.get(key).all_points()==[(100,100),(120,100)]
                    # The existing held gesture continues while disconnected.
                    await b.mouse.move(140,100)
                    await b.mouse.up()
                    await b.wait_for_function("window.networkInk.status().pointer===null",timeout=15000)
                    async def offline_queue():
                        for _ in range(150):
                            rows=await b.evaluate(read_queue)
                            if any(op["type"]=="finish" for wire in rows for op in json.loads(wire)["operations"]):
                                return rows
                            await asyncio.sleep(.05)
                        pytest.fail("offline finish not persisted")
                    queued=await offline_queue()
                    assert queued[0]==wires[0]
                    started=perf_counter()
                    second,second_log=await start_gateway(False)
                    assert second.pid!=first.pid
                    await asyncio.gather(*(p.wait_for_function("""id=>{
                        const s=window.networkInk.status(),v=window.networkInk.view(false);
                        return s.writable&&s.inFlight===0&&s.pendingDraw===0&&v.length===1&&
                            v[0].id===id&&v[0].finished&&JSON.stringify(v[0].points)===JSON.stringify([[100,100],[120,100],[140,100]])&&
                            window.networkInk.probe([id])[0]?.drawn;
                    }""",arg=key,timeout=20000) for p in pages))
                    recovery_ms=(perf_counter()-started)*1000
                    assert await b.evaluate(read_queue)==[]
                    assert sent_submits==before_restart_sends+queued,"replay must preserve exact durable wire bytes"
                    assert await asyncio.gather(*(p.evaluate("window.restartSentinel") for p in pages))==sentinels
                    replayed=await markers(second_log,"replayed")
                    assert replayed[0]["frames"]==barrier["frames"]
                    assert replayed[0]["receipts"]==[{"sequence":n,"duplicate":True} for n in barrier["sequences"]]
                    assert [f for r in replayed for f in r["frames"]]==[op for wire in queued for op in json.loads(wire)["operations"]]
                    final=await recover(pool,board)
                    assert final.sequence==4 and final.get(key).finished
                    assert final.get(key).all_points()==[(100,100),(120,100),(140,100)]
                    await audit_index(pool,board)
                    # Normal editing resumes on the other author after restart.
                    await a.mouse.move(200,200);await a.mouse.down();await a.mouse.move(220,200);await a.mouse.up()
                    await asyncio.gather(*(p.wait_for_function("""()=>{
                        const s=window.networkInk.status(),v=window.networkInk.view(false);
                        return s.writable&&s.inFlight===0&&s.pendingDraw===0&&v.length===2&&v.every(x=>x.finished);
                    }""",timeout=15000) for p in pages))
                    await audit_index(pool,board)
                    assert await a.evaluate("window.networkInk.view()")==await b.evaluate("window.networkInk.view()")
                    assert all(not e for e in await asyncio.gather(*(p.evaluate("window.networkInk.errors()") for p in pages)))
                    assert (await http.get(health_url)).json()["connections"]==2
                    await asyncio.gather(*(p.evaluate("window.networkInk.close()") for p in pages))
                    for _ in range(150):
                        if (await http.get(health_url)).json()["connections"]==0:
                            break
                        await asyncio.sleep(.05)
                    else:
                        pytest.fail("restarted gateway leaked connections")
                    await _check_compacted_fifo(b,configs[1],pool,board)
                    print("ink gateway restart evidence",json.dumps({"sigkill":True,"restarted":True,
                        "contexts":2,"recovery_ms":round(recovery_ms,1),"same_pages":True,
                        "duplicate_receipts":len(barrier["sequences"]),"offline_batches":len(queued),
                        "original_stroke_points":3,"resumed_editing":True,"exact_wire_replay":True}),flush=True)
                finally:
                    await browser.close()
        finally:
            for process in reversed(processes):
                await stop(process)
            for log in logs:
                log.close()


async def _check_compacted_fifo(page,config,pool,board):
    """Actual IDB + gateway retry. Restore an old IDB profile after receipt packing."""
    from test_ink_operations import erase
    config={**config,"writer":"retention-writer","expectedBoard":str(board)}
    async def enqueue(key):
        ops=[{"type":"begin","stroke_id":key,"generation":1,"kind":"pen","color":"#123456",
              "weight":3,"points":[[0,0]]},
             {"type":"finish","stroke_id":key,"generation":1,"offset":1}]
        return await page.evaluate("""async ([c,ops])=>{
            const {openInkOutbox}=await import("/src/inkVNextOutbox.ts");
            const box=await openInkOutbox(c.author,c.board,c.writer);
            try{return await box.enqueueDraw(ops)}finally{box.close()}
        }""",[config,ops])
    old=await enqueue("discarded")
    backup="""([row,meta])=>new Promise((resolve,reject)=>{
        const req=indexedDB.open("lektrus-ink-vnext-outbox",1);
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{
            const db=req.result,tx=db.transaction(["queue","meta"],meta?"readwrite":"readonly");
            const m=tx.objectStore("meta"),q=tx.objectStore("queue"),prior=m.get(row.scope);
            tx.onabort=()=>{db.close();reject(tx.error)};
            tx.oncomplete=()=>{db.close();resolve(prior.result)};
            if(meta)prior.onsuccess=()=>{
                if(prior.result.count!==0||prior.result.prefix.retired!==2){tx.abort();return}
                q.add(row);m.put(meta);
            };
        };
    })"""
    saved=await page.evaluate(backup,[old,None])
    assert saved["count"]==1 and saved["prefix"]["retired"]==0
    assert all(op["op_id"].startswith("d2_") for op in json.loads(old["wire"])["operations"])
    # Commit the exact bytes without handing any ACK to the offline browser.
    receipts=await append_batch(pool,board,STUDENT,json.loads(old["wire"])["operations"],authorize=authorize,
                                request_id=old["requestId"])
    discard={"type":"discard_undo","op_id":"discard-old","stroke_id":"discarded","generation":1}
    await append_batch(pool,board,TEACHER,[erase("discarded","cut-old"),discard],authorize=authorize)
    assert await compact(pool,board)
    before=await recover(pool,board)
    assert before.get("discarded") is None and before.archived_points==0
    assert before._tombstones["discarded"]==1
    assert not await pool.fetchval("SELECT count(*) FROM ink_vnext_operations WHERE board_id=$1",board)
    tail=await enqueue("offline")
    sent,acks,claims,observed=[],[],[],[]
    def capture(ws):
        ws.on("framesent",lambda raw:claims.append(json.loads(raw)) if json.loads(raw)["type"]=="queue_retire" else None)
        ws.on("framereceived",lambda raw:observed.append(json.loads(raw)) if json.loads(raw)["type"]=="queue_retirement_observed" else None)
        ws.on("framesent",lambda raw:sent.append(raw) if json.loads(raw)["type"]=="submit" else None)
        ws.on("framereceived",lambda raw:acks.append(json.loads(raw)) if json.loads(raw)["type"]=="ack" else None)
    page.on("websocket",capture)
    await page.reload()
    await page.wait_for_function("window.networkInk")
    await page.evaluate("c=>window.networkInk.open(c)",config)
    await page.wait_for_function("""()=>{
        const s=window.networkInk.status();
        return s.writable&&s.inFlight===0&&window.networkInk.absent("discarded")&&
            window.networkInk.view().some(x=>x.id==="offline"&&x.finished);
    }""",timeout=15000)
    assert sent==[old["wire"],tail["wire"]]
    assert [a["request_id"] for a in acks]==[old["requestId"],tail["requestId"]]
    assert acks[0]["receipts"]==[dict(op_id=r.op_id,sequence=r.sequence,duplicate=True) for r in receipts]
    assert [r["duplicate"] for r in acks[1]["receipts"]]==[False,False]
    assert await page.evaluate("window.networkInk.durableRows()")==[]
    after=await recover(pool,board)
    assert after.sequence==before.sequence+2 and after.get("offline").finished
    assert after.get("discarded") is None and after._tombstones==before._tombstones
    from ink_journal import confirm_queue_prefix
    from app import board_access
    async def read(conn,target,actor):
        await board_access(conn,target,actor)
    async with pool.acquire() as conn:
        assert await confirm_queue_prefix(conn,board,STUDENT,tail["requestId"],after.sequence,
                                          authorize=read)==after.sequence
    # Idle heartbeat emits the persisted exact claim; the server commits
    # observation before its reply. Reopening with an empty FIFO replays it.
    expected={"type":"queue_retire","request_id":tail["requestId"],"receipt_through":after.sequence}
    response={"type":"queue_retirement_observed","request_id":tail["requestId"],
              "confirmed":True,"receipt_through":after.sequence,"awaiting_checkpoint":True}
    async def wait_observation(count):
        for _ in range(300):
            if observed.count(response)>=count:
                return
            await asyncio.sleep(.05)
        pytest.fail("missing durable queue retirement observation")
    await wait_observation(1)
    assert expected in claims
    assert await pool.fetchval("""SELECT retirement_observed FROM ink_vnext_queue_batches
        WHERE board_id=$1 AND actor=$2 AND request_id=$3""",board,STUDENT,tail["requestId"]) is True
    await page.evaluate("window.networkInk.close()")
    await page.reload()
    await page.wait_for_function("window.networkInk")
    await page.evaluate("c=>window.networkInk.open(c)",config)
    await wait_observation(2)
    assert claims.count(expected)>=2
    assert sent==[old["wire"],tail["wire"]]
    assert (await recover(pool,board)).snapshot()==after.snapshot()
    await audit_index(pool,board)
    await page.evaluate("window.networkInk.close()")
    assert await pool.fetchval("""SELECT packed FROM ink_vnext_queue_batches
        WHERE board_id=$1 AND actor=$2 AND request_id=$3""",board,STUDENT,old["requestId"])
    assert not await pool.fetchval("""SELECT count(*) FROM ink_vnext_receipts
        WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[])""",board,STUDENT,[r.op_id for r in receipts])
    # Restore a snapshot including its old ordinal counter. A fresh, distinct
    # nonce at ordinal two must not be discarded as an already seen packet.
    await page.evaluate(backup,[old,saved])
    fresh=await enqueue("extra")
    assert fresh["requestId"]!=tail["requestId"]
    assert fresh["requestId"].rsplit("_",1)[0]==tail["requestId"].rsplit("_",1)[0]
    await page.reload()
    await page.wait_for_function("window.networkInk")
    await page.evaluate("c=>window.networkInk.open(c)",config)
    await page.wait_for_function("""()=>{
        const s=window.networkInk.status();
        return s.writable&&s.inFlight===0&&window.networkInk.absent("discarded")&&
            ["offline","extra"].every(id=>window.networkInk.view().some(x=>x.id===id&&x.finished));
    }""",timeout=15000)
    assert sent==[old["wire"],tail["wire"],old["wire"],fresh["wire"]]
    assert len(acks)==4 and acks[2]==acks[0]
    assert [r["duplicate"] for r in acks[3]["receipts"]]==[False,False]
    assert await page.evaluate("window.networkInk.durableRows()")==[]
    restored=await recover(pool,board)
    assert restored.sequence==after.sequence+2 and restored.get("extra").finished and restored.get("offline").finished
    assert restored.get("discarded") is None and restored._tombstones==before._tombstones
    await audit_index(pool,board)
    await page.evaluate("window.networkInk.close()")
    print("C3 Chromium IDB + PostgreSQL: compacted and packed old draw duplicate, restored profile suffix once, no resurrection, durable retirement observation replay PASS")

    # The same real gateway, Chromium profile and PostgreSQL now exercise
    # a mixed bound edit batch saved offline before either operation is sent.
    edit_config={**config,"writer":"retention-edit-writer"}
    edit_ops=[{"type":"translate","op_id":"local-move","stroke_id":"offline",
               "generation":1,"dx":8,"dy":2},
              {"type":"erase","op_id":"local-erase","stroke_id":"extra","generation":1}]
    row=await page.evaluate("""async ([c,ops])=>{
        const {openInkOutbox,matchesQueuedInkIntent}=await import("/src/inkVNextOutbox.ts");
        const box=await openInkOutbox(c.author,c.board,c.writer);
        try{
            const row=await box.enqueueEdit(ops);
            if(!matchesQueuedInkIntent(row,ops))throw Error("edit_correlation");
            return row;
        }finally{box.close()}
    }""",[edit_config,edit_ops])
    edit_saved=await page.evaluate(backup,[row,None])
    assert edit_saved["count"]==1 and edit_saved["prefix"]["retired"]==0
    assert row["intentIds"]==["local-move","local-erase"]
    wire_ops=json.loads(row["wire"])["operations"]
    assert all(op["op_id"].startswith("d2_") for op in wire_ops)
    assert [{**op,"op_id":original["op_id"]} for op,original in zip(wire_ops,edit_ops)]==edit_ops

    async def open_edits():
        await page.reload()
        await page.wait_for_function("window.networkInk")
        await page.evaluate("c=>window.networkInk.open(c)",edit_config)
        await page.wait_for_function("""()=>{
            const s=window.networkInk.status();
            return s.writable&&s.inFlight===0&&window.networkInk.absent("extra")&&
                window.networkInk.view().some(x=>x.id==="offline"&&x.generation===2&&
                    x.translation[0]===8&&x.translation[1]===2);
        }""",timeout=15000)
        assert await page.evaluate("window.networkInk.durableRows()")==[]

    await open_edits()
    assert sent[-1]==row["wire"]
    edit_ack=acks[-1]
    assert edit_ack["request_id"]==row["requestId"]
    assert edit_ack["receipts"]==[dict(op_id=op["op_id"],sequence=restored.sequence+i+1,duplicate=False)
                                   for i,op in enumerate(wire_ops)]
    edited=await recover(pool,board)
    assert edited.sequence==restored.sequence+2 and edited.get("extra") is None
    await compact(pool,board)
    for _ in range(400):
        if await pool.fetchval("""SELECT packed FROM ink_vnext_queue_batches
            WHERE board_id=$1 AND actor=$2 AND request_id=$3""",board,STUDENT,row["requestId"]):
            break
        await asyncio.sleep(.05)
    else:
        pytest.fail("missing packed edit witness after browser retirement")
    assert not await pool.fetchval("""SELECT count(*) FROM ink_vnext_receipts
        WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[])""",
        board,STUDENT,[op["op_id"] for op in wire_ops])
    await page.evaluate("window.networkInk.close()")
    await page.evaluate(backup.replace("prefix.retired!==2","prefix.retired!==1"),[row,edit_saved])
    await open_edits()
    assert sent[-1]==sent[-2]==row["wire"]
    assert acks[-1]["receipts"]==[{**receipt,"duplicate":True} for receipt in edit_ack["receipts"]]
    assert (await recover(pool,board)).snapshot()==edited.snapshot()
    await audit_index(pool,board)
    await page.evaluate("window.networkInk.close()")
    print("C3 Chromium edit IDB + PostgreSQL: exact mixed edit wire, physical packing, old profile duplicate and no resurrection PASS")

async def _check_browser_process_recovery(pw,tmp_path,board,pool,teacher,student,url,ws_url,first,first_log,markers,http,health_url):
    """Kill a real browser process only after its local queue is durable."""
    import signal
    from ink_test_chromium_process import launch_chromium, kill_chromium

    read_queue="""()=>new Promise((resolve,reject)=>{
        const r=indexedDB.open('lektrus-ink-vnext-outbox',1);
        r.onerror=()=>reject(r.error);
        r.onsuccess=()=>{const db=r.result;
            const tx=db.transaction(['queue','meta'],'readonly');
            const q=tx.objectStore('queue').getAll(),m=tx.objectStore('meta').getAll();
            tx.oncomplete=()=>{db.close();resolve({rows:q.result,meta:m.result})};
            tx.onabort=()=>{db.close();reject(tx.error)};
        };
    })"""
    configs=[{"author":str(uid),"board":str(board),"expectedBoard":str(board),"writer":"crash-writer",
        "url":ws_url,"token":auth["access_token"],"color":color}
        for uid,auth,color in [(TEACHER,teacher,"#123456"),(STUDENT,student,"#aa3300")]]
    async def open_fixture(page):
        await page.set_viewport_size({"width":800,"height":600})
        await page.goto(url)
        await page.wait_for_function("window.networkInk")
    async def online(page,config):
        await page.evaluate("config=>window.networkInk.open(config)",config)
        await page.wait_for_function("window.networkInk.status()?.writable",timeout=15000)
    profile=tmp_path/"persistent-student-profile"
    teacher_browser=await pw.chromium.launch(args=["--no-sandbox","--disable-dev-shm-usage",
        "--disable-background-timer-throttling","--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows"])
    try:
        a=await teacher_browser.new_page(viewport={"width":800,"height":600})
        teacher_sockets=[]
        a.on("websocket",lambda ws:teacher_sockets.append(ws.url) if ws.url==ws_url else None)
        await open_fixture(a);await online(a,configs[0])
        await a.evaluate("window.restartSentinel=crypto.randomUUID()")
        sentinel=await a.evaluate("window.restartSentinel")
        async with launch_chromium(pw.chromium,profile,tmp_path/"student-first.log") as (old,context):
            b=await context.new_page()
            await open_fixture(b);await online(b,configs[1])
            await b.mouse.move(100,100);await b.mouse.down()
            await a.wait_for_function("window.networkInk.view(false).length===1",timeout=15000)
            await b.wait_for_function("window.networkInk.status().inFlight===0",timeout=15000)
            key=await a.evaluate("window.networkInk.view(false)[0].id")
            await b.mouse.move(120,100)
            barrier=(await markers(first_log,"committed_before_ack"))[0]
            assert len(barrier["frames"])==1 and barrier["frames"][0]["type"]=="append"
            assert barrier["frames"][0]["stroke_id"]==key
            assert await b.evaluate("window.networkInk.status().inFlight")>=1
            original=await b.evaluate(read_queue)
            assert len(original["rows"])==1
            prefix=original["meta"][0]["prefix"]
            assert (prefix["issued"],prefix["retired"],prefix["receiptThrough"])==(2,1,1)
            assert barrier["frames"][0]["op_id"].startswith("d2_")
            assert prefix["lastRequest"].startswith(f"q1_{prefix['writer']}_1_")
            assert json.loads(original["rows"][0]["wire"])["operations"]==barrier["frames"]
            # Keep the server running; cancel this connection while the
            # lost-ACK batch remains durable, and finish the held gesture.
            await b.evaluate("window.networkInk.pauseReconnect()")
            await b.wait_for_function("!window.networkInk.status().writable",timeout=15000)
            assert await b.evaluate("window.networkInk.status().pointer")=="draw"
            await b.mouse.move(140,100);await b.mouse.up()
            for _ in range(150):
                queued=await b.evaluate(read_queue)
                if any(op["type"]=="finish" for row in queued["rows"] for op in json.loads(row["wire"])["operations"]):
                    break
                await asyncio.sleep(.05)
            else:
                pytest.fail("offline finish not persisted")
            assert queued["rows"][0]==original["rows"][0]
            assert len(queued["meta"])==1
            # The append committed on the server but its ACK never arrived.
            pending=queued["meta"][0]["prefix"]
            assert pending=={**prefix,"issued":1+len(queued["rows"])}
            assert all(row["requestId"].startswith(f"q1_{prefix['writer']}_{n}_")
                       for n,row in enumerate(queued["rows"],2))
            assert queued["meta"][0]["count"]==len(queued["rows"])
            assert queued["meta"][0]["bytes"]==sum(row["bytes"] for row in queued["rows"])
            frames=[op for row in queued["rows"] for op in json.loads(row["wire"])["operations"]]
            assert [op["type"] for op in frames]==["append","append","finish"]
            assert all(op["stroke_id"]==key for op in frames)
            before=await recover(pool,board)
            assert before.sequence==2 and before.get(key).all_points()==[(100,100),(120,100)]
            assert not before.get(key).finished
            assert not await b.evaluate("window.networkInk.errors()")
            old_pid=old.pid
            await kill_chromium(old)
            assert old.returncode==-signal.SIGKILL
        assert first.returncode is None
        # The dead browser cannot receive this ACK. Let the server reader
        # leave the artificial test-only barrier and observe the closed
        # socket; otherwise it might wait indefinitely inside our wrapper.
        response=await http.post(health_url.removesuffix("/health")+"/release-dead-browser-ack")
        assert response.status_code==200 and response.json()=={"released":True}
        for _ in range(150):
            if (await http.get(health_url)).json()["connections"]==1:
                break
            await asyncio.sleep(.05)
        else:
            pytest.fail("dead browser connection was not released")
        # No graceful session close, profile copy, or queue reconstruction.
        # The next OS process must read the same persistent profile's rows.
        started=perf_counter()
        async with launch_chromium(pw.chromium,profile,tmp_path/"student-restarted.log") as (new,context):
            assert new.pid!=old_pid
            b=await context.new_page()
            await open_fixture(b)
            assert await b.evaluate(read_queue)==queued
            sent=[]
            def capture_submit(payload):
                if isinstance(payload,str) and json.loads(payload).get("type")=="submit":
                    sent.append(payload)
            b.on("websocket",lambda ws:ws.on("framesent",capture_submit))
            initial=await b.evaluate("""async config=>{
                await window.networkInk.open(config);
                return window.networkInk.status();
            }""",configs[1])
            assert not initial["recovered"] and not initial["writable"]
            await asyncio.gather(*(page.wait_for_function("""id=>{
                const s=window.networkInk.status(),v=window.networkInk.view(false);
                return s.writable&&s.inFlight===0&&s.pendingDraw===0&&v.length===1&&
                    v[0].id===id&&v[0].finished&&JSON.stringify(v[0].points)===JSON.stringify([[100,100],[120,100],[140,100]])&&
                    window.networkInk.probe([id])[0]?.drawn;
            }""",arg=key,timeout=20000) for page in [a,b]))
            recovery_ms=(perf_counter()-started)*1000
            assert sent==[row["wire"] for row in queued["rows"]]
            empty=await b.evaluate(read_queue)
            assert empty["rows"]==[] and len(empty["meta"])==1
            assert empty["meta"][0]["count"]==empty["meta"][0]["bytes"]==0
            assert empty["meta"][0]["prefix"]=={**pending,"retired":pending["issued"],
                "lastRequest":queued["rows"][-1]["requestId"],"receiptThrough":4}
            replayed=await markers(first_log,"replayed")
            assert replayed[0]["receipts"]==[{"sequence":n,"duplicate":True} for n in barrier["sequences"]]
            assert [op for record in replayed for op in record["frames"]]==frames
            final=await recover(pool,board)
            assert final.sequence==4 and final.get(key).finished
            assert final.get(key).all_points()==[(100,100),(120,100),(140,100)]
            await audit_index(pool,board)
            # Teacher never reloaded or reconnected; recovered student can
            # create another stroke through the normal live pipeline.
            assert await a.evaluate("window.restartSentinel")==sentinel
            assert teacher_sockets==[ws_url]
            assert first.returncode is None
            await b.mouse.move(200,200);await b.mouse.down();await b.mouse.move(220,200);await b.mouse.up()
            await asyncio.gather(*(page.wait_for_function("""()=>{
                const s=window.networkInk.status(),v=window.networkInk.view(false);
                return s.writable&&s.inFlight===0&&s.pendingDraw===0&&v.length===2&&v.every(x=>x.finished);
            }""",timeout=15000) for page in [a,b]))
            assert await a.evaluate("window.networkInk.view()")==await b.evaluate("window.networkInk.view()")
            assert all(not e for e in await asyncio.gather(*(p.evaluate("window.networkInk.errors()") for p in [a,b])))
            assert (await b.evaluate(read_queue))["rows"]==[]
            await audit_index(pool,board)
            await asyncio.gather(*(p.evaluate("window.networkInk.close()") for p in [a,b]))
            for _ in range(150):
                if (await http.get(health_url)).json()["connections"]==0:
                    break
                await asyncio.sleep(.05)
            else:
                pytest.fail("gateway leaked connections")
            print("ink browser process restart evidence",json.dumps({"sigkill":True,"new_browser_pid":True,
                "same_profile":True,"same_gateway":True,"teacher_socket_unchanged":True,
                "recovery_ms":round(recovery_ms,1),"durable_batches":len(queued["rows"]),
                "duplicate_receipts":len(barrier["sequences"]),"exact_wire_replay":True,
                "original_stroke_points":3,"resumed_editing":True}),flush=True)
    finally:
        await teacher_browser.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("profile_id,mode_order,rtt_ms,jitter_ms", (*COMPARISON_PROFILES,SUSTAINED_PROFILE),
                         ids=[profile[0] for profile in (*COMPARISON_PROFILES,SUSTAINED_PROFILE)])
async def test_full_boardapp_paired_draw_comparison(client,tmp_path,monkeypatch,profile_id,mode_order,rtt_ms,jitter_ms):
    """Fresh matched scenes, counterbalanced writer order at each network profile."""
    from fastapi import FastAPI,WebSocket
    from fastapi.middleware.cors import CORSMiddleware
    from playwright.async_api import async_playwright
    from ink_protocol_fence import set_legacy_freeze
    from ink_legacy_backfill import backfill_frozen_ink,read_frozen_mixed_projection
    from ink_frozen_activation import activate_frozen_import
    from ink_pilot_source_grant import read_imported_pilot_config
    from ink_compare_browser import paired_draws,paired_edits,paired_mixed_edits,configure_matched_erasers,WireCounter
    from ink_compare_geometry import target_items,repeated_cut_items,mixed_turns
    from ink_legacy_geometry import legacy_world_points
    from ink_operations import MAX_BOARD_POINTS,MAX_COORDINATE
    from collections import Counter

    sustained=profile_id==SUSTAINED_PROFILE[0]
    echo_rtt_ms=await calibrate(rtt_ms,jitter_ms) if rtt_ms else None
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    legacy=await fixture(client,writer_mode=None)
    pilot=await fixture(client,writer_mode=None)
    targets=target_items(str(TEACHER))+repeated_cut_items(str(TEACHER),str(STUDENT))
    background_count=1000-len(targets)
    items=[{"id":f"comparison-base-{i}","kind":"pen","createdBy":str(TEACHER),
        "x":10+(i%90)*8,"y":460+(i//90)*4,"width":5,"height":3,
        "color":"#123456","weight":4,"text":"","points":[{"x":j/4,"y":j%2} for j in range(20)]}
        for i in range(background_count)]+targets
    base_ids={i["id"] for i in items}
    # Extend only the normal application sustained case. Matched legacy
    # comparisons still have the original identical 1000-stroke fixture.
    ordinary=[
        {"id":"comparison-motion-note","kind":"text","text":"Motion note","createdBy":str(TEACHER),
         "x":900,"y":100,"width":100,"height":40,"rotation":20,"color":"#123456"},
        {"id":"comparison-motion-shape","kind":"shape","shapeType":"rectangle","text":"","createdBy":str(TEACHER),
         "x":900,"y":240,"width":100,"height":50,"rotation":0,"color":"#345678"},
    ] if sustained else []
    source={"version":1,"title":"Paired comparison","view":{"x":0,"y":0,"zoom":1},"items":items+ordinary}
    async def read(board):
        response=await client.get(f"/api/v1/boards/{board}/document",headers=owner)
        assert response.status_code==200,response.text
        return response.json()
    for board in (legacy,pilot):
        response=await client.put(f"/api/v1/boards/{board}/document",headers=owner,
            json={"expected_version":0,"document":source})
        assert response.status_code==200,response.text
    original=await read(legacy)
    assert original["document"]==(await read(pilot))["document"]
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    token=teacher["access_token"]
    assert await set_legacy_freeze(pool,pilot,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,pilot,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,pilot,token,expected_version=1)
    await activate_frozen_import(pool,pilot,token,expected_version=1,expected_digest=projection["source_digest"])
    config=await read_imported_pilot_config(pool,pilot,token)
    assert len(config["importedInkIds"])==1000
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1",0))
        web_port=reservation.getsockname()[1]
    origin=f"http://127.0.0.1:{web_port}"
    monkeypatch.setenv("LEKTRUS_DEPLOYMENT_ORIGINS",origin)
    registry=InkRoomRegistry(pool,max_rooms=1,max_connections=3,max_room_connections=3,
                             room_options={"poll_seconds":.05,"send_timeout":3})
    gateway=InkPilotGateway(registry,boards=frozenset({pilot}),allowed_origins=frozenset({origin}),
        authenticate=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink),require_frozen_legacy=True)
    isolated=FastAPI()
    @isolated.websocket("/ink")
    async def ink(ws:WebSocket):
        await gateway.serve(ws,pilot)
    isolated.add_middleware(CORSMiddleware,allow_origins=[origin],allow_methods=["*"],allow_headers=["*"])
    isolated.mount("/",app)
    application_gateway=None
    async with AsyncExitStack() as resources:
        listener=resources.enter_context(socket.socket())
        listener.bind(("127.0.0.1",0));listener.listen(128)
        # Both ordinary HTTP/legacy WS and vNext WS share the same delayed
        # TCP port. Do not compare impaired ink against direct legacy HTTP.
        port=await resources.enter_async_context(delayed_port(listener.getsockname()[1],rtt_ms,jitter_ms))
        api_origin=f"http://127.0.0.1:{port}"
        server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
        server.install_signal_handlers=lambda:None
        task=asyncio.create_task(server.serve(sockets=[listener]))
        vite=None
        try:
            if sustained:
                from ink_application_gateway import create_application_gateway
                from app import _subscribers
                application_gateway=create_application_gateway(pool,frozenset({pilot}),[origin],
                    legacy_busy=lambda board:bool(_subscribers.get(board)),object_motion_boards={pilot})
                assert app.state.ink_vnext_gateway is None
                app.state.ink_vnext_gateway=application_gateway
            with (tmp_path/"paired-vite.log").open("wb") as log:
                vite=await asyncio.create_subprocess_exec("node","node_modules/vite/bin/vite.js",
                    "--host","127.0.0.1","--port",str(web_port),"--strictPort",cwd=ROOT,
                    env={**os.environ,"VITE_LEKTRUS_BACKEND":"selfhost","VITE_LEKTRUS_API_ORIGIN":api_origin},
                    stdout=log,stderr=asyncio.subprocess.STDOUT)
                url=origin+"/tests/fixtures/ink-vnext-network.html"
                async with httpx.AsyncClient(timeout=2) as http:
                    for _ in range(150):
                        assert not task.done() and vite.returncode is None
                        try:
                            if server.started and (await http.get(url)).status_code==200:break
                        except httpx.HTTPError:pass
                        await asyncio.sleep(.1)
                    else:pytest.fail("comparison server startup failed")
                async with async_playwright() as pw:
                    chromium=await pw.chromium.launch(args=["--no-sandbox","--disable-dev-shm-usage",
                        "--disable-background-timer-throttling","--disable-renderer-backgrounding",
                        "--disable-backgrounding-occluded-windows"])
                    try:
                        evidence=[]
                        for mode in mode_order:
                            contexts=[await chromium.new_context(viewport={"width":1200,"height":840},service_workers="block") for _ in range(2)]
                            try:
                                pages=[await c.new_page() for c in contexts]
                                counters=[WireCounter() for _ in pages]
                                routes=[ComparisonRoutes(mode,api_origin,application_board=str(pilot) if sustained else None) for _ in pages]
                                for page,route in zip(pages,routes):
                                    page.on("request",lambda request,route=route:route.observe(request.url))
                                    page.on("websocket",lambda ws,route=route:route.observe(ws.url,websocket=True))
                                await asyncio.gather(*(c.attach(p) for c,p in zip(counters,pages)))
                                for page,actor,auth,role in zip(pages,(TEACHER,STUDENT),(teacher,student),("owner","editor")):
                                    if mode=="legacy" or sustained:
                                        # The pilot has an explicit pen style; match it in the
                                        # ordinary editor before the account preferences hydrate.
                                        brush={"pen":{"color":"#123456","size":4},"marker":{"color":"#123456","size":12}}
                                        key=json.dumps("lectris.ink-preferences.v1."+str(actor))
                                        await page.context.add_init_script(
                                            "if(!localStorage.getItem("+key+"))"
                                            "localStorage.setItem("+key+","+json.dumps(json.dumps(brush))+");")
                                    if sustained:
                                        # Standard production App route with real authenticated session.
                                        # No fixture BoardApp mount or synthetic pilot config.
                                        import time
                                        session=dict(access_token=auth["access_token"],refresh_token=auth["refresh_token"],
                                            expires_at=int(time.time())+int(auth.get("expires_in",900)),user=auth["user"])
                                        await page.context.add_init_script(
                                            "if(!localStorage.getItem('lektrus.selfhost.session.v1'))"
                                            "localStorage.setItem('lektrus.selfhost.session.v1',"+json.dumps(json.dumps(session))+");")
                                        await page.goto(origin+"/board/"+str(pilot))
                                        await wait_normal_motion_ready(page,timeout=120000)
                                        assert await page.locator("section.board").count()==0
                                        assert await page.locator('[data-ink-id^="comparison-base-"]').count()==background_count
                                        assert await page.locator('[data-ink-id^="comparison-target-"]').count()==len(targets)
                                        continue
                                    await page.goto(url)
                                    await page.wait_for_function("window.networkInk")
                                    if mode=="legacy":
                                        await page.evaluate("config=>window.networkInk.openNormalBoardApp(config)",{
                                            "board":str(legacy),"actor":str(actor),"owner":str(TEACHER),"auth":auth,
                                            "role":role,"accountRole":"teacher" if role=="owner" else "student",
                                            "version":original["version"],"document":original["document"]})
                                        await page.locator("section.board").wait_for(timeout=60000)
                                        await page.locator(".presence-live-dot.connection-online").wait_for(state="attached",timeout=30000)
                                        await page.locator('[data-interface-control="pen"]:visible').first.click()
                                    else:
                                        await page.evaluate("config=>window.networkInk.openBoardAppPilot(config)",{
                                            "board":str(pilot),"author":str(actor),"writer":"paired-comparison",
                                            "url":f"ws://127.0.0.1:{port}/ink","token":auth["access_token"],"mixedOrder":config})
                                        await page.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot] [role="status"]')?.textContent==="Готово" """,timeout=60000)
                                        assert await page.locator('[data-ink-id^="comparison-base-"]').count()==background_count
                                        assert await page.locator('[data-ink-id^="comparison-target-"]').count()==len(targets)
                                await asyncio.sleep(1)
                                camera=await check_loaded_normal_app_camera(pool,pages,pilot) if sustained else None
                                async def settled(round_number):
                                    for _ in range(200):
                                        if mode=="legacy":
                                            row=(await read(legacy))["document"]
                                            all_items=row["items"]+[e["stroke"] for e in row.get("ink",[])]
                                            ids=[i["id"] for i in all_items]
                                            new=[i for i in all_items if i["id"] not in base_ids]
                                            counts=Counter(i.get("createdBy") for i in new)
                                            if len(ids)==len(set(ids))==1000+2*round_number and base_ids<=set(ids) and counts=={str(TEACHER):round_number,str(STUDENT):round_number}:
                                                assert all((i['kind'],i['color'],i['weight'])==('pen','#123456',4) for i in new), 'Legacy draw style was not matched'
                                                return
                                        else:
                                            room=await recover(pool,pilot)
                                            ids=set(room._strokes)
                                            new=[room.get(i) for i in ids-base_ids]
                                            if len(ids)==1000+2*round_number and base_ids<=ids and all(i.finished for i in new) and Counter(i.author for i in new)=={str(TEACHER):round_number,str(STUDENT):round_number}:
                                                assert all((i.style.kind,i.style.color,i.style.weight)==('pen','#123456',4) for i in new), 'vNext draw style was not matched'
                                                return
                                        await asyncio.sleep(.05)
                                    pytest.fail(f"{mode}: both authors' strokes did not converge after round {round_number}")
                                result=await paired_draws(mode,pages,counters,settled)
                                if camera is not None:
                                    result["loaded_camera"]=camera
                                async def read_geometry(*,include_finished=False):
                                    if mode=="legacy":
                                        assert not include_finished
                                        row=(await read(legacy))["document"]
                                        items=row["items"]+[entry["stroke"] for entry in row.get("ink",[])]
                                        assert len({i["id"] for i in items})==len(items),"duplicate durable legacy ID"
                                        return {i["id"]:((i.get("createdBy"),i["kind"],i["color"],i["weight"]),
                                            tuple(map(tuple,legacy_world_points(i,remaining_points=MAX_BOARD_POINTS,max_coordinate=MAX_COORDINATE))))
                                            for i in items}
                                    room=await recover(pool,pilot)
                                    geometry={key:((stroke.author,stroke.style.kind,stroke.style.color,stroke.style.weight),
                                            tuple(map(tuple,stroke.all_points()))) for key,stroke in room._strokes.items()}
                                    return (geometry,{key for key,stroke in room._strokes.items() if stroke.finished}) if include_finished else geometry
                                before_edits=await read_geometry()
                                assert [before_edits[key][0][0] for key,*_ in mixed_turns()]==[str(STUDENT),str(TEACHER)]*(len(mixed_turns())//2)
                                await configure_matched_erasers(mode,pages)
                                try:
                                    result["edit_gestures"]=await paired_edits(mode,pages,counters,read_geometry)
                                    result["mixed_gestures"],result["mixed_session"]=await paired_mixed_edits(mode,pages,counters,read_geometry,
                                        teacher=str(TEACHER),student=str(STUDENT),sustained=sustained)
                                finally:
                                    if mode=="vnext":
                                        current_registry=application_gateway.registry if application_gateway is not None else registry
                                        entry=current_registry._entries.get(pilot)
                                        if entry is not None:
                                            print("Paired BoardApp server write evidence:",json.dumps({
                                                "writes":entry.room._write_diagnostics.metrics(),
                                                "read_send_events":entry.room.metrics()["events"]
                                            }),flush=True)
                                result["transport_routes"]=[route.verified() for route in routes]
                                if sustained:
                                    assert all(route["board_websockets"]==1 and route["application_entries"]>=2
                                               for route in result["transport_routes"])
                                    print("Application entry using the dedicated pilot renderer: two real accounts, held drawing/cut/move and sustained convergence PASS",flush=True)
                                    assert all(stroke.finished for stroke in (await recover(pool,pilot))._strokes.values())
                                    for page in pages:
                                        assert await page.locator('[data-board-ink-pilot] [role="alert"]').count()==0
                                    await check_normal_app_ordinary_motion(pool,pages,pilot)
                                    await check_normal_app_recovery_and_mobile(pool,chromium,pages,origin,api_origin,pilot,student)
                                    # Keep bounded log output: preserve timing/count summaries,
                                    # not thousands of raw frame gap values in a single line.
                                    for gesture in result["mixed_gestures"]:
                                        gesture.pop("probe")
                                        draw=gesture["concurrent_draw"]
                                        gaps=draw.pop("probe")["gaps"]
                                        draw["raf_gaps_over_33ms"]=sum(v>33.34 for v in gaps)
                                        draw["raf_gap_count"]=len(gaps)
                                evidence.append(result)
                                # The legacy writer is the baseline; vNext must
                                # actually deliver each peer sample while held.
                                if mode=="vnext":
                                    assert result["seen_while_both_held"]==2*result["rounds"],result
                            finally:
                                await asyncio.gather(*(c.close() for c in contexts))
                        assert (await read(pilot))["document"]==original["document"]
                        await audit_index(pool,pilot)
                        if sustained:
                            # All vNext browser contexts have closed. Stop the
                            # application gateway before opening a fresh legacy
                            # grant, so no old socket is allowed to coexist.
                            await application_gateway.aclose()
                            app.state.ink_vnext_gateway=None
                            application_gateway=None
                            await check_normal_app_ordinary_rollback(client,pool,chromium,url,api_origin,pilot,teacher,owner,original)
                        print("Authenticated application entry, pilot-renderer sustained mixed:" if sustained else "Legacy BoardApp vs pilot-renderer paired comparison:",json.dumps({"scene_strokes":1000,
                            "scene_points":20000,"ordinary_objects":len(ordinary),"participants":2,"configured_rtt_ms":rtt_ms,
                            "one_way_jitter_ms":jitter_ms,"echo_rtt_ms":echo_rtt_ms,"viewport":[1200,840],
                            "profile":profile_id,"order":mode_order,"results":evidence,
                            "edit_limits":("vNext only, ten alternating turns, at least 300 seconds cumulative active held input; three separate cut centers per erase gesture; no legacy performance comparison" if sustained else "one isolated owner and ten mixed role-swapped gestures per kind/profile; matched 16 world-unit diameter at unit zoom; fixed repeated count, elapsed time reported, not fixed-duration five-minute test; no identical fragment boundary claim"),
                            "limitations":"rAF/probe and automation overhead; task time is not CPU utilization; payload bytes exclude framing; no physical FPS; per-profile sequential order; TCP stream relay, not packet-loss emulation"}),flush=True)
                    finally:
                        await chromium.close()
        finally:
            if application_gateway is not None:
                app.state.ink_vnext_gateway=None
                await application_gateway.aclose()
            await gateway.aclose()
            server.should_exit=True
            await asyncio.wait_for(task,10)
            if vite is not None and vite.returncode is None:
                vite.terminate()
                try:await asyncio.wait_for(vite.wait(),5)
                except asyncio.TimeoutError:
                    vite.kill();await vite.wait()



async def check_normal_app_ordinary_rollback(client,pool,chromium,url,api_origin,board,teacher,owner,original):
    from ink_pilot_lifecycle import suspend_imported_pilot
    from ink_legacy_rollback import read_legacy_rollback_candidate
    from ink_legacy_rollback_stage import stage_legacy_rollback
    from ink_legacy_writer_release import release_staged_legacy,issue_legacy_editor_grant,HISTORY_POLICY,PENDING_POLICY
    from ink_order_slots import decode
    token=teacher["access_token"]
    room=await recover(pool,board)
    head=room.sequence
    ids=("comparison-motion-note","comparison-motion-shape")
    poses={key:room.object_poses[key] for key in ids}
    assert abs(poses[ids[0]].x-936)<1.1 and abs(poses[ids[0]].y-124)<1.1
    assert abs(poses[ids[1]].x-870)<1.1 and abs(poses[ids[1]].y-270)<1.1
    assert all(stroke.finished for stroke in room._strokes.values())
    assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":head}
    candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=head)
    items=candidate["document"]["items"]
    async with pool.acquire() as conn:
        order=decode(await conn.fetchval("SELECT object_order FROM ink_vnext_mixed_orders WHERE board_id=$1",board))
    assert [item["id"] for item in items]==order
    old={item["id"]:item for item in original["document"]["items"]}
    moved={key:{**old[key],"x":poses[key].x,"y":poses[key].y} for key in ids}
    assert {item["id"]:item for item in items if item["id"] in ids}==moved
    stage=await stage_legacy_rollback(pool,board,token,expected_epoch=2,expected_head=head,
        expected_source_version=original["version"],expected_document_digest=candidate["documentDigest"])
    restored=await client.get(f"/api/v1/boards/{board}/document",headers=owner)
    assert restored.status_code==200 and restored.json()["document"]==candidate["document"]
    policy=dict(history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY)
    released=await release_staged_legacy(pool,board,token,expected_epoch=stage["epoch"],expected_head=head,
        expected_version=stage["version"],expected_digest=stage["documentDigest"],**policy)
    grant=await issue_legacy_editor_grant(pool,board,token,expected_epoch=released["epoch"],expected_version=stage["version"],
        expected_digest=stage["documentDigest"],**policy)
    assert grant["document"]==candidate["document"]
    context=await chromium.new_context(viewport={"width":1200,"height":840},service_workers="block")
    try:
        page=await context.new_page()
        await page.goto(url)
        await page.wait_for_function("window.networkInk")
        # Existing clean rollback BoardApp path: actual granted legacy editor,
        # not a synthetic rendering of the candidate. Old drafts stay quarantined.
        await page.evaluate("config=>window.networkInk.openRollbackEditor(config)",
            dict(**grant,board=str(board),actor=str(TEACHER),token=token,apiOrigin=api_origin))
        await page.locator('section[aria-label="Доска"]').wait_for(timeout=30000)
        for key in ids:
            node=page.locator(f'.board-object[data-object="{key}"]')
            await node.wait_for(timeout=20000)
            pos=await node.evaluate("""node=>({x:parseFloat(node.style.left),y:parseFloat(node.style.top),
                width:parseFloat(node.style.width),height:parseFloat(node.style.height),rotation:node.style.transform})""")
            expected=moved[key]
            assert all(abs(pos[field]-expected[field])<1e-5 for field in ("x","y","width","height")),pos
            assert pos["rotation"]==(f"rotate({expected['rotation']}deg)" if expected.get("rotation") else "")
        actual_order=await page.locator(".board-object[data-object]").evaluate_all(
            "(nodes,ids)=>nodes.map(n=>n.getAttribute('data-object')).filter(id=>ids.includes(id))",list(ids))
        assert actual_order==[key for key in order if key in ids]
        assert await page.locator('[data-object="stale-draft-object"]').count()==0
        assert await page.locator('[data-board-ink-pilot]').count()==0
        await page.evaluate("window.rollbackTestExit()")
    finally:
        await context.close()
    assert (await recover(pool,board)).sequence==head
    print("Ordinary motion rollback: staged exact committed order and positions, fresh legacy BoardApp rendering PASS",flush=True)


async def wait_normal_motion_ready(page, *, timeout=30000):
    """Do not hide a deterministic client admission error behind a timeout.
    Record only visible status and error text; never tokens or source data.
    """
    probe="""()=>{
        const root=document.querySelector('[data-board-ink-pilot]');
        const status=root?.querySelector('[role="status"]')?.textContent??null;
        const error=root?.querySelector('[role="alert"]')?.textContent??null;
        return {status,error,state:root?.dataset.inkPilotState??null,
                ready:root?.dataset.inkEditReady==="true"};
    }"""
    try:
        await page.wait_for_function("""()=>{
            const root=document.querySelector('[data-board-ink-pilot]');
            return root?.dataset.inkEditReady==="true"||
                root?.dataset.inkPilotState==="blocked"||
                !!root?.querySelector('[role="alert"]');
        }""",timeout=timeout)
    except Exception as error:
        raise AssertionError(f"normal App readiness: {await page.evaluate(probe)}") from error
    state=await page.evaluate(probe)
    assert state["ready"] and not state["error"],state



async def check_loaded_normal_app_camera(pool,pages,board):
    """The same large board, two real viewers, wheel plus held middle-button pan."""
    from ink_compare_browser import timing_summary

    actor,peer=pages
    surface='[data-board-ink-pilot] svg[aria-label="Тестовая доска"]'
    actual="""selector=>{
        const m=document.querySelector(selector)?.querySelector(':scope > g')?.getScreenCTM();
        return m&&[m.a,m.b,m.c,m.d,m.e,m.f];
    }"""
    async def current(page):
        return await page.evaluate(actual,surface)
    svg=actor.locator(surface)
    box=await svg.bounding_box()
    assert box and box["width"]>=640 and box["height"]>=480
    start_x=round(box["x"]+box["width"]*.42)
    start_y=round(box["y"]+box["height"]*.39)
    start=await current(actor)
    untouched=await current(peer)
    assert start and untouched and start[0]>0 and abs(start[1])+abs(start[2])<.001
    original=(await recover(pool,board)).snapshot()
    await svg.evaluate("""el=>{
        const trace={gaps:[],last:null,frame:0};
        const tick=t=>{
            if(trace.last!==null&&trace.gaps.length<300)trace.gaps.push(t-trace.last);
            trace.last=t;trace.frame=requestAnimationFrame(tick);
        };
        trace.frame=requestAnimationFrame(tick);el.__cameraAccept=trace;
    }""")
    try:
        await actor.mouse.move(start_x,start_y)
        await actor.mouse.wheel(0,-150)
        zoomed=await actor.wait_for_function(
            """({selector,initial})=>{
                const m=document.querySelector(selector)?.querySelector(':scope > g')?.getScreenCTM();
                return m&&m.a>initial+.05&&[m.a,m.b,m.c,m.d,m.e,m.f];
            }""",arg={"selector":surface,"initial":start[0]},timeout=5000)
        zoomed=await zoomed.json_value()
        wx=(start_x-start[4])/start[0];wy=(start_y-start[5])/start[3]
        assert abs(zoomed[0]*wx+zoomed[4]-start_x)<=1.5
        assert abs(zoomed[3]*wy+zoomed[5]-start_y)<=1.5
        dx,dy=66,36
        await actor.mouse.down(button="middle")
        try:
            # Several actual frames while the middle button is still down.
            for step in (1,2,3,4,5,6):
                await actor.mouse.move(start_x+dx*step/6,start_y+dy*step/6)
                await actor.evaluate("()=>new Promise(requestAnimationFrame)")
            await actor.wait_for_function("""({selector,x,y,z})=>{
                const m=document.querySelector(selector)?.querySelector(':scope > g')?.getScreenCTM();
                return m&&Math.abs(m.a-z)<.001&&Math.abs(m.e-x)<=1.5&&Math.abs(m.f-y)<=1.5;
            }""",arg={"selector":surface,"x":zoomed[4]+dx,"y":zoomed[5]+dy,"z":zoomed[0]},timeout=5000)
            assert await current(peer)==untouched,"camera leaked into the other browser"
            assert (await recover(pool,board)).snapshot()==original,"navigation wrote to the drawing stream"
        finally:
            await actor.mouse.up(button="middle")
    finally:
        gaps=await svg.evaluate("""el=>{
            const trace=el.__cameraAccept;
            cancelAnimationFrame(trace.frame);delete el.__cameraAccept;return trace.gaps;
        }""")
        await svg.focus()
        await actor.keyboard.press("Home")
    assert await current(actor)==start,"Home did not restore the loaded camera"
    assert await current(peer)==untouched
    assert (await recover(pool,board)).snapshot()==original
    assert gaps
    return {"raf_gap_ms":timing_summary(gaps),"raf_over_33ms":sum(g>33.34 for g in gaps),
            "held_camera":True,"world_unchanged":True}


async def check_normal_app_ordinary_motion(pool,pages,board):
    """Ordinary route only: actual pointer capture, common committed stream,
    independent personal history, second role touch and moved-source reload.
    Run after the timed ink measurements; no fixture mount or injected pose.
    """
    from ink_compare_browser import SCREEN
    teacher,student=pages
    note="comparison-motion-note"
    shape="comparison-motion-shape"
    selector=lambda key:f'[data-mixed-id="{key}"][data-mixed-motion="true"]'
    async def ready(page):
        await wait_normal_motion_ready(page)
    async def hit(page,key):
        await page.get_by_role("button",name="Перемещение",exact=True).click()
        await ready(page)
        point=await page.locator(selector(key)+" foreignObject").evaluate("""node=>{
            const p=new DOMPoint(Number(node.getAttribute('width'))/2,Number(node.getAttribute('height'))/2)
                .matrixTransform(node.getScreenCTM());
            return {x:p.x,y:p.y,id:document.elementFromPoint(p.x,p.y)?.closest('[data-mixed-motion="true"]')?.getAttribute('data-mixed-id')};
        }""")
        assert point["id"]==key,point
        return point["x"],point["y"]
    async def visible(page,key,dx,dy):
        await page.wait_for_function("""({id,dx,dy})=>{
            const slot=document.querySelector('[data-mixed-id="'+id+'"][data-mixed-motion="true"]');
            if(!slot)return false;
            const transforms=slot.transform.baseVal;
            const m=transforms.numberOfItems?transforms.getItem(0).matrix:null;
            return Math.abs((m?.e??0)-dx)<1.1&&Math.abs((m?.f??0)-dy)<1.1;
        }""",arg={"id":key,"dx":dx,"dy":dy},timeout=20000)
    async def durable(key,x,y):
        for _ in range(150):
            room=await recover(pool,board)
            p=room.object_poses[key]
            if abs(p.x-x)<1.1 and abs(p.y-y)<1.1:return p
            await asyncio.sleep(.1)
        pytest.fail(f"ordinary pose {key} did not converge: {p}")
    for page in pages:
        await ready(page)
        await visible(page,note,0,0)
        await visible(page,shape,0,0)
    # Teacher drags the existing rotated note while student writes. Both
    # committed effects must reach the other page before either releases.
    x,y=await hit(teacher,note)
    await student.get_by_role("button",name="Карандаш",exact=True).click()
    start=await student.evaluate(SCREEN,{"mode":"vnext","x":780,"y":180})
    end=await student.evaluate(SCREEN,{"mode":"vnext","x":830,"y":190})
    before=set((await recover(pool,board))._strokes)
    await teacher.mouse.move(x,y);await student.mouse.move(*start)
    await teacher.mouse.down();await student.mouse.down()
    try:
        await asyncio.gather(teacher.mouse.move(x+36,y+24,steps=6),student.mouse.move(*end,steps=6))
        await visible(student,note,36,24)
        await durable(note,936,124)
        for _ in range(150):
            room=await recover(pool,board)
            ids=set(room._strokes)-before
            if len(ids)==1 and not room.get(next(iter(ids))).finished:break
            await asyncio.sleep(.1)
        else:pytest.fail("concurrent student stroke not durable during ordinary drag")
        stroke_id=next(iter(ids))
        await teacher.locator(f'[data-ink-id="{stroke_id}"]').wait_for(timeout=15000)
        assert not (await recover(pool,board)).get(stroke_id).finished
    finally:
        await asyncio.gather(teacher.mouse.up(),student.mouse.up())
    await asyncio.gather(*(ready(p) for p in pages))
    await teacher.get_by_role("button",name="Отменить",exact=True).click()
    await visible(student,note,0,0);await durable(note,900,100);await ready(teacher)
    assert (await recover(pool,board)).get(stroke_id).finished
    await student.get_by_role("button",name="Отменить",exact=True).click()
    await teacher.locator(f'[data-ink-id="{stroke_id}"]').wait_for(state="detached",timeout=20000)
    await ready(student)
    await teacher.get_by_role("button",name="Повторить",exact=True).click()
    await visible(student,note,36,24);await durable(note,936,124);await ready(teacher)
    assert (await recover(pool,board)).get(stroke_id) is None
    # Real Chromium touch dispatch, without a second writer or new account.
    # This is simulated touch input on Chromium, not physical Redmi evidence.
    x,y=await hit(student,shape)
    cdp=await student.context.new_cdp_session(student)
    touch=TouchDispatch(cdp)
    await student.evaluate("""()=>{
        window.__ordinaryTouchType=null;
        document.querySelector('[data-board-ink-pilot] svg').addEventListener('pointerdown',e=>{
            window.__ordinaryTouchType=e.pointerType;
        },{once:true});
    }""")
    try:
        await touch.send("touchStart",[{"x":x,"y":y,"id":1}])
        for i in range(1,7):
            await touch.send("touchMove",[{"x":x-30*i/6,"y":y+30*i/6,"id":1}])
        await visible(teacher,shape,-30,30);await durable(shape,870,270)
        assert await student.evaluate("window.__ordinaryTouchType")== "touch"
        await touch.send("touchEnd",[])
    finally:
        await touch.cancel_active();await cdp.detach()
    await ready(student)
    await student.get_by_role("button",name="Отменить",exact=True).click()
    await visible(teacher,shape,0,0);await durable(shape,900,240);await ready(student)
    await student.get_by_role("button",name="Повторить",exact=True).click()
    await visible(teacher,shape,-30,30);await durable(shape,870,270);await ready(student)
    # New actual application entry and initial socket snapshot must restore
    # moved positions rather than frozen source coordinates.
    await teacher.reload()
    await ready(teacher)
    await visible(teacher,note,36,24);await visible(teacher,shape,-30,30)
    assert await teacher.locator("section.board").count()==0
    await audit_index(pool,board)
    print("Normal App ordinary motion: two writers, held mouse+ink, personal undo/redo, held touch and reload PASS",flush=True)


async def wait_for_recovery_rows(page, read_rows, scope, predicate, *, timeout_ms, label):
    # Playwright wait_for_function treats a returned Promise as truthy.
    # Await each real IndexedDB read before deciding whether to stop polling.
    try:
        async with asyncio.timeout(timeout_ms / 1000):
            while True:
                rows = await page.evaluate(read_rows, scope)
                if predicate(rows):
                    return rows
                await asyncio.sleep(.05)
    except TimeoutError:
        pytest.fail(f"application recovery outbox: {label} timed out")


async def check_normal_app_recovery_and_mobile(pool,chromium,pages,origin,api_origin,board,student):
    """Continue the already accepted sustained scenario, not a new job.
    Read the actual scoped outbox without deleting or rewriting any rows.
    """
    teacher_page,peer=pages
    socket_url=api_origin.replace("http:","ws:")+f"/api/v1/boards/{board}/ink-vnext/events"
    scope=dict(board=str(board),author=str(STUDENT),writer="application-ink-v1",epoch=1)
    read_rows="""async s=>{
        const {openInkOutbox}=await import("/src/inkVNextOutbox.ts");
        const box=await openInkOutbox(s.author,s.board,s.writer,indexedDB,s.epoch);
        try{return (await box.readCurrent()).batches}finally{box.close()}
    }"""
    await wait_for_recovery_rows(peer,read_rows,scope,lambda rows:not rows,
        timeout_ms=20000,label="initial empty queue")
    # Capture the actual connected socket on the next heartbeat, then retain
    # only student submits. Use its native close, not a synthetic transport.
    await peer.evaluate("""url=>{
        const send=WebSocket.prototype.send;
        window.__appRecovery={hold:true,socket:null,held:[]};
        WebSocket.prototype.send=function(data){
            if(this.url===url&&typeof data==="string"){
                const state=window.__appRecovery;
                state.socket=this;
                if(state.hold&&JSON.parse(data).type==="submit"){
                    if(state.held.length>=8)throw Error("application_recovery_hold_limit");
                    state.held.push(data);return;
                }
            }
            return Reflect.apply(send,this,[data]);
        };
    }""",socket_url)
    mount=peer.locator('[data-board-ink-pilot="true"]')
    status=mount.get_by_role("status")
    await mount.get_by_role("button",name="Карандаш",exact=True).click()

    async def hold_stroke(y):
        bounds=await mount.get_by_label("Тестовая доска").bounding_box()
        assert bounds and bounds["height"]>250
        x=bounds["x"]+45
        await peer.mouse.move(x,bounds["y"]+y)
        await peer.mouse.down()
        await peer.mouse.move(x+90,bounds["y"]+y+20,steps=8)
        await peer.mouse.up()
        rows=await wait_for_recovery_rows(peer,read_rows,scope,
            lambda rows:any(op["type"]=="finish" for row in rows
                            for op in json.loads(row["wire"])["operations"]),
            timeout_ms=15000,label="held finish committed to IndexedDB")
        held=await peer.evaluate("window.__appRecovery.held")
        assert held and held==[row["wire"] for row in rows[:len(held)]]
        ops=[op for row in rows for op in json.loads(row["wire"])["operations"]]
        assert ops[0]["type"]=="begin" and ops[-1]["type"]=="finish"
        return rows,ops[0]["stroke_id"]

    baseline=(await recover(pool,board)).sequence
    rows,stroke_id=await hold_stroke(65)
    assert (await recover(pool,board)).sequence==baseline
    ops=[op for row in rows for op in json.loads(row["wire"])["operations"]]
    op_ids=[op["op_id"] for op in ops]
    assert len(set(op_ids))==len(op_ids)
    async def receipts(ids):
        async with pool.acquire() as conn:
            return [(row["op_id"],row["sequence"]) for row in await conn.fetch(
                """SELECT op_id,sequence FROM ink_vnext_receipts
                   WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[])
                   ORDER BY sequence""",board,STUDENT,ids)]
    assert await receipts(op_ids)==[]
    async with peer.expect_websocket(predicate=lambda ws:ws.url==socket_url,timeout=30000) as event:
        await peer.evaluate("""()=>{
            const s=window.__appRecovery;s.hold=false;s.held=[];s.socket.close(4000,"test_reconnect");
        }""")
    assert (await event.value).url==socket_url
    await wait_for_recovery_rows(peer,read_rows,scope,lambda rows:not rows,
        timeout_ms=30000,label="reconnected FIFO drained")
    await mount.get_by_text("Готово",exact=True).wait_for(timeout=30000)
    live=await recover(pool,board)
    assert live.sequence==baseline+len(ops) and live.get(stroke_id).finished
    assert live.get(stroke_id).author==str(STUDENT)
    assert await receipts(op_ids)==[(op_id,baseline+i+1) for i,op_id in enumerate(op_ids)]
    print("Normal App reconnect: new native socket, empty IndexedDB and exact durable receipt sequence PASS",flush=True)
    await teacher_page.locator(f'[data-ink-id="{stroke_id}"]').wait_for(timeout=15000)
    # Real refresh endpoint rotates the student's session while a new
    # durable gesture has not reached the server. Keep the existing network
    # reconnect scenario above, and do not manually close this socket.
    await peer.evaluate("window.__appRecovery.hold=true")
    renewal_rows,renewal_id=await hold_stroke(85)
    renewal_ops=[op for row in renewal_rows for op in json.loads(row["wire"])["operations"]]
    renewal_ids=[op["op_id"] for op in renewal_ops]
    assert await receipts(renewal_ids)==[]
    before_renewal=live.sequence
    assert (await recover(pool,board)).sequence==before_renewal
    async with peer.expect_websocket(predicate=lambda ws:ws.url==socket_url,timeout=30000) as renewed:
        result=await peer.evaluate("""async()=>{
            const key='lektrus.selfhost.session.v1',old=JSON.parse(localStorage.getItem(key));
            // Advance only the local refresh deadline; the actual server
            // refresh, revocation and newly signed bearer are real.
            localStorage.setItem(key,JSON.stringify({...old,expires_at:Math.floor(Date.now()/1000)-1}));
            const {selfhostSession}=await import('/src/selfhostApi.ts');
            const fresh=await selfhostSession();
            window.__appRecovery.hold=false;window.__appRecovery.held=[];
            return {sameAccount:fresh?.user.id===old.user.id,rotated:!!fresh&&fresh.access_token!==old.access_token};
        }""")
        assert result=={"sameAccount":True,"rotated":True}
    assert (await renewed.value).url==socket_url
    await wait_for_recovery_rows(peer,read_rows,scope,lambda rows:not rows,
        timeout_ms=30000,label="renewed credential FIFO drained")
    await wait_normal_motion_ready(peer)
    live=await recover(pool,board)
    assert live.sequence==before_renewal+len(renewal_ops) and live.get(renewal_id).finished
    assert live.get(renewal_id).author==str(STUDENT)
    assert await receipts(renewal_ids)==[(op_id,before_renewal+i+1) for i,op_id in enumerate(renewal_ids)]
    await teacher_page.locator(f'[data-ink-id="{renewal_id}"]').wait_for(timeout=15000)
    print("Normal App credential renewal: real refresh revokes old bearer, fresh socket replays exact durable operation IDs PASS",flush=True)
    # Next unacknowledged gesture, then revoke the write role. The active
    # socket's fresh read/heartbeat check must invalidate its mounted
    # capability without requiring a manually forced disconnect.
    await peer.evaluate("window.__appRecovery.hold=true")
    pending,pending_id=await hold_stroke(110)
    pending_ids=[op["op_id"] for row in pending for op in json.loads(row["wire"])["operations"]]
    assert (await recover(pool,board)).sequence==live.sequence
    assert await receipts(pending_ids)==[]
    async with pool.acquire() as conn:
        assert await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",board,STUDENT)=="UPDATE 1"
    await mount.get_by_text("Доступ закрыт",exact=True).wait_for(timeout=30000)
    assert await mount.get_by_role("button",name="Карандаш",exact=True).is_disabled()
    assert await mount.locator("[data-ink-id]").count()==0
    assert await peer.evaluate(read_rows,scope)==pending
    async with peer.expect_download(timeout=15000) as event:
        await mount.get_by_role("button",name="Выгрузить несохранённые операции",exact=True).click()
    download=await event.value
    data=json.loads((await download.path()).read_text(encoding="utf-8"))
    assert data["durable"]["status"]=="read" and data["durable"]["data"]["batches"]==pending
    assert data["board"]==str(board) and data["account"]==str(STUDENT)
    assert data["writer"]=="application-ink-v1" and data["epoch"]==1
    assert (await recover(pool,board)).get(pending_id) is None
    await peer.reload()
    observer=peer.locator('[data-board-ink-observer="true"]')
    await observer.get_by_text("Только просмотр",exact=True).wait_for(timeout=60000)
    assert await peer.locator('[data-board-ink-pilot="true"],section.board').count()==0
    assert await peer.evaluate(read_rows,scope)==pending
    # Real mobile browser landscape host and child route, with actual
    # authenticated read-only grant. It must not mount a hidden legacy editor.
    session=await peer.evaluate("JSON.parse(localStorage.getItem('lektrus.selfhost.session.v1'))")
    assert session["user"]["id"]==str(STUDENT)
    mobile=await chromium.new_context(viewport={"width":390,"height":844},is_mobile=True,
        has_touch=True,device_scale_factor=2,service_workers="block")
    try:
        await mobile.add_init_script("localStorage.setItem('lektrus.selfhost.session.v1',"+json.dumps(json.dumps(session))+")")
        page=await mobile.new_page()
        sockets=[]
        page.on("websocket",lambda ws:sockets.append(ws.url) if "/api/v1/boards/" in ws.url else None)
        await page.goto(origin+"/board/"+str(board))
        frame=page.frame_locator("iframe.lektrus-browser-board-frame")
        view=frame.locator('[data-board-ink-observer="true"]')
        await view.get_by_text("Только просмотр",exact=True).wait_for(timeout=60000)
        assert await frame.locator('[data-board-ink-pilot="true"],section.board').count()==0
        for mount in (observer,view):
            for key,dx,dy in (("comparison-motion-note",36,24),("comparison-motion-shape",-30,30)):
                moved=mount.locator(f'[data-mixed-id="{key}"][data-mixed-motion="true"]')
                await moved.wait_for(state="attached",timeout=20000)
                offset=await moved.evaluate("""slot=>{
                    const list=slot.transform.baseVal;
                    const matrix=list.numberOfItems?list.getItem(0).matrix:null;
                    return [matrix?.e??0,matrix?.f??0];
                }""")
                assert abs(offset[0]-dx)<1.1 and abs(offset[1]-dy)<1.1,offset
        assert await page.locator(".lektrus-browser-board-logical").get_attribute("data-rotated")=="true"
        assert sockets==[socket_url],sockets
        # Rotate actual viewport, preserve same admitted frame/socket.
        await page.set_viewport_size({"width":844,"height":390})
        await page.wait_for_function("document.querySelector('.lektrus-browser-board-logical')?.dataset.rotated==='false'")
        assert await view.get_by_text("Только просмотр",exact=True).is_visible()
        assert sockets==[socket_url],sockets
        # Both receive-only viewers observe a new teacher gesture while held.
        prior=set((await recover(pool,board))._strokes)
        teacher_mount=teacher_page.locator('[data-board-ink-pilot="true"]')
        await teacher_mount.get_by_role("button",name="Карандаш",exact=True).click()
        bounds=await teacher_mount.get_by_label("Тестовая доска").bounding_box()
        await teacher_page.mouse.move(bounds["x"]+65,bounds["y"]+135)
        await teacher_page.mouse.down()
        try:
            await teacher_page.mouse.move(bounds["x"]+150,bounds["y"]+165,steps=8)
            for _ in range(150):
                current=await recover(pool,board)
                ids=set(current._strokes)-prior
                if len(ids)==1 and not current.get(next(iter(ids))).finished:break
                await asyncio.sleep(.1)
            else:pytest.fail("teacher held stroke not durable")
            new_id=next(iter(ids))
            await observer.locator(f'[data-ink-id="{new_id}"]').wait_for(timeout=15000)
            await view.locator(f'[data-ink-id="{new_id}"]').wait_for(timeout=15000)
            assert not (await recover(pool,board)).get(new_id).finished
        finally:
            await teacher_page.mouse.up()
        for _ in range(150):
            if (await recover(pool,board)).get(new_id).finished:break
            await asyncio.sleep(.1)
        else:pytest.fail("teacher stroke not finished")
        assert await peer.evaluate(read_rows,scope)==pending
        assert (await recover(pool,board)).get(pending_id) is None
        assert await receipts(pending_ids)==[]
    finally:
        await mobile.close()
    print("Normal App recovery and mobile: exact FIFO replay, role downgrade retains/export pending, desktop and rotated mobile observer receive held teacher stroke PASS",flush=True)
    await check_normal_app_brush_preferences(pool,board,teacher_page,peer)
    await check_normal_app_eraser_size(pool,board,teacher_page,peer)
    await check_normal_app_whole_eraser(pool,board,teacher_page,peer)


async def check_normal_app_brush_preferences(pool,board,teacher,observer):
    """Use actual normal-route controls and verify committed style on both accounts."""
    mount=teacher.locator('[data-board-ink-pilot="true"]')
    view=observer.locator('[data-board-ink-observer="true"]')
    settings=mount.get_by_role("button",name="Настройки штриха",exact=True)
    for index,(tool,kind,color,weight) in enumerate((
        ("Карандаш","pen","#d13223",22),("Маркер","marker","#1755a4",48))):
        await mount.get_by_role("button",name=tool,exact=True).click()
        await settings.click()
        await mount.get_by_label("Цвет штриха",exact=True).fill(color)
        await mount.get_by_label("Толщина штриха",exact=True).press("End")
        assert await mount.get_by_label("Толщина штриха",exact=True).input_value()==str(weight)
        await mount.get_by_role("button",name="Готово с настройками",exact=True).click()
        await teacher.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot]')?.dataset.inkDrawReady==="true" """,timeout=15000)
        prior=set((await recover(pool,board))._strokes)
        bounds=await mount.get_by_label("Тестовая доска").bounding_box()
        x,y=bounds["x"]+65,bounds["y"]+205+75*index
        await teacher.mouse.move(x,y)
        await teacher.mouse.down()
        try:
            await teacher.mouse.move(x+85,y+15,steps=8)
            for _ in range(150):
                live=await recover(pool,board)
                ids=set(live._strokes)-prior
                if len(ids)==1:break
                await asyncio.sleep(.1)
            else:pytest.fail("configured brush did not reach durable stream")
            stroke_id=next(iter(ids))
            stroke=live.get(stroke_id)
            assert not stroke.finished and stroke.author==str(TEACHER)
            assert (stroke.style.kind,stroke.style.color,stroke.style.weight)==(kind,color,weight)
            for root in (mount,view):
                node=root.locator(f'[data-ink-id="{stroke_id}"]')
                await node.wait_for(timeout=15000)
                assert await node.get_attribute("stroke")==color
                assert float(await node.get_attribute("stroke-width"))==weight
                assert float(await node.get_attribute("opacity"))==(.32 if kind=="marker" else 1)
        finally:
            await teacher.mouse.up()
        await teacher.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot]')?.dataset.inkEditReady==="true" """,timeout=15000)
        assert (await recover(pool,board)).get(stroke_id).finished
    # Another tool and another account must retain independent settings.
    await mount.get_by_role("button",name="Карандаш",exact=True).click()
    await settings.click()
    assert await mount.get_by_label("Цвет штриха",exact=True).input_value()=="#d13223"
    assert await mount.get_by_label("Толщина штриха",exact=True).input_value()=="22"
    await mount.get_by_role("button",name="Готово с настройками",exact=True).click()
    read_pref="""actor=>JSON.parse(localStorage.getItem("lectris.ink-preferences.v1."+actor))"""
    assert await teacher.evaluate(read_pref,str(TEACHER))=={
        "pen":{"color":"#d13223","size":22},"marker":{"color":"#1755a4","size":48}}
    assert await observer.evaluate(read_pref,str(STUDENT))=={
        "pen":{"color":"#123456","size":4},"marker":{"color":"#123456","size":12}}
    await teacher.reload()
    await mount.get_by_text("Готово",exact=True).wait_for(timeout=60000)
    await settings.click()
    assert await mount.get_by_label("Цвет штриха",exact=True).input_value()=="#d13223"
    assert await mount.get_by_label("Толщина штриха",exact=True).input_value()=="22"
    await mount.get_by_role("button",name="Готово с настройками",exact=True).click()
    await mount.get_by_role("button",name="Маркер",exact=True).click()
    await settings.click()
    assert await mount.get_by_label("Цвет штриха",exact=True).input_value()=="#1755a4"
    assert await mount.get_by_label("Толщина штриха",exact=True).input_value()=="48"
    await mount.get_by_role("button",name="Готово с настройками",exact=True).click()
    print("Normal App brush preferences: held pen/marker style, durable identity, per-tool/account settings and reload PASS",flush=True)


# Playwright visible uses a nonempty geometric bounding box. A horizontal
# SVG path has height zero even with a nonzero, actually painted stroke.
# Probe the actual rendered path instead of changing the fixture's geometry,
# waiting longer, or accepting mere DOM attachment.
HORIZONTAL_INK_PROBE = """({root,id,color,weight,first,last,length})=>{
    const mount=document.querySelector(root),svg=mount?.querySelector("svg");
    const world=svg?.querySelector(":scope > g");
    const nodes=world?.querySelectorAll('[data-ink-id="'+CSS.escape(id)+'"]');
    if(!nodes||nodes.length!==1)return false;
    const node=nodes[0],paths=node.querySelectorAll("path");
    if(paths.length!==1||node.getAttribute("stroke")!==color||
       Number(node.getAttribute("stroke-width"))!==weight)return false;
    const path=paths[0],style=getComputedStyle(path);
    const rgb="rgb("+[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)).join(", ")+")";
    if(style.stroke!==rgb||parseFloat(style.strokeWidth)!==weight||
       !(Number(style.strokeOpacity)>0))return false;
    for(let el=path;el;el=el.parentElement){
        const css=getComputedStyle(el);
        if(css.display==="none"||css.visibility!=="visible"||!(Number(css.opacity)>0))return false;
        if(el===mount)break;
    }
    const matrix=path.getScreenCTM(),worldMatrix=world.getScreenCTM();
    if(!matrix||!worldMatrix)return false;
    const actualLength=path.getTotalLength();
    if(!(actualLength>0)||Math.abs(actualLength-length)>.05)return false;
    const localToWorld=worldMatrix.inverse().multiply(matrix);
    for(const [distance,expected] of [[0,first],[actualLength,last]]){
        const point=path.getPointAtLength(distance).matrixTransform(localToWorld);
        if(Math.hypot(point.x-expected[0],point.y-expected[1])>.05)return false;
    }
    const rect=svg.getBoundingClientRect();
    for(const fraction of [.25,.5,.75]){
        const point=path.getPointAtLength(actualLength*fraction);
        if(!path.isPointInStroke(point))return false;
        const screen=point.matrixTransform(matrix);
        if(!(screen.x>Math.max(rect.left,0)&&screen.x<Math.min(rect.right,innerWidth)
            &&screen.y>Math.max(rect.top,0)&&screen.y<Math.min(rect.bottom,innerHeight)))return false;
    }
    return true;
}"""


async def require_horizontal_ink(page, root, stroke):
    from math import hypot
    points=tuple(map(tuple,stroke.all_points()))
    assert 2<=len(points)<=128 and max(p[1] for p in points)-min(p[1] for p in points)<1e-6
    length=sum(hypot(b[0]-a[0],b[1]-a[1]) for a,b in zip(points,points[1:]))
    assert length>0
    await page.wait_for_function(HORIZONTAL_INK_PROBE,arg={
        "root":root,"id":stroke.stroke_id,"color":stroke.style.color,"weight":stroke.style.weight,
        "first":points[0],"last":points[-1],"length":length},timeout=15000)


async def check_normal_app_eraser_size(pool,board,teacher,observer):
    """Check actual SVG projection, exact server cut geometry and personal history."""
    writer_root='[data-board-ink-pilot="true"]'
    observer_root='[data-board-ink-observer="true"]'
    mount=teacher.locator(writer_root)
    view=observer.locator(observer_root)
    async def require_both(stroke):
        await asyncio.gather(require_horizontal_ink(teacher,writer_root,stroke),
                             require_horizontal_ink(observer,observer_root,stroke))
    def unchanged(state,baseline,excluded):
        for key in set(baseline._strokes)-excluded:
            a,b=state.get(key),baseline.get(key)
            assert a is not None
            assert (a.author,a.generation,a.style,a.finished,tuple(a.all_points()))==(
                b.author,b.generation,b.style,b.finished,tuple(b.all_points()))
    surface=mount.get_by_label("Тестовая доска")
    ready="""()=>document.querySelector('[data-board-ink-pilot]')?.dataset.inkEditReady==="true" """
    await mount.get_by_role("button",name="Карандаш",exact=True).click()
    await mount.get_by_role("button",name="Настройки штриха",exact=True).click()
    await mount.get_by_label("Толщина штриха",exact=True).press("Home")
    await mount.get_by_role("button",name="Готово с настройками",exact=True).click()
    # A fresh isolated region, away from the comparison geometry.
    bounds=await surface.bounding_box()
    assert bounds and bounds["width"]>1100 and bounds["height"]>400
    x,y=bounds["x"]+1000,bounds["y"]+300
    await teacher.mouse.move(x,y)
    # Zoom by wheel around the target region; read the actual world transform.
    await teacher.mouse.wheel(0,-346.5735902799726)
    matrix="""el=>{const m=el.querySelector(':scope > g').getScreenCTM();return Math.hypot(m.a,m.b)}"""
    await teacher.wait_for_function("""()=>{const m=document.querySelector('[data-board-ink-pilot] svg > g')?.getScreenCTM();return m&&Math.hypot(m.a,m.b)>1.9}""")
    zoom=await surface.evaluate(matrix)
    assert 1.9<zoom<2.1
    before=await recover(pool,board)
    await teacher.mouse.move(x-100,y)
    await teacher.mouse.down()
    try:await teacher.mouse.move(x+100,y,steps=12)
    finally:await teacher.mouse.up()
    await teacher.wait_for_function(ready,timeout=20000)
    drawn=await recover(pool,board)
    new_ids=set(drawn._strokes)-set(before._strokes)
    assert len(new_ids)==1
    stroke_id=next(iter(new_ids))
    stroke=drawn.get(stroke_id)
    assert stroke.finished and stroke.style.weight==.5 and stroke.author==str(TEACHER)
    original=tuple(map(tuple,stroke.all_points()))
    unchanged(drawn,before,set())
    await require_both(stroke)
    await mount.get_by_role("button",name="Ластик",exact=True).click()
    settings=mount.get_by_role("button",name="Настройки ластика",exact=True)
    await settings.click()
    assert await mount.locator("[data-pilot-eraser-diameter]").get_attribute("data-pilot-eraser-diameter")=="22"
    for size in (6,16,55,92,32):
        button=mount.get_by_role("button",name=f"{size} пикселей",exact=True)
        await button.click()
        assert await button.get_attribute("aria-pressed")=="true"
        assert await mount.locator("[data-pilot-eraser-diameter]").get_attribute("data-pilot-eraser-diameter")==str(size)
    await mount.get_by_role("button",name="Готово с настройками",exact=True).click()
    await teacher.mouse.move(x,y)
    await teacher.mouse.down()
    try:
        # A single stationary circular cut; verify before release.
        for _ in range(150):
            cut=await recover(pool,board)
            if cut.get(stroke_id) is None:break
            await asyncio.sleep(.1)
        else:pytest.fail("configured zoomed eraser did not cut while held")
        children=set(cut._strokes)-set(drawn._strokes)
        assert len(children)==2 and set(drawn._strokes)-set(cut._strokes)=={stroke_id}
        fragments=sorted([tuple(map(tuple,cut.get(key).all_points())) for key in children])
        gap=fragments[1][0][0]-fragments[0][-1][0]
        assert abs(gap-(32/zoom+stroke.style.weight))<.2,(gap,zoom,fragments)
        unchanged(cut,drawn,{stroke_id})
        for key in children:
            assert cut.get(key).author==stroke.author and cut.get(key).style==stroke.style
            await require_both(cut.get(key))
        await view.locator(f'[data-ink-id="{stroke_id}"]').wait_for(state="detached",timeout=15000)
        await mount.locator(f'[data-ink-id="{stroke_id}"]').wait_for(state="detached",timeout=15000)
    finally:await teacher.mouse.up()
    await teacher.wait_for_function(ready,timeout=20000)
    await mount.get_by_role("button",name="Отменить",exact=True).click()
    await teacher.wait_for_function(ready,timeout=20000)
    undone=await recover(pool,board)
    restored=undone.get(stroke_id)
    assert restored and restored.generation>stroke.generation
    assert tuple(map(tuple,restored.all_points()))==original
    assert set(undone._strokes)==set(drawn._strokes)
    assert restored.author==stroke.author and restored.style==stroke.style
    unchanged(undone,drawn,{stroke_id})
    await require_both(restored)
    for key in children:
        for root in (mount,view):
            await root.locator(f'[data-ink-id="{key}"]').wait_for(state="detached",timeout=15000)
    await mount.get_by_role("button",name="Повторить",exact=True).click()
    await teacher.wait_for_function(ready,timeout=20000)
    redone=await recover(pool,board)
    assert redone.get(stroke_id) is None
    new_children=set(redone._strokes)-set(drawn._strokes)
    assert len(new_children)==2 and not new_children.intersection(children)
    assert sorted([tuple(map(tuple,redone.get(key).all_points())) for key in new_children])==fragments
    unchanged(redone,drawn,{stroke_id})
    for key in new_children:
        assert redone.get(key).author==stroke.author and redone.get(key).style==stroke.style
        await require_both(redone.get(key))
    for root in (mount,view):
        await root.locator(f'[data-ink-id="{stroke_id}"]').wait_for(state="detached",timeout=15000)
    assert await mount.locator('[role="alert"]').count()==0
    print("Normal App eraser size: five presets, zoom-adjusted held cut, durable fragments and personal undo/redo PASS",flush=True)


async def check_normal_app_whole_eraser(pool,board,teacher,observer):
    """Two complete strokes disappear while held and one history action restores both."""
    writer_root='[data-board-ink-pilot="true"]'
    observer_root='[data-board-ink-observer="true"]'
    mount=teacher.locator(writer_root)
    view=observer.locator(observer_root)
    surface=mount.get_by_label("Тестовая доска")
    ready="""()=>document.querySelector('[data-board-ink-pilot]')?.dataset.inkEditReady==="true" """
    async def require_both(stroke):
        await asyncio.gather(require_horizontal_ink(teacher,writer_root,stroke),
                             require_horizontal_ink(observer,observer_root,stroke))
    async def gone(key):
        for root in (mount,view):
            await root.locator(f'[data-ink-id="{key}"]').wait_for(state="detached",timeout=15000)
    def signature(state,key):
        s=state.get(key)
        return s.author,s.generation,s.style,s.finished,tuple(s.all_points())
    before=await recover(pool,board)
    bounds=await surface.bounding_box()
    x=bounds["x"]+1000
    ys=[bounds["y"]+120,bounds["y"]+180]
    await mount.get_by_role("button",name="Карандаш",exact=True).click()
    ids=[]
    for y in ys:
        prior=await recover(pool,board)
        await teacher.mouse.move(x-75,y)
        await teacher.mouse.down()
        try:await teacher.mouse.move(x+75,y,steps=10)
        finally:await teacher.mouse.up()
        await teacher.wait_for_function(ready,timeout=20000)
        current=await recover(pool,board)
        fresh=set(current._strokes)-set(prior._strokes)
        assert len(fresh)==1
        key=next(iter(fresh));ids.append(key)
        assert current.get(key).finished and current.get(key).author==str(TEACHER)
        await require_both(current.get(key))
    original=await recover(pool,board)
    assert set(original._strokes)==set(before._strokes)|set(ids)
    await mount.get_by_role("button",name="Ластик",exact=True).click()
    settings=mount.get_by_role("button",name="Настройки ластика",exact=True)
    await settings.click()
    partial=mount.get_by_role("button",name="Стирать участок линии",exact=True)
    whole=mount.get_by_role("button",name="Стирать весь штрих одним касанием",exact=True)
    assert await partial.get_attribute("aria-pressed")=="true"
    await mount.get_by_role("button",name="6 пикселей",exact=True).click()
    await whole.click()
    assert await whole.get_attribute("aria-pressed")=="true"
    await mount.get_by_role("button",name="Готово с настройками",exact=True).click()
    await teacher.mouse.move(x,ys[0])
    await teacher.mouse.down()
    try:
        for index,key in enumerate(ids):
            if index:await teacher.mouse.move(x,ys[index],steps=8)
            for _ in range(150):
                cut=await recover(pool,board)
                if cut.get(key) is None:break
                await asyncio.sleep(.1)
            else:pytest.fail("whole stroke not durably removed while held")
            assert set(cut._strokes)==set(original._strokes)-set(ids[:index+1])
            for unaffected in cut._strokes:
                assert signature(cut,unaffected)==signature(original,unaffected)
            await gone(key)
    finally:await teacher.mouse.up()
    await teacher.wait_for_function(ready,timeout=20000)
    await mount.get_by_role("button",name="Отменить",exact=True).click()
    await teacher.wait_for_function(ready,timeout=20000)
    undone=await recover(pool,board)
    assert set(undone._strokes)==set(original._strokes)
    for key in ids:
        old=signature(original,key)
        actual=signature(undone,key)
        assert actual==(old[0],old[1]+1,*old[2:])
        await require_both(undone.get(key))
    for key in before._strokes:assert signature(undone,key)==signature(original,key)
    await mount.get_by_role("button",name="Повторить",exact=True).click()
    await teacher.wait_for_function(ready,timeout=20000)
    redone=await recover(pool,board)
    assert set(redone._strokes)==set(before._strokes)
    for key in before._strokes:assert signature(redone,key)==signature(original,key)
    for key in ids:await gone(key)
    assert await mount.locator('[role="alert"]').count()==0
    print("Normal App whole eraser: two held whole-stroke removals, no fragments, grouped undo/redo PASS",flush=True)


async def check_paired_fresh_ordinary_editors(client,monkeypatch,chromium,origin,api_origin,teacher,student,owner,ready,network,order):
    """Both production editors on new disposable boards with identical paint.
    Unlike the broader network fixture, neither side mounts the pilot SVG.
    """
    import time
    from collections import Counter
    from uuid import UUID
    from ink_compare_browser import paired_draws,WireCounter
    from ink_journal import append_batch
    from test_ink_operations import begin,finish

    pool=app.state.pool
    boards={}
    with monkeypatch.context() as policies:
        for mode in ("legacy","vnext"):
            policies.setattr(app.state,"ink_vnext_creation_paused",mode=="legacy")
            response=await client.post("/api/v1/boards",headers=owner,json={"title":"Matched ordinary board"})
            assert response.status_code==201,response.text
            boards[mode]=UUID(response.json()["id"])
    legacy,native=boards["legacy"],boards["vnext"]
    async with pool.acquire() as conn:
        for mode,board in boards.items():
            assert await conn.fetchval("SELECT ink_vnext_native FROM boards WHERE id=$1",board) is (mode=="vnext")
            await conn.execute("INSERT INTO board_members(board_id,user_id,role,participant_role) VALUES($1,$2,'editor','student')",board,STUDENT)
    scene=[{"id":f"comparison-base-{i}","kind":"pen","createdBy":str(TEACHER),
        "x":10+(i%90)*8,"y":460+(i//90)*4,"width":5,"height":3,
        "color":"#123456","weight":4,"text":"","points":[{"x":j/4,"y":j%2} for j in range(20)]}
        for i in range(1000)]
    keys={item["id"] for item in scene}
    response=await client.put(f"/api/v1/boards/{legacy}/document",headers=owner,json={"expected_version":0,"document":{
        "version":1,"title":"Matched ordinary board","view":{"x":0,"y":0,"zoom":1},"items":scene}})
    assert response.status_code==200,response.text
    async def authorize(_conn,board,actor,*_):
        assert (board,actor)==(native,TEACHER)
    for start in range(0,len(scene),12):
        ops=[]
        for item in scene[start:start+12]:
            key=item["id"]
            coords=[[item["x"]+p["x"],item["y"]+p["y"]] for p in item["points"]]
            ops.extend([{**begin(key,"start-"+key,coords),"weight":4,"color":"#123456"},finish(key,"finish-"+key,len(coords))])
        await append_batch(pool,native,TEACHER,ops,authorize=authorize,pilot_epoch=1)
    result=[]
    for mode in order:
        board=boards[mode]
        contexts=[await chromium.new_context(viewport={"width":1200,"height":840},service_workers="block") for _ in range(2)]
        try:
            pages=[await ctx.new_page() for ctx in contexts]
            routes=[ComparisonRoutes(mode,api_origin,paired_board=str(board)) for _ in pages]
            counters=[WireCounter() for _ in pages]
            for page,route,auth,actor in zip(pages,routes,(teacher,student),(TEACHER,STUDENT)):
                session=dict(access_token=auth["access_token"],refresh_token=auth["refresh_token"],
                    expires_at=int(time.time())+int(auth.get("expires_in",900)),user=auth["user"])
                brush={"pen":{"color":"#123456","size":4},"marker":{"color":"#123456","size":12}}
                await page.context.add_init_script(
                    "localStorage.setItem('lektrus.selfhost.session.v1',"+json.dumps(json.dumps(session))+");"
                    "localStorage.setItem('lectris.ink-preferences.v1."+str(actor)+"',"+json.dumps(json.dumps(brush))+");")
                page.on("request",lambda req,route=route:route.observe(req.url))
                page.on("websocket",lambda ws,route=route:route.observe(ws.url,websocket=True))
            await asyncio.gather(*(counter.attach(page) for counter,page in zip(counters,pages)))
            await asyncio.gather(*(page.goto(origin+"/board/"+str(board)) for page in pages))
            if mode=="vnext":await asyncio.gather(*(ready(page) for page in pages))
            else:
                for page in pages:
                    await page.locator("section.board").wait_for(timeout=90000)
                    await page.locator(".presence-live-dot.connection-online").wait_for(state="attached",timeout=30000)
                    assert not await page.locator("[data-board-authority=vnext]").count()
            for page in pages:
                assert not await page.locator("[data-board-ink-pilot]").count()
                await page.locator('[data-interface-control="pen"]:visible').first.click()
            expected_authors={str(TEACHER),str(STUDENT)}
            async def settled(round_number):
                for _ in range(200):
                    if mode=="vnext":
                        state=await recover(pool,board)
                        observed=set(state._strokes)
                        fresh=[s for k,s in state._strokes.items() if k not in keys]
                        authors=[s.author for s in fresh if s.finished and s.style.kind=="pen" and s.style.weight==4 and s.style.color=="#123456"]
                    else:
                        reply=await client.get(f"/api/v1/boards/{board}/document",headers=owner)
                        assert reply.status_code==200,reply.text
                        doc=reply.json()["document"]
                        rows=doc["items"]+[entry["stroke"] for entry in doc.get("ink",[])]
                        observed={s["id"] for s in rows}
                        assert len(observed)==len(rows)
                        fresh=[s for s in rows if s["id"] not in keys]
                        authors=[s["createdBy"] for s in fresh if s["kind"]=="pen" and s["weight"]==4 and s["color"]=="#123456"]
                    if keys<=observed and len(fresh)==len(authors)==2*round_number and Counter(authors)==dict.fromkeys(expected_authors,round_number):
                        return
                    await asyncio.sleep(.075)
                pytest.fail(f"{mode}: both authors' ordinary-board stroke counts, style or history failed to converge")
            row=await paired_draws(mode,pages,counters,settled,rounds=3,geometry_mode="legacy")
            if mode=="vnext":assert row["seen_while_both_held"]==6
            row["transport_routes"]=[route.verified() for route in routes]
            row.pop("samples")
            result.append(row)
        finally:await asyncio.gather(*(ctx.close() for ctx in contexts))
    print("Paired ordinary application routes:",json.dumps({"boards":result,"scene_strokes":1000,"mode_order":order,"network":network,
        "limitations":"disposable local server and TCP relay when configured, 6 observations per writer; not a physical FPS or WAN claim"},ensure_ascii=False),flush=True)


@pytest.mark.asyncio
async def test_fresh_ordinary_editors_over_delayed_network(client,tmp_path,monkeypatch):
    """Run the same normal App comparison with TCP latency in the network shard.

    The capacity shard covers direct ordinary editors in the full native
    lesson. Don't replay that entire lesson or substitute the pilot renderer.
    """
    from fastapi import FastAPI
    from fastapi.middleware.cors import CORSMiddleware
    from playwright.async_api import async_playwright
    from ink_application_gateway import create_application_gateway
    from app import _subscribers

    rtt,jitter=150,15
    evidence={"configured_rtt_ms":rtt,"one_way_jitter_ms":jitter,
              "echo_rtt_ms":await calibrate(rtt,jitter)}
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1",0))
        web_port=reservation.getsockname()[1]
    origin=f"http://127.0.0.1:{web_port}"
    monkeypatch.setenv("LEKTRUS_DEPLOYMENT_ORIGINS",origin)
    assets=tmp_path/"paired-ordinary-assets"
    assets.mkdir()
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(assets))
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    pool=app.state.pool
    async with pool.acquire() as conn:
        for name in ("ink_journal.sql","ink_protocol_fence.sql"):
            await conn.execute((Path(__file__).with_name("experimental_sql")/name).read_text())
    assert app.state.ink_vnext_gateway is None
    gateway=create_application_gateway(pool,set(),[origin],legacy_busy=lambda board:bool(_subscribers.get(board)),
        new_boards=True)
    app.state.ink_vnext_gateway=gateway
    isolated=FastAPI()
    isolated.add_middleware(CORSMiddleware,allow_origins=[origin],allow_credentials=False,
        allow_methods=["GET","HEAD","POST","PUT","PATCH","DELETE"],
        allow_headers=["Authorization","Content-Type"])
    isolated.mount("/",app)
    try:
        async with AsyncExitStack() as resources:
            listener=resources.enter_context(socket.socket())
            listener.bind(("127.0.0.1",0));listener.listen(128)
            api_port=await resources.enter_async_context(delayed_port(listener.getsockname()[1],rtt,jitter))
            api_origin=f"http://127.0.0.1:{api_port}"
            server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
            server.install_signal_handlers=lambda:None
            loop=asyncio.create_task(server.serve(sockets=[listener]))
            async def close_server():
                server.should_exit=True
                await asyncio.wait_for(loop,10)
            resources.push_async_callback(close_server)
            with (tmp_path/"delayed-ordinary-vite.log").open("wb") as log:
                vite=await asyncio.create_subprocess_exec("node","node_modules/vite/bin/vite.js",
                    "--host","127.0.0.1","--port",str(web_port),"--strictPort",cwd=ROOT,
                    env={**os.environ,"VITE_LEKTRUS_BACKEND":"selfhost","VITE_LEKTRUS_API_ORIGIN":api_origin},
                    stdout=log,stderr=asyncio.subprocess.STDOUT)
                async def close_frontend():
                    if vite.returncode is not None:return
                    vite.terminate()
                    try:await asyncio.wait_for(vite.wait(),5)
                    except asyncio.TimeoutError:
                        vite.kill();await vite.wait()
                resources.push_async_callback(close_frontend)
                async with httpx.AsyncClient(timeout=2) as http:
                    for _ in range(150):
                        assert not loop.done() and vite.returncode is None
                        try:
                            if server.started and (await http.get(origin)).status_code==200:break
                        except httpx.HTTPError:pass
                        await asyncio.sleep(.1)
                    else:pytest.fail("delayed ordinary-editor stand startup failed")
                    for method,headers in (("POST","authorization,content-type"),("GET","authorization")):
                        answer=await http.options(api_origin+"/api/v1/boards",headers={
                            "Origin":origin,"Access-Control-Request-Method":method,
                            "Access-Control-Request-Headers":headers})
                        assert (answer.status_code,answer.headers.get("access-control-allow-origin"))==(200,origin),answer.text
                async with async_playwright() as pw:
                    browser=await pw.chromium.launch(args=["--no-sandbox","--disable-dev-shm-usage",
                        "--disable-background-timer-throttling","--disable-renderer-backgrounding",
                        "--disable-backgrounding-occluded-windows"])
                    try:
                        async def ready(page):
                            await page.wait_for_function(
                                """()=>document.querySelector('[data-board-authority=vnext]')?.dataset.authorityEditReady==='true'
                                    && !!document.querySelector('section.board')""",timeout=90000)
                        await check_paired_fresh_ordinary_editors(client,monkeypatch,browser,origin,api_origin,
                            teacher,student,owner,ready,evidence,("vnext","legacy"))
                    finally:await browser.close()
    finally:
        app.state.ink_vnext_gateway=None
        await gateway.aclose()


@pytest.mark.asyncio
async def test_native_fresh_board_normal_editor_lesson(client,tmp_path,monkeypatch):
    """Actual create dialog, invite, ordinary toolbar, held rendered geometry,
    personal history and reload on the PostgreSQL-backed normal App route.
    Fresh and separately activated disposable legacy source; no production data."""
    from playwright.async_api import async_playwright
    from fastapi import FastAPI
    from fastapi.middleware.cors import CORSMiddleware
    from ink_application_gateway import create_application_gateway
    from ink_compare_browser import PROBE, SCREEN
    from uuid import UUID
    import time
    # Optional existing-test profile, not a second default CI invocation.
    # Both application writers traverse the very same relay and API origin.
    native_rtt=int(os.environ.get("LEKTRUS_TEST_NATIVE_PAIR_RTT_MS","0"))
    assert native_rtt in (0,150)
    native_jitter=15 if native_rtt else 0
    pair_order=os.environ.get("LEKTRUS_TEST_NATIVE_PAIR_ORDER","legacy-first")
    assert pair_order in ("legacy-first","vnext-first")
    pair_modes=("legacy","vnext") if pair_order=="legacy-first" else ("vnext","legacy")
    echo_probe=await calibrate(native_rtt,native_jitter) if native_rtt else None
    pair_network={"configured_rtt_ms":native_rtt,"one_way_jitter_ms":native_jitter,"echo_rtt_ms":echo_probe}
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path/"native-assets"))
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,member=await sign_in(client,"student@example.test")
    async with pool.acquire() as conn:
        for name in ("ink_journal.sql","ink_protocol_fence.sql"):
            await conn.execute((Path(__file__).with_name("experimental_sql")/name).read_text())
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1",0))
        web_port=reservation.getsockname()[1]
    origin=f"http://127.0.0.1:{web_port}"
    monkeypatch.setenv("LEKTRUS_DEPLOYMENT_ORIGINS",origin)
    from app import _subscribers
    # The actual administrator route switches this disposable source.
    from admin_migration_clearance import PENDING_POLICY
    import admin_migration_cutover
    from test_api import OUTSIDER
    imported=await fixture(client,writer_mode=None)
    async with pool.acquire() as conn:
        await conn.execute("UPDATE account_users SET is_admin=true WHERE id=$1",OUTSIDER)
    _,administrator=await sign_in(client,"outsider@example.test")
    import io
    from PIL import Image
    imported_png=io.BytesIO()
    Image.new("RGB",(96,48),(42,92,180)).save(imported_png,format="PNG")
    imported_bytes=imported_png.getvalue()
    imported_asset=f"/api/v1/boards/{imported}/assets/old-photo"
    upload=await client.post(imported_asset,headers={**owner,"Content-Type":"image/png"},content=imported_bytes)
    assert upload.status_code==201,upload.text
    original={"version":1,"title":"Imported ordinary lesson","view":{"x":0,"y":0,"zoom":1},"items":[
        {"id":"old-note","kind":"text","text":"Старый текст","x":400,"y":180,"width":200,"height":80,"createdBy":str(TEACHER)},
        {"id":"old-shape","kind":"shape","shapeType":"rectangle","text":"","x":750,"y":200,"width":120,"height":100,"color":"#202124","createdBy":str(TEACHER)},
        {"id":"old-image","kind":"image","assetId":"old-photo","name":"old-photo.png","mime":"image/png","text":"","x":160,"y":180,"width":160,"height":80,"imageSourceAspect":2,"createdBy":str(TEACHER)},
        {"id":"old-ink","kind":"pen","text":"","x":350,"y":400,"width":180,"height":4,"points":[{"x":0,"y":2},{"x":180,"y":2}],"weight":4,"color":"#123456","createdBy":str(TEACHER)}]}
    old_url=f"/api/v1/boards/{imported}/document"
    saved=await client.put(old_url,headers=owner,json={"expected_version":0,"document":original})
    assert saved.status_code==200,saved.text
    original=(await client.get(old_url,headers=owner)).json()["document"]
    token=teacher["access_token"]
    gateway=create_application_gateway(pool,set(),[origin],legacy_busy=lambda board:bool(_subscribers.get(board)),
        new_boards=True,persistent_imports=True)
    assert not await gateway.allows_board(imported)
    assert app.state.ink_vnext_gateway is None
    app.state.ink_vnext_gateway=gateway
    prefix=f"/api/v1/admin/boards/{imported}/migration-"
    preflight=await client.get(prefix+"preflight",headers=administrator)
    assert preflight.status_code==200 and preflight.json()["status"]=="candidate",preflight.text
    evidence=preflight.json()
    payload={"expected_version":1,"expected_digest":evidence["source_digest"],
        "expected_attachment_digest":evidence["attachment_digest"]}
    prepared=await client.post(prefix+"prepare",headers=administrator,json=payload)
    assert prepared.status_code==200 and prepared.json()["status"]=="prepared",prepared.text
    monkeypatch.delenv("LEKTRUS_ADMIN_MIGRATION_TEST_ONLY",raising=False)
    monkeypatch.delenv("LEKTRUS_ADMIN_MIGRATION_ENABLED",raising=False)
    confirmed=await client.post(prefix+"confirm",headers=administrator,json={**payload,"pending_policy":PENDING_POLICY})
    assert confirmed.status_code==200 and confirmed.json()["activation_available"] is False,confirmed.text
    activation={**payload,"clearance_id":confirmed.json()["clearance_id"]}
    disabled=await client.post(prefix+"activate",headers=administrator,json=activation)
    assert disabled.status_code==200 and disabled.json()["reason"]=="migration_activation_disabled",disabled.text
    assert (await client.post(prefix+"activate",headers=owner,json=activation)).status_code==403
    monkeypatch.setenv("LEKTRUS_ADMIN_MIGRATION_ENABLED","true")
    confirmed=await client.post(prefix+"confirm",headers=administrator,json={**payload,"pending_policy":PENDING_POLICY})
    assert confirmed.status_code==200 and confirmed.json()["activation_available"] is True,confirmed.text
    activation={**payload,"clearance_id":confirmed.json()["clearance_id"]}
    async def fail_after_import(*args,**kwargs):
        raise ValueError("injected_cutover_failure")
    with monkeypatch.context() as injected:
        injected.setattr(admin_migration_cutover,"_activate_locked_frozen_candidate",fail_after_import)
        failure=await client.post(prefix+"activate",headers=administrator,json=activation)
        assert failure.status_code==200 and failure.json()["reason"]=="injected_cutover_failure",failure.text
    async with pool.acquire() as conn:
        from ink_writer_admission import read_admission_on_connection
        assert await read_admission_on_connection(conn,imported)=={"state":"legacy","epoch":0,"version":1}
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_imports WHERE board_id=$1)",imported)
        assert await conn.fetchval("SELECT head FROM ink_vnext_streams WHERE board_id=$1",imported)==0
        assert await conn.fetchval("SELECT EXISTS(SELECT 1 FROM board_migration_clearances WHERE board_id=$1)",imported)
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM board_migration_admissions WHERE board_id=$1)",imported)
    assert not await gateway.allows_board(imported)
    activated=await client.post(prefix+"activate",headers=administrator,json=activation)
    assert activated.status_code==200 and activated.json()["status"]=="activated",activated.text
    assert (await client.get(old_url,headers=owner)).json()["document"]==original
    async with pool.acquire() as conn:
        assert await read_admission_on_connection(conn,imported)=={"state":"pilot","epoch":1,"version":1}
        assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM board_migration_clearances WHERE board_id=$1)",imported)
        assert await conn.fetchval("SELECT activated_by FROM board_migration_admissions WHERE board_id=$1",imported)==OUTSIDER
    assert activated.json()["reason"]=="migration_activated"
    assert await gateway.board_kind(imported)=="imported"
    # Replace gateway as on restart; pause new cutovers without losing access.
    monkeypatch.delenv("LEKTRUS_ADMIN_MIGRATION_ENABLED")
    await gateway.aclose()
    gateway=create_application_gateway(pool,set(),[origin],legacy_busy=lambda board:bool(_subscribers.get(board)),
        new_boards=True,persistent_imports=True,mixed_translation_test_scope=lambda key:key!=imported)
    app.state.ink_vnext_gateway=gateway
    assert not gateway.boards and await gateway.board_kind(imported)=="imported"
    entry=await client.get(f"/api/v1/boards/{imported}/ink-vnext/entry",headers=owner)
    assert entry.status_code==200 and entry.json()["importedEditor"] is True and not entry.json().get("nativeBoard"),entry.text
    assert entry.json()["editableImport"] is True and entry.json()["source"]["editableImport"] is True
    print("Admin cutover: default closed, atomic durable admission, empty allowlist, new gateway and pause preserve access PASS",flush=True)
    # The application CORS middleware captures its origins at import time.
    # The random Vite port was allocated afterwards. Use the same isolated
    # outer ASGI CORS boundary as the existing paired-browser stand, without
    # modifying production middleware or the gateway authorization.
    isolated=FastAPI()
    isolated.add_middleware(CORSMiddleware,allow_origins=[origin],allow_credentials=False,
        allow_methods=["GET","HEAD","POST","PUT","PATCH","DELETE"],
        allow_headers=["Authorization","Content-Type","X-File-Name","X-Material-Title",
                       "X-Material-Folder","X-Lektrus-Rollback-Grant"])
    isolated.mount("/",app)
    vite=None
    async with AsyncExitStack() as resources:
        listener=resources.enter_context(socket.socket())
        listener.bind(("127.0.0.1",0));listener.listen(128)
        api_port=listener.getsockname()[1]
        if native_rtt:
            api_port=await resources.enter_async_context(delayed_port(api_port,native_rtt,native_jitter))
        api_origin=f"http://127.0.0.1:{api_port}"
        server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
        server.install_signal_handlers=lambda:None
        serve_task=asyncio.create_task(server.serve(sockets=[listener]))
        try:
            with (tmp_path/"native-vite.log").open("wb") as log:
                vite=await asyncio.create_subprocess_exec("node","node_modules/vite/bin/vite.js",
                    "--host","127.0.0.1","--port",str(web_port),"--strictPort",cwd=ROOT,
                    env={**os.environ,"VITE_LEKTRUS_BACKEND":"selfhost","VITE_LEKTRUS_API_ORIGIN":api_origin},
                    stdout=log,stderr=asyncio.subprocess.STDOUT)
                async with httpx.AsyncClient(timeout=2) as http:
                    for _ in range(150):
                        assert not serve_task.done() and vite.returncode is None
                        try:
                            if server.started and (await http.get(origin)).status_code==200:break
                        except httpx.HTTPError:pass
                        await asyncio.sleep(.1)
                    else:pytest.fail("native lesson server startup failed")
                    # Fail at the actual transport boundary rather than a
                    # 90-second missing editor timeout if the stand is broken.
                    for method,headers in (("POST","authorization,content-type"),("GET","authorization")):
                        cors=await http.options(api_origin+"/api/v1/boards",headers={
                            "Origin":origin,"Access-Control-Request-Method":method,
                            "Access-Control-Request-Headers":headers})
                        assert cors.status_code==200 and cors.headers.get("access-control-allow-origin")==origin, (method,cors.status_code,cors.text)
                async with async_playwright() as pw:
                    chromium=await pw.chromium.launch(args=["--no-sandbox","--disable-dev-shm-usage",
                        "--disable-background-timer-throttling","--disable-renderer-backgrounding",
                        "--disable-backgrounding-occluded-windows"])
                    try:
                        contexts=[await chromium.new_context(viewport={"width":1280,"height":900},service_workers="block") for _ in range(2)]
                        pages=[await c.new_page() for c in contexts]
                        a,b=pages
                        writes=[];sockets=[[],[]]
                        rollback_responses=[]
                        object_batches=[set(),set()]
                        order_pulls=[0,0]
                        text_format_echoes={}
                        terminal_sweep_replies=[]
                        def track_socket(ws,index):
                            sockets[index].append(ws.url)
                            if "/ink-vnext/events" not in ws.url:
                                return
                            def on_send(data):
                                frame=json.loads(data)
                                if frame.get("type")=="mixed_order":
                                    order_pulls[index]+=1
                                if frame.get("type")=="submit":
                                    for op in frame["operations"]:
                                        if op["type"] in ("object_set","object_translate"):
                                            object_batches[index].add((op["type"],op["op_id"].startswith("d2_")))
                            ws.on("framesent",on_send)
                            if index==1:
                                socket_number=len(sockets[index])
                                def on_receive(data):
                                    frame=json.loads(data)
                                    if frame.get("type")=="rejected" and frame.get("terminal_sweep") is True:
                                        terminal_sweep_replies.append((socket_number,frame["request_id"],
                                            frame["reason"],frame["observed_head"]))
                                    if not text_format_echoes or frame.get("type")!="operations":return
                                    for batch in frame["batches"]:
                                        for row in batch:
                                            op=row["effect"]
                                            target=(op.get("id"),op.get("generation"))
                                            if op.get("type")=="object_pose" and target in text_format_echoes:
                                                text_format_echoes[target].set()
                                ws.on("framereceived",on_receive)
                        for index,(page,auth) in enumerate(zip(pages,(teacher,student))):
                            session=dict(access_token=auth["access_token"],refresh_token=auth["refresh_token"],
                                expires_at=int(time.time())+int(auth.get("expires_in",900)),user=auth["user"])
                            await page.context.add_init_script(
                                "if(!localStorage.getItem('lektrus.selfhost.session.v1'))"
                                "localStorage.setItem('lektrus.selfhost.session.v1',"+json.dumps(json.dumps(session))+");")
                            page.on("websocket",lambda ws,index=index:track_socket(ws,index))
                            page.on("request",lambda req:writes.append(req.url) if req.method=="PUT" and "/document" in req.url else None)
                            page.on("response",lambda response,index=index:rollback_responses.append((index,response.status)) if response.request.method=="PUT" and "/document" in response.url else None)
                        async def ready(page,editing=True):
                            root=page.locator('[data-board-authority="vnext"]')
                            try:
                                await root.locator("section.board").wait_for(timeout=90000)
                                await page.wait_for_function(
                                    "editing=>{const el=document.querySelector('[data-board-authority=vnext]');return el?.dataset.authorityReady==='true'&&(!editing||el.dataset.authorityEditReady==='true')}",
                                    arg=editing,timeout=30000)
                            except Exception as error:
                                diagnostic=await page.evaluate("""()=>{const el=document.querySelector('[data-board-authority=vnext]');return {path:location.pathname,authority:el?{...el.dataset}:null,board:!!document.querySelector('section.board'),alerts:Array.from(document.querySelectorAll('[role=alert],[role=alertdialog],[role=status]'),e=>e.textContent?.slice(0,300)).slice(0,8)}}""")
                                raise AssertionError(f"Native normal App readiness: {diagnostic}") from error
                            assert await page.locator('[data-board-ink-pilot],[data-board-ink-observer]').count()==0
                        async def choose(page,tool):
                            await ready(page)
                            await page.locator(f'[data-interface-control="{tool}"]:visible').first.click()
                        async def pixel(page,checks):
                            for _ in range(150):
                                result=await page.evaluate(PROBE,{"mode":"legacy","start":False,"checks":checks})
                                if result["initial"]:return
                                await asyncio.sleep(.06)
                            raise AssertionError(("ordinary BoardApp pixel mismatch",checks,await page.evaluate(PROBE,{"mode":"legacy","start":False,"checks":checks})))
                        def check(x,y,visible=True):return {"x":x,"y":y,"visible":visible}
                        async def screen(page,x,y):
                            return await page.evaluate(SCREEN,{"mode":"legacy","x":x,"y":y})
                        async def drag(page,start,end):
                            await page.mouse.move(*(await screen(page,*start)));await page.mouse.down()
                            await page.mouse.move(*(await screen(page,*end)),steps=12)
                        async def wait_room(board,predicate):
                            for _ in range(150):
                                room=await recover(pool,board)
                                if predicate(room):return room
                                await asyncio.sleep(.06)
                            pytest.fail("native lesson durable projection did not converge")
                        await a.goto(origin+"/app?section=boards")
                        await a.get_by_role("button",name="Создать доску",exact=True).click(timeout=60000)
                        dialog=a.get_by_role("dialog",name="Создание доски")
                        await dialog.get_by_placeholder("Например, Химия · 9 класс").fill("Fresh native lesson")
                        async with a.expect_response(lambda response:response.request.method=="POST" and
                                response.url==api_origin+"/api/v1/boards",timeout=30000) as creation:
                            await dialog.get_by_role("button",name="Создать и открыть →").click()
                        created=await creation.value
                        assert created.status==201,(created.status,await created.text())
                        board=UUID((await created.json())["id"])
                        await a.wait_for_url(origin+"/board/"+str(board),timeout=30000)
                        assert not gateway.boards
                        assert await gateway.board_kind(board)=="native"
                        assert await gateway.board_kind(imported)=="imported"
                        assert await gateway.allows_board(board) and await gateway.allows_board(imported)
                        await ready(a)
                        assert (await recover(pool,board)).sequence==1
                        # Standard editor invite dialog, real authenticated member endpoint.
                        await a.get_by_role("button",name="Добавить участника",exact=True).click()
                        sharing=a.get_by_role("dialog",name="Доступ к доске")
                        await sharing.get_by_text("Пригласить по электронной почте",exact=True).click()
                        await sharing.get_by_label("Email пользователя").fill("student@example.test")
                        await sharing.get_by_label("Роль приглашения").select_option("student")
                        await sharing.get_by_role("button",name="Пригласить",exact=True).click()
                        await sharing.get_by_text("Приглашение отправлено",exact=True).wait_for(timeout=15000)
                        await sharing.get_by_role("button",name="Закрыть",exact=True).click()
                        await b.goto(origin+"/board/"+str(board));await ready(b)
                        assert await b.get_by_role("button",name="Добавить участника",exact=True).count()==0
                        stroke_ids=[]
                        initial_pulls=order_pulls.copy()
                        assert all(initial_pulls)
                        for actor,peer,y,author in ((a,b,220,TEACHER),(b,a,340,STUDENT)):
                            if author==TEACHER:
                                await actor.locator(".welcome-card").wait_for(state="visible",timeout=5000)
                            await choose(actor,"pen")
                            if author==TEACHER:
                                assert not await actor.locator(".welcome-card").count()
                            before=set((await recover(pool,board))._strokes)
                            await drag(actor,(350,y),(440,y))
                            try:
                                await pixel(peer,[check(420,y),check(510,y,False)])
                                await actor.mouse.move(*(await screen(actor,530,y)),steps=8)
                                cursor=await actor.locator(".lektrus-ink-cursor").evaluate("""e=>{
                                  const p=new DOMMatrix(getComputedStyle(e).transform),r=e.closest('section.board').getBoundingClientRect();
                                  return [p.e+r.left,p.f+r.top,getComputedStyle(e).visibility];
                                }""")
                                assert cursor[:2]==pytest.approx(await screen(actor,530,y),abs=1) and cursor[2]=="visible"
                                await pixel(peer,[check(510,y)])
                                await peer.wait_for_function("""y=>{
                                  const w=document.querySelector('.world'),box=w.getBoundingClientRect();
                                  const z=new DOMMatrix(getComputedStyle(w).transform).a;
                                  return [...document.querySelectorAll('.remote-cursor')].some(e=>{
                                    const r=e.getBoundingClientRect();
                                    return Math.abs(r.left-box.left-530*z)<2 && Math.abs(r.top-box.top-y*z)<2;
                                  });
                                }""",arg=y,timeout=5000)
                                room=await wait_room(board,lambda v:len(set(v._strokes)-before)==1 and
                                    not v.get(next(iter(set(v._strokes)-before))).finished)
                                key=next(iter(set(room._strokes)-before));stroke_ids.append(key)
                                assert room.get(key).author==str(author)
                            finally:await actor.mouse.up()
                            await wait_room(board,lambda v:v.get(key) is not None and v.get(key).finished)
                            await peer.locator("svg[data-live-stroke]").wait_for(state="detached")
                            await pixel(peer,[check(510,y)])
                            await ready(actor)
                        assert order_pulls==initial_pulls, "drawing fetched the entire stacking order"
                        # Move each participant's existing ink during a held gesture.
                        for actor,peer,key,y in ((a,b,stroke_ids[0],220),(b,a,stroke_ids[1],340)):
                            await choose(actor,"select")
                            await drag(actor,(430,y),(430,y+40))
                            try:
                                await pixel(peer,[check(430,y,False),check(430,y+40)])
                                await wait_room(board,lambda v:abs(v.get(key).translation[1]-40)<.01)
                            finally:await actor.mouse.up()
                            await ready(actor)
                            await actor.locator('button[aria-label="Отменить"]:visible').first.click()
                            await pixel(peer,[check(430,y),check(430,y+40,False)]);await ready(actor)
                            await actor.locator('button[aria-label="Повторить"]:visible').first.click()
                            await pixel(peer,[check(430,y,False),check(430,y+40)]);await ready(actor)
                        # The student cuts a moved teacher stroke. Both sides
                        # must see the gap and both fragments before mouseup.
                        await choose(b,"eraser")
                        await b.locator('[data-eraser-mode="partial"]:visible').first.click()
                        before_cut=order_pulls.copy()
                        await drag(b,(430,244),(430,276))
                        try:
                            for page in (a,b):
                                await pixel(page,[check(390,260),check(430,260,False),check(490,260)])
                        finally:await b.mouse.up()
                        await ready(b)
                        assert order_pulls==before_cut, "partial erase fetched the entire stacking order"
                        await b.locator('button[aria-label="Отменить"]:visible').first.click()
                        await pixel(a,[check(430,260)]);await ready(b)
                        # Duplicate a moved stroke, delete only the copy, undo
                        # and redo. Both browsers must keep the original.
                        await choose(a,"select")
                        await a.mouse.click(*(await screen(a,430,260)))
                        await a.keyboard.press("Control+d")
                        await pixel(b,[check(430,260),check(430,284)]);await ready(a)
                        await a.mouse.click(*(await screen(a,430,284)))
                        await a.keyboard.press("Delete")
                        await pixel(b,[check(430,260),check(430,284,False)]);await ready(a)
                        await a.locator('button[aria-label="Отменить"]:visible').first.click()
                        await pixel(b,[check(430,260),check(430,284)]);await ready(a)
                        await a.locator('button[aria-label="Повторить"]:visible').first.click()
                        await pixel(b,[check(430,260),check(430,284,False)]);await ready(a)
                        # Alt-copy on one already translated stroke is a
                        # local ghost until release, not an original move.
                        before_alt_ink=await recover(pool,board)
                        source_ink=before_alt_ink.get(stroke_ids[0])
                        at=await screen(a,430,260)
                        for cancel in (True,False):
                            await a.mouse.move(*at)
                            await a.keyboard.down("Alt")
                            try:
                                await a.mouse.down()
                                await a.mouse.move(at[0]+38,at[1]+56,steps=10)
                                await a.locator("[data-native-copy-preview]").wait_for(timeout=7000)
                                assert (await recover(pool,board)).snapshot()==before_alt_ink.snapshot()
                                await pixel(b,[check(430,260),check(468,316,False)])
                                if cancel:
                                    await a.locator("section.board").dispatch_event("pointercancel",{
                                        "pointerId":1,"pointerType":"mouse","bubbles":True})
                            finally:
                                await a.mouse.up()
                                await a.keyboard.up("Alt")
                            await a.locator("[data-native-copy-preview]").wait_for(state="detached",timeout=7000)
                            if cancel:
                                assert (await recover(pool,board)).snapshot()==before_alt_ink.snapshot()
                        alt_ink=await wait_room(board,lambda v:len(v._strokes)==len(before_alt_ink._strokes)+1
                            and all(s.finished for s in v._strokes.values()))
                        copy_key,=set(alt_ink._strokes)-set(before_alt_ink._strokes)
                        placed=alt_ink.get(copy_key)
                        assert alt_ink.get(source_ink.stroke_id)==source_ink
                        assert placed.author==str(TEACHER) and placed.style==source_ink.style
                        assert len(placed.all_points())==len(source_ink.all_points())
                        for (x,y),p in zip(source_ink.all_points(),placed.all_points()):
                            assert p==pytest.approx((x+38,y+56),abs=.01)
                        await pixel(b,[check(430,260),check(468,316)]);await ready(a)
                        await a.locator('button[aria-label="Отменить"]:visible').first.click()
                        await pixel(b,[check(430,260),check(468,316,False)]);await ready(a)
                        assert (await recover(pool,board)).get(source_ink.stroke_id)==source_ink
                        print("Native single-stroke Alt-copy: exact translated points, Cancel, peer and one-step Undo PASS",flush=True)
                        # Both roles erase the other's unlocked ink, before mouseup.
                        for actor,peer,key,y in ((b,a,stroke_ids[0],260),(a,b,stroke_ids[1],380)):
                            await choose(actor,"eraser")
                            await actor.locator('[data-eraser-mode="stroke"]:visible').first.click()
                            await drag(actor,(430,y-16),(430,y+16))
                            try:
                                await pixel(peer,[check(430,y,False),check(510,y,False)])
                                await wait_room(board,lambda v:v.get(key) is None)
                            finally:await actor.mouse.up()
                            await ready(actor)
                            await actor.locator('button[aria-label="Отменить"]:visible').first.click()
                            await pixel(peer,[check(430,y),check(510,y)]);await ready(actor)
                            await actor.locator('button[aria-label="Повторить"]:visible').first.click()
                            await pixel(peer,[check(430,y,False),check(510,y,False)]);await ready(actor)
                        # Keep a surviving stroke as well as deleted identities: an empty
                        # renderer after reload must not satisfy the reconnect assertion.
                        await a.locator('button[aria-label="Отменить"]:visible').first.click()
                        await pixel(b,[check(430,380),check(510,380)]);await ready(a)
                        await wait_room(board,lambda v:v.get(stroke_ids[1]) is not None and v.get(stroke_ids[0]) is None)
                        # Both editors cut disjoint positions on the same initial
                        # stroke, but the student's sweep also crosses a second
                        # line. Delay one real atomic submit to make
                        # the ordering deterministic; retain real socket, DB,
                        # editor controls and durability on both sides.
                        await choose(a,"pen")
                        await drag(a,(350,470),(530,470));await a.mouse.up();await ready(a)
                        await drag(a,(350,484),(530,484));await a.mouse.up();await ready(a)
                        await pixel(b,[check(390,470),check(490,470),check(490,484)])
                        await choose(b,"eraser")
                        await b.locator('[data-eraser-mode="partial"]:visible').first.click()
                        await b.get_by_role("button",name=re.compile(r": 16 пикселей$")).first.click()
                        await b.evaluate("""board=>{
                            const send=WebSocket.prototype.send;
                            const race={hold:true,wire:null,socket:null,request:null,dropped:false,retried:[]};
                            window.__sameStrokeCut=race;
                            WebSocket.prototype.send=function(data){
                                if(typeof data==='string'&&new URL(this.url).pathname.endsWith('/'+board+'/ink-vnext/events')){
                                    const packet=JSON.parse(data);
                                    if(race.hold&&packet.type==='submit'&&packet.operations.length===2&&
                                        packet.operations.every(op=>op.type==='cut_sweep')){
                                        if(race.wire)throw Error('same stroke fixture received an unexpected second sweep');
                                        race.wire=data;race.socket=this;race.request=packet.request_id;return;
                                    }
                                    if(packet.type==='submit'&&packet.request_id===race.request){
                                        race.retried.push({same:data===race.wire,newSocket:this!==race.socket});
                                    }
                                }
                                return Reflect.apply(send,this,[data]);
                            };
                            race.release=()=>{
                                const receive=race.socket.onmessage;
                                if(typeof receive!=='function')throw Error('missing ink receive callback');
                                race.socket.onmessage=function(event){
                                    const frame=JSON.parse(event.data);
                                    if(!race.dropped&&frame.type==='rejected'&&frame.terminal_sweep===true&&
                                        frame.request_id===race.request){
                                        race.dropped=true;
                                        this.close(4001,'fixture: lost terminal reply');
                                        return;
                                    }
                                    return Reflect.apply(receive,this,[event]);
                                };
                                race.hold=false;
                                Reflect.apply(send,race.socket,[race.wire]);
                            };
                            race.restore=()=>{WebSocket.prototype.send=send};
                        }""",str(board))
                        await b.mouse.click(*(await screen(b,490,477)))
                        await b.wait_for_function("!!window.__sameStrokeCut.wire",timeout=12000)
                        await choose(a,"eraser")
                        await a.locator('[data-eraser-mode="partial"]:visible').first.click()
                        await a.get_by_role("button",name=re.compile(r": 16 пикселей$")).first.click()
                        await a.mouse.click(*(await screen(a,390,470)))
                        await asyncio.gather(*(pixel(view,[check(390,470,False),check(490,470),check(490,484)]) for view in (a,b)))
                        await ready(a)
                        await choose(a,"pen")
                        await a.locator("section.board.board-tool-pen").wait_for(timeout=5000)
                        await b.locator("section.board.board-tool-eraser").wait_for(timeout=5000)
                        await drag(a,(464,477),(516,477));await a.mouse.up();await ready(a)
                        await pixel(b,[check(490,477)])
                        # Sample every rendered frame, not just the converged final
                        # state: the first participant's erased gap must never flash
                        # back when the second participant retries or uses Undo/Redo.
                        start_watch=f"""checks=>{{
                            const inspect={PROBE};
                            const state={{frames:0,violations:0}};
                            const watch=()=>{{
                                state.frames++;
                                if(!inspect({{mode:"legacy",start:false,checks,independent:true}}).initial)state.violations++;
                                state.token=requestAnimationFrame(watch);
                            }};
                            window.__removedInkInvariant=state;watch();
                        }}"""
                        await asyncio.gather(*(view.evaluate(start_watch,[check(390,470,False)]) for view in (a,b)))
                        await b.evaluate("window.__sameStrokeCut.release()")
                        for view in (a,b):
                            await pixel(view,[check(390,470,False),check(490,470,False),check(490,484,False),check(490,477),check(440,470)])
                        await ready(b)
                        await a.locator("section.board.board-tool-pen").wait_for(timeout=5000)
                        await b.locator("section.board.board-tool-eraser").wait_for(timeout=5000)
                        assert not await b.locator('.board-authority-error[role="alert"]').count()
                        fault=await b.evaluate("""()=>{const r=window.__sameStrokeCut;r.restore();return {dropped:r.dropped,retried:r.retried,request:r.request}}""")
                        rejected_request=fault.pop("request")
                        assert fault=={"dropped":True,"retried":[{"same":True,"newSocket":True}]},fault
                        # The server closes both sessions that emit a terminal
                        # rejection: the dropped reply and the exact retry.
                        # Only a third session can prove the rejected prefix
                        # via catch-up and unblock the following edits.
                        assert len(terminal_sweep_replies)==2, terminal_sweep_replies
                        first,duplicate=terminal_sweep_replies
                        assert first[0]<duplicate[0]
                        assert first[1:]==duplicate[1:]==(rejected_request,"missing_or_stale_stroke",first[3])
                        async with pool.acquire() as conn:
                            assert await conn.fetchval("SELECT count(*) FROM ink_vnext_queue_batches WHERE board_id=$1 AND actor=$2 AND rejected_sweep",board,STUDENT)==1
                        await b.locator('button[aria-label="Отменить"]:visible').first.click()
                        await pixel(a,[check(390,470,False),check(490,470),check(490,484),check(490,477)]);await ready(b)
                        await b.locator('button[aria-label="Повторить"]:visible').first.click()
                        await asyncio.gather(*(pixel(view,[check(390,470,False),check(490,470,False),
                            check(490,484,False),check(490,477)]) for view in (a,b)))
                        await ready(b)
                        snapshots=await asyncio.gather(*(view.evaluate("""()=>{
                            const state=window.__removedInkInvariant;
                            cancelAnimationFrame(state.token);delete window.__removedInkInvariant;
                            return {frames:state.frames,violations:state.violations};
                        }""") for view in (a,b)))
                        assert all(row["frames"]>1 and row["violations"]==0 for row in snapshots),snapshots
                        await choose(b,"pen")
                        await drag(b,(340,510),(420,510));await b.mouse.up()
                        await pixel(a,[check(400,510)]);await ready(b)
                        await b.reload();await ready(b)
                        await pixel(b,[check(390,470,False),check(490,470,False),check(490,484,False),check(490,477),check(400,510)])
                        print("Concurrent compound eraser: exact rejection, three gaps, protected new neighbor, personal undo/redo, fresh draw and reload PASS",flush=True)
                        # Independent classroom gate: three real BoardApp sessions,
                        # nobody releases a pointer until everybody sees both peers.
                        [(third_id,third_email)]=await seed_browser_students(pool,board,TEACHER,STUDENT,3)
                        third,_=await sign_in(client,third_email)
                        third_ctx=await chromium.new_context(viewport={"width":1280,"height":900},service_workers="block")
                        try:
                            third_session=dict(access_token=third["access_token"],refresh_token=third["refresh_token"],
                                expires_at=int(time.time())+int(third.get("expires_in",900)),user=third["user"])
                            await third_ctx.add_init_script("if(!localStorage.getItem('lektrus.selfhost.session.v1'))"
                                "localStorage.setItem('lektrus.selfhost.session.v1',"+json.dumps(json.dumps(third_session))+");")
                            c=await third_ctx.new_page();await c.goto(origin+"/board/"+str(board));await ready(c)
                            trio=(a,b,c);ys=(340,390,440)
                            await asyncio.gather(*(view.wait_for_function(
                                '''()=>document.querySelector('.presence-menu .presence-count')?.textContent==='3' ''',
                                timeout=20000) for view in trio))
                            menu=a.locator(".presence-menu")
                            await menu.locator("summary").click()
                            try:
                                roster_entry=menu.locator(".presence-person").filter(
                                    has_text="Load participant 0")
                                await roster_entry.wait_for(timeout=5000)
                                assert await roster_entry.count()==1
                                assert await roster_entry.locator("small").text_content()=="Ученик"
                            finally:await menu.locator("summary").click()
                            await asyncio.gather(*(choose(view,"pen") for view in trio))
                            baseline=(await recover(pool,board))._strokes
                            starts=await asyncio.gather(*(screen(view,110,y) for view,y in zip(trio,ys)))
                            await asyncio.gather(*(view.mouse.move(*start) for view,start in zip(trio,starts)))
                            try:
                                await asyncio.gather(*(view.mouse.down() for view in trio))
                                for x in (145,195,245):
                                    centers=await asyncio.gather(*(screen(view,x,y) for view,y in zip(trio,ys)))
                                    await asyncio.gather(*(view.mouse.move(*center,steps=6) for view,center in zip(trio,centers)))
                                await asyncio.gather(*(pixel(view,[check(222,y) for y in ys]) for view in trio))
                                active=await wait_room(board,lambda v:len(set(v._strokes)-set(baseline))==3)
                                trio_ids=set(active._strokes)-set(baseline)
                                assert {active.get(key).author for key in trio_ids}=={str(TEACHER),str(STUDENT),str(third_id)}
                                assert all(not active.get(key).finished for key in trio_ids)
                            finally:await asyncio.gather(*(view.mouse.up() for view in trio))
                            await wait_room(board,lambda v:all(v.get(key) and v.get(key).finished for key in trio_ids))
                            await asyncio.gather(*(choose(view,"eraser") for view in trio))
                            for view in trio:await view.locator('[data-eraser-mode="stroke"]:visible').first.click()
                            peer_ys=(ys[1],ys[2],ys[0])
                            centers=await asyncio.gather(*(screen(view,195,y) for view,y in zip(trio,peer_ys)))
                            await asyncio.gather(*(view.mouse.move(*center) for view,center in zip(trio,centers)))
                            try:
                                await asyncio.gather(*(view.mouse.down() for view in trio))
                                await wait_room(board,lambda v:all(v.get(key) is None for key in trio_ids))
                                await asyncio.gather(*(pixel(view,[check(222,y,False) for y in ys]) for view in trio))
                            finally:await asyncio.gather(*(view.mouse.up() for view in trio))
                            for view, y in zip(trio,peer_ys):
                                await ready(view);await view.locator('button[aria-label="Отменить"]:visible').first.click()
                                await asyncio.gather(*(pixel(peer,[check(222,line,line==y) for line in ys]) for peer in trio))
                                await ready(view);await view.locator('button[aria-label="Повторить"]:visible').first.click()
                                await asyncio.gather(*(pixel(peer,[check(222,line,False) for line in ys]) for peer in trio))
                            await asyncio.gather(*(view.reload() for view in trio))
                            await asyncio.gather(*(ready(view) for view in trio))
                            await asyncio.gather(*(pixel(view,[check(222,y,False) for y in ys]+[check(440,470),check(400,510)]) for view in trio))
                            print("Three ordinary editors: held parallel ink and erases, personal history and reload agree PASS",flush=True)
                        finally:await third_ctx.close()
                        await asyncio.gather(*(view.wait_for_function(
                            '''()=>document.querySelector('.presence-menu .presence-count')?.textContent==='2' ''',
                            timeout=20000) for view in (a,b)))
                        # Exercise the normal editor, including insertion while ink survives.
                        await b.keyboard.press("t")
                        await b.mouse.click(*(await screen(b,720,200)))
                        text=b.get_by_label("Текст объекта",exact=True)
                        await text.wait_for(timeout=10000)
                        await ready(b)
                        await text.fill("Урок 42")
                        await text.press("Control+Enter")
                        await a.get_by_text("Урок 42",exact=True).first.wait_for(timeout=10000)
                        await ready(b)
                        room=await wait_room(board,lambda v:len(v.object_poses)==1)
                        note=next(iter(room.object_poses.values()))
                        assert note.author==str(STUDENT) and json.loads(note.body)["text"]=="Урок 42"
                        async def history_click(page,label):
                            await ready(page)
                            await page.locator(f'button[aria-label="{label}"]:visible').first.click()
                        await history_click(b,"Отменить")
                        await a.get_by_text("Урок 42",exact=True).first.wait_for(state="hidden",timeout=10000)
                        await history_click(b,"Повторить")
                        await a.get_by_text("Урок 42",exact=True).first.wait_for(timeout=10000)
                        # The peer packet can beat React's view projection.
                        # Coalesce disjoint changes without undoing the
                        # teacher's already committed formatting.
                        await asyncio.gather(ready(a),ready(b))
                        restored_note=(await recover(pool,board)).object_poses[note.object_id]
                        old_font=json.loads(restored_note.body).get("fontSize",20)
                        key=(note.object_id,restored_note.generation+1)
                        text_format_echoes[key]=asyncio.Event()
                        for view in (a,b):
                            await choose(view,"select")
                            await view.locator(f'.board-object.object-text[data-object="{note.object_id}"]').click(timeout=8000)
                        await b.get_by_role("button",name="Редактировать текст",exact=True).click(timeout=8000)
                        edited_note_text="Урок 42, ответ ученика"
                        await text.fill(edited_note_text)
                        await b.evaluate("""()=>{
                            const raf=window.requestAnimationFrame,cancel=window.cancelAnimationFrame;
                            const scheduled=new Map();let ticket=0;
                            window.requestAnimationFrame=cb=>{scheduled.set(--ticket,cb);return ticket;};
                            window.cancelAnimationFrame=id=>id<0?scheduled.delete(id):cancel.call(window,id);
                            window.releaseProjectionFixture=()=>{
                                window.requestAnimationFrame=raf;window.cancelAnimationFrame=cancel;
                                for(const cb of scheduled.values())raf.call(window,cb);
                                delete window.releaseProjectionFixture;
                            };
                        }""")
                        try:
                            await a.get_by_role("button",name="Увеличить размер",exact=True).click(timeout=8000)
                            await asyncio.wait_for(text_format_echoes[key].wait(),15)
                            await b.evaluate("()=>new Promise(resolve=>setTimeout(resolve,0))")
                            formatted=await wait_room(board,lambda v:v.object_poses[note.object_id].generation==key[1])
                            want=json.loads(formatted.object_poses[note.object_id].body)
                            assert want["fontSize"]==old_font+2 and want["text"]=="Урок 42"
                            await b.keyboard.press("Control+Enter")
                        finally:
                            text_format_echoes.clear()
                            await b.evaluate("()=>window.releaseProjectionFixture?.()")
                        updated=await wait_room(board,lambda v:v.object_poses[note.object_id].generation>key[1])
                        updated_note=updated.object_poses[note.object_id]
                        assert updated.sequence==formatted.sequence+1
                        assert updated_note.author==str(STUDENT)
                        assert json.loads(updated_note.body)=={**want,"text":edited_note_text}
                        await a.get_by_text(edited_note_text,exact=True).first.wait_for(timeout=10000)
                        await choose(b,"select")
                        await drag(b,(615,166),(655,206))
                        try:
                            await wait_room(board,lambda v:abs(v.object_poses[note.object_id].x-note.x-40)<.01)
                            await a.wait_for_function("""([id,x])=>Math.abs(parseFloat(document.querySelector('[data-object="'+id+'"]')?.style.left)-x)<.1""",
                                arg=[note.object_id,note.x+40],timeout=8000)
                        finally:await b.mouse.up()
                        await ready(b)
                        import io
                        from PIL import Image
                        png=io.BytesIO()
                        Image.new("RGB",(96,64),"#d33a2a").save(png,format="PNG")
                        await a.get_by_label("Добавить фото или PDF",exact=True).set_input_files(
                            {"name":"lesson.png","mimeType":"image/png","buffer":png.getvalue()})
                        async def loaded(page):
                            await page.wait_for_function("""()=>document.querySelector('img.media-image[alt="lesson.png"]')?.naturalWidth===96""",timeout=10000)
                        await loaded(b)
                        room=await wait_room(board,lambda v:len(v.object_poses)==2)
                        photo=next(p for p in room.object_poses.values() if p.kind=="image")
                        assert photo.author==str(TEACHER)
                        asset=json.loads(photo.body)["assetId"]
                        path=f"/api/v1/boards/{board}/assets/{asset}"
                        assert (await client.get(path,headers=member)).content==png.getvalue()
                        assert (await client.get(path)).status_code in (401,403)
                        assert (await client.post(path+"denied",headers={"content-type":"image/png"},content=png.getvalue())).status_code in (401,403)
                        await history_click(a,"Отменить")
                        await b.locator("img.media-image").wait_for(state="detached",timeout=10000)
                        await history_click(a,"Повторить")
                        await loaded(b)
                        await ready(a)
                        # Redo reinstalls the image as a new generation; measure
                        # the no-write interval against the post-redo pose.
                        before_crop=await recover(pool,board)
                        await a.mouse.click(*(await screen(a,photo.x+photo.width/2,photo.y+photo.height/2)))
                        # Hold the original fetch, not the already-painted preview.
                        # The first crop gesture must not disappear into a loading
                        # editor or acknowledge an operation that was never sent.
                        original_fetch_started=asyncio.Event()
                        release_original=asyncio.Event()
                        async def hold_crop_original(route):
                            if route.request.method=="GET":
                                original_fetch_started.set()
                                await release_original.wait()
                            await route.continue_()
                        original_url=api_origin+path
                        handle=a.locator(".inline-crop-handle.e")
                        await a.route(original_url,hold_crop_original)
                        try:
                            await a.get_by_role("button",name="Обрезать изображение",exact=True).click(timeout=5000)
                            await asyncio.wait_for(original_fetch_started.wait(),8)
                            await a.get_by_text("Загрузка оригинала…",exact=True).wait_for(timeout=5000)
                            assert await handle.count()==0
                            await a.mouse.click(*(await screen(a,245,600)))
                            assert await a.locator(".inline-image-crop").is_visible()
                            still_waiting=await recover(pool,board)
                            assert still_waiting.sequence==before_crop.sequence
                            assert still_waiting.object_poses[photo.object_id]==before_crop.object_poses[photo.object_id]
                        finally:
                            release_original.set()
                        # The request still belongs to the page route until it
                        # has continued and the decoded original is visible.
                        await handle.wait_for(timeout=8000)
                        await a.unroute(original_url,hold_crop_original)
                        rect=await handle.bounding_box()
                        await a.mouse.move(rect["x"]+rect["width"]/2,rect["y"]+rect["height"]/2)
                        await a.mouse.down()
                        await a.mouse.move(rect["x"]-18,rect["y"]+rect["height"]/2,steps=6)
                        await a.mouse.up()
                        await a.mouse.click(*(await screen(a,245,600)))
                        cropped=(await wait_room(board,lambda v:v.object_poses[photo.object_id].width<photo.width)).object_poses[photo.object_id]
                        async def width_on(page,width):
                            await page.wait_for_function("""w=>Math.abs(parseFloat(document.querySelector('.object-image')?.style.width)-w)<.1""",
                                arg=width,timeout=8000)
                        await width_on(b,cropped.width)
                        await history_click(a,"Отменить")
                        await width_on(b,photo.width)
                        await history_click(a,"Повторить")
                        await width_on(b,cropped.width)
                        await choose(b,"select")
                        center=(cropped.x+cropped.width/2,cropped.y+cropped.height/2)
                        await drag(b,center,(center[0]+35,center[1]))
                        try:
                            await wait_room(board,lambda v:abs(v.object_poses[photo.object_id].x-cropped.x-35)<.1)
                            await a.wait_for_function("""x=>Math.abs(parseFloat(document.querySelector('.object-image')?.style.left)-x)<.1""",
                                arg=cropped.x+35,timeout=8000)
                        finally:await b.mouse.up()
                        await ready(b)
                        # Keyboard placement of a teacher-owned image must use
                        # object_translate, not a forbidden student body edit.
                        placed=(await recover(pool,board)).object_poses[photo.object_id]
                        await b.mouse.click(*(await screen(b,placed.x+placed.width/2,placed.y+placed.height/2)))
                        await b.keyboard.press("Shift+ArrowRight")
                        nudged=(await wait_room(board,lambda v:abs(v.object_poses[photo.object_id].x-placed.x-10)<.1)).object_poses[photo.object_id]
                        assert nudged.body==placed.body and nudged.author==placed.author
                        await a.wait_for_function("""x=>Math.abs(parseFloat(document.querySelector('.object-image')?.style.left)-x)<.1""",
                            arg=placed.x+10,timeout=8000)
                        await history_click(b,"Отменить")
                        await wait_room(board,lambda v:abs(v.object_poses[photo.object_id].x-placed.x)<.1)
                        await history_click(b,"Повторить")
                        await wait_room(board,lambda v:abs(v.object_poses[photo.object_id].x-placed.x-10)<.1)
                        await history_click(b,"Отменить")
                        await wait_room(board,lambda v:abs(v.object_poses[photo.object_id].x-placed.x)<.1)
                        await ready(b)
                        await a.keyboard.press("r")
                        await a.locator('button[title="Прямоугольник"]:visible').first.click(timeout=5000)
                        await a.mouse.click(*(await screen(a,950,525)))
                        await b.locator(".object-shape").wait_for(timeout=8000)
                        await ready(a)
                        await a.locator(".object-color-trigger:visible").first.click(timeout=5000)
                        await a.locator(".object-color-square").first.click(timeout=5000)
                        await wait_room(board,lambda v:any(p.kind=="shape" and json.loads(p.body)["color"]=="#202124" for p in v.object_poses.values()))
                        await ready(a)
                        # Mixed gesture through the real application route, not a component mount.
                        mixed_shape=next(p for p in (await recover(pool,board)).object_poses.values() if p.kind=="shape")
                        mx,my=mixed_shape.x+15,mixed_shape.y-45
                        await choose(a,"pen")
                        before_mixed=set((await recover(pool,board))._strokes)
                        await drag(a,(mx,my),(mx+72,my));await a.mouse.up()
                        drawn=await wait_room(board,lambda v:len(set(v._strokes)-before_mixed)==1 and
                            v.get(next(iter(set(v._strokes)-before_mixed))).finished)
                        mixed_key=next(iter(set(drawn._strokes)-before_mixed))
                        await ready(a)
                        async with pool.acquire() as conn:
                            assert await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",board,third_id)=="UPDATE 1"
                        observer_ctx=await chromium.new_context(viewport={"width":1280,"height":900},service_workers="block")
                        try:
                            await observer_ctx.add_init_script(
                                "if(!localStorage.getItem('lektrus.selfhost.session.v1'))"
                                "localStorage.setItem('lektrus.selfhost.session.v1',"+json.dumps(json.dumps(third_session))+");")
                            observer=await observer_ctx.new_page()
                            await observer.goto(origin+"/board/"+str(board));await ready(observer,editing=False)
                            await pixel(observer,[check(mx+45,my)])
                            await choose(a,"select")
                            await a.mouse.click(*(await screen(a,mixed_shape.x+mixed_shape.width/2,mixed_shape.y+mixed_shape.height/2)))
                            await a.keyboard.down("Shift")
                            try:await a.mouse.click(*(await screen(a,mx+45,my)))
                            finally:await a.keyboard.up("Shift")
                            grip=a.locator("[data-group-selection-drag]:visible").first
                            await grip.wait_for(timeout=10000)
                            rect=await grip.bounding_box()
                            x,y=rect["x"]+rect["width"]/2,rect["y"]+rect["height"]/2
                            await a.mouse.move(x,y);await a.mouse.down()
                            try:
                                await a.mouse.move(x+24,y+31,steps=12)
                                await asyncio.gather(*(pixel(peer,[check(mx+69,my+31),check(mx+45,my,False)]) for peer in (b,observer)))
                                await wait_room(board,lambda v:v.get(mixed_key).translation==(24,31) and
                                    v.object_poses[mixed_shape.object_id].x==mixed_shape.x+24 and
                                    v.object_poses[mixed_shape.object_id].y==mixed_shape.y+31)
                                for peer in (b,observer):
                                    await peer.wait_for_function("""({id,x,y})=>{
                                      const node=[...document.querySelectorAll('.world [data-object]')].find(el=>el.dataset.object===id);
                                      return !!node&&Math.abs(parseFloat(node.style.left)-x)<.1&&Math.abs(parseFloat(node.style.top)-y)<.1;
                                    }""",arg={"id":mixed_shape.object_id,"x":mixed_shape.x+24,"y":mixed_shape.y+31},timeout=10000)
                            finally:await a.mouse.up()
                            await ready(a)
                            stable=(await recover(pool,board)).sequence
                            assert await observer.locator('[data-interface-control="pen"]:visible,[data-group-selection-drag]:visible').count()==0
                            await drag(observer,(mx+69,my+31),(mx+110,my+50));await observer.mouse.up()
                            await observer.keyboard.press("Control+z")
                            assert (await recover(pool,board)).sequence==stable
                            await history_click(a,"Отменить")
                            await wait_room(board,lambda v:v.get(mixed_key).translation==(0,0) and
                                v.object_poses[mixed_shape.object_id].x==mixed_shape.x and
                                v.object_poses[mixed_shape.object_id].y==mixed_shape.y)
                            await history_click(a,"Повторить")
                            await wait_room(board,lambda v:v.get(mixed_key).translation==(24,31) and
                                v.object_poses[mixed_shape.object_id].x==mixed_shape.x+24)
                            await history_click(a,"Отменить")
                            await wait_room(board,lambda v:v.get(mixed_key).translation==(0,0))
                            await history_click(a,"Отменить")
                            await wait_room(board,lambda v:v.get(mixed_key) is None)
                            await ready(a)
                            print("Native mixed group: peer and viewer delivery before release, one Undo/Redo, viewer cannot write PASS",flush=True)
                        finally:await observer_ctx.close()
                        # Native resize stays private until pointer release.
                        shape=next(p for p in (await recover(pool,board)).object_poses.values() if p.kind=="shape")
                        await choose(a,"select")
                        await a.mouse.click(*(await screen(a,shape.x+shape.width/2,shape.y+shape.height/2)))
                        handle=a.locator('[data-transform-handle="w"]:visible')
                        await handle.wait_for(timeout=5000)
                        rect=await handle.bounding_box()
                        assert rect
                        hx,hy=rect["x"]+rect["width"]/2,rect["y"]+rect["height"]/2
                        await a.mouse.move(hx,hy)
                        await a.mouse.down()
                        try:
                            await a.mouse.move(hx-24,hy,steps=6)
                            await a.locator('[data-native-resize-preview="true"]').wait_for(timeout=5000)
                            assert (await recover(pool,board)).object_poses[shape.object_id]==shape
                        finally:await a.mouse.up()
                        resized=(await wait_room(board,lambda v:v.object_poses[shape.object_id].width>shape.width)).object_poses[shape.object_id]
                        await b.wait_for_function("""w=>Math.abs(parseFloat(document.querySelector('.object-shape')?.style.width)-w)<.1""",
                            arg=resized.width,timeout=8000)
                        await history_click(a,"Отменить")
                        await wait_room(board,lambda v:v.object_poses[shape.object_id].width==shape.width)
                        await history_click(a,"Повторить")
                        await wait_room(board,lambda v:v.object_poses[shape.object_id].width==resized.width)
                        await history_click(a,"Отменить")
                        await wait_room(board,lambda v:v.object_poses[shape.object_id].width==shape.width)
                        await ready(a)
                        # Native rotate uses the same generation-checked body edit.
                        rotationSource=(await recover(pool,board)).object_poses[shape.object_id]
                        await a.mouse.click(*(await screen(a,rotationSource.x+rotationSource.width/2,rotationSource.y+rotationSource.height/2)))
                        handle=a.locator('[data-transform-handle="rotate"]:visible')
                        await handle.wait_for(timeout=5000)
                        rect=await handle.bounding_box()
                        assert rect
                        hx,hy=rect["x"]+rect["width"]/2,rect["y"]+rect["height"]/2
                        cx,cy=await screen(a,rotationSource.x+rotationSource.width/2,rotationSource.y+rotationSource.height/2)
                        await a.mouse.move(hx,hy)
                        await a.keyboard.down("Shift")
                        await a.mouse.down()
                        try:
                            await a.mouse.move(cx-(hy-cy),cy+(hx-cx),steps=8)
                            await a.locator('[data-native-rotate-preview="true"]').wait_for(timeout=5000)
                            assert (await recover(pool,board)).object_poses[shape.object_id]==rotationSource
                        finally:
                            await a.mouse.up()
                            await a.keyboard.up("Shift")
                        turned=(await wait_room(board,lambda v:v.object_poses[shape.object_id].rotation%360==90)).object_poses[shape.object_id]
                        assert turned.x==rotationSource.x and turned.y==rotationSource.y
                        await b.wait_for_function("""()=>document.querySelector('.object-shape')?.style.transform.includes('90deg')""",timeout=8000)
                        await history_click(a,"Отменить")
                        await wait_room(board,lambda v:v.object_poses[shape.object_id].rotation==rotationSource.rotation)
                        await history_click(a,"Повторить")
                        await wait_room(board,lambda v:v.object_poses[shape.object_id].rotation==turned.rotation)
                        await history_click(a,"Отменить")
                        await wait_room(board,lambda v:v.object_poses[shape.object_id].rotation==rotationSource.rotation)
                        await ready(a)
                        # BoardApp cloneItems emits locked=false for new copies.
                        await a.keyboard.press("Control+c")
                        await a.keyboard.press("Control+v")
                        await b.wait_for_function("()=>document.querySelectorAll('.object-shape').length===2",timeout=8000)
                        await history_click(a,"Отменить")
                        await b.wait_for_function("()=>document.querySelectorAll('.object-shape').length===1",timeout=8000)
                        await ready(a)
                        # Alt-drag reuses one copy transaction, not a live move
                        # of the original followed by a second write.
                        await choose(a,"select")
                        alt_base=await recover(pool,board)
                        alt_pose=alt_base.object_poses[shape.object_id]
                        start_alt=await screen(a,alt_pose.x+alt_pose.width/2,alt_pose.y+alt_pose.height/2)
                        for cancel in (True,False):
                            await a.mouse.move(*start_alt)
                            await a.keyboard.down("Alt")
                            try:
                                await a.mouse.down()
                                await a.mouse.move(start_alt[0]-36,start_alt[1]-32,steps=8)
                                await a.locator("[data-native-copy-preview]").wait_for(timeout=7000)
                                assert (await recover(pool,board)).sequence==alt_base.sequence
                                assert await b.locator(".object-shape").count()==1
                                if cancel:
                                    await a.locator("section.board").dispatch_event("pointercancel",{
                                        "pointerId":1,"pointerType":"mouse","bubbles":True})
                                    await a.locator("[data-native-copy-preview]").wait_for(state="detached",timeout=7000)
                            finally:
                                await a.mouse.up()
                                await a.keyboard.up("Alt")
                            if cancel:assert (await recover(pool,board)).sequence==alt_base.sequence
                        copied=await wait_room(board,lambda v:len(v.object_poses)==len(alt_base.object_poses)+1)
                        created,=set(copied.object_poses)-set(alt_base.object_poses)
                        duplicate=copied.object_poses[created]
                        assert copied.sequence==alt_base.sequence+1 and copied.object_poses[shape.object_id]==alt_pose
                        assert duplicate.author==str(TEACHER) and duplicate.body==alt_pose.body
                        assert abs(duplicate.x-alt_pose.x+36)<.01 and abs(duplicate.y-alt_pose.y+32)<.01
                        await b.locator(f'.object-shape[data-object="{created}"]').wait_for(timeout=8000)
                        await ready(a)
                        await history_click(a,"Отменить")
                        await b.locator(f'.object-shape[data-object="{created}"]').wait_for(state="detached",timeout=8000)
                        await ready(a)
                        print("Native Alt-drag copy: private preview, Cancel and single placement, original unchanged, peer and Undo PASS",flush=True)
                        await a.keyboard.press("x")
                        await a.mouse.click(*(await screen(a,320,570)))
                        formula=a.get_by_role("dialog",name="Редактор формулы")
                        await formula.locator("#formula-source").fill("x^2+9")
                        await formula.get_by_role("button",name="Сохранить",exact=True).click()
                        await b.locator(".object-formula").wait_for(timeout=8000)
                        await wait_room(board,lambda v:any(p.kind=="formula" and p.author==str(TEACHER)
                            and json.loads(p.body)["text"]=="x^2+9" for p in v.object_poses.values()))
                        await ready(a)
                        await b.keyboard.press("s")
                        await b.mouse.click(*(await screen(b,900,230)))
                        await a.locator(".object-sticky").wait_for(timeout=8000)
                        await ready(b)
                        await ready(a)
                        # A student's handwritten annotation is attached to
                        # the paper, visible to a peer, erasable and undoable.
                        await b.keyboard.press("Escape")
                        await choose(b,"pen")
                        paper=await b.locator(".object-sticky").bounding_box()
                        sx,sy=paper["x"]+paper["width"]*.5,paper["y"]+paper["height"]*.6
                        span=min(48,paper["width"]*.32)
                        await b.mouse.move(sx-span,sy-7)
                        await b.mouse.down()
                        await b.mouse.move(sx+span,sy+7,steps=12)
                        await b.mouse.up()
                        await a.locator(".object-sticky [data-sticker-ink]").wait_for(timeout=9000)
                        await choose(b,"eraser")
                        await b.locator('[data-eraser-mode="partial"]:visible').first.click()
                        await b.mouse.move(sx,sy-15)
                        await b.mouse.down()
                        await b.mouse.move(sx,sy+15,steps=5)
                        await b.mouse.up()
                        await a.wait_for_function("document.querySelectorAll('.object-sticky [data-sticker-ink]').length===2",timeout=9000)
                        await history_click(b,"Отменить")
                        await a.wait_for_function("document.querySelectorAll('.object-sticky [data-sticker-ink]').length===1",timeout=9000)
                        await ready(b)
                        print("Sticker annotation, peer display, partial cut and undo PASS",flush=True)
                        # A native table is committed through object_set, not a legacy PUT.
                        await a.keyboard.press("b")
                        await a.mouse.click(*(await screen(a,680,600)))
                        table=a.get_by_role("dialog",name="Редактирование таблицы")
                        await table.locator(".table-editor-grid textarea").first.fill("Таблица vNext")
                        await table.get_by_role("button",name="Сохранить",exact=True).click()
                        await b.locator(".object-table").get_by_text("Таблица vNext",exact=True).wait_for(timeout=10000)
                        await history_click(a,"Отменить")
                        await b.locator(".object-table").wait_for(state="detached",timeout=10000)
                        await history_click(a,"Повторить")
                        await b.locator(".object-table").get_by_text("Таблица vNext",exact=True).wait_for(timeout=10000)
                        await ready(a)
                        await a.locator(".object-table").dblclick()
                        await table.locator(".table-editor-grid textarea").first.fill("Таблица vNext 42")
                        await table.get_by_role("button",name="Сохранить",exact=True).click()
                        await b.locator(".object-table").get_by_text("Таблица vNext 42",exact=True).wait_for(timeout=10000)
                        await ready(a)
                        await a.keyboard.press("f")
                        await a.mouse.click(*(await screen(a,450,650)))
                        await b.locator(".object-frame").wait_for(timeout=10000)
                        await ready(a)
                        # Complete the rename before testing journal-backed history.
                        await a.keyboard.press("Escape")
                        await history_click(a,"Отменить")
                        await b.locator(".object-frame").wait_for(state="detached",timeout=10000)
                        await history_click(a,"Повторить")
                        await b.locator(".object-frame").wait_for(timeout=10000)
                        await ready(a)
                        await ready(b)
                        # A student binds an arrow to the existing text.
                        # Move that target without writing the connector.
                        anchor=(await recover(pool,board)).object_poses[note.object_id]
                        await b.keyboard.press("c")
                        await drag(b,(anchor.x,anchor.y+anchor.height/2),(1040,120))
                        await b.mouse.up()
                        await a.locator(".object-connector").wait_for(timeout=10000)
                        await ready(b)
                        await history_click(b,"Отменить")
                        await a.locator(".object-connector").wait_for(state="detached",timeout=10000)
                        await history_click(b,"Повторить")
                        await a.locator(".object-connector").wait_for(timeout=10000)
                        await ready(b)
                        linked=next(p for p in (await recover(pool,board)).object_poses.values() if p.kind=="connector")
                        assert json.loads(linked.body)["connectorStartBinding"]["itemId"]==note.object_id
                        await choose(b,"select")
                        # A real DOM text selection left by a previous
                        # gesture must not start a browser drag in place of
                        # the board gesture. Only the target may be written.
                        selected_text=b.locator(f'.object-text[data-object="{note.object_id}"] .text-display')
                        await selected_text.evaluate("""el=>{
                            const selection=window.getSelection(), range=document.createRange();
                            range.selectNodeContents(el);selection.removeAllRanges();selection.addRange(range);
                        }""")
                        assert await b.evaluate("window.getSelection().toString()")
                        await drag(b,(anchor.x+15,anchor.y+15),(anchor.x+45,anchor.y+15))
                        try:
                            await wait_room(board,lambda v:abs(v.object_poses[note.object_id].x-anchor.x-30)<.1)
                            await a.wait_for_function("""([id,left])=>Math.abs(parseFloat(document.querySelector('[data-object="'+id+'"]')?.style.left)-left)<.2""",
                                arg=[linked.object_id,anchor.x+30-max(12,json.loads(linked.body)["weight"]*3)],timeout=8000)
                        finally:await b.mouse.up()
                        await ready(b)
                        assert (await recover(pool,board)).object_poses[linked.object_id]==linked
                        await ready(a)
                        await a.keyboard.press("u")
                        await a.locator("section.board.board-tool-cover").wait_for(timeout=8000)
                        # Choose a genuine canvas hit, not a floating control or
                        # another embedded widget occupying a hard-coded point.
                        cover_point=None
                        for world_point in ((1050,670),(1000,470),(920,720),(780,400),(260,350),(1100,350)):
                            candidate=await screen(a,*world_point)
                            hit=await a.evaluate("""([x,y])=>{const el=document.elementFromPoint(x,y);return !!el?.closest('section.board')&&!el.closest('[data-object],button,input,textarea,select,[role=button],[data-board-interactive],.selection-toolbar-screen')}""",candidate)
                            if hit:
                                cover_point=candidate
                                break
                        assert cover_point is not None, "no unobstructed canvas hit for cover creation"
                        await a.mouse.click(*cover_point)
                        room=await wait_room(board,lambda v:any(p.kind=="cover" for p in v.object_poses.values()))
                        cover_pose=next(p for p in room.object_poses.values() if p.kind=="cover")
                        assert json.loads(cover_pose.body)["coverOpen"] is False
                        await b.locator(".object-cover .cover-view.closed").wait_for(timeout=10000)
                        await ready(a)
                        await a.get_by_role("button",name="Сделать прозрачной",exact=True).click()
                        await b.locator(".object-cover .cover-view.open").wait_for(timeout=10000)
                        await history_click(a,"Отменить")
                        await b.locator(".object-cover .cover-view.closed").wait_for(timeout=10000)
                        await history_click(a,"Повторить")
                        await b.locator(".object-cover .cover-view.open").wait_for(timeout=10000)
                        await ready(a)
                        # The reveal control itself must remain visible and
                        # usable when the masking surface is transparent.
                        close_cover=a.get_by_role("button",name="Закрыть шторку",exact=True)
                        await close_cover.wait_for(timeout=8000)
                        assert await close_cover.evaluate("el=>getComputedStyle(el.parentElement).opacity==='1'")
                        await close_cover.click()
                        await b.locator(".object-cover .cover-view.closed").wait_for(timeout=10000)
                        await ready(a)
                        await a.get_by_role("button",name="Сделать прозрачной",exact=True).click()
                        await b.locator(".object-cover .cover-view.open").wait_for(timeout=10000)
                        await ready(a)
                        await a.keyboard.press("k")
                        await a.locator("section.board.board-tool-checklist").wait_for(timeout=8000)
                        checklist_point=None
                        for world_point in ((1050,670),(1000,470),(920,720),(780,400),(260,350),(1100,350),(200,700),(500,150)):
                            candidate=await screen(a,*world_point)
                            hit=await a.evaluate("""([x,y])=>{const el=document.elementFromPoint(x,y);return !!el?.closest('section.board')&&!el.closest('[data-object],button,input,textarea,select,[role=button],[data-board-interactive],.selection-toolbar-screen')}""",candidate)
                            if hit:
                                checklist_point=candidate
                                break
                        assert checklist_point is not None, "no canvas hit for checklist"
                        await a.mouse.click(*checklist_point)
                        checklist=a.get_by_role("dialog",name="Редактор чек-листа")
                        await checklist.get_by_text("Название",exact=True).locator("..").locator("input").fill("Tasks vNext")
                        await checklist.get_by_placeholder("Пункт 1").fill("Task one")
                        await checklist.get_by_role("button",name="Сохранить",exact=True).click()
                        await b.locator(".object-checklist").get_by_text("Tasks vNext",exact=True).wait_for(timeout=10000)
                        await ready(b)
                        await b.keyboard.press("Escape")
                        await b.get_by_role("button",name="Отметить выполненным: Task one").click()
                        await a.get_by_role("button",name="Снять отметку: Task one").wait_for(timeout=10000)
                        await history_click(b,"Отменить")
                        await a.get_by_role("button",name="Отметить выполненным: Task one").wait_for(timeout=10000)
                        await history_click(b,"Повторить")
                        await a.get_by_role("button",name="Снять отметку: Task one").wait_for(timeout=10000)
                        await ready(a)
                        await ready(b)
                        async def arm_study(key,kind):
                            await ready(a)
                            await a.keyboard.press("Escape")
                            await a.keyboard.press(key)
                            await a.locator("section.board.board-tool-"+kind).wait_for(timeout=8000)
                            # Actual canvas hit; avoid floating controls.
                            for wy in range(150,780,70):
                                for wx in range(220,1130,90):
                                    point=await screen(a,wx,wy)
                                    if await a.evaluate("""([x,y])=>{const el=document.elementFromPoint(x,y);return !!el?.closest('section.board')&&!el.closest('[data-object],button,input,textarea,select,[role=button],[data-board-interactive],.selection-toolbar-screen')}""",point):
                                        await a.mouse.click(*point)
                                        return
                            pytest.fail("no canvas hit for "+kind)
                        await arm_study("g","quiz")
                        quiz=a.get_by_role("dialog",name="Редактор мини-теста")
                        await quiz.get_by_placeholder("Введите вопрос…").fill("Quiz vNext")
                        await quiz.get_by_placeholder("Вариант A").fill("First answer")
                        await quiz.get_by_placeholder("Вариант B").fill("Second answer")
                        await quiz.get_by_role("button",name="Сохранить",exact=True).click()
                        await b.locator(".object-quiz").get_by_text("Quiz vNext",exact=True).wait_for(timeout=10000)
                        await ready(b)
                        await b.keyboard.press("Escape")
                        await b.locator(".object-quiz .quiz-option").nth(1).click()
                        await a.locator(".object-quiz .quiz-option.selected").get_by_text("Second answer").wait_for(timeout=10000)
                        await history_click(b,"Отменить")
                        await a.locator(".object-quiz .quiz-option.selected").wait_for(state="detached",timeout=10000)
                        await history_click(b,"Повторить")
                        await a.locator(".object-quiz .quiz-option.selected").get_by_text("Second answer").wait_for(timeout=10000)
                        await arm_study("j","flashcard")
                        card=a.get_by_role("dialog",name="Редактор карточки вопрос–ответ",exact=True)
                        await card.get_by_placeholder("Что нужно вспомнить?").fill("Front vNext")
                        await card.get_by_placeholder("Ответ или пояснение").fill("Back vNext")
                        await card.get_by_role("button",name="Сохранить",exact=True).click()
                        await b.locator(".object-flashcard").get_by_text("Front vNext",exact=True).wait_for(timeout=10000)
                        await ready(b)
                        await b.keyboard.press("Escape")
                        await b.locator(".object-flashcard .flashcard-flip-button").click()
                        await a.locator(".object-flashcard").get_by_text("Back vNext",exact=True).wait_for(timeout=10000)
                        await history_click(b,"Отменить")
                        await a.locator(".object-flashcard").get_by_text("Front vNext",exact=True).wait_for(timeout=10000)
                        await history_click(b,"Повторить")
                        await a.locator(".object-flashcard").get_by_text("Back vNext",exact=True).wait_for(timeout=10000)
                        await ready(a)
                        await ready(b)
                        await arm_study("y","graph")
                        graph=a.get_by_role("dialog",name="Редактор учебного объекта",exact=True)
                        await graph.get_by_role("button",name="Сохранить",exact=True).click()
                        await b.locator(".object-graph").wait_for(timeout=10000)
                        await ready(a)
                        await ready(b)
                        assert all(("object_set",True) in kinds for kinds in object_batches)
                        assert ("object_translate",True) in object_batches[1]
                        assert all(bound for kinds in object_batches for _,bound in kinds)
                        # Native application BoardApp is not the public
                        # demo, despite its legacy-writer isolation flag.
                        subject_trigger=a.get_by_role("button",name="Предметные инструменты",exact=True)
                        await subject_trigger.click()
                        subjects=a.get_by_role("dialog",name="Предметные инструменты",exact=True)
                        subject=subjects.get_by_label("Предмет доски для набора инструментов")
                        previous_subject=await subject.input_value()
                        await subject.select_option(label="Математика")
                        await subjects.get_by_role("button",name="Координатная плоскость",exact=True).wait_for(timeout=10000)
                        await subjects.get_by_role("button",name="Дроби",exact=True).click()
                        fractions=a.get_by_role("dialog",name="Редактор дробей",exact=True)
                        await fractions.get_by_role("button",name="Отмена",exact=True).click()
                        assert not await b.get_by_role("button",name="Предметные инструменты",exact=True).count()
                        await subject_trigger.click()
                        await subject.select_option(value=previous_subject)
                        await subjects.get_by_role("button",name="Закрыть предметные инструменты",exact=True).click()
                        # Native curriculum assistance uses the same durable
                        # write path and never exposes the unported generic agent.
                        prior=await recover(pool,board)
                        await a.get_by_role("button",name="AI-помощник по доске",exact=True).click()
                        ai=a.get_by_role("dialog",name="AI-помощник по доске",exact=True)
                        await ai.wait_for(timeout=10000)
                        assert not await ai.get_by_role("button",name="Работа с доской",exact=True).count()
                        assert not await b.get_by_role("button",name="AI-помощник по доске",exact=True).count()
                        await ai.get_by_label("Предмет",exact=True).select_option(label="Математика")
                        await ai.get_by_label("Тема",exact=True).fill("Обыкновенные дроби")
                        await ai.get_by_label("Количество",exact=True).select_option(label="15")
                        await ai.get_by_role("button",name="Сгенерировать",exact=True).click()
                        preview=ai.locator(".board-ai-preview li")
                        await preview.first.wait_for(timeout=10000)
                        exercises=await preview.all_text_contents()
                        assert len(exercises)==15 and len(set(exercises))==15
                        await ai.get_by_role("button",name="Добавить на доску",exact=True).click()
                        await ai.wait_for(state="hidden",timeout=10000)
                        inserted=await wait_room(board,lambda v:len(v.object_poses)==len(prior.object_poses)+1)
                        assert inserted.sequence==prior.sequence+1
                        new_id,=set(inserted.object_poses)-set(prior.object_poses)
                        exercise_checklist_pose=inserted.object_poses[new_id]
                        assert exercise_checklist_pose.author==str(TEACHER)
                        assert json.loads(exercise_checklist_pose.body)["checklistItems"]==exercises
                        await b.locator(f'[data-object="{new_id}"].object-checklist').wait_for(timeout=10000)
                        await a.get_by_role("button",name="AI-помощник по доске",exact=True).click()
                        await ai.get_by_role("button",name="Поиск и сводка",exact=True).click()
                        await ai.get_by_role("button",name="Сводка доски",exact=True).click()
                        log=ai.get_by_role("log")
                        await log.get_by_text("Видимых объектов:",exact=False).wait_for(timeout=10000)
                        await ai.get_by_label("Команда для помощника",exact=True).fill("Удали все элементы")
                        await ai.get_by_label("Команда для помощника",exact=True).press("Enter")
                        await log.get_by_text("здесь доступны только поиск и сводка",exact=False).wait_for(timeout=10000)
                        assert (await recover(pool,board)).sequence==inserted.sequence
                        assert (await recover(pool,board)).object_poses==inserted.object_poses
                        await ai.get_by_role("button",name="Закрыть",exact=True).click()
                        final=(await recover(pool,board)).snapshot()
                        final_poses=(await recover(pool,board)).object_poses
                        assert await compact(pool,board)
                        await asyncio.gather(*(page.reload() for page in pages))
                        await asyncio.gather(*(ready(page) for page in pages))
                        for page in pages:
                            await pixel(page,[check(430,220,False),check(430,260,False),check(430,340,False),check(430,380),check(510,380)])
                            await loaded(page)
                            await width_on(page,cropped.width)
                            await page.locator(".object-formula").wait_for(timeout=8000)
                            await page.locator(".object-sticky").wait_for(timeout=8000)
                            await page.locator(".object-table").get_by_text("Таблица vNext 42",exact=True).wait_for(timeout=10000)
                            await page.locator(".object-frame").wait_for(timeout=10000)
                            await page.locator(".object-connector").wait_for(timeout=10000)
                            await page.locator(".object-cover .cover-view.open").wait_for(timeout=10000)
                            await page.get_by_role("button",name="Снять отметку: Task one").wait_for(timeout=10000)
                            await page.locator(".object-quiz .quiz-option.selected").get_by_text("Second answer").wait_for(timeout=10000)
                            await page.locator(".object-flashcard").get_by_text("Back vNext",exact=True).wait_for(timeout=10000)
                            await page.locator(".object-graph").wait_for(timeout=10000)
                            await page.locator(".object-shape").wait_for(timeout=8000)
                            await page.get_by_text(edited_note_text,exact=True).first.wait_for(timeout=10000)
                        assert (await recover(pool,board)).snapshot()==final
                        assert (await recover(pool,board)).object_poses==final_poses
                        assert not writes,writes
                        native_path=f"/api/v1/boards/{board}/ink-vnext/events"
                        board_sockets=[[url.split("?",1)[0] for url in row if "/boards/" in url] for row in sockets]
                        # Both editors reload with the trio and after compaction.
                        # The student additionally reconnects twice to prove
                        # the one terminal rejection, then explicitly reloads.
                        # Still reject even one additional socket or Legacy lane.
                        assert tuple(map(len,board_sockets))==(3,6),tuple(map(len,board_sockets))
                        assert all(url.endswith(native_path) for row in board_sockets for url in row)
                        await audit_index(pool,board)
                        print("Native objects: student text edit and live move, teacher shape and image crop, student image move, ACL, history, compact + reload PASS",flush=True)
                        print("Fresh board normal App: UI create, UI student invite, two roles held draw/move/erase, personal undo/redo, reload and one writer protocol PASS",flush=True)
                        # Pause the creation policy after actual native writes.
                        # The existing gateway and the two live sessions stay
                        # mounted. The subsequent PDF/attachment writes and
                        # reload must still use the same native authority.
                        monkeypatch.setattr(app.state,"ink_vnext_creation_paused",True)
                        paused=await client.post("/api/v1/boards",headers=owner,json={"title":"Created during native pause"})
                        assert paused.status_code==201,paused.text
                        paused_id=UUID(paused.json()["id"])
                        async with pool.acquire() as conn:
                            assert not await conn.fetchval("SELECT ink_vnext_native OR ink_vnext_legacy_frozen FROM boards WHERE id=$1",paused_id)
                            assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_streams WHERE board_id=$1)",paused_id)
                        paused_entry=await client.get(f"/api/v1/boards/{paused_id}/document?entry_protocol=true",headers=owner)
                        assert paused_entry.status_code==200 and paused_entry.json()["writer_admission"]=={"state":"legacy","epoch":0,"version":0}
                        assert (await client.get(f"/api/v1/boards/{board}/document?entry_protocol=true",headers=owner)).status_code==409
                        assert (await recover(pool,board)).object_poses==final_poses
                        print("Native creation paused: new legacy board, existing native records and writer fence retained PASS",flush=True)
                        from pypdf import PdfWriter
                        pdf=io.BytesIO()
                        writer=PdfWriter()
                        writer.add_blank_page(width=200,height=300)
                        writer.add_blank_page(width=300,height=200)
                        writer.add_blank_page(width=200,height=300)
                        writer.add_blank_page(width=300,height=200)
                        writer.write(pdf)
                        await ready(a)
                        await a.get_by_label("Добавить фото или PDF",exact=True).set_input_files(
                            {"name":"lesson.pdf","mimeType":"application/pdf","buffer":pdf.getvalue()})
                        async def pdf_visible(page,number):
                            await page.locator(f'canvas[aria-label="lesson.pdf, страница {number}"]:visible').wait_for(timeout=15000)
                        await asyncio.gather(*(pdf_visible(page,1) for page in pages))
                        await ready(a)
                        await a.get_by_role("button",name="Следующая страница PDF",exact=True).click(timeout=15000)
                        await asyncio.gather(*(pdf_visible(page,2) for page in pages))
                        room=await wait_room(board,lambda v:any(p.kind=="pdf" and json.loads(p.body).get("pdfPage")==2 for p in v.object_poses.values()))
                        pdf_pose=next(p for p in room.object_poses.values() if p.kind=="pdf")
                        await ready(a)
                        await a.locator('summary[aria-label="Ещё действия"]:visible').first.click(timeout=5000)
                        await a.get_by_role("button",name="Разложить до 3 страниц",exact=True).click(timeout=5000)
                        async def pdf_count(page,count):
                            await page.wait_for_function("n=>document.querySelectorAll('.object-pdf').length===n",arg=count,timeout=8000)
                        await pdf_count(b,3)
                        await history_click(a,"Отменить")
                        await pdf_count(b,1)
                        await history_click(a,"Повторить")
                        await pdf_count(b,3)
                        await ready(a)
                        books=[json.loads(p.body) for p in (await recover(pool,board)).object_poses.values() if p.kind=="pdf"]
                        assert sorted(item["pdfPage"] for item in books)==[2,3,4]
                        assert len({item["assetId"] for item in books})==1
                        pdf_path=f"/api/v1/boards/{board}/assets/"+json.loads(pdf_pose.body)["assetId"]
                        assert (await client.get(pdf_path,headers=member)).content==pdf.getvalue()
                        assert (await client.get(pdf_path)).status_code in (401,403)
                        assert await compact(pool,board)
                        await asyncio.gather(*(page.reload() for page in pages))
                        await asyncio.gather(*(ready(page) for page in pages))
                        await asyncio.gather(*(pdf_visible(page,2) for page in pages))
                        await asyncio.gather(*(pdf_count(page,3) for page in pages))
                        assert (await recover(pool,board)).object_poses[pdf_pose.object_id]==pdf_pose
                        assert not writes,writes
                        assert all(not any("/boards/" in url and "/ink-vnext/events" not in url for url in row) for row in sockets),sockets
                        await audit_index(pool,board)
                        print("Native objects D2: student sticky, teacher formula, copy/paste, PDF group undo/redo, asset ACL, compact + reload PASS",flush=True)
                        await a.evaluate("""()=>{
                          window.__nativeApprovalNotices=0;
                          new MutationObserver(list=>{
                            for(const row of list)for(const node of row.addedNodes)
                              if(node instanceof HTMLElement&&node.matches(".board-system-notice")&&node.textContent.includes("Новое вложение от"))window.__nativeApprovalNotices++;
                          }).observe(document.body,{subtree:true,childList:true});
                        }""")
                        await ready(b)
                        await b.get_by_label("Добавить фото или PDF",exact=True).set_input_files(
                            {"name":"student.png","mimeType":"image/png","buffer":png.getvalue()})
                        await b.locator(".student-media-pending").wait_for(timeout=15000)
                        await a.locator(".teacher-media-request").get_by_text("student.png",exact=False).first.wait_for(timeout=15000)
                        await a.locator('.teacher-media-request-preview img[alt="student.png"]').wait_for(timeout=10000)
                        # A repeated ledger response must not re-announce a
                        # request, regardless of the natural toast timeout.
                        async with a.expect_response(lambda response:response.ok and response.url.endswith("/attachment-requests"),timeout=10000):
                            pass
                        await a.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
                        assert await a.evaluate("window.__nativeApprovalNotices")==1
                        assert await a.locator(".teacher-media-request").count()==1
                        assert not await a.locator('img.media-image[alt="student.png"]').count()
                        assert not await b.locator('img.media-image[alt="student.png"]').count()
                        await ready(a)
                        await a.get_by_role("button",name="Одобрить",exact=True).click(timeout=10000)
                        async def approved_visible(page):
                            await page.wait_for_function("""()=>document.querySelector('img.media-image[alt="student.png"]')?.naturalWidth===96""",timeout=15000)
                        await asyncio.gather(*(approved_visible(page) for page in pages))
                        await b.locator(".student-media-pending").wait_for(state="detached",timeout=15000)
                        await history_click(a,"Отменить")
                        await b.locator('img.media-image[alt="student.png"]').wait_for(state="detached",timeout=10000)
                        await history_click(a,"Повторить")
                        await asyncio.gather(*(approved_visible(page) for page in pages))
                        await ready(b)
                        await b.get_by_label("Добавить фото или PDF",exact=True).set_input_files(
                            {"name":"student-rejected.pdf","mimeType":"application/pdf","buffer":pdf.getvalue()})
                        await b.locator(".student-media-pending").wait_for(timeout=15000)
                        await a.locator(".teacher-media-request").get_by_text("student-rejected.pdf",exact=False).first.wait_for(timeout=15000)
                        await a.get_by_role("button",name="Отклонить",exact=True).click(timeout=10000)
                        await b.locator(".student-media-pending").wait_for(state="detached",timeout=15000)
                        ledger=(await client.get(f"/api/v1/boards/{board}/attachment-requests",headers=member)).json()
                        assert not ledger["requests"]
                        assert {e["attachment_name"]:e["approved"] for e in ledger["results"]}=={"student.png":True,"student-rejected.pdf":False}
                        assert not await b.locator('canvas[aria-label^="student-rejected.pdf"]').count()
                        final_poses=(await recover(pool,board)).object_poses
                        assert await compact(pool,board)
                        await asyncio.gather(*(page.reload() for page in pages))
                        await asyncio.gather(*(ready(page) for page in pages))
                        await asyncio.gather(*(approved_visible(page) for page in pages))
                        assert (await recover(pool,board)).object_poses==final_poses
                        assert not writes,writes
                        assert all(not any("/boards/" in url and "/ink-vnext/events" not in url for url in row) for row in sockets),sockets
                        await audit_index(pool,board)
                        from board_sync_journal import server_sync_journal, read_sync_events, read_vnext_export_state
                        writer=server_sync_journal(app)
                        writer.flush_vnext(board)
                        await writer.drain()
                        async with pool.acquire() as conn:
                            technical=await read_sync_events(conn,board)
                            vnext_state=await read_vnext_export_state(conn,board)
                        commits=[e for e in technical if e["event"]=="vnext_commit_batch"]
                        assert {str(TEACHER),str(STUDENT)} <= {e["actor_id"] for e in commits},technical
                        assert all(e["engine"]=="vnext" and e["epoch"]==1 and e["count"]>=0 for e in commits)
                        assert vnext_state["head"]==(await recover(pool,board)).sequence
                        assert any(e["operation_counts"].get("object_set",0) for e in commits)
                        print("Native technical journal: both authenticated authors, committed operation counts and current watermark PASS",flush=True)
                        print("Native student attachments: durable request, preview, atomic teacher approval, undo/redo, rejection, reload and one writer PASS",flush=True)
                        await check_paired_fresh_ordinary_editors(client,monkeypatch,chromium,origin,api_origin,
                            teacher,student,owner,ready,pair_network,pair_modes)
                        # An unconverted twin with the exact source and raster
                        # bytes provides an independent Legacy rendering oracle.
                        twin=f"/api/v1/boards/{paused_id}"
                        uploaded=await client.post(twin+"/assets/old-photo",headers={**owner,"Content-Type":"image/png"},content=imported_bytes)
                        assert uploaded.status_code==201,uploaded.text
                        saved=await client.put(twin+"/document",headers=owner,json={"expected_version":0,"document":original})
                        assert saved.status_code==200,saved.text

                        async def lesson_surface(page):
                            await page.get_by_text("Старый текст",exact=True).first.wait_for(timeout=30000)
                            await page.wait_for_function("""()=>document.querySelector('img.media-image[alt="old-photo.png"]')?.naturalWidth===96""",timeout=30000)
                            await pixel(page,[check(430,402)])
                            await page.evaluate("()=>document.fonts.ready.then(()=>true)")
                            # Compare viewport and pinned tools, and actual rendered
                            # pixels in a region containing all four legacy items.
                            tools=await page.locator(".toolbar-pinned [data-interface-control]:visible").evaluate_all(
                                "els=>els.map(e=>e.dataset.interfaceControl)")
                            assert "pen" in tools and "select" in tools,tools
                            x,y=await screen(page,140,150)
                            return (tools,x,y,await page.screenshot(clip=dict(x=x,y=y,width=760,height=280),animations="disabled"))
                        legacy=await contexts[0].new_page()
                        await legacy.goto(origin+"/board/"+str(paused_id))
                        reference=await lesson_surface(legacy)
                        assert not await legacy.locator("[data-board-authority=vnext]").count()
                        await legacy.close()
                        # Seed divergent, uncommitted legacy work for the two
                        # exact account scopes before opening the imported board.
                        # Neither the new document nor its attachment channel
                        # may adopt the old queue or overwrite these records.
                        retained=[]
                        for page,actor in zip(pages,(TEACHER,STUDENT)):
                            retained.append(await page.evaluate("""async ({board,actor})=>{
                                const {accountBoardStorageKey,writeScopedBoardCache}=await import("/src/boardDraftStorage.ts");
                                const {boardStorageKey}=await import("/src/boardStore.ts");
                                const key=accountBoardStorageKey(boardStorageKey(board),actor);
                                const raw=JSON.stringify({version:1,title:"unsent-"+actor,items:[{id:"uncommitted-"+actor,kind:"text"}],__lektrusDraft:{base:null,version:1}});
                                const archive="archive-"+actor;
                                if(!await writeScopedBoardCache(key,raw)||!await writeScopedBoardCache(key+".recovery-backup",archive))throw Error("seed failed");
                                const pending="lektrus.attachment.pending."+board+"."+actor,decisions="lektrus.attachment.decisions."+board+"."+actor;
                                const oldPending=JSON.stringify([{requestId:"old-request",studentId:actor,assetId:"uncommitted-image",name:"unsent.png",sentAt:Date.now()}]);
                                const oldDecisions=JSON.stringify([["old-request",{requestId:"old-request",studentId:actor,approved:false}]]);
                                localStorage.setItem(key,"divergent-local-"+actor);
                                localStorage.setItem(key+".pending-sync","1");localStorage.setItem(key+".pending-base","old-base-"+actor);
                                localStorage.setItem(pending,oldPending);localStorage.setItem(decisions,oldDecisions);
                                return {key,raw,archive,pending,decisions,oldPending,oldDecisions,actor};
                            }""",{"board":str(imported),"actor":str(actor)}))
                        # Switch both real browser sessions to the imported
                        # document while the fresh board remains native.
                        await asyncio.gather(*(page.goto(origin+"/board/"+str(imported)) for page in pages))
                        await asyncio.gather(*(ready(page) for page in pages))
                        for page in pages:
                            await page.get_by_text("Старый текст",exact=True).first.wait_for(timeout=10000)
                            await page.locator(".object-shape").wait_for(timeout=10000)
                            await pixel(page,[check(430,402)])
                            await page.wait_for_function("""()=>document.querySelector('img.media-image[alt="old-photo.png"]')?.naturalWidth===96""",timeout=15000)
                        current=await lesson_surface(a)
                        assert current[:3]==reference[:3],(current[:3],reference[:3])
                        from PIL import ImageChops
                        difference=ImageChops.difference(Image.open(io.BytesIO(current[3])).convert("RGB"),
                                                         Image.open(io.BytesIO(reference[3])).convert("RGB"))
                        # Chromium can round coverage at the four clipped
                        # corners of the image by a few channel levels.
                        limits=difference.getextrema()
                        assert all(high<=4 for _,high in limits),("Legacy and vNext pixels differ",limits,difference.getbbox())
                        assert all(sum(channel.histogram()[1:])<=64 for channel in difference.split()),difference.getbbox()
                        print("Legacy and vNext ordinary editor: matching camera, pinned tools and lesson pixels PASS",flush=True)
                        assert (await client.get(imported_asset,headers=member)).content==imported_bytes
                        assert (await client.get(imported_asset)).status_code in (401,403)
                        # Old attachment metadata is not displayed as an
                        # active new approval and the local export is scoped.
                        assert not await b.locator(".student-media-pending").count()
                        for page,old in zip(pages,retained):
                            await page.get_by_label("Дополнительные действия",exact=True).click()
                            await page.get_by_label("Старые черновики",exact=True).click()
                            await page.get_by_role("button",name="Проверить черновики",exact=True).click()
                            async with page.expect_download(timeout=15000) as downloaded:
                                await page.get_by_role("button",name="Выгрузить старые черновики JSON",exact=True).click(timeout=15000)
                            data=json.loads((await (await downloaded.value).path()).read_text())
                            assert data["format"]=="lektrus-legacy-migration-recovery-v2" and data["account"]==old["actor"] and data["board"]==str(imported)
                            assert data["records"]["indexedWorkingCopy"]=={"status":"present","raw":old["raw"]}
                            assert data["records"]["indexedRecoveryBackup"]=={"status":"present","raw":old["archive"]}
                            assert data["records"]["localWorkingCopy"]=={"status":"present","raw":"divergent-local-"+old["actor"]}
                            assert data["records"]["attachmentPending"]=={"status":"present","raw":old["oldPending"]}
                            assert data["records"]["localPendingBase"]=={"status":"present","raw":"old-base-"+old["actor"]}
                            await page.get_by_label("Старые черновики",exact=True).click()
                            await page.get_by_label("Дополнительные действия",exact=True).click()
                        stale=await client.put(old_url,headers=owner,json={"expected_version":1,
                            "document":{**original,"title":"Late disconnected legacy write"}})
                        assert stale.status_code==409,stale.text
                        assert (await client.get(old_url,headers=owner)).json()["document"]==original
                        before=(await recover(pool,imported)).object_poses["old-note"]
                        await choose(b,"select")
                        await drag(b,(470,210),(510,250))
                        try:
                            await wait_room(imported,lambda room:room.object_poses["old-note"].x!=before.x)
                        finally:await b.mouse.up()
                        await ready(b)
                        moved=(await recover(pool,imported)).object_poses["old-note"]
                        assert moved.generation>before.generation
                        old_image=(await recover(pool,imported)).object_poses["old-image"]
                        await choose(b,"select")
                        await drag(b,(220,215),(260,255))
                        try:
                            await wait_room(imported,lambda room:room.object_poses["old-image"].x!=old_image.x)
                        finally:await b.mouse.up()
                        await ready(b)
                        moved_image=(await recover(pool,imported)).object_poses["old-image"]
                        assert moved_image.generation>old_image.generation
                        await choose(a,"pen")
                        await drag(a,(350,500),(530,500))
                        try:
                            await pixel(b,[check(510,500)])
                            await wait_room(imported,lambda room:any(not stroke.finished for stroke in room._strokes.values()))
                        finally:await a.mouse.up()
                        await ready(a)
                        await a.keyboard.press("t")
                        await a.mouse.click(*(await screen(a,820,580)))
                        added_text=a.get_by_label("Текст объекта",exact=True)
                        await added_text.wait_for(timeout=10000)
                        await ready(a)
                        await added_text.fill("После переноса")
                        await added_text.press("Control+Enter")
                        await b.get_by_text("После переноса",exact=True).first.wait_for(timeout=15000)
                        await ready(a)
                        assert await compact(pool,imported)
                        await asyncio.gather(*(page.reload() for page in pages))
                        await asyncio.gather(*(ready(page) for page in pages))
                        await pixel(b,[check(510,500),check(430,402)])
                        assert (await recover(pool,imported)).object_poses["old-note"]==moved
                        assert (await recover(pool,imported)).object_poses["old-image"]==moved_image
                        for page in pages:
                            await page.wait_for_function("""()=>document.querySelector('img.media-image[alt="old-photo.png"]')?.naturalWidth===96""",timeout=15000)
                        assert (await client.get(imported_asset,headers=member)).content==imported_bytes
                        assert (await client.get(old_url,headers=owner)).json()["document"]==original
                        assert not writes,writes
                        assert all(not any("/boards/" in url and "/ink-vnext/events" not in url for url in row) for row in sockets),sockets
                        assert (await recover(pool,board)).object_poses==final_poses
                        for page,old in zip(pages,retained):
                            assert await page.evaluate("""async old=>{
                                const {readIndexedBoardCache}=await import("/src/boardDraftStorage.ts");
                                return await readIndexedBoardCache(old.key)===old.raw&&
                                    await readIndexedBoardCache(old.key+".recovery-backup")===old.archive&&
                                    localStorage.getItem(old.key)==="divergent-local-"+old.actor&&
                                    localStorage.getItem(old.key+".pending-sync")==="1"&&
                                    localStorage.getItem(old.key+".pending-base")==="old-base-"+old.actor&&
                                    localStorage.getItem(old.pending)===old.oldPending&&
                                    localStorage.getItem(old.decisions)===old.oldDecisions;
                            }""",old)
                        print("Migration retained legacy work: scoped v2 export, no old approval replay, stale save rejected and original cache unchanged after reload PASS",flush=True)
                        await audit_index(pool,imported)
                        print("Imported ordinary App: preserved source and verified image, teacher/student, held drawing and text/image translation, compact/reload, one writer PASS",flush=True)
                        # Actual nonowner administrator, no owner impersonation.
                        from ink_pilot_lifecycle import suspend_imported_pilot
                        from ink_legacy_rollback import read_legacy_rollback_candidate
                        from ink_legacy_rollback_stage import stage_legacy_rollback
                        from ink_legacy_writer_release import release_staged_legacy,HISTORY_POLICY,PENDING_POLICY,document_digest
                        from ink_journal import InkJournalError
                        from ink_object_motion_replay import project_pose_bodies
                        import admin_migration_rollback
                        imported_head=(await recover(pool,imported)).sequence
                        imported_poses=(await recover(pool,imported)).object_poses
                        # Independent motion-only oracle for the original
                        # items. New journal objects must also survive rollback.
                        from dataclasses import replace
                        from ink_object_pose_index import PoseInventory
                        original_ids={"old-note","old-image","old-shape"}
                        old_poses=PoseInventory({k:replace(imported_poses[k],body=None) for k in original_ids},scope_version=2)
                        expected_bodies=project_pose_bodies(original,old_poses)
                        entry_url=f"/api/v1/boards/{imported}/legacy-rollback/entry"
                        rollback_preflight=prefix+"rollback-preflight"
                        rollback_url=prefix+"rollback"
                        assert (await client.post(entry_url,headers=owner)).status_code==403
                        assert (await client.get(rollback_preflight,headers=owner)).status_code==403
                        busy=await client.get(rollback_preflight,headers=administrator)
                        assert busy.json()["reason"]=="migration_rollback_active_sessions",busy.text
                        await asyncio.gather(*(page.goto(origin+"/") for page in pages))
                        for _ in range(150):
                            if not gateway.registry.board_busy(imported):break
                            await asyncio.sleep(.1)
                        else:pytest.fail("imported sockets did not close")
                        preview=await client.get(rollback_preflight,headers=administrator)
                        assert preview.status_code==200 and preview.json()["status"]=="candidate",preview.text
                        evidence=preview.json()
                        assert evidence["head"]==imported_head and evidence["epoch"]==1 and evidence["offline_verified"] is False
                        rollback_payload={"expected_epoch":evidence["epoch"],"expected_head":evidence["head"],
                            "expected_version":evidence["version"],"expected_document_digest":evidence["document_digest"],
                            "expected_participant_digest":evidence["participant_digest"],
                            "history_policy":HISTORY_POLICY,"pending_policy":PENDING_POLICY}
                        assert (await client.post(rollback_url,headers=owner,json=rollback_payload)).status_code==403
                        stale=await client.post(rollback_url,headers=administrator,json={**rollback_payload,"expected_head":imported_head+1})
                        assert stale.json()["reason"]=="migration_rollback_changed",stale.text
                        async def injected_release(*args,**kwargs):
                            raise ValueError("injected_reverse_failure")
                        with monkeypatch.context() as injected:
                            injected.setattr(admin_migration_rollback,"_release_locked_legacy",injected_release)
                            failure=await client.post(rollback_url,headers=administrator,json=rollback_payload)
                            assert failure.json()["reason"]=="injected_reverse_failure",failure.text
                        async with pool.acquire() as conn:
                            assert await read_admission_on_connection(conn,imported)=={"state":"pilot","epoch":1,"version":1}
                            assert not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_rollback_stages WHERE board_id=$1)",imported)
                        assert (await client.get(old_url,headers=owner)).json()["document"]==original
                        released_import=await client.post(rollback_url,headers=administrator,json=rollback_payload)
                        assert released_import.status_code==200 and released_import.json()["status"]=="restored",released_import.text
                        assert released_import.json()["epoch"]==4
                        async with pool.acquire() as conn:
                            assert await conn.fetchval("SELECT staged_by FROM ink_vnext_rollback_stages WHERE board_id=$1",imported)==OUTSIDER
                            assert await conn.fetchval("SELECT updated_by FROM board_documents WHERE board_id=$1",imported)==OUTSIDER
                        assert released_import.json()["reason"]=="migration_rollback"
                        assert await gateway.board_kind(imported)=="imported"
                        assert (await client.get(f"/api/v1/boards/{imported}/ink-vnext/entry",headers=owner)).status_code==409
                        async with pool.acquire() as conn:
                            assert await conn.fetchval("SELECT EXISTS(SELECT 1 FROM board_migration_admissions WHERE board_id=$1)",imported)
                        assert not gateway.boards
                        denied=await client.get(old_url,headers=owner,params={"entry_protocol":True})
                        assert denied.status_code==409 and denied.json()["detail"]["code"]=="ink_native_rollback_entry_required"
                        assert (await client.post(entry_url)).status_code==401
                        assert (await client.post(entry_url,headers=administrator)).status_code==403
                        async with pool.acquire() as conn:
                            assert await conn.fetchval("""SELECT p.source_document=i.source_document
                                FROM board_migration_preparations p JOIN ink_vnext_rollback_stages i USING(board_id)
                                WHERE p.board_id=$1""",imported)
                            assert await conn.fetchval("SELECT payload FROM board_migration_preparation_assets WHERE board_id=$1 AND asset_id='old-photo'",imported)==imported_bytes
                        baseline=(await client.get(old_url,headers=owner)).json()
                        assert document_digest(baseline["document"])==evidence["document_digest"]
                        reverse_items={item["id"]:item for item in baseline["document"]["items"]}
                        assert all(reverse_items[key]==item for key,item in expected_bodies.items())
                        assert reverse_items["old-note"]!=next(item for item in original["items"] if item["id"]=="old-note")
                        assert reverse_items["old-image"]!=next(item for item in original["items"] if item["id"]=="old-image")
                        assert len(reverse_items)==len(original["items"])+2
                        assert sum(o.get("text")=="После переноса" for o in reverse_items.values())==1
                        assert (await client.put(old_url,headers=owner,json={"expected_version":baseline["version"],
                            "document":baseline["document"]})).status_code==409
                        async def imported_rollback_ready(page):
                            await page.locator('[data-board-authority="legacy-rollback"] section.board').wait_for(timeout=90000)
                            assert not await page.locator('[data-board-authority="vnext"]').count()
                            await page.get_by_text("Старый текст",exact=True).first.wait_for(timeout=15000)
                            await page.get_by_text("После переноса",exact=True).first.wait_for(timeout=15000)
                            await page.wait_for_function("""()=>document.querySelector('img.media-image[alt="old-photo.png"]')?.naturalWidth===96""",timeout=15000)
                            await pixel(page,[check(525,500),check(430,402)])
                        await asyncio.gather(*(page.goto(origin+"/board/"+str(imported)) for page in pages))
                        await asyncio.gather(*(imported_rollback_ready(page) for page in pages))
                        # New writes must use the scoped legacy capability,
                        # never resume vNext or overwrite the old source.
                        for actor,peer,y,author in ((a,b,600,TEACHER),(b,a,650,STUDENT)):
                            await actor.locator('[data-interface-control="pen"]:visible').first.click()
                            await drag(actor,(350,y),(530,y));await actor.mouse.up()
                            prior_ids={item["id"] for item in baseline["document"]["items"]}
                            for _ in range(150):
                                row=(await client.get(old_url,headers=owner)).json()
                                latest={item["id"]:item for item in row["document"]["items"]}
                                added=set(latest)-prior_ids
                                if row["version"]>baseline["version"] and len(added)==1:
                                    stroke=latest[next(iter(added))]
                                    points=stroke.get("points",[])
                                    if (stroke.get("kind")=="pen" and stroke.get("createdBy")==str(author) and len(points)>=2
                                        and all(abs(stroke["x"]+point["x"]-x)<=2 and abs(stroke["y"]+point["y"]-y)<=2
                                            for point,x in ((points[0],350),(points[-1],530)))):
                                        break
                                await asyncio.sleep(.1)
                            else:
                                pytest.fail(f"imported rollback full stroke not persisted: {author}, {rollback_responses[-12:]}")
                            changed=[(item,latest.get(item["id"])) for item in baseline["document"]["items"]
                                     if latest.get(item["id"])!=item]
                            assert not changed,("untouched rollback objects changed",changed)
                            baseline=row
                            await pixel(peer,[check(525,y)])
                        await asyncio.gather(*(page.reload() for page in pages))
                        await asyncio.gather(*(imported_rollback_ready(page) for page in pages))
                        for page in pages:
                            await pixel(page,[check(525,600),check(525,650)])
                        assert (await client.get(old_url,headers=owner)).json()["document"]==baseline["document"]
                        assert (await recover(pool,imported)).sequence==imported_head
                        await audit_index(pool,imported)
                        assert (await client.get(imported_asset,headers=member)).content==imported_bytes
                        for page,old in zip(pages,retained):
                            assert await page.evaluate("""async old=>{
                                const {readIndexedBoardCache}=await import("/src/boardDraftStorage.ts");
                                return await readIndexedBoardCache(old.key)===old.raw&&
                                    await readIndexedBoardCache(old.key+".recovery-backup")===old.archive&&
                                    localStorage.getItem(old.key)==="divergent-local-"+old.actor&&
                                    localStorage.getItem(old.pending)===old.oldPending&&
                                    localStorage.getItem(old.decisions)===old.oldDecisions;
                            }""",old)
                        print("Imported rollback: retained source/image, moved objects, original/new ink, two scoped writers, frozen head and old cache after reload PASS",flush=True)
                        # I4: actual fresh board with both authors, real PDF and
                        # approved student asset. Independently retain native coverage.
                        assert (await client.post(f"/api/v1/boards/{board}/legacy-rollback/entry",headers=owner)).status_code==409
                        committed=await recover(pool,board)
                        head=committed.sequence
                        assert all(stroke.finished for stroke in committed._strokes.values())
                        # Preserve a valid uncommitted offline batch in the old
                        # student scope while no native session is mounted there.
                        pending=[begin("retained-offline-native","retained-offline-begin",[[950,650],[980,650]]),
                                 finish("retained-offline-native","retained-offline-finish",2)]
                        old_scope={"account":str(STUDENT),"board":str(board),"writer":"application-ink-v1","epoch":1}
                        retained=await b.evaluate("""async ({scope,ops})=>{
                          const {openInkOutbox}=await import("/src/inkVNextOutbox.ts");
                          const outbox=await openInkOutbox(scope.account,scope.board,scope.writer,indexedDB,scope.epoch);
                          try{return await outbox.enqueue(ops)}finally{outbox.close()}
                        }""",{"scope":old_scope,"ops":pending})
                        suspended=await suspend_imported_pilot(pool,board,token,expected_epoch=1)
                        assert suspended=={"epoch":2,"head":head}
                        assert (await client.post(f"/api/v1/boards/{board}/legacy-rollback/entry",headers=owner)).status_code==409
                        candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=head,allow_pdf=True)
                        staged=await stage_legacy_rollback(pool,board,token,expected_epoch=2,expected_head=head,
                            expected_source_version=candidate["sourceVersion"],expected_document_digest=candidate["documentDigest"],allow_pdf=True)
                        assert (await client.post(f"/api/v1/boards/{board}/legacy-rollback/entry",headers=owner)).status_code==409
                        released=await release_staged_legacy(pool,board,token,expected_epoch=staged["epoch"],expected_head=head,
                            expected_version=staged["version"],expected_digest=staged["documentDigest"],
                            history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY,allow_pdf=True)
                        assert released["state"]=="grant_required"
                        document_url=f"/api/v1/boards/{board}/document"
                        initial=(await client.get(document_url,headers=owner)).json()
                        assert initial["document"]==candidate["document"]
                        assert (await client.put(document_url,headers=owner,json={"expected_version":initial["version"],
                            "document":initial["document"]})).status_code==409
                        with pytest.raises(InkJournalError,match="ink_protocol_write_disabled"):
                            await append_batch(pool,board,STUDENT,pending,authorize=authorize,pilot_epoch=1)
                        assert (await client.get(f"/api/v1/boards/{board}/ink-vnext/entry",headers=owner)).status_code!=200
                        assert (await client.post(f"/api/v1/boards/{board}/legacy-rollback/entry")).status_code==401
                        await asyncio.gather(*(page.goto(origin+"/board/"+str(board)) for page in pages))
                        async def rollback_ready(page):
                            await page.locator('[data-board-authority="legacy-rollback"] section.board').wait_for(timeout=90000)
                            assert not await page.locator('[data-board-authority="vnext"]').count()
                            await page.get_by_text(edited_note_text,exact=True).first.wait_for(timeout=15000)
                            await loaded(page)
                            await approved_visible(page)
                            await pdf_visible(page,2)
                        await asyncio.gather(*(rollback_ready(page) for page in pages))
                        assert not await b.get_by_role("button",name="Добавить участника",exact=True).count()
                        await b.get_by_label("Несохранённые операции нового движка",exact=True).click()
                        await b.get_by_role("button",name="Проверить очереди операций").click()
                        async with b.expect_download(timeout=15000) as downloaded:
                            await b.get_by_role("button",name="Выгрузить очередь эпохи 1").click()
                        report=json.loads((await (await downloaded.value).path()).read_text(encoding="utf-8"))
                        assert report["batches"]==[retained]
                        await b.get_by_label("Несохранённые операции нового движка",exact=True).click()
                        def document_items(row):
                            d=row["document"]
                            return {i["id"]:i for i in d["items"]+[entry["stroke"] for entry in d.get("ink",[])]}
                        def rollback_stroke_complete(stroke, y):
                            # A new document version can represent a live,
                            # unfinished pen segment. Require both endpoints
                            # of the commanded 180px gesture in board space.
                            points=stroke.get("points", [])
                            if stroke.get("kind")!="pen" or len(points)<2:
                                return False
                            return all(
                                abs(stroke["x"]+point["x"]-x)<=2 and
                                abs(stroke["y"]+point["y"]-y)<=2
                                for point,x in ((points[0],350),(points[-1],530))
                            )
                        originals=document_items(initial)
                        previous=initial
                        completed_strokes={}
                        # Force a real stale CAS, rather than relying on the
                        # race between the 700ms poll and the next writer.
                        # Delay student document reads until its first PUT
                        # has received the server response. Keep all assertions
                        # on persistence, authorship, peer rendering and reload.
                        poll_held=asyncio.Event()
                        release_poll=asyncio.Event()
                        student_conflicts=[]
                        async def hold_student_poll(route):
                            if route.request.method=="GET":
                                poll_held.set()
                                await asyncio.wait_for(release_poll.wait(),25)
                                await route.continue_()
                            elif route.request.method=="PUT" and not release_poll.is_set():
                                response=await route.fetch()
                                student_conflicts.append((response.status,(await response.json()).get("detail")))
                                await route.fulfill(response=response)
                                release_poll.set()
                            else:
                                await route.continue_()
                        await b.route(api_origin+document_url,hold_student_poll)
                        await asyncio.wait_for(poll_held.wait(),5)
                        for actor,peer,y,author in ((a,b,680,TEACHER),(b,a,735,STUDENT)):
                            await actor.locator('[data-interface-control="pen"]:visible').first.click()
                            await drag(actor,(350,y),(530,y));await actor.mouse.up()
                            before_items=document_items(previous)
                            for _ in range(150):
                                row=(await client.get(document_url,headers=owner)).json()
                                after_items=document_items(row)
                                new_ids=set(after_items)-set(before_items)
                                if row["version"]>previous["version"] and len(new_ids)==1:
                                    stroke=after_items[next(iter(new_ids))]
                                    if stroke.get("createdBy")==str(author) and rollback_stroke_complete(stroke,y):
                                        break
                                await asyncio.sleep(.1)
                            else:
                                state=await actor.evaluate("""()=>({authority:document.querySelector(\'[data-board-authority="legacy-rollback"]\')?.dataset.boardAuthority,notices:Array.from(document.querySelectorAll(\'[role="status"],[role="alert"]\'),e=>e.textContent?.slice(0,160)).slice(0,8),pen:!!document.querySelector(\'[data-interface-control="pen"][aria-pressed="true"]\')})""")
                                pytest.fail(f"fresh rollback legacy full stroke not persisted: actor={author}, version={row['version']}, previous={previous['version']}, new_items={[after_items[key] for key in new_ids]}, http={rollback_responses[-12:]}, state={state}")
                            if author==STUDENT:
                                await pixel(peer,[check(525,y)])
                                await pixel(b,[check(525,680)])
                                assert student_conflicts==[(409,f"Версия доски изменилась: {previous['version']}.")],student_conflicts
                            before_items,after_items=document_items(previous),document_items(row)
                            new_ids=set(after_items)-set(before_items)
                            assert len(new_ids)==1 and set(before_items)<=set(after_items)
                            stroke_id=next(iter(new_ids))
                            assert after_items[stroke_id]["createdBy"]==str(author)
                            assert rollback_stroke_complete(after_items[stroke_id],y)
                            assert all(after_items.get(key)==item for key,item in completed_strokes.items())
                            completed_strokes[stroke_id]=after_items[stroke_id]
                            assert all(after_items[key].get("createdBy")==item.get("createdBy") and
                                       after_items[key]["kind"]==item["kind"] and
                                       after_items[key].get("assetId")==item.get("assetId")
                                       for key,item in originals.items())
                            previous=row
                        await b.unroute(api_origin+document_url,hold_student_poll)
                        assert (await recover(pool,board)).sequence==head
                        await audit_index(pool,board)
                        await asyncio.gather(*(page.reload() for page in pages))
                        await asyncio.gather(*(rollback_ready(page) for page in pages))
                        for page in pages:await pixel(page,[check(525,680),check(525,735)])
                        assert (await client.get(document_url,headers=owner)).json()["document"]==previous["document"]
                        assert (await client.get(path,headers=member)).content==png.getvalue()
                        assert (await client.get(pdf_path,headers=member)).content==pdf.getvalue()
                        assert (await recover(pool,board)).sequence==head
                        assert await b.evaluate("""async scope=>{
                          const {openInkRecovery}=await import("/src/inkVNextOutbox.ts");
                          const reader=await openInkRecovery(scope.account,scope.board,scope.writer);
                          try{return (await reader.read(scope.epoch)).batches}finally{reader.close()}
                        }""",old_scope)==[retained]
                        assert all(not any("/boards/" in url and "/ink-vnext/events" not in url for url in row) for row in sockets),sockets
                        print("Native I4: normal rollback route, two legacy writers under scoped grants, retained old FIFO export, native head frozen, reload and original attachments PASS",flush=True)
                        await asyncio.gather(*(c.close() for c in contexts))
                    finally:await chromium.close()
        finally:
            app.state.ink_vnext_gateway=None
            await gateway.aclose()
            server.should_exit=True
            await asyncio.wait_for(serve_task,10)
            if vite is not None and vite.returncode is None:
                vite.terminate()
                try:await asyncio.wait_for(vite.wait(),5)
                except asyncio.TimeoutError:
                    vite.kill();await vite.wait()
