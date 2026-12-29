"""Owner, registered student and guest: revoke/downgrade during held gestures.
Disposable localhost only. Delays affect real WebSocket transport; HTTP and DB
are real. This verifies authority at the cutoff and retention of accepted work.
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
                        loop.call_later(delay,send)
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
            await role_change(student_id,'viewer')
            student_before=await cap(student_id)
            cutoff=time.monotonic()
            # Keep pointer held until the open editor receives authenticated
            # presence reflecting the new role. It must retire the gesture
            # and hide authoring controls without reopening the document.
            await expect(student.locator('[data-interface-control="pen"]:visible')).to_have_count(0,timeout=30000)
            assert await px(student,410,300)==[True], 'accepted student prefix lost locally on downgrade'
            print('active held gesture downgraded: editor tool gone, local accepted prefix retained',flush=True)
            await asyncio.gather(move(student,750,300),pen(guest,430),pen(owner,500))
            await student.mouse.up()
            row=await wait(read,lambda row:len(user_items(row,guest_id))>=1 and len(user_items(row,owner_id))>=1,'other two participants continue writing')
            await asyncio.sleep(2)
            row=await read()
            assert unchanged(row,student_id,student_before),('downgraded participant changed durable prefix',spans(row,student_id))
            print('student prefix preserved, both other authorized writes saved',row['version'],flush=True)
            assert await both((owner,guest),700,300)==[[False],[False]],'new denied stroke visible in peers'
            await wait(lambda:both((owner,guest),450,500),lambda p:p==[[True],[True]],'unaffected owner gesture')
            denied=[t[2] for t in instruments['student'] if t[0]>cutoff and t[1]=='received' and (t[2].get('type')=='event_error' or t[2].get('status')==403)]
            student_tool=await student.locator('[data-interface-control="pen"]:visible').count()
            assert student_tool==0
            assert await px(student,700,300)==[False], 'held gesture continued painting after viewer UI confirmed'
            print('DOWNGRADE: retained exact prefix, denied frames',Counter(x.get('reason') or x.get('status') for x in denied),'viewer visible pen controls',student_tool,flush=True)
            # Observer should eventually see peers' new work even after local
            # permission errors. Report UI control mismatch independently.
            await wait(lambda:both([student],450,500),lambda p:p==[[True]],'observer receives subsequent authorized owner mark')
            print('observer received subsequent owner mark',flush=True)
            # Revoke guest while holding their second gesture; already accepted
            # gesture prefix is never lost. Guest may retain their old local
            # view, but is no longer authorized to receive or send board data.
            await begin(guest,300,620);await move(guest,470,620)
            await wait(read,lambda row:any(i['y']>590 for i in user_items(row,guest_id)),'guest permitted held prefix persisted')
            await wait(lambda:both([owner],410,620),lambda masks:masks==[[True]],'guest permitted prefix visible')
            rr=await client.delete(uri+'/members/'+guest_id);rr.raise_for_status()
            guest_before=await cap(guest_id)
            cutoff2=time.monotonic()
            await asyncio.gather(move(guest,750,620),pen(owner,710))
            await guest.mouse.up()
            await wait(read,lambda row:any(i['y']>675 for i in user_items(row,owner_id)),'owner new mark retained after revoke')
            await asyncio.sleep(2)
            row=await read()
            assert unchanged(row,guest_id,guest_before),('revoked guest changed durable prefix',spans(row,guest_id))
            assert await px(owner,700,620)==[False],'old guest extension reached owner'
            assert await px(guest,450,710)==[False],'new owner mark leaked to revoked guest'
            assert await px(owner,410,620)==[True],'previously accepted guest prefix lost'
            print('REVOKE: exact prefix retained, no fresh guest write, no new owner work delivered to removed guest',flush=True)
            # Retain exact currently committed authorized objects through
            # restoration of the registered user's edit grant and a fresh draw.
            before_restore={i['id']:i for i in row['document']['items']}
            await role_change(student_id,'editor')
            # Permission restoration must update the already-mounted
            # viewer; it should not need a browser/tab reload.
            await expect(student.locator('[data-interface-control="pen"]:visible').first).to_be_visible(timeout=35000)
            await student.locator('[data-interface-control="pen"]:visible').first.click()
            await student.locator('.lektrus-ink-width-button[title="12 px"]:visible').first.click()
            print('registered editor restored without reload',flush=True)
            await pen(student,780)
            row=await wait(read,lambda row:any(i['y']>745 for i in user_items(row,student_id)),'newly authorized learner mark persisted')
            await wait(lambda:both((owner,student),450,780),lambda p:p==[[True],[True]],'newly authorized mark visible')
            items={i['id']:i for i in row['document']['items']}
            # A user retaining a local draft after denial is expected current
            # behavior; report if it was merged when re-authorized.
            assert all(items.get(k)==v for k,v in before_restore.items()), 'some accepted objects changed during regrant/new stroke'
            assert await px(owner,700,300)==[False], 'post-confirmation move was erroneously retained'
            print('regrant: all prior authorized items retained byte-exact',flush=True)
            print('PASS: authority cutoff for 3 active roles; accepted data and authorized work recovered.',flush=True)
        finally:await browser.close()

if __name__=='__main__':asyncio.run(main())
