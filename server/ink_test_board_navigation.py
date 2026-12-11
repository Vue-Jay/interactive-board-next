"""Same React root, two separately authenticated disposable board gateways.

No production route, no simulated socket or geometry. Hold only outgoing
submit frames to create a deterministic durable queue during navigation.
"""
import asyncio
import io
import json
import socket
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from PIL import Image
import uvicorn

from app import app
from ink_board_identity import create_ink_authenticator
from ink_test_role_policy import allow_unlocked_test_ink
from ink_pilot_gateway import InkPilotGateway
from ink_room_registry import InkRoomRegistry
from ink_protocol_fence import set_legacy_freeze
from ink_legacy_backfill import backfill_frozen_ink, read_frozen_mixed_projection
from ink_frozen_activation import activate_frozen_import
from ink_pilot_source_grant import read_imported_pilot_config, read_controlled_writer_entry
from ink_journal import recover, audit_index
from test_ink_journal import fixture


async def check_board_navigation(client,pool,browser,origin,page_url,first,student,owner,board,first_gateway):
    other=await fixture(client,writer_mode=None)
    assert other!=board
    token=first["token"]
    # Same asset ID and object ID as board A, different bytes. Same epoch,
    # revision, author and writer ensure only board/endpoint distinguish scope.
    buffer=io.BytesIO()
    Image.new("RGB",(4,2),(0,255,0)).save(buffer,format="PNG")
    body=buffer.getvalue()
    asset=f"/api/v1/boards/{other}/assets/mixed-photo"
    response=await client.post(asset,headers={**owner,"Content-Type":"image/png"},content=body)
    assert response.status_code==201,response.text
    image=dict(id="mixed-image",kind="image",assetId="mixed-photo",name="other.png",mime="image/png",
        text="",x=320,y=160,width=72,height=72,imageSourceAspect=2,
        imageCrop=dict(x=.5,y=0,width=.5,height=1),locked=True)
    old=dict(id="load-base-0",kind="pen",createdBy=first["author"],x=10,y=460,width=5,height=2,
        weight=4,color="#123456",text="",points=[dict(x=0,y=0),dict(x=5,y=2)])
    response=await client.put(f"/api/v1/boards/{other}/document",headers=owner,
        json=dict(expected_version=0,document=dict(version=1,title="Navigation B",
            view=dict(x=0,y=0,zoom=1),items=[image,old])))
    assert response.status_code==200,response.text
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,other,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,other,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,other,token,expected_version=1)
    await activate_frozen_import(pool,other,token,expected_version=1,expected_digest=projection["source_digest"])
    grant=await read_imported_pilot_config(pool,other,token)
    assert grant["epoch"]==first["mixedOrder"]["epoch"] and grant["version"]==first["mixedOrder"]["version"]
    assert grant["rasterAssets"][0]["id"]==first["mixedOrder"]["rasterAssets"][0]["id"]
    assert grant["rasterAssets"][0]["sha256"]!=first["mixedOrder"]["rasterAssets"][0]["sha256"]
    registry=InkRoomRegistry(pool,max_rooms=1,max_connections=2,max_room_connections=2,
        room_options={"poll_seconds":.05,"send_timeout":3})
    gateway=InkPilotGateway(registry,boards=frozenset({other}),allowed_origins=frozenset({origin}),
        authenticate=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink),require_frozen_legacy=True)
    isolated=FastAPI()
    @isolated.websocket("/ink")
    async def route(ws:WebSocket):
        await gateway.serve(ws,other)
    @isolated.get("/test/writer-admission")
    async def admission(authorization:str=Header(default="")):
        if not authorization.startswith("Bearer "):
            raise HTTPException(401,"Admission denied")
        try:
            entry=await read_controlled_writer_entry(pool,other,authorization[7:])
        except (ValueError,PermissionError):
            raise HTTPException(409,"Admission unavailable")
        return JSONResponse(entry,headers={"Cache-Control":"no-store"})
    isolated.add_middleware(CORSMiddleware,allow_origins=[origin],
        allow_methods=["GET","OPTIONS"],allow_headers=["Authorization"])
    isolated.mount("/",app)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1",0));listener.listen(128)
        port=listener.getsockname()[1]
        server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
        server.install_signal_handlers=lambda:None
        task=asyncio.create_task(server.serve(sockets=[listener]))
        context=None
        try:
            for _ in range(150):
                if task.done():
                    await task
                    raise AssertionError("navigation_gateway_exited")
                if server.started:
                    break
                await asyncio.sleep(.1)
            else:
                raise AssertionError("navigation_gateway_start_timeout")
            a=dict(first,writer="navigation-probe")
            b=dict(a,board=str(other),url=f"ws://127.0.0.1:{port}/ink",mixedOrder=grant)
            first_before=(await recover(pool,board)).snapshot()
            second_before=(await recover(pool,other)).snapshot()
            context=await browser.new_context(viewport={"width":800,"height":600})
            page=await context.new_page()
            await page.goto(page_url);await page.wait_for_function("!!window.networkInk")
            pilot=page.locator('[data-board-ink-pilot="true"]')
            async def ready():
                await page.wait_for_function("""()=>document.querySelector('[data-board-ink-pilot] [role="status"]')?.textContent==="Готово" """,timeout=30000)
            async def check_image(rgb):
                img=pilot.locator('img[data-pilot-raster-id="mixed-photo"]')
                await img.wait_for(timeout=15000)
                pixels=await img.evaluate("""async img=>{
                    await img.decode();const c=document.createElement("canvas");c.width=4;c.height=2;
                    const ctx=c.getContext("2d");ctx.drawImage(img,0,0);
                    return Array.from(ctx.getImageData(3,0,1,1).data);
                }""")
                assert pixels==[*rgb,255],pixels
                return await img.get_attribute("src")
            await page.evaluate("config=>window.networkInk.openControlledBoardApp(config)",b)
            await ready()
            old_url=await check_image([0,255,0])
            await page.evaluate("""url=>{
                window.__navigationOldImage=document.querySelector('img[data-pilot-raster-id]');
                window.__navigationOriginalSend=WebSocket.prototype.send;
                window.__navigationHeld=[];
                WebSocket.prototype.send=function(data){
                    if(this.url===url&&typeof data==="string"&&JSON.parse(data).type==="submit"){
                        if(window.__navigationHeld.length>=8)throw Error("navigation_submit_limit");
                        window.__navigationHeld.push(data);return;
                    }
                    return Reflect.apply(window.__navigationOriginalSend,this,[data]);
                };
            }""",b["url"])
            rect=await pilot.get_by_label("Тестовая доска").bounding_box()
            assert rect and rect["width"]>200 and rect["height"]>200
            await page.mouse.move(rect["x"]+50,rect["y"]+80);await page.mouse.down()
            await page.mouse.move(rect["x"]+130,rect["y"]+100,steps=8);await page.mouse.up()
            await page.wait_for_function("""async config=>
                (await window.networkInk.durableRows(config)).some(row=>
                    JSON.parse(row.wire).operations.some(op=>op.type==="finish"))""",arg=b,timeout=10000)
            queued=await page.evaluate("config=>window.networkInk.durableRows(config)",b)
            held=await page.evaluate("window.__navigationHeld")
            assert queued and held==[row["wire"] for row in queued[:len(held)]] and held
            key=json.loads(queued[0]["wire"])["operations"][0]["stroke_id"]
            assert (await recover(pool,other)).snapshot()==second_before
            # Rerender the same root; no explicit exit/reload before switching.
            await page.evaluate("config=>window.networkInk.switchControlledBoardApp(config)",a)
            await page.wait_for_function("()=>!window.__navigationOldImage.isConnected",timeout=15000)
            await ready()
            new_url=await check_image([0,0,255])
            assert new_url!=old_url
            await page.wait_for_function("""async url=>{
                try{await fetch(url);return false}catch{return true}
            }""",arg=old_url,timeout=10000)
            assert await pilot.locator(f'[data-ink-id="{key}"]').count()==0
            assert await page.evaluate("config=>window.networkInk.durableRows(config)",a)==[]
            assert await page.evaluate("config=>window.networkInk.durableRows(config)",b)==queued
            assert (await recover(pool,board)).snapshot()==first_before
            assert (await recover(pool,other)).snapshot()==second_before
            # The old writer must release its lease before returning to B.
            await page.wait_for_function("""config=>navigator.locks.query().then(s=>!s.held.some(l=>
                l.name==="lektrus-ink-writer:"+JSON.stringify([config.author,config.board,config.writer])))""",
                arg=b,timeout=10000)
            await page.evaluate("""()=>{
                WebSocket.prototype.send=window.__navigationOriginalSend;
                window.__navigationOldImage=document.querySelector('img[data-pilot-raster-id]');
            }""")
            await page.evaluate("config=>window.networkInk.switchControlledBoardApp(config)",b)
            await page.wait_for_function("()=>!window.__navigationOldImage.isConnected",timeout=15000)
            await ready()
            returned_url=await check_image([0,255,0])
            assert returned_url not in (old_url,new_url)
            await page.wait_for_function("""async url=>{
                try{await fetch(url);return false}catch{return true}
            }""",arg=new_url,timeout=10000)
            await page.wait_for_function("async config=>(await window.networkInk.durableRows(config)).length===0",arg=b,timeout=15000)
            after=await recover(pool,other)
            assert set(after._strokes)=={"load-base-0",key}
            assert after.get(key).finished and len(after.get(key).all_points())>=2
            ops=[op for row in queued for op in json.loads(row["wire"])["operations"]]
            assert after.sequence==second_before["sequence"]+len(ops)
            async with pool.acquire() as conn:
                receipts=await conn.fetchval("SELECT count(*) FROM ink_vnext_receipts WHERE board_id=$1",other)
            assert receipts==len(ops)
            assert (await recover(pool,board)).snapshot()==first_before
            await pilot.locator(f'[data-ink-id="{key}"]').wait_for(state="attached",timeout=15000)
            assert await pilot.locator(f'[data-ink-id="{key}"]').count()==1
            await audit_index(pool,other)
            await pilot.get_by_role("button",name="Выйти",exact=True).click(timeout=15000)
            await pilot.wait_for(state="detached",timeout=15000)
            print("Actual BoardApp navigation B/A/B: same asset/stroke IDs, fresh pixels, old URLs revoked, exact scoped FIFO replay and untouched A PASS",flush=True)
            await check_observer_navigation(pool,browser,page_url,a,b,student,board,other,key)
        finally:
            if context is not None:
                await context.close()
            await gateway.aclose()
            server.should_exit=True
            await asyncio.wait_for(task,10)
    for _ in range(500):
        if first_gateway.stats()["connections"]==0:
            break
        await asyncio.sleep(.01)
    else:
        raise AssertionError("navigation_first_gateway_still_connected")


async def check_observer_navigation(pool,browser,page_url,a,b,student,board,other,key):
    """Real read-only membership and late initial/connection grant completion.

    Delay only the return of already received JSON, not the actual API
    authorization. Keep a real abort signal, deliberately emulate a body
    parser that finishes after cancellation; no fabricated grant or socket.
    """
    from uuid import UUID
    actor=UUID(student["author"])
    boards=[board,other]
    async with pool.acquire() as conn, conn.transaction():
        memberships=await conn.fetch("""SELECT board_id,role,participant_role FROM board_members
            WHERE board_id=ANY($1::uuid[]) AND user_id=$2""",boards,actor)
        assert len(memberships)==2
        assert await conn.execute("""UPDATE board_members SET role='viewer',participant_role='observer'
            WHERE board_id=ANY($1::uuid[]) AND user_id=$2""",boards,actor)=="UPDATE 2"
    context=None
    try:
        # Keep the same student/writer/epoch/version across distinct boards.
        reader=lambda config:dict(config,author=student["author"],token=student["token"],writer="observer-navigation")
        a,b=reader(a),reader(b)
        before_a=(await recover(pool,board)).snapshot()
        before_b=(await recover(pool,other)).snapshot()
        context=await browser.new_context(viewport={"width":800,"height":600})
        page=await context.new_page()
        sockets=[]
        page.on("websocket",lambda ws:sockets.append(ws.url))
        await page.goto(page_url);await page.wait_for_function("!!window.networkInk")
        seed_a=await page.evaluate("config=>window.networkInk.seedRetainedEpochs(config)",a)
        seed_b=await page.evaluate("config=>window.networkInk.seedRetainedEpochs(config)",b)
        # Observer navigation must not touch the writer database, writer lease,
        # or submit operations even when an old queue exists for both boards.
        await page.evaluate("""()=>{
            const original={open:IDBFactory.prototype.open,lock:LockManager.prototype.request,
                send:WebSocket.prototype.send,fetch:window.fetch};
            const evidence=window.__navObserver={opens:0,locks:0,submits:0,fetches:[],delay:null};
            IDBFactory.prototype.open=function(name,...args){
                if(name==="lektrus-ink-vnext-outbox"){evidence.opens++;throw Error("observer_opened_outbox")}
                return Reflect.apply(original.open,this,[name,...args]);
            };
            LockManager.prototype.request=function(name,...args){
                if(name.startsWith("lektrus-ink-writer:")){evidence.locks++;throw Error("observer_requested_lock")}
                return Reflect.apply(original.lock,this,[name,...args]);
            };
            WebSocket.prototype.send=function(data){
                if(typeof data==="string"&&JSON.parse(data).type==="submit")evidence.submits++;
                return Reflect.apply(original.send,this,[data]);
            };
            window.fetch=async function(input,init){
                const url=typeof input==="string"?input:input instanceof URL?input.href:input.url;
                evidence.fetches.push(url);
                const d=evidence.delay;
                if(d&&url===d.url&&++d.seen===d.ordinal){
                    const response=await original.fetch.call(window,input,init);
                    if(!response.ok)throw Error("navigation_grant_http");
                    const json=response.json.bind(response);
                    response.json=async()=>{
                        const value=await json();
                        if(value.board!==d.board||value.canWrite!==false||value.canObserve!==true)
                            throw Error("navigation_grant_scope");
                        d.signal=init.signal;
                        await new Promise(resolve=>{d.release=resolve;d.ready=true});
                        d.delivered=true;
                        return value;
                    };
                    return response;
                }
                return original.fetch.call(window,input,init);
            };
            evidence.restore=()=>{
                IDBFactory.prototype.open=original.open;LockManager.prototype.request=original.lock;
                WebSocket.prototype.send=original.send;window.fetch=original.fetch;
            };
        }""")
        viewer=page.locator('[data-board-ink-observer="true"]')
        async def ready(rgb,has_b_stroke):
            await viewer.get_by_text("Только просмотр",exact=True).wait_for(timeout=30000)
            assert await viewer.get_by_role("button").count()==1
            assert await page.locator('[data-board-ink-pilot],section[aria-label="Доска"]').count()==0
            img=viewer.locator('img[data-pilot-raster-id="mixed-photo"]')
            await img.wait_for(timeout=15000)
            rgba=await img.evaluate("""async img=>{
                await img.decode();const c=document.createElement("canvas");c.width=4;c.height=2;
                const ctx=c.getContext("2d");ctx.drawImage(img,0,0);
                return Array.from(ctx.getImageData(3,0,1,1).data)
            }""")
            assert rgba==[*rgb,255],rgba
            assert await viewer.locator(f'[data-ink-id="{key}"]').count()==int(has_b_stroke)
            return await img.get_attribute("src")
        async def remember():
            await page.evaluate("()=>{window.__navOldNode=document.querySelector('img[data-pilot-raster-id]')}")
        async def gone(old_url):
            await page.wait_for_function("()=>!window.__navOldNode.isConnected",timeout=15000)
            await page.wait_for_function("""async url=>{try{await fetch(url);return false}catch{return true}}""",
                arg=old_url,timeout=10000)
        async def switch(config):
            await page.evaluate("config=>window.networkInk.switchControlledBoardApp(config)",config)
        await page.evaluate("config=>window.networkInk.openControlledBoardApp(config)",b)
        green=await ready([0,255,0],True)
        await remember();await switch(a);await gone(green)
        blue=await ready([0,0,255],False)
        assert blue!=green
        # Both initial HTTP admission and subsequent connection-bound grant
        # are independently held. A remains the only visible/connected board
        # after returning the cancelled B result.
        endpoint=b["url"].replace("ws://","http://").replace("/ink","/test/writer-admission")
        b_asset=f"/api/v1/boards/{other}/assets/mixed-photo"
        for ordinal in (1,2):
            b_sockets=sockets.count(b["url"])
            b_gets=await page.evaluate("suffix=>window.__navObserver.fetches.filter(u=>u.endsWith(suffix)).length",b_asset)
            await page.evaluate("""d=>{window.__navObserver.delay={...d,seen:0,ready:false,delivered:false}}""",
                dict(url=endpoint,board=str(other),ordinal=ordinal))
            await remember();await switch(b);await gone(blue)
            await page.wait_for_function("window.__navObserver.delay.ready",timeout=15000)
            if ordinal==1:
                assert await page.locator('[data-controlled-entry="loading"]').count()==1
            else:
                assert await viewer.count()==1
                assert await viewer.locator('svg > g').evaluate("g=>getComputedStyle(g).visibility")=="hidden"
            assert await page.locator('img[data-pilot-raster-id],[data-ink-id]').count()==0
            await switch(a)
            next_blue=await ready([0,0,255],False)
            assert next_blue!=blue
            assert await page.evaluate("window.__navObserver.delay.signal.aborted") is True
            await page.evaluate("""async()=>{
                window.__navObserver.delay.release();
                await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            }""")
            assert await page.evaluate("window.__navObserver.delay.delivered") is True
            assert sockets.count(b["url"])==b_sockets
            assert await page.evaluate("suffix=>window.__navObserver.fetches.filter(u=>u.endsWith(suffix)).length",b_asset)==b_gets
            assert await ready([0,0,255],False)==next_blue
            await page.evaluate("window.__navObserver.delay=null")
            blue=next_blue
        # Re-enter B normally after both cancellations; no stale response can
        # poison its new generation. Mouse/keyboard input remains read-only.
        await remember();await switch(b);await gone(blue)
        assert await ready([0,255,0],True)!=green
        await page.mouse.move(150,200);await page.mouse.down()
        await page.mouse.move(250,220);await page.mouse.up();await page.keyboard.press("Control+z")
        assert await page.evaluate("()=>{const {opens,locks,submits}=window.__navObserver;return [opens,locks,submits]}")==[0,0,0]
        await viewer.get_by_role("button",name="Выйти",exact=True).click()
        await viewer.wait_for(state="detached",timeout=15000)
        await page.evaluate("window.__navObserver.restore()")
        assert await page.evaluate("config=>window.networkInk.durableRows(config)",a)==[seed_a["previous"]]
        assert await page.evaluate("config=>window.networkInk.durableRows(config)",b)==[seed_b["previous"]]
        assert (await recover(pool,board)).snapshot()==before_a
        assert (await recover(pool,other)).snapshot()==before_b
        print("Actual observer navigation: distinct pixels, cancelled initial/connection grants delivered late, no obsolete socket/asset GET or writer access, exact retained FIFO PASS",flush=True)
    finally:
        if context is not None:
            await context.close()
        async with pool.acquire() as conn, conn.transaction():
            for member in memberships:
                assert await conn.execute("""UPDATE board_members SET role=$3,participant_role=$4
                    WHERE board_id=$1 AND user_id=$2""",member["board_id"],actor,member["role"],member["participant_role"])=="UPDATE 1"
