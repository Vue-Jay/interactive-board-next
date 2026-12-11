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


async def check_board_navigation(client,pool,browser,origin,page_url,first,owner,board,first_gateway):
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
