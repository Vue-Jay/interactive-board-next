"""Normal editor, two authenticated Chromium profiles, real sockets and PostgreSQL."""
import asyncio
from contextlib import AsyncExitStack
import json
import os
from pathlib import Path
import socket
from statistics import median
from time import perf_counter

import httpx
import pytest
import uvicorn

from app import app
from ink_journal import audit_index, recover
from test_api import client, sign_in

pytestmark=pytest.mark.skipif(os.environ.get("LEKTRUS_RUN_BROWSER_SYNC")!="1",
                             reason="isolated Chromium acceptance requires browser CI")
ROOT=Path(__file__).resolve().parent.parent


@pytest.mark.asyncio
async def test_area_marker_pixels(client,tmp_path,monkeypatch):
    from playwright.async_api import async_playwright
    from fastapi import FastAPI
    from fastapi.middleware.cors import CORSMiddleware
    from ink_application_gateway import create_application_gateway
    from ink_compare_browser import PROBE, SCREEN
    from uuid import UUID
    import time
    monkeypatch.setenv("LEKTRUS_ASSETS_DIR",str(tmp_path/"native-assets"))
    pool=app.state.pool
    teacher,owner=await sign_in(client,"teacher@example.test")
    student,_=await sign_in(client,"student@example.test")
    async with pool.acquire() as conn:
        for name in ("ink_journal.sql","ink_protocol_fence.sql"):
            await conn.execute((Path(__file__).with_name("experimental_sql")/name).read_text())
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1",0))
        web_port=reservation.getsockname()[1]
    bundle=os.environ.get("LEKTRUS_TEST_WEB_BUNDLE")
    origin="https://board.test" if bundle else f"http://127.0.0.1:{web_port}"
    monkeypatch.setenv("LEKTRUS_DEPLOYMENT_ORIGINS",origin)
    from PIL import Image
    import io
    gateway=create_application_gateway(pool,set(),[origin],legacy_busy=lambda _:False, new_boards=True)
    app.state.ink_vnext_gateway=gateway
    # The application CORS middleware captures its origins at import time.
    # The random Vite port was allocated afterwards. Use the same isolated
    # outer ASGI CORS boundary as the existing paired-browser stand, without
    # modifying production middleware or the gateway authorization.
    isolated=FastAPI()
    isolated.add_middleware(CORSMiddleware,allow_origins=[origin],allow_credentials=False,
        allow_methods=["GET","HEAD","POST","PUT","PATCH","DELETE"],
        allow_headers=["Authorization","Content-Type","X-File-Name","X-Material-Title",
                       "X-Material-Folder","X-Lektrus-Rollback-Grant"])
    endpoint=isolated
    tls={}
    browser_args=[]
    if bundle:
        # Keep the built same-origin application on loopback, including wss.
        from fastapi.staticfiles import StaticFiles
        from fastapi.responses import FileResponse
        web=Path(bundle)
        static=StaticFiles(directory=str(web))
        async def serve(scope,receive,send):
            if scope["type"]!="http" or scope["path"].startswith("/api/"):
                return await isolated(scope,receive,send)
            if scope["path"].startswith("/board/"):
                return await FileResponse(web/"index.html")(scope,receive,send)
            from starlette.exceptions import HTTPException
            from starlette.responses import Response
            try:return await static(scope,receive,send)
            except HTTPException as error:
                if error.status_code!=404:raise
                await Response(status_code=404)(scope,receive,send)
        endpoint=serve
        tls={"ssl_keyfile":os.environ["LEKTRUS_TEST_KEY"],"ssl_certfile":os.environ["LEKTRUS_TEST_CERT"]}
    isolated.mount("/",app)
    vite=None
    async with AsyncExitStack() as resources:
        listener=resources.enter_context(socket.socket())
        listener.bind(("127.0.0.1",0));listener.listen(128)
        api_origin=f"http://127.0.0.1:{listener.getsockname()[1]}"
        if bundle:
            browser_args=[f"--host-resolver-rules=MAP board.test 127.0.0.1:{listener.getsockname()[1]}","--no-proxy-server"]
        server=uvicorn.Server(uvicorn.Config(endpoint,log_level="error",lifespan="off",**tls))
        server.install_signal_handlers=lambda:None
        task=asyncio.create_task(server.serve(sockets=[listener]))
        try:
            with (tmp_path/"native-vite.log").open("wb") as log:
                if bundle:
                    while not server.started:
                        assert not task.done()
                        await asyncio.sleep(.05)
                else:
                    vite=await asyncio.create_subprocess_exec("node","node_modules/vite/bin/vite.js",
                        "--host","127.0.0.1","--port",str(web_port),"--strictPort",cwd=ROOT,
                        env={**os.environ,"VITE_LEKTRUS_BACKEND":"selfhost","VITE_LEKTRUS_API_ORIGIN":api_origin},
                        stdout=log,stderr=asyncio.subprocess.STDOUT)
                    async with httpx.AsyncClient(timeout=2) as http:
                        for _ in range(150):
                            assert not task.done() and vite.returncode is None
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
                    chromium=await pw.chromium.launch(args=[*browser_args,"--no-sandbox","--disable-dev-shm-usage",
                        "--disable-background-timer-throttling","--disable-renderer-backgrounding",
                        "--disable-backgrounding-occluded-windows"])
                    try:
                        contexts=[await chromium.new_context(ignore_https_errors=bool(bundle),viewport={"width":1280,"height":900},service_workers="block") for _ in range(2)]
                        pages=[await c.new_page() for c in contexts]
                        a,b=pages
                        sent,acks,attempts={},[],[]
                        releases,retired=set(),set()
                        def track_socket(ws):
                            if "/ink-vnext/events" not in ws.url:
                                return
                            def on_send(data):
                                frame=json.loads(data)
                                if frame.get("type")=="submit" and frame["operations"][0]["type"]=="discard_undo":
                                    releases.add(frame["request_id"])
                                if frame.get("type")=="submit" and frame["operations"][0]["type"]=="cut_sweep":
                                    attempts.append(frame["request_id"])
                                    sent[frame["request_id"]]=perf_counter()
                            def on_receive(data):
                                frame=json.loads(data)
                                if frame.get("type")=="ack" and frame["request_id"] in releases:
                                    retired.add(frame["request_id"])
                                if frame.get("type")=="ack" and frame["request_id"] in sent:
                                    acks.append(round((perf_counter()-sent.pop(frame["request_id"]))*1000,1))
                            ws.on("framereceived",on_receive)
                            ws.on("framesent",on_send)
                        await b.context.add_init_script("""window.WebSocket=class extends WebSocket {
                            constructor(...args){super(...args);if(this.url.includes('/ink-vnext/events'))window.inkSocket=this}
                        }""")
                        for page,auth in zip(pages,(teacher,student)):
                            session=dict(access_token=auth["access_token"],refresh_token=auth["refresh_token"],
                                expires_at=int(time.time())+int(auth.get("expires_in",900)),user=auth["user"])
                            await page.context.add_init_script(
                                "if(!localStorage.getItem('lektrus.selfhost.session.v1'))"
                                "localStorage.setItem('lektrus.selfhost.session.v1',"+json.dumps(json.dumps(session))+");")
                            page.on("websocket",track_socket)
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
                            await page.mouse.move(*(await screen(page,*end)),steps=110 if bundle else 12)
                        async def wait_room(board,predicate):
                            for _ in range(150):
                                room=await recover(pool,board)
                                if predicate(room):return room
                                await asyncio.sleep(.06)
                            pytest.fail("native lesson durable projection did not converge")
                        created=await client.post("/api/v1/boards",headers=owner,json={"title":"Marker edge"})
                        assert created.status_code==201
                        board=UUID(created.json()["id"])
                        invite=await client.post(f"/api/v1/boards/{board}/invitations",headers=owner,
                            json={"email":"student@example.test","role":"editor","participant_role":"student"})
                        assert invite.status_code==200
                        fixture=os.environ.get("LEKTRUS_AREA_RECOVERY")
                        if fixture:
                            from ink_area_fixture import setup_browser
                            rejection=[]
                            def observe(ws):
                                def receive(data):
                                    frame=json.loads(data)
                                    if frame.get("type")=="rejected":rejection.append(frame["reason"])
                                ws.on("framereceived",receive)
                            b.on("websocket",observe)
                            recovery=await setup_browser(pool,board,teacher,student,pages,origin,fixture)
                        await asyncio.gather(*(page.goto(origin+"/board/"+str(board)) for page in pages))
                        if fixture and os.environ.get("LEKTRUS_AREA_EXPECT_OLD"):
                            await ready(a)
                            await b.locator('[data-authority-state="blocked"]').wait_for(state="attached",timeout=60000)
                            assert rejection==["archive_capacity"]
                            print("Old confirmed archive_capacity; rejected packet remains queued",flush=True)
                            return
                        await asyncio.gather(ready(a),ready(b))
                        if os.environ.get("LEKTRUS_AREA_BENCH")=="1":
                            from ink_area_fixture import measure_gestures
                            await measure_gestures(gateway,pool,board,teacher,pages,ready,choose,screen,pixel,check,acks)
                            return
                        if fixture:
                            async def archive():
                                return await pool.fetchval("SELECT archived_points FROM ink_vnext_streams WHERE board_id=$1",board)
                            async def queued():
                                return await b.evaluate("""()=>new Promise((resolve,reject)=>{
                                  const req=indexedDB.open('lektrus-ink-vnext-outbox');
                                  req.onsuccess=()=>{
                                    const tx=req.result.transaction('queue');
                                    const n=tx.objectStore('queue').count();
                                    n.onsuccess=()=>{req.result.close();resolve(n.result)};
                                    n.onerror=()=>reject(n.error)
                                  };
                                })""")
                            print("After retry",await archive(),"points, queue",await queued(),"acks",acks,flush=True)
                            assert await archive()==536 and not await queued() and not rejection
                            # A parallel pen stroke must survive the restored sweep.
                            pending=recovery["memory"]["erase"]["pending"]
                            samples=[check(*p["end"]) for p in pending[150::150]]
                            await pixel(b,samples)
                            await choose(a,"pen")
                            await a.mouse.move(*(await screen(a,320,610)))
                            await a.mouse.down()
                            await a.mouse.move(*(await screen(a,485,610)),steps=12)
                            await pixel(b,[check(415,610)])
                            await b.locator(".topbar-more-trigger:visible").first.click()
                            async with b.expect_file_chooser(timeout=6000) as picker:
                                await b.get_by_text("Восстановить движения ластика",exact=True).click(timeout=6000)
                            b.once("dialog",lambda dialog:dialog.accept())
                            await (await picker.value).set_files({"name":"recovery.json","mimeType":"application/json",
                                "buffer":json.dumps(recovery).encode()})
                            await a.mouse.move(*(await screen(a,695,610)),steps=22)
                            await a.mouse.up()
                            cleared=[dict(row,visible=False) for row in samples]+[check(415,610),check(570,610)]
                            await asyncio.gather(*(pixel(page,cleared) for page in pages))
                            await ready(b)
                            assert not rejection and not await queued()
                            print("608 pending positions, teacher pen, both canvases, archive",await archive(),"ACKs",acks,flush=True)
                            assert await archive()==536
                            await asyncio.gather(*(p.reload() for p in pages))
                            await asyncio.gather(ready(a),ready(b))
                            await asyncio.gather(*(pixel(page,cleared) for page in pages))
                            assert not rejection
                        await choose(a,"marker")
                        await a.locator('.lektrus-ink-width-button[title="48 px"]:visible').first.press("Enter",timeout=6000)
                        assert not await a.locator(".welcome-card").count()
                        await drag(a,(350,220),(780,220))
                        await a.mouse.up()
                        await wait_room(board,lambda v:any(s.finished and s.style.weight==48 and s.bounds[1]==220 for s in v._strokes.values()))
                        await pixel(b,[check(460,220)])
                        await choose(b,"eraser")
                        await b.locator('[data-eraser-mode="partial"]:visible').first.click()
                        from ink_compare_brush import set_legacy_brush
                        await set_legacy_brush(b)
                        async def sample(page):
                            x,y=await screen(page,460,220)
                            image=Image.open(io.BytesIO(await page.screenshot(clip={"x":round(x)-2,"y":round(y)-22,"width":5,"height":46}))).convert("RGB")
                            return [image.getpixel((2,i)) for i in (4,22,40)]
                        if os.environ.get("LEKTRUS_AREA_REFUSAL")=="1":
                            # Fault injection at the actual PostgreSQL archive
                            # admission boundary, with real FIFO and reconnect.
                            import ink_archive
                            with monkeypatch.context() as fault:
                                fault.setattr(ink_archive,"MAX_ARCHIVED_POINTS",1)
                                await b.mouse.click(*(await screen(b,460,238)))
                                paused=b.get_by_role("button",name="Отложенные изменения (1)")
                                await paused.wait_for(timeout=30000)
                                await ready(b)
                                assert len(attempts)==len(sent)==1 and not acks
                                await pixel(a,[check(460,238)])
                                await pixel(b,[check(460,238)])
                                await b.reload()
                                await ready(b)
                                await paused.wait_for(timeout=6000)
                                assert len(attempts)==len(sent)==1 and not acks
                            # A new command works before explicit retry. The
                            # earlier unacknowledged bytes remain recoverable.
                            await choose(b,"pen")
                            await drag(b,(360,440),(610,440))
                            await b.mouse.up()
                            await pixel(a,[check(485,440)])
                            await ready(b)
                            await paused.click()
                            b.once("dialog",lambda dialog:dialog.accept())
                            await b.get_by_role("button",name="Повторить отправку").click()
                            await pixel(a,[check(460,238,False),check(485,440)])
                            await ready(b)
                            await pixel(b,[check(460,238,False),check(485,440)])
                            assert len(acks)==1 and not sent and len(attempts)==2 and attempts[0]==attempts[1]
                            await audit_index(pool,board)
                            print("Resource refusal: persisted, no automatic retry, independent pen, manual resume PASS",flush=True)
                            return
                        # Keep participant cursor labels out of the sampled edge.
                        await a.mouse.move(*(await screen(a,850,440)))
                        await b.mouse.move(*(await screen(b,850,540)))
                        await b.wait_for_function("""([x,y])=>[...document.querySelectorAll('.remote-cursor, .remote-cursor *')].every(e=>{
                          const r=e.getBoundingClientRect();
                          return x<r.left||x>=r.right||y+20<r.top||y-20>=r.bottom;
                        })""",arg=await screen(b,460,220))
                        before=await asyncio.gather(*(sample(p) for p in pages))
                        print("marker before",before,flush=True)
                        x,y=await screen(b,380,238)
                        await b.mouse.move(x,y)
                        # Arm both probes before input. Use the same wall time
                        # origin across Chromium profiles on this one machine.
                        for page in pages:
                            await page.evaluate("""([x,y])=>{
                              const stamp=()=>performance.timeOrigin+performance.now();
                              document.addEventListener("pointerdown",()=>window.inkDown=stamp(),{capture:true,once:true});
                              const canvas=[...document.querySelectorAll(".viewer-ink-canvas")].find(c=>{
                                const r=c.getBoundingClientRect();
                                return x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom;
                              });
                              const alpha=()=>{
                                const r=canvas.getBoundingClientRect();
                                return canvas.getContext("2d").getImageData((x-r.left)*canvas.width/r.width,
                                  (y-r.top)*canvas.height/r.height,1,1).data[3];
                              };
                              if(!alpha())throw Error("missing pre-cut edge");
                              const probe=()=>{
                                if(!canvas.isConnected)throw Error("marker canvas replaced");
                                if(alpha()===0)window.inkFirstClear=stamp();
                                else requestAnimationFrame(probe);
                              };
                              requestAnimationFrame(probe);
                            }""",await screen(page,380,238))
                        start=perf_counter()
                        await b.mouse.down()
                        async def first_mask(page):
                            await page.wait_for_function("()=>Number.isFinite(window.inkFirstClear)",timeout=15000)
                            return await page.evaluate("window.inkFirstClear")
                        async def sweep():
                            if not bundle:
                                for i in range(1,121):
                                    await b.mouse.move(x+i*3,y+i%2)
                            else:
                                # Real Chrome pointerdown/up around fast coalesced packets.
                                for start_i in (range(0,608,32) if fixture else (0,40,80)):
                                    await b.evaluate("""([x,y,s,n,dx])=>{
                                      const canvas=document.querySelector("section.board");
                                      const moves=Array.from({length:n},(_,k)=>{
                                        const i=s+k+1;
                                        return new PointerEvent('pointermove',{pointerId:1,pointerType:'mouse',isPrimary:true,
                                          buttons:1,clientX:x+i*dx,clientY:y+i%2,bubbles:true});
                                      });
                                      const end=moves.at(-1);
                                      Object.defineProperty(end,'getCoalescedEvents',{value:()=>moves});
                                      canvas.dispatchEvent(end)
                                    }""",[x,y,start_i,32 if fixture else 40,360/608 if fixture else 3])
                                await b.mouse.move(x+360,y)
                            return round((perf_counter()-start)*1000,1)
                        remote,local,duration=await asyncio.gather(first_mask(a), first_mask(b), sweep())
                        down=await b.evaluate("window.inkDown")
                        local,remote=round(local-down,1),round(remote-down,1)
                        assert local>=0 and remote>=0
                        await pixel(b,[check(460,238,False),check(725,238,False)])
                        await pixel(a,[check(460,238,False),check(725,238,False)])
                        held=await asyncio.gather(*(sample(p) for p in pages))
                        await b.mouse.up()
                        await ready(b)
                        await wait_room(board,lambda v:any(s.bounds[1]==220 and len(s.style.masks)>=(608 if fixture else 120) for s in v._strokes.values()))
                        print("first mask canvas ms local/remote, drag ms, held, ACKs", local,remote,duration,held,len(acks),median(acks),max(acks),flush=True)
                        assert not sent and before[0]==before[1] and held[0]==held[1]
                        assert all(p[0]==q[0] and p[1]==q[1] and p[2]!=q[2] for p,q in zip(before,held))
                        for label,expected in (("Отменить",before),("Повторить",held)):
                            await b.locator(f'button[aria-label="{label}"]:visible').first.click()
                            await ready(b)
                            for _ in range(20):
                                if await asyncio.gather(*(sample(p) for p in pages))==expected:break
                            else:pytest.fail("edge history mismatch "+label)
                        await b.context.set_offline(True)
                        await b.evaluate("window.inkSocket.close(4000,'reconnect_probe')")
                        await b.wait_for_function("()=>document.querySelector('[data-board-authority=vnext]')?.dataset.authorityReady==='false'",timeout=20000)
                        await asyncio.sleep(.8)  # admission fetch must actually run while offline
                        assert await b.locator("[data-board-authority=vnext]").get_attribute("data-authority-state")!="blocked"
                        assert await sample(b)==held[1]
                        await b.context.set_offline(False)
                        await ready(b)
                        assert await sample(b)==held[1]
                        await asyncio.gather(*(p.reload() for p in pages))
                        await asyncio.gather(ready(a),ready(b))
                        assert await asyncio.gather(*(sample(p) for p in pages))==held
                        # Zoom only the student's viewport. Check both canvases in world coordinates.
                        zoom="()=>new DOMMatrix(getComputedStyle(document.querySelector('.world')).transform).a"
                        initial_zoom=await b.evaluate(zoom)
                        peer_zoom=await a.evaluate(zoom)
                        await b.locator('button[aria-label="Увеличить"]:visible').first.click()
                        await b.wait_for_function("initial=>("+zoom+")()>initial",arg=initial_zoom,timeout=5000)
                        assert await a.evaluate(zoom)==peer_zoom
                        for page in pages:
                            await pixel(page,[check(460,220),check(460,202),check(460,238,False),check(725,238,False)])
                        if fixture:
                            await choose(b,"eraser")
                            await b.locator('[data-eraser-mode="partial"]:visible').first.click()
                            await set_legacy_brush(b)
                            before_count=await archive()
                            before_ack=len(acks)
                            from math import ceil
                            # 105 independent releases exceed the local history
                            # depth. Keep the centreline and opposite edge intact.
                            for j in range(105):
                                px,py=await screen(b,380+j*3,202)
                                await b.mouse.click(px,py)
                                await ready(b)
                            # The final release is enqueued *after* IDB removes
                            # the cut. The queue is transiently empty in between.
                            for _ in range(200):
                                if len(retired)==5 and not sent and not await queued() and len(acks)-before_ack>=105:break
                                await asyncio.sleep(.05)
                            assert not sent and not await queued() and not rejection
                            assert len(releases)==5 and retired==releases
                            assert len(acks)-before_ack==105
                            assert await archive()==before_count
                            for page in pages:
                                await pixel(page,[check(460,220),check(460,202,False),check(460,238,False)])
                            timings=sorted(acks[before_ack:])
                            print("105 gestures ACK median/p95/p99 ms",median(timings),timings[ceil(.95*105)-1],timings[ceil(.99*105)-1],
                                "archive",await archive(),"queue",await queued(),flush=True)
                            assert await pool.fetchval("""SELECT count(*) FROM ink_vnext_operations
                                WHERE board_id=$1 AND payload->>'type'='discard_undo'""",board)>=5
                        await audit_index(pool,board)
                        print("Marker held edge, history, offline, rejoin and reload PASS",flush=True)
                        await asyncio.gather(*(c.close() for c in contexts))
                    finally:await chromium.close()
        finally:
            app.state.ink_vnext_gateway=None
            await gateway.aclose()
            server.should_exit=True
            await asyncio.wait_for(task,10)
            if vite is not None and vite.returncode is None:
                vite.terminate()
                try:await asyncio.wait_for(vite.wait(),5)
                except asyncio.TimeoutError:
                    vite.kill();await vite.wait()
