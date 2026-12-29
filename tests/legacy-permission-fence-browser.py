"""Real browser authority-cutoff regression: delayed viewer roster, denied held
suffix, archived copy, same-revision regrant and no automatic replay. Local QA only.
"""
import asyncio, json, os, time, importlib.util, re
from pathlib import Path
from urllib.parse import urlsplit
from collections import Counter
import asyncpg, httpx
from playwright.async_api import async_playwright,expect
HERE=Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('participant_roles_browser',str(HERE/'participant-roles-browser.py'))
r=importlib.util.module_from_spec(s);s.loader.exec_module(r)

def guard():
    for url in (r.BASE,r.API,os.environ.get('DATABASE_URL','')):
        if urlsplit(url).hostname not in {'localhost','127.0.0.1','::1'}:
            raise RuntimeError('Only disposable localhost fixtures are allowed')
    if not urlsplit(os.environ.get('DATABASE_URL','')).path.endswith('_qa') or os.getenv('LEKTRUS_DISPOSABLE_QA_DB')!='1':
        raise RuntimeError('Dedicated *_qa database required')

async def wait(fn,valid,desc,seconds=25):
    end=time.monotonic()+seconds
    while True:
        result=await fn()
        if valid(result): return result
        if time.monotonic()>end: raise AssertionError(f'{desc}: last {str(result)[:800]}')
        await asyncio.sleep(.2)

async def main():
    guard();await r.seed();ident=r.setup_board()
    async with httpx.AsyncClient(base_url=r.API,headers=r.headers('owner')) as client,async_playwright() as pw:
        uri=f'/api/v1/boards/{ident}';url=uri+'/document'
        link=await client.post(uri+'/share-links',json={'role':'editor','participant_role':'student','max_uses':1})
        link.raise_for_status()
        async def read():
            rr=await client.get(url);rr.raise_for_status();return rr.json()
        async def members():return (await client.get(uri+'/access')).json()['members']
        browser=await pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--renderer-process-limit=3'])
        try:
            ctx=[await browser.new_context(viewport={'width':1000,'height':900},service_workers='block') for _ in range(3)]
            pages=[await c.new_page() for c in ctx];owner,student,guest=pages
            instruments={name:[] for name in ('owner','student','guest')}
            loop=asyncio.get_running_loop()
            student_id=None;held_viewer=[];gate={"delay":False}
            def make_route(name,delay):
                def handler(route):
                    upstream=route.connect_to_server()
                    def relay(target,msg,direction):
                        def send():
                            try:
                                if isinstance(msg,str):
                                    parsed=json.loads(msg)
                                    if isinstance(parsed,dict):
                                        instruments[name].append((time.monotonic(),direction,parsed))
                                target.send(msg)
                            except Exception:pass
                        try:parsed=json.loads(msg) if isinstance(msg,str) else {}
                        except Exception:parsed={}
                        rows=parsed.get('users',[]) if parsed.get('type')=='presence_state' else parsed.get('joins',[]) if parsed.get('type')=='presence_diff' else []
                        if name=='student' and direction=='received' and gate['delay'] and any(x.get('user_id')==student_id and x.get('role')=='viewer' for x in rows):
                            held_viewer.append(send)
                        else:loop.call_later(delay,send)
                    route.on_message(lambda msg:relay(upstream,msg,'sent'))
                    upstream.on_message(lambda msg:relay(route,msg,'received'))
                return handler
            for name,page,delay in zip(instruments,pages,(.075,.085,.095)):
                await page.route_web_socket(re.compile(r'/api/v1/boards/[^/]+/events'),make_route(name,delay))
            async def join(page,role):
                if role=='guest':
                    await page.goto(r.BASE+'/join/'+link.json()['token'])
                    await page.get_by_label('Ваше имя на доске',exact=True).fill('Role-edge guest')
                    await page.get_by_role('button',name='Продолжить как гость',exact=True).click()
                else:
                    await page.goto(r.BASE+'/app'); await page.get_by_label('Email',exact=True).fill(role+'@roles.example')
                    await page.get_by_label('Пароль',exact=True).fill(r.PASSWORD);await page.get_by_role('button',name='Войти',exact=True).click()
                    await expect(page.get_by_role('button',name='Я учусь',exact=True)).to_be_visible(timeout=90000)
                    await page.goto(r.BASE+'/board/'+ident)
                await expect(page.locator('section.board')).to_be_visible(timeout=90000)
                await page.locator('.zoom-value:visible').first.click()
                await page.locator('[data-interface-control="pen"]:visible').first.click()
                await page.locator('.lektrus-ink-width-button[title="12 px"]:visible').first.click()
            await asyncio.gather(*(join(p,n) for p,n in zip(pages,('owner','learner','guest'))))
            access=await members()
            student_id=next(x['user_id'] for x in access if x['email']=='learner@roles.example')
            guest_id=next(x['user_id'] for x in access if x['name']=='Role-edge guest')
            owner_id=(await read())['updated_by']
            print('three real sessions ready',flush=True)
            async def screen(page,world):
                return await page.evaluate("""p=>{const w=document.querySelector('.world'),t=w.getBoundingClientRect(),z=new DOMMatrix(getComputedStyle(w).transform).a;return p.map(([x,y])=>[t.left+x*z,t.top+y*z])}""",world)
            async def begin(page,x,y):
                await page.mouse.move(*(await screen(page,[(x,y)]))[0]);await page.mouse.down()
            async def move(page,x,y):
                await page.mouse.move(*(await screen(page,[(x,y)]))[0],steps=12)
            async def pen(page,y):
                await page.locator('[data-interface-control="pen"]:visible').first.click()
                await begin(page,325,y);await move(page,570,y);await page.mouse.up()
            def user_items(row,uid):return [obj for obj in row['document']['items'] if obj.get('createdBy')==uid]
            def spans(row,uid):
                # Pixel-independent test on horizontal pen lines only.
                return [(obj['id'],min(obj['x']+p['x'] for p in obj['points']),max(obj['x']+p['x'] for p in obj['points'])) for obj in user_items(row,uid) if obj.get('kind')=='pen']
            async def px(page,x,y):return await r.ink_pixels(page,[{'x':x,'y':y}])
            async def both(pages,x,y):
                return await asyncio.gather(*(px(p,x,y) for p in pages))
            def unchanged(row,uid,existing):
                return {i['id']:i for i in user_items(row,uid)}==existing
            async def cap(uid):
                row=await read();return {i['id']:i for i in user_items(row,uid)}
            async def role_change(uid,role):
                response=await client.patch(uri+'/members/'+uid,json={'role':role,'participant_role':'student' if role=='editor' else 'observer'})
                response.raise_for_status()
            # First allowed student prefix is delivered and committed during a
            # held gesture. Downgrade succeeds in the API BEFORE later moves.
            await begin(student,300,300);await move(student,470,300)
            await wait(read,lambda row:any(hi>=468 for _,lo,hi in spans(row,student_id)),'student authorized held prefix durably written')
            await wait(lambda:both((owner,guest),410,300),lambda masks:masks==[[True],[True]],'student permitted prefix on both peers')
            # Gate the authoritative viewer roster until the client has locally
            # painted a new extension which the server did NOT accept.
            gate["delay"]=True
            await role_change(student_id,'viewer')
            student_before=await cap(student_id)
            before=await read()
            await move(student,700,300)
            await wait(lambda:px(student,640,300),lambda masks:masks==[True],'locally painted denied suffix')
            await wait(lambda:asyncio.sleep(0,result=len(held_viewer)),lambda count:count>0,'own viewer roster intercepted')
            await asyncio.sleep(.8)
            row=await read()
            assert row["version"]==before["version"] and unchanged(row,student_id,student_before), "denied extension reached server"
            assert await both((owner,guest),640,300)==[[False],[False]]
            print('delayed roster: denied suffix visible only in student, confirmed prefix unchanged',flush=True)
            gate["delay"]=False
            for send in held_viewer:send()
            await expect(student.locator('[data-interface-control="pen"]:visible')).to_have_count(0,timeout=30000)
            await student.mouse.up()
            async def archives():
                return await student.evaluate(r.working_copy_probe("""async ([id,uid])=>{
                  const key='lesson-board.document.v1.board.'+id+'.account.'+uid;
                  const values=await Promise.all([readWorkingCopyKey(key+'.permission-recovery'),readWorkingCopyKey(key),
                    readWorkingCopyKey(key+'.permission-hold')]);
                  return {archive:values[0],copy:values[1],hold:values[2],fallback:localStorage.getItem(key+'.permission-recovery')};
                }"""),[ident,student_id])
            def proof(state):
                if not state or state["hold"] not in (None,"0") or not state["copy"]:return False
                try:
                    current=json.loads(state["copy"])
                    if '__lektrusDraft' in current:return False
                    saved=[entry["raw"] for val in (state["archive"],state["fallback"]) if val for entry in json.loads(val)["entries"]]
                    return any(any(obj.get("kind")=="pen" and max(obj["x"]+p["x"] for p in obj["points"])>=630
                       for obj in json.loads(raw)["items"]) for raw in saved)
                except (TypeError,ValueError,KeyError):return False
            archived=await wait(archives,proof,'private archive contains locally denied suffix, ordinary copy is clean')
            await wait(lambda:px(student,640,300),lambda masks:masks==[False],'viewer authoritative full snapshot')
            assert await px(student,410,300)==[True], 'accepted student prefix lost locally'
            print('viewer role switched without reload; separate archive stored, confirmed prefix retained',flush=True)
            row=await read();assert row["version"]==before["version"],"cutoff changed server revision"
            prior={i['id']:i for i in row['document']['items']}
            # No peer writes or revision changes between role transitions.
            # A same-version regrant MUST still perform full reconcile.
            await role_change(student_id,'editor')
            await expect(student.locator('[data-interface-control="pen"]:visible').first).to_be_visible(timeout=35000)
            await asyncio.sleep(1.0)
            row=await read()
            assert row["version"]==before["version"] and row["document"]["items"]==before["document"]["items"], "old denied suffix auto-replayed"
            assert await both((student,owner),640,300)==[[False],[False]]
            assert proof(await archives()),"archive disappeared after regrant"
            print('same-revision regrant: no stale suffix replay, archive preserved',flush=True)
            await student.locator('[data-interface-control="pen"]:visible').first.click()
            await student.locator('.lektrus-ink-width-button[title="12 px"]:visible').first.click()
            await pen(student,500)
            row=await wait(read,lambda row:any(i['y']>465 for i in user_items(row,student_id)),'newly authorized learner mark persisted')
            await wait(lambda:both((owner,student,guest),450,500),lambda p:p==[[True],[True],[True]],'fresh authorized mark visible')
            items={i['id']:i for i in row['document']['items']}
            assert all(items.get(k)==v for k,v in prior.items()), 'some accepted objects changed during regrant/new stroke'
            assert await both((owner,student,guest),640,300)==[[False],[False],[False]]
            print('PASS: delayed own-role cutoff, private archived denied suffix, exact confirmed prefix, same-revision regrant and fresh edits.',flush=True)
        finally:await browser.close()

if __name__=='__main__':asyncio.run(main())
