"""Disposable browser acceptance of the owner-only frozen PDF candidate.

Real HTTP authorization, private file audit and native PDF.js resources.
First verify the closed frozen candidate, then activate the disposable board
and exercise actual BoardApp writer and observer mounts.
"""
import asyncio
import socket
import io
import json
from uuid import UUID
from PIL import Image
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import uvicorn

from app import app
from ink_frozen_activation import read_frozen_pdf_preview_candidate, activate_frozen_import
from ink_pilot_source_grant import read_pdf_pilot_source_grant
from ink_board_identity import create_ink_authenticator
from ink_test_role_policy import allow_unlocked_test_ink
from ink_room_registry import InkRoomRegistry
from ink_pilot_gateway import InkPilotGateway
from ink_legacy_backfill import backfill_frozen_ink, read_frozen_mixed_projection
from ink_protocol_fence import set_legacy_freeze
from ink_writer_admission import read_board_writer_admission
from ink_journal import recover, audit_index
from test_ink_journal import fixture


def two_page_pdf():
    def stream(body):
        return f"<< /Length {len(body)} >>\nstream\n{body}endstream"
    # The page backgrounds stay independently identifiable. Add an ordinary
    # non-embedded Base14 font and a real RGB image XObject, away from center.
    resources="<< /Font << /F1 7 0 R >> /XObject << /Im1 8 0 R >> >>"
    content="0 0 0 rg BT /F1 6 Tf 2 2 Td (QA) Tj ET\nq 6 0 0 6 30 22 cm /Im1 Do Q\n"
    image="FF00FF"*4+">\n"
    objects=[
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
        f"<< /Type /Page /Parent 2 0 R /MediaBox [-2 -2 42 32] /CropBox [0 0 40 30] /Resources {resources} /Contents 5 0 R >>",
        f"<< /Type /Page /Parent 2 0 R /MediaBox [-2 -2 42 32] /CropBox [0 0 40 30] /Rotate 90 /Resources {resources} /Contents 6 0 R >>",
        stream("1 0 0 rg 0 0 40 30 re f\n"+content),
        stream("0 0 1 rg 0 0 40 30 re f\n"+content),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        f"<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length {len(image)} >>\nstream\n{image}endstream",
    ]
    text="%PDF-1.4\n"
    offsets=[0]
    for i,body in enumerate(objects,1):
        offsets.append(len(text))
        text+=f"{i} 0 obj\n{body}\nendobj\n"
    xref=len(text)
    text+=f"xref\n0 {len(offsets)}\n0000000000 65535 f \n"
    text+="".join(f"{offset:010d} 00000 n \n" for offset in offsets[1:])
    text+=f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    return text.encode("ascii")


async def check_frozen_pdf_preview(client,pool,browser,origin,page_url,teacher,student,owner):
    board=await fixture(client,writer_mode=None)
    token=teacher["token"]
    body=two_page_pdf()
    asset=f"/api/v1/boards/{board}/assets/sheet"
    doc_url=f"/api/v1/boards/{board}/document"
    response=await client.post(asset,headers={**owner,"Content-Type":"application/pdf"},content=body)
    assert response.status_code==201,response.text
    raster=io.BytesIO();Image.new("RGB",(4,2),(0,255,0)).save(raster,format="PNG")
    raster_body=raster.getvalue()
    raster_url=f"/api/v1/boards/{board}/assets/photo"
    response=await client.post(raster_url,headers={**owner,"Content-Type":"image/png"},content=raster_body)
    assert response.status_code==201,response.text
    item=dict(id="pdf-one",kind="pdf",assetId="sheet",name="sheet.pdf",mime="application/pdf",
        x=10,y=20,width=200,height=120,text="",pdfPage=1)
    response=await client.put(doc_url,headers=owner,json=dict(expected_version=0,
        document=dict(version=1,title="Frozen PDF browser preview",view=dict(x=0,y=0,zoom=1),
            items=[item,dict(id="pdf-caption",kind="text",x=20,y=30,width=100,height=40,text="Caption"),
                   dict(item,id="pdf-two",pdfPage=2,rotation=90),
                   dict(item,id="pdf-hidden",pdfPage=2,hidden=True),
                   dict(id="pdf-photo",kind="image",assetId="photo",name="photo.png",mime="image/png",
                        x=260,y=20,width=80,height=40,text="")])))
    assert response.status_code==200,response.text
    before=(await client.get(doc_url,headers=owner)).json()
    async with pool.acquire() as conn:
        await conn.execute((Path(__file__).with_name("experimental_sql")/"ink_protocol_fence.sql").read_text())
    assert await set_legacy_freeze(pool,board,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,board,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,board,token,expected_version=1)
    baseline=(await recover(pool,board)).snapshot()
    registry=InkRoomRegistry(pool,max_rooms=1,max_connections=3,max_room_connections=3,
        room_options={"poll_seconds":.05,"send_timeout":3})
    gateway=InkPilotGateway(registry,boards=frozenset({board}),allowed_origins=frozenset({origin}),
        authenticate=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink),require_frozen_legacy=True)
    isolated=FastAPI()
    @isolated.websocket("/ink")
    async def route(ws:WebSocket):
        await gateway.serve(ws,board)
    @isolated.get("/test/pdf-active")
    async def active(epoch:int,version:int,digest:str,authorization:str=Header(default="")):
        if not authorization.startswith("Bearer "):
            raise HTTPException(401,"Admission denied")
        try:
            value=await read_pdf_pilot_source_grant(pool,board,authorization[7:],expected_epoch=epoch,
                expected_version=version,expected_digest=digest)
        except (ValueError,PermissionError):
            raise HTTPException(409,"Admission unavailable")
        return JSONResponse(value,headers={"Cache-Control":"no-store"})
    @isolated.get("/test/pdf-preview")
    async def preview(authorization:str=Header(default="")):
        if not authorization.startswith("Bearer "):
            raise HTTPException(401,"Preview denied")
        try:
            result=await read_frozen_pdf_preview_candidate(pool,board,authorization[7:],
                expected_version=1,expected_digest=projection["source_digest"])
        except PermissionError:
            raise HTTPException(403,"Preview denied")
        except ValueError:
            raise HTTPException(409,"Preview unavailable")
        return JSONResponse(result,headers={"Cache-Control":"no-store"})
    isolated.add_middleware(CORSMiddleware,allow_origins=[origin],
        allow_methods=["GET","PUT","OPTIONS"],allow_headers=["Authorization","Content-Type","X-Lektrus-Rollback-Grant"])
    isolated.mount("/",app)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1",0));listener.listen(128)
        port=listener.getsockname()[1]
        api=f"http://127.0.0.1:{port}"
        server=uvicorn.Server(uvicorn.Config(isolated,log_level="error",lifespan="off"))
        server.install_signal_handlers=lambda:None
        task=asyncio.create_task(server.serve(sockets=[listener]))
        context=None
        peer_context=None
        try:
            for _ in range(150):
                if task.done():
                    await task
                    raise AssertionError("pdf_preview_gateway_exited")
                if server.started:
                    break
                await asyncio.sleep(.1)
            else:
                raise AssertionError("pdf_preview_gateway_start_timeout")
            context=await browser.new_context(viewport={"width":800,"height":600},service_workers="block")
            page=await context.new_page()
            requests=[]
            sockets=[]
            page.on("request",lambda req:requests.append((req.method,req.url)))
            page.on("websocket",lambda ws:sockets.append(ws.url))
            await page.goto(page_url)
            await page.wait_for_function("!!window.networkInk")
            evidence=await page.evaluate("""async ({api,token,student,asset,board,digest,author})=>{
                const {createPilotMixedAssets}=await import("/tests/fixtures/archive-vnext/inkPilotMixedAssets.ts");
                const {openPilotPdfPreview}=await import("/src/pdfPagination.ts");
                const {prepareBoardInkLegacy,prepareBoardInkPdfPreviewLegacy,renderBoardInkLegacy}=await import("/tests/fixtures/archive-vnext/BoardInkLegacyVisuals.tsx");
                const {mountMixedSlots}=await import("/tests/fixtures/archive-vnext/inkVNextMixedSlots.ts");
                const {createPilotPreviewSlotResources}=await import("/tests/fixtures/archive-vnext/inkPilotPreviewSlotResources.ts");
                const assert=(value,message)=>{if(!value)throw Error(message)};
                async function fetchGrant(secret,signal){
                    const response=await fetch(api+"/test/pdf-preview",{headers:{Authorization:"Bearer "+secret},
                        credentials:"omit",redirect:"error",cache:"no-store",signal});
                    if(!response.ok)throw Error("preview_http_"+response.status);
                    const value=await response.json();
                    assert(value.state==="preparing"&&value.epoch===0&&value.canWrite===false,"writer must stay closed");
                    return value;
                }
                const initial=await fetchGrant(token,new AbortController().signal),candidate=initial.candidate;
                const scope={board,author,pilotEpoch:1,legacyVersion:1,sourceDigest:digest,
                    url:api.replace("http:","ws:")+"/ink"};
                const loader=createPilotMixedAssets(scope,location.hostname,initial.document,candidate,
                    async (_scope,secret,signal)=>(await fetchGrant(secret,signal)).candidate,openPilotPdfPreview);
                const images=[];
                const ns="http://www.w3.org/2000/svg",surface=document.createElementNS(ns,"svg"),world=document.createElementNS(ns,"g");
                surface.setAttribute("width","600");surface.setAttribute("height","400");surface.appendChild(world);document.body.appendChild(surface);
                const resources=createPilotPreviewSlotResources(world,loader);
                let legacyDenied=false;try{prepareBoardInkLegacy(1,initial.document)}catch(e){legacyDenied=e.message==="pilot_unsupported_legacy_object"}
                assert(legacyDenied,"ordinary entry must still reject PDF");
                const legacy=prepareBoardInkPdfPreviewLegacy(1,initial.document);
                const mounted=mountMixedSlots(world,(layer,body,doc)=>renderBoardInkLegacy(body,doc,resources.rasterUrl,resources.pdfUrl));
                const slot=id=>world.querySelector('[data-mixed-id="'+id+'"]');
                const checkSlots=()=>{
                    assert([...world.firstElementChild.children].map(n=>n.getAttribute("data-mixed-id")).join(",")==="pdf-one,pdf-caption,pdf-two,pdf-hidden,pdf-photo","exact frozen slot order");
                    assert(slot("pdf-hidden").getAttribute("display")==="none"&&!slot("pdf-hidden").firstChild,"hidden PDF not mounted");
                    assert(slot("pdf-two").firstElementChild.getAttribute("transform")==="translate(10 20) rotate(90 100 60)","board rotation preserved");
                    const nodes=[...world.querySelectorAll("[data-pilot-pdf-id]")];
                    assert(nodes.length===2&&nodes[0].getAttribute("data-pilot-pdf-page")==="1"&&nodes[1].getAttribute("data-pilot-pdf-page")==="2","exact page slots");
                    return nodes;
                };
                async function pixel(url,w,h,rgb){
                    const img=document.createElement("img");img.src=url;document.body.appendChild(img);images.push(img);
                    await img.decode();
                    assert(img.naturalWidth===w&&img.naturalHeight===h,"exact rotated preview size");
                    const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
                    const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);
                    const actual=[...ctx.getImageData(w/2,h/2,1,1).data].join(",");
                    canvas.width=canvas.height=0;
                    assert(actual===rgb,"actual PDF pixels "+actual);
                }
                async function revoked(url){
                    let failed=false;try{await fetch(url)}catch{failed=true}
                    assert(failed,"old blob still readable");
                }
                try{
                    await resources.prepare(token,new AbortController().signal);
                    const red=resources.pdfUrl("sheet",1),blue=resources.pdfUrl("sheet",2);
                    const entries=[...legacy.items.keys()].map(id=>({id,layer:"legacy"}));
                    mounted.reconcile({revision:1,inkSequence:1,legacyVersion:1,entries},
                        {inkSequence:1,legacyVersion:1,ink:new Map(),legacy:legacy.items});
                    const nodes=checkSlots();resources.reveal();
                    await Promise.all(nodes.map(n=>n.decode()));
                    assert(nodes[0].getAttribute("src")===red&&nodes[1].getAttribute("src")===blue&&nodes[0].naturalWidth===120&&nodes[1].naturalHeight===120,"actual slot images loaded");
                    await pixel(red,120,90,"255,0,0,255");await pixel(blue,90,120,"0,0,255,255");
                    for(const img of images.splice(0))img.remove();
                    await resources.prepare(token,new AbortController().signal);
                    assert(world.style.visibility==="hidden"&&nodes.every(n=>!n.hasAttribute("src")),"old slots hidden and cleared before reveal");
                    const next=resources.pdfUrl("sheet",2);resources.reveal();
                    assert(checkSlots().every((n,i)=>n===nodes[i])&&nodes[1].getAttribute("src")===next&&world.style.visibility==="visible","same slots rebound to new generation");
                    await Promise.all(nodes.map(n=>n.decode()));
                    assert(next!==blue,"fresh generation");
                    await revoked(red);await revoked(blue);
                    await pixel(next,90,120,"0,0,255,255");
                    for(const img of images.splice(0))img.remove();
                    let denied=false;
                    try{await resources.prepare(student,new AbortController().signal)}
                    catch(e){denied=e.message==="preview_http_403"}
                    assert(denied,"student candidate must be denied");
                    await revoked(next);
                    let unavailable=false;try{loader.pdfUrl("sheet",2)}catch{unavailable=true}
                    assert(unavailable,"failed generation exposed resource");
                    assert(world.style.visibility==="hidden"&&nodes.every(n=>!n.hasAttribute("src")),"denied grant clears every mounted page");
                    return true;
                }finally{for(const img of images)img.remove();resources.revoke();mounted.dispose();surface.remove()}
            }""",dict(api=api,token=token,student=student["token"],asset=asset,
                       board=str(board),digest=projection["source_digest"],author=teacher["author"]))
            assert evidence is True
            assert requests.count(("GET",api+asset))==2,requests
            assert requests.count(("GET",api+"/test/pdf-preview"))==4,requests
            # Vite's own HMR socket is unrelated to the candidate. No
            # application socket may connect to the isolated PDF API.
            assert not any(url.startswith(api.replace("http:","ws:")) for url in sockets),sockets
            assert await read_board_writer_admission(pool,board,token)=={"state":"preparing","epoch":0,"version":1}
            assert (await recover(pool,board)).snapshot()==baseline
            await audit_index(pool,board)
            assert (await client.get(doc_url,headers=owner)).json()==before
            assert (await client.get(asset,headers=owner)).content==body
            print("Actual frozen PDF preview: real owner HTTP, exact rotated PDF.js pixels, revoked generations, student denied, immutable mixed slots, same-node rebinding, no writer or source mutation PASS",flush=True)

            # The frozen candidate is NOT the active grant. Enable only this
            # disposable board, then use an independent current-epoch grant
            # for each real BoardApp mount and connection.
            digest=projection["source_digest"]
            await activate_frozen_import(pool,board,token,expected_version=1,expected_digest=digest,allow_pdf=True)
            async def config_for(account,can_write=True):
                value=await read_pdf_pilot_source_grant(pool,board,account["token"],expected_epoch=1,
                    expected_version=1,expected_digest=digest)
                return {**account,"board":str(board),"url":api.replace("http:","ws:")+"/ink",
                    "writer":"pdf-boardapp","mixedOrder":value["source"],
                    "pdfAttachmentGrant":value["attachmentGrant"],"canWrite":can_write}
            first,second=await config_for(teacher),await config_for(student)
            await check_application_pdf_gateway(client,pool,page,api,origin,board,first,second,owner)
            peer_context=await browser.new_context(viewport={"width":800,"height":600},service_workers="block")
            peer=await peer_context.new_page()
            await peer.goto(page_url)
            await peer.wait_for_function("!!window.networkInk")
            async def watch_socket(p,c):
                await p.evaluate("""url=>{
                    const send=WebSocket.prototype.send;
                    window.__pdfWire={socket:null,hellos:0,kinds:[]};
                    WebSocket.prototype.send=function(data){
                        if(this.url===url&&typeof data==="string"){
                            const frame=JSON.parse(data),state=window.__pdfWire;
                            state.kinds.push(frame.type);
                            if(frame.type==="hello"){state.socket=this;state.hellos++}
                        }
                        return Reflect.apply(send,this,[data]);
                    };
                }""",c["url"])
            await watch_socket(page,first)
            await watch_socket(peer,second)
            async def open_pdf_boardapp(p,c):
                # Python page-evidence dictionaries use integer page numbers.
                # Transfer the actual HTTP JSON shape, not Playwright's
                # nested argument serializer (which requires string keys).
                await p.evaluate("raw=>window.networkInk.openBoardAppPilot(JSON.parse(raw))",
                    json.dumps(c,allow_nan=False))
            async def open_writer(p,c):
                await open_pdf_boardapp(p,c)
                mount=p.locator('[data-board-ink-pilot="true"]')
                await mount.get_by_text("Готово",exact=True).wait_for(timeout=60000)
                return mount
            async def check_mount(mount,colors=((255,0,0),(0,0,255),(0,255,0))):
                order=await mount.locator('[data-mixed-live-slots] > [data-mixed-layer="legacy"]').evaluate_all(
                    "nodes=>nodes.map(n=>n.getAttribute('data-mixed-id'))")
                assert order==["pdf-one","pdf-caption","pdf-two","pdf-hidden","pdf-photo"],order
                assert await mount.locator('[data-mixed-id="pdf-hidden"] img').count()==0
                assert await mount.locator('[data-board-pilot-object="pdf-caption"]').count()==1
                result=[]
                for selector,expected in (('[data-pilot-pdf-page="1"]',[120,90,*colors[0],255]),
                    ('[data-pilot-pdf-page="2"]',[90,120,*colors[1],255]),
                    ('[data-pilot-raster-id="photo"]',[4,2,*colors[2],255])):
                    img=mount.locator(selector)
                    pixels=await img.evaluate("""async img=>{
                        await img.decode();const c=document.createElement("canvas");
                        c.width=img.naturalWidth;c.height=img.naturalHeight;
                        const ctx=c.getContext("2d");ctx.drawImage(img,0,0);
                        const base=[c.width,c.height,...ctx.getImageData(c.width/2,c.height/2,1,1).data];
                        if(img.hasAttribute("data-pilot-pdf-page")){
                            const rotated=img.getAttribute("data-pilot-pdf-page")==="2";
                            const image=ctx.getImageData(rotated?75:99,rotated?99:15,1,1).data;
                            const text=ctx.getImageData(...(rotated?[3,3,24,39]:[3,63,39,24])).data;
                            let black=0;for(let i=0;i<text.length;i+=4)
                                if(text[i]<40&&text[i+1]<40&&text[i+2]<40&&text[i+3]===255)black++;
                            if(image.join(",")!=="255,0,255,255"||black<10)
                                throw Error("PDF page image/text pixels missing: "+image+" / "+black);
                        }
                        return base
                    }""")
                    assert pixels==expected,pixels
                    result.append(await img.get_attribute("src"))
                return result
            a=await open_writer(page,first)
            b=await open_writer(peer,second)
            old_urls=await check_mount(a)
            await check_mount(b)
            # Both pointers stay held until each peer has displayed both
            # independent strokes. Neither finish operation may be committed.
            rect_a=await a.get_by_label("Тестовая доска").bounding_box()
            rect_b=await b.get_by_label("Тестовая доска").bounding_box()
            assert rect_a and rect_b
            try:
                await page.mouse.move(rect_a["x"]+40,rect_a["y"]+70)
                await page.mouse.down()
                await page.mouse.move(rect_a["x"]+100,rect_a["y"]+90,steps=6)
                await peer.mouse.move(rect_b["x"]+60,rect_b["y"]+140)
                await peer.mouse.down()
                await peer.mouse.move(rect_b["x"]+130,rect_b["y"]+160,steps=6)
                for mount in (a,b):
                    await mount.locator('[data-mixed-layer="ink"] [data-ink-id]').nth(1).wait_for(timeout=20000)
                    assert await mount.locator('[data-mixed-layer="ink"] [data-ink-id]').count()==2
                held=await recover(pool,board)
                assert len(held._strokes)==2 and all(not stroke.finished for stroke in held._strokes.values())
                assert {stroke.author for stroke in held._strokes.values()}=={teacher["author"],student["author"]}
                assert await check_mount(a)==old_urls
            finally:
                await page.mouse.up()
                await peer.mouse.up()
            for _ in range(200):
                settled=await recover(pool,board)
                if len(settled._strokes)==2 and all(stroke.finished for stroke in settled._strokes.values()):
                    break
                await asyncio.sleep(.05)
            else:
                raise AssertionError("PDF BoardApp held strokes did not finish")
            # Group movement remains streamed while both legacy attachments
            # retain their original slots and resource generation.
            from playwright.async_api import expect
            # A committed finish in PostgreSQL is not proof that the local
            # outbox has retired its draw (ACK plus applied watermark).
            # The actual UI deliberately rejects edit admission until then.
            # Wait on the same readiness gate, not a sleep or a longer
            # peer-delivery timeout. Check both writers after held drawing.
            for mount in (a,b):
                await expect(mount).to_have_attribute("data-ink-edit-ready","true",timeout=15000)
            keys=sorted(settled._strokes)
            await a.get_by_role("button",name="Перемещение",exact=True).click()
            async def hit(key):
                return await a.locator(f'[data-ink-id="{key}"] path').first.evaluate("""path=>{
                    const p=path.getPointAtLength(path.getTotalLength()/2);
                    const screen=new DOMPoint(p.x,p.y).matrixTransform(path.getScreenCTM());
                    return [screen.x,screen.y];
                }""")
            await page.keyboard.down("Shift")
            try:
                for key in keys:
                    await page.mouse.click(*await hit(key))
            finally:
                await page.keyboard.up("Shift")
            await a.locator('[data-pilot-selection-count="2"]').wait_for(timeout=10000)
            await expect(a).to_have_attribute("data-ink-edit-ready","true",timeout=15000)
            mx,my=await hit(keys[0])
            await page.mouse.move(mx,my)
            await page.mouse.down()
            try:
                # A rejected pointer-down must not be misreported as a
                # slow peer. A real admitted gesture makes edit readiness false.
                await expect(a).to_have_attribute("data-ink-edit-ready","false",timeout=15000)
                await page.mouse.move(mx+20,my+20)
                try:
                    for key in keys:
                        await b.locator(f'[data-ink-id="{key}"][transform="translate(20 20) rotate(0)"]').wait_for(timeout=15000)
                except Exception:
                    # Only bounded synthetic stroke transforms/status, no
                    # token, grant, attachment URL or full board content.
                    for index,mount in enumerate((a,b)):
                        print("PDF held move failure",index,await mount.evaluate("""(node,ids)=>({
                          state:node.getAttribute('data-ink-pilot-state'),
                          editReady:node.getAttribute('data-ink-edit-ready'),
                          transforms:ids.map(id=>[id,node.querySelector('[data-ink-id="'+id+'"]')?.getAttribute('transform')])
                        })""",keys),flush=True)
                    raise
                assert await check_mount(a)==old_urls
            finally:
                await page.mouse.up()
            await expect(a.get_by_role("button",name="Выйти",exact=True)).to_be_enabled(timeout=15000)
            moved=await recover(pool,board)
            assert all(tuple(moved.get(key).translation)==(20,20) for key in keys)
            final_snapshot=moved.snapshot()
            # Real transport reconnect: retained slots must use fresh resource
            # URLs, with exact unchanged contents and no extra journal writes.
            await page.evaluate("window.__pdfWire.socket.close(1000)")
            await page.wait_for_function("window.__pdfWire.hellos>=2",timeout=60000)
            await a.get_by_text("Готово",exact=True).wait_for(timeout=60000)
            refreshed=await check_mount(a)
            assert all(x!=y for x,y in zip(old_urls,refreshed))
            assert await page.evaluate("""async urls=>{
                for(const url of urls){try{await fetch(url);return false}catch{}}
                return true
            }""",old_urls)
            assert (await recover(pool,board)).snapshot()==final_snapshot
            await b.get_by_role("button",name="Выйти",exact=True).click(timeout=15000)
            await b.wait_for(state="detached",timeout=15000)
            async with pool.acquire() as conn:
                await conn.execute("UPDATE board_members SET role='viewer',participant_role='observer' WHERE board_id=$1 AND user_id=$2",
                    board,UUID(student["author"]))
            viewer_config=await config_for(student,False)
            await open_pdf_boardapp(peer,viewer_config)
            viewer=peer.locator('[data-board-ink-observer="true"]')
            await viewer.get_by_text("Только просмотр",exact=True).wait_for(timeout=60000)
            viewer_urls=await check_mount(viewer)
            assert await viewer.locator('[data-mixed-layer="ink"] [data-ink-id]').count()==2
            assert await viewer.get_by_role("button").count()==1
            # A separate horizontal ink line, then a single held sweep, away
            # from the earlier strokes. Verify exact source/fragment identity.
            await a.get_by_role("button",name="Карандаш",exact=True).click()
            rect=await a.get_by_label("Тестовая доска").bounding_box()
            assert rect and rect["width"]>400 and rect["height"]>300
            left,y=rect["x"]+220,rect["y"]+260
            await page.mouse.move(left,y)
            await page.mouse.down()
            try:
                await page.mouse.move(left+120,y,steps=12)
                await viewer.locator('[data-mixed-layer="ink"] [data-ink-id]').nth(2).wait_for(state="attached",timeout=15000)
            finally:
                await page.mouse.up()
            await expect(a.get_by_role("button",name="Выйти",exact=True)).to_be_enabled(timeout=15000)
            drawn=await recover(pool,board)
            new=set(drawn._strokes)-set(keys)
            assert len(new)==1
            line=next(iter(new))
            assert drawn.get(line).finished
            await a.get_by_role("button",name="Ластик",exact=True).click()
            rect=await a.get_by_label("Тестовая доска").bounding_box()
            cx,cy=rect["x"]+280,rect["y"]+260
            await page.mouse.move(cx,cy-24)
            await page.mouse.down()
            try:
                await page.mouse.move(cx,cy+24)
                await viewer.locator(f'[data-ink-id="{line}"]').wait_for(state="detached",timeout=15000)
                cut=await recover(pool,board)
                fragments=set(cut._strokes)-set(keys)
                assert len(fragments)==2 and set(cut._cut_children.get(line,()))==fragments
                assert cut.get(line) is None
                for key in fragments:
                    await viewer.locator(f'[data-ink-id="{key}"]').wait_for(state="attached",timeout=15000)
                assert await check_mount(viewer)==viewer_urls
            finally:
                await page.mouse.up()
            await expect(a.get_by_role("button",name="Выйти",exact=True)).to_be_enabled(timeout=15000)
            final_snapshot=(await recover(pool,board)).snapshot()
            async with pool.acquire() as conn:
                await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2",board,UUID(student["author"]))
            await viewer.get_by_text("Доступ закрыт",exact=True).wait_for(timeout=30000)
            assert await viewer.locator('[data-mixed-id]').count()==0
            assert await peer.evaluate("""async urls=>{
                for(const url of urls){try{await fetch(url);return false}catch{}}
                return true
            }""",viewer_urls)
            assert (await recover(pool,board)).snapshot()==final_snapshot
            await a.get_by_role("button",name="Выйти",exact=True).click(timeout=15000)
            await a.wait_for(state="detached",timeout=15000)
            await audit_index(pool,board)
            assert any("/pdf-standard-fonts/LiberationSans-Regular.ttf" in url for method,url in requests if method=="GET"),requests
            print("Actual PDF BoardApp: two held writers, held group move and observer cut, exact PDF/raster pixels and slot order, reconnect fresh URLs, observer revocation PASS",flush=True)
            print("Actual PDF page fidelity: non-embedded Helvetica, embedded RGB image, crop box and rotated page pixels PASS",flush=True)
            await check_pdf_navigation(client,pool,browser,origin,page_url,first,owner,board,
                before["document"],body,check_mount,gateway)


            assert await read_board_writer_admission(pool,board,token)=={"state":"pilot","epoch":1,"version":1}
            assert (await recover(pool,board)).snapshot()==final_snapshot
            assert (await client.get(doc_url,headers=owner)).json()==before
            from ink_pilot_lifecycle import suspend_imported_pilot
            from ink_legacy_rollback import read_legacy_rollback_candidate
            from ink_legacy_rollback_stage import stage_legacy_rollback
            from ink_legacy_writer_release import release_staged_legacy,issue_legacy_editor_grant,HISTORY_POLICY,PENDING_POLICY
            from ink_legacy_backfill import legacy_checkpoint
            head=final_snapshot["sequence"]
            assert await suspend_imported_pilot(pool,board,token,expected_epoch=1)=={"epoch":2,"head":head}
            candidate=await read_legacy_rollback_candidate(pool,board,token,expected_epoch=2,expected_head=head,allow_pdf=True)
            old_ids={item["id"] for item in before["document"]["items"]}
            assert [item for item in candidate["document"]["items"] if item["id"] in old_ids]==before["document"]["items"]
            _,replay,_=legacy_checkpoint(candidate["document"])
            room=await recover(pool,board)
            assert set(replay._strokes)==set(room._strokes)
            from ink_legacy_rollback import close_points
            for key in room._strokes:
                assert close_points(replay.get(key).all_points(),room.get(key).all_points())
                assert replay.get(key).author==room.get(key).author
            staged=await stage_legacy_rollback(pool,board,token,expected_epoch=2,expected_head=head,
                expected_source_version=1,expected_document_digest=candidate["documentDigest"],allow_pdf=True)
            policy=dict(history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY)
            released=await release_staged_legacy(pool,board,token,expected_epoch=staged["epoch"],expected_head=head,
                expected_version=staged["version"],expected_digest=candidate["documentDigest"],allow_pdf=True,**policy)
            editor=await issue_legacy_editor_grant(pool,board,token,expected_epoch=released["epoch"],
                expected_version=staged["version"],expected_digest=candidate["documentDigest"],allow_pdf=True,**policy)
            assert editor["document"]==candidate["document"]
            assert (await client.get(doc_url,headers=owner)).json()["document"]==candidate["document"]
            assert (await recover(pool,board)).snapshot()==final_snapshot
            assert (await client.get(asset,headers=owner)).content==body
            assert (await client.get(raster_url,headers=owner)).content==raster_body
            print("Actual PDF BoardApp gestures reverse cutover: original PDF/raster bodies and bytes, exact live ink and durable archive retained PASS",flush=True)
            # Open a completely fresh editor using the issued grant. No
            # global selfhost session or preseeded asset cache is needed.
            rollback_context=await browser.new_context(viewport={"width":1000,"height":700},service_workers="block")
            try:
                restored_page=await rollback_context.new_page()
                await restored_page.goto(page_url)
                await restored_page.wait_for_function("!!window.networkInk")
                config=dict(**editor,board=str(board),actor=teacher["author"],token=token,apiOrigin=api)
                gets=[]
                restored_page.on("request",lambda req:gets.append(req) if req.method=="GET" and "/assets/" in req.url else None)
                old=await restored_page.evaluate("config=>window.networkInk.openRollbackEditor(config)",config)
                canvas=restored_page.locator('section[aria-label="Доска"]')
                await canvas.wait_for(timeout=30000)
                assert await restored_page.locator('[data-object="stale-draft-object"]').count()==0
                # Both visible PDF pages must actually decode and paint,
                # including the rotated second page, not merely exist in JSON.
                for ident,rgba in (("pdf-one",[255,0,0,255]),("pdf-two",[0,0,255,255])):
                    stage=restored_page.locator(f'[data-object="{ident}"] [data-pdf-status="ready"] canvas')
                    await stage.wait_for(timeout=30000)
                    assert await stage.evaluate("""(c,rotated)=>{
                        const ctx=c.getContext("2d");
                        const image=ctx.getImageData(rotated?75:99,rotated?99:15,1,1).data;
                        const text=ctx.getImageData(...(rotated?[3,3,24,39]:[3,63,39,24])).data;
                        let black=0;for(let i=0;i<text.length;i+=4)
                            if(text[i]<40&&text[i+1]<40&&text[i+2]<40&&text[i+3]===255)black++;
                        if(image.join(",")!=="255,0,255,255"||black<10)
                            throw Error("Restored PDF image/text pixels missing");
                        return Array.from(ctx.getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data)
                    }""",ident=="pdf-two")==rgba
                image=restored_page.locator('[data-object="pdf-photo"] img.media-image')
                assert await image.evaluate("""async img=>{
                    await img.decode();const c=document.createElement("canvas");c.width=4;c.height=2;
                    const ctx=c.getContext("2d");ctx.drawImage(img,0,0);return [...ctx.getImageData(1,1,1,1).data]
                }""")==[0,255,0,255]
                for url in (api+asset,api+raster_url):
                    matching=[await req.all_headers() for req in gets if req.url==url]
                    assert matching and all(h.get("authorization")=="Bearer "+token and "x-lektrus-rollback-grant" not in h for h in matching)
                await restored_page.locator('[data-interface-control="pen"]:visible').first.click()
                rect=await canvas.bounding_box()
                assert rect
                await restored_page.mouse.move(rect["x"]+rect["width"]*.65,rect["y"]+rect["height"]*.55)
                await restored_page.mouse.down()
                await restored_page.mouse.move(rect["x"]+rect["width"]*.75,rect["y"]+rect["height"]*.65,steps=8)
                await restored_page.mouse.up()
                expected_ids={i["id"] for i in candidate["document"]["items"]}
                for _ in range(150):
                    saved=(await client.get(doc_url,headers=owner)).json()
                    items=saved["document"]["items"]+[e["stroke"] for e in saved["document"].get("ink",[])]
                    by_id={i["id"]:i for i in items}
                    if saved["version"]>staged["version"] and expected_ids<set(by_id):
                        break
                    await asyncio.sleep(.1)
                else:
                    raise AssertionError("restored PDF editor drawing not committed")
                assert len(set(by_id)-expected_ids)==1 and "stale-draft-object" not in by_id
                for item in candidate["document"]["items"]:
                    if item["id"] not in old_ids:
                        continue
                    actual=by_id[item["id"]]
                    for field in ("assetId","mime","name","pdfPage","x","y","width","height","rotation","hidden","text"):
                        assert actual.get(field)==item.get(field),(item["id"],field)
                assert (await recover(pool,board)).snapshot()==final_snapshot
                assert (await client.get(asset,headers=owner)).content==body
                assert (await client.get(raster_url,headers=owner)).content==raster_body
                assert await restored_page.evaluate("""async old=>{
                    const {readScopedBoardCache}=await import("/src/boardDraftStorage.ts");
                    return await readScopedBoardCache(old.oldKey)===old.stale&&localStorage.getItem(old.oldKey)===old.fallback
                }""",old)
                await restored_page.evaluate("window.rollbackTestExit()")
                print("Fresh legacy PDF BoardApp: authenticated original attachment pixels, new scoped stroke, retained draft and unchanged durable archive PASS",flush=True)
            finally:
                await rollback_context.close()
        finally:
            if peer_context is not None:
                await peer_context.close()
            if context is not None:
                await context.close()
            await gateway.aclose()
            server.should_exit=True
            await asyncio.wait_for(task,10)


async def check_pdf_navigation(client,pool,browser,origin,page_url,first,owner,board,document,body,check_mount,first_gateway):
    # Same IDs, owner, writer and version/epoch on two distinct active boards;
    # board/endpoint and original bytes differ even if the document digest matches.
    other=await fixture(client,writer_mode=None)
    other_pdf=body.replace(b"1 0 0 rg",b"0 1 0 rg").replace(b"0 0 1 rg",b"1 0 0 rg")
    assert len(other_pdf)==len(body) and other_pdf!=body
    buf=io.BytesIO()
    Image.new("RGB",(4,2),(0,0,255)).save(buf,format="PNG")
    for ident,mime,data in (("sheet","application/pdf",other_pdf),("photo","image/png",buf.getvalue())):
        response=await client.post(f"/api/v1/boards/{other}/assets/{ident}",headers={**owner,"Content-Type":mime},content=data)
        assert response.status_code==201,response.text
    response=await client.put(f"/api/v1/boards/{other}/document",headers=owner,
        json=dict(expected_version=0,document=document))
    assert response.status_code==200,response.text
    token=first["token"]
    assert await set_legacy_freeze(pool,other,token,expected_version=1,freeze=True)
    assert await backfill_frozen_ink(pool,other,token,expected_version=1)
    projection=await read_frozen_mixed_projection(pool,other,token,expected_version=1)
    digest=projection["source_digest"]
    await activate_frozen_import(pool,other,token,expected_version=1,expected_digest=digest,allow_pdf=True)
    grant=await read_pdf_pilot_source_grant(pool,other,token,expected_epoch=1,expected_version=1,expected_digest=digest)
    registry=InkRoomRegistry(pool,max_rooms=1,max_connections=2,max_room_connections=2,
        room_options={"poll_seconds":.05,"send_timeout":3})
    gateway=InkPilotGateway(registry,boards=frozenset({other}),allowed_origins=frozenset({origin}),
        authenticate=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink),require_frozen_legacy=True)
    isolated=FastAPI()
    @isolated.websocket("/ink")
    async def route(ws:WebSocket):
        await gateway.serve(ws,other)
    @isolated.get("/test/pdf-active")
    async def active(epoch:int,version:int,digest:str,authorization:str=Header(default="")):
        if not authorization.startswith("Bearer "):
            raise HTTPException(401,"Admission denied")
        try:
            value=await read_pdf_pilot_source_grant(pool,other,authorization[7:],expected_epoch=epoch,
                expected_version=version,expected_digest=digest)
        except (ValueError,PermissionError):
            raise HTTPException(409,"Admission unavailable")
        return JSONResponse(value,headers={"Cache-Control":"no-store"})
    isolated.add_middleware(CORSMiddleware,allow_origins=[origin],allow_methods=["GET","OPTIONS"],allow_headers=["Authorization"])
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
                    raise AssertionError("pdf_navigation_gateway_exited")
                if server.started:
                    break
                await asyncio.sleep(.1)
            else:
                raise AssertionError("pdf_navigation_gateway_timeout")
            a=dict(first,writer="pdf-navigation")
            b=dict(a,board=str(other),url=f"ws://127.0.0.1:{port}/ink",mixedOrder=grant["source"],pdfAttachmentGrant=grant["attachmentGrant"])
            assert {e["id"]:e["sha256"] for e in a["pdfAttachmentGrant"]["assets"]}!={e["id"]:e["sha256"] for e in b["pdfAttachmentGrant"]["assets"]}
            before_a=(await recover(pool,board)).snapshot()
            before_b=(await recover(pool,other)).snapshot()
            context=await browser.new_context(viewport={"width":800,"height":600},service_workers="block")
            page=await context.new_page()
            sockets=[];gets=[]
            page.on("websocket",lambda ws:sockets.append(ws.url))
            page.on("request",lambda req:gets.append(req.url) if req.method=="GET" else None)
            await page.goto(page_url);await page.wait_for_function("!!window.networkInk")
            mount=page.locator('[data-board-ink-pilot="true"]')
            async def ready(colors=None):
                await mount.get_by_text("Готово",exact=True).wait_for(timeout=60000)
                return await check_mount(mount,colors) if colors else await check_mount(mount)
            async def switch(config):
                await page.evaluate("raw=>window.networkInk.switchControlledBoardApp(JSON.parse(raw))",json.dumps(config,allow_nan=False))
            async def revoked(urls):
                await page.wait_for_function("""async urls=>{
                    for(const url of urls){try{await fetch(url);return false}catch{}}
                    return true
                }""",arg=urls,timeout=10000)
            await page.evaluate("raw=>window.networkInk.openBoardAppPilot(JSON.parse(raw))",json.dumps(a,allow_nan=False))
            old_a=await ready()
            # Delay only the body parser of the genuine B grant. A cancelled
            # response must not start a socket or fetch any B attachment.
            endpoint=b["url"].replace("ws://","http://").replace("/ink","/test/pdf-active")
            await page.evaluate("""endpoint=>{
                const original=window.fetch;
                window.__pdfNav={ready:false,delivered:false};
                window.fetch=async function(input,init){
                    const response=await original.call(window,input,init);
                    if(String(input).startsWith(endpoint+"?")&&!window.__pdfNav.ready){
                        if(!response.ok)throw Error("pdf_navigation_grant_http");
                        const json=response.json.bind(response);
                        response.json=async()=>{
                            const value=await json(),state=window.__pdfNav;
                            state.signal=init.signal;
                            await new Promise(resolve=>{state.release=resolve;state.ready=true});
                            state.delivered=true;return value
                        };
                    }
                    return response;
                };
                window.__pdfNav.restore=()=>{window.fetch=original};
            }""",endpoint)
            await switch(b)
            await page.wait_for_function("window.__pdfNav.ready",timeout=30000)
            await revoked(old_a)
            assert await mount.locator('img[data-pilot-pdf-id],[data-ink-id]').count()==0
            assert await mount.locator("svg > g").evaluate("g=>getComputedStyle(g).visibility")=="hidden"
            await page.wait_for_function("""c=>navigator.locks.query().then(s=>!s.held.some(l=>
                l.name==="lektrus-ink-writer:"+JSON.stringify([c.author,c.board,c.writer])))""",
                arg={k:a[k] for k in ("author","board","writer")},timeout=10000)
            await switch(a)
            next_a=await ready()
            assert set(old_a).isdisjoint(next_a)
            assert await page.evaluate("window.__pdfNav.signal.aborted") is True
            await page.evaluate("""async()=>{
                window.__pdfNav.release();
                await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            }""")
            assert await page.evaluate("window.__pdfNav.delivered") is True
            assert b["url"] not in sockets
            assert not any(f"/api/v1/boards/{other}/assets/" in url for url in gets)
            assert await ready()==next_a
            await page.evaluate("window.__pdfNav.restore()")
            await page.wait_for_function("""c=>navigator.locks.query().then(s=>!s.held.some(l=>
                l.name==="lektrus-ink-writer:"+JSON.stringify([c.author,c.board,c.writer])))""",
                arg={k:b[k] for k in ("author","board","writer")},timeout=10000)
            await switch(b)
            colors=((0,255,0),(255,0,0),(0,0,255))
            b_urls=await ready(colors);await revoked(next_a)
            assert set(b_urls).isdisjoint(next_a)
            assert await mount.locator('[data-ink-id]').count()==0
            await page.evaluate("""url=>{
                const send=WebSocket.prototype.send;
                window.__pdfNavHeld=[];
                WebSocket.prototype.send=function(data){
                    if(this.url===url&&typeof data==="string"&&JSON.parse(data).type==="submit"){
                        if(window.__pdfNavHeld.length>=8)throw Error("pdf_navigation_submit_limit");
                        window.__pdfNavHeld.push(data);return
                    }
                    return Reflect.apply(send,this,[data])
                };
                window.__pdfNavRestoreSend=()=>{WebSocket.prototype.send=send};
            }""",b["url"])
            rect=await mount.get_by_label("Тестовая доска").bounding_box()
            assert rect
            await page.mouse.move(rect["x"]+50,rect["y"]+220);await page.mouse.down()
            try:
                await page.mouse.move(rect["x"]+130,rect["y"]+240,steps=8)
            finally:
                await page.mouse.up()
            scope=lambda c:{**{k:c[k] for k in ("author","board","writer")},"mixedOrder":{"epoch":1}}
            await page.wait_for_function("""c=>window.networkInk.durableRows(c).then(rows=>rows.some(r=>
                JSON.parse(r.wire).operations.some(op=>op.type==="finish")))""",arg=scope(b),timeout=10000)
            queued=await page.evaluate("c=>window.networkInk.durableRows(c)",scope(b))
            held=await page.evaluate("window.__pdfNavHeld")
            assert queued and held==[r["wire"] for r in queued[:len(held)]] and held
            key=json.loads(queued[0]["wire"])["operations"][0]["stroke_id"]
            await switch(a)
            final_a=await ready();await revoked(b_urls)
            assert await mount.locator(f'[data-ink-id="{key}"]').count()==0
            assert await page.evaluate("c=>window.networkInk.durableRows(c)",scope(a))==[]
            assert await page.evaluate("c=>window.networkInk.durableRows(c)",scope(b))==queued
            assert (await recover(pool,other)).snapshot()==before_b
            assert (await recover(pool,board)).snapshot()==before_a
            await page.wait_for_function("""c=>navigator.locks.query().then(s=>!s.held.some(l=>
                l.name==="lektrus-ink-writer:"+JSON.stringify([c.author,c.board,c.writer])))""",
                arg=scope(b),timeout=10000)
            await page.evaluate("window.__pdfNavRestoreSend()")
            await switch(b)
            fresh_b=await ready(colors);await revoked(final_a)
            assert set(fresh_b).isdisjoint(b_urls)
            await page.wait_for_function("c=>window.networkInk.durableRows(c).then(rows=>rows.length===0)",arg=scope(b),timeout=15000)
            after=await recover(pool,other)
            assert set(after._strokes)=={key} and after.get(key).finished
            ops=[op for row in queued for op in json.loads(row["wire"])["operations"]]
            assert after.sequence==before_b["sequence"]+len(ops)
            assert (await recover(pool,board)).snapshot()==before_a
            await mount.locator(f'[data-ink-id="{key}"]').wait_for(state="attached",timeout=15000)
            assert await mount.locator(f'[data-ink-id="{key}"]').count()==1
            await audit_index(pool,other)
            await mount.get_by_role("button",name="Выйти",exact=True).click(timeout=15000)
            await mount.wait_for(state="detached",timeout=15000)
            await revoked(fresh_b)
            print("Actual PDF BoardApp navigation: late grant cancellation, distinct PDF/raster pixels, exact scoped FIFO replay, unchanged A PASS",flush=True)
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
        raise AssertionError("pdf_navigation_first_gateway_still_connected")


async def check_application_pdf_gateway(client,pool,page,api,origin,board,first,second,owner):
    """Use the actual mounted application routes, not /ink or /test/pdf-active."""
    from ink_application_gateway import create_application_gateway
    from app import _subscribers
    endpoint=f"/api/v1/boards/{board}/ink-vnext/entry"
    assert (await client.get(endpoint,headers=owner)).status_code==404
    previous=app.state.ink_vnext_gateway
    gateway=create_application_gateway(pool,frozenset({board}),[origin],
                                      legacy_busy=lambda target:bool(_subscribers.get(target)))
    app.state.ink_vnext_gateway=gateway
    baseline=(await recover(pool,board)).snapshot()
    try:
        # Exact grant bytes/roles from the real HTTP entry used for a future
        # normal app mount. The real PDF grant includes numeric page keys.
        for config in (first,second):
            raw=await page.evaluate("""async ({url,token})=>{
                const response=await fetch(url,{headers:{Authorization:"Bearer "+token},cache:"no-store"});
                if(!response.ok)throw Error("application entry "+response.status);
                return response.json();
            }""",dict(url=api+endpoint,token=config["token"]))
            assert raw["board"]==str(board) and raw["account"]==config["author"]
            assert raw["canWrite"] is True and raw["canObserve"] is False
            assert raw["source"]==json.loads(json.dumps(config["mixedOrder"]))
            assert raw["attachmentGrant"]==json.loads(json.dumps(config["pdfAttachmentGrant"]))
        socket_url=api.replace("http:","ws:")+f"/api/v1/boards/{board}/ink-vnext/events"
        legacy_url=api.replace("http:","ws:")+f"/api/v1/boards/{board}/events"
        # Confirm older clients cannot join the enabled frozen board's old
        # socket; this is also the shared-seat exclusivity boundary.
        # The disposable Vite origin uses a dynamic port; make sure the
        # legacy origin check passes before testing the protocol fence.
        from pytest import MonkeyPatch
        with MonkeyPatch.context() as patch:
            patch.setenv("LEKTRUS_DEPLOYMENT_ORIGINS",origin)
            closed=await page.evaluate("""({url,token})=>new Promise((resolve,reject)=>{
                const ws=new WebSocket(url),timer=setTimeout(()=>{ws.close();reject(Error("legacy socket deadline"))},10000);
                ws.onopen=()=>ws.send(JSON.stringify({type:"auth",token,presence:true}));
                ws.onclose=e=>{clearTimeout(timer);resolve(e.code)};
            })""",dict(url=legacy_url,token=first["token"]))
        assert closed==4403
        # The actual scoped application socket serves the real snapshot and
        # refuses an attempted begin with an immutable reserved PDF object ID.
        result=await page.evaluate("""({url,token,board})=>new Promise((resolve,reject)=>{
            const ws=new WebSocket(url),timer=setTimeout(()=>{ws.close();reject(Error("application socket deadline"))},15000);
            let ready=false,caught=false,rejected=false;
            ws.onopen=()=>ws.send(JSON.stringify({type:"hello",protocol:"lektrus-ink-v1",token,
                board_id:board,pilot_epoch:1,after:null}));
            ws.onmessage=e=>{
                const f=JSON.parse(e.data);
                if(f.type==="ready")ready=f.board_id===board&&f.pilot_epoch===1;
                if(f.type==="caught_up"&&!caught){
                    caught=true;
                    ws.send(JSON.stringify({type:"submit",request_id:"reserved-test",operations:[
                        {type:"begin",op_id:"reserved-attempt",stroke_id:"pdf-caption",generation:1,
                         kind:"pen",color:"#123456",weight:3,points:[[1,1]]}
                    ]}));
                }
                if(f.type==="rejected")rejected=f.request_id==="reserved-test"&&f.reason==="forbidden";
            };
            ws.onerror=()=>{clearTimeout(timer);reject(Error("application socket error"))};
            ws.onclose=()=>{clearTimeout(timer);resolve({ready,caught,rejected})};
        })""",dict(url=socket_url,token=second["token"],board=str(board)))
        assert result==dict(ready=True,caught=True,rejected=True),result
        assert (await recover(pool,board)).snapshot()==baseline
        await audit_index(pool,board)
        print("Application ink gateway: real scoped PDF grant, legacy socket refused, authenticated student snapshot and reserved ID denial PASS",flush=True)
    finally:
        app.state.ink_vnext_gateway=previous
        await gateway.aclose()
