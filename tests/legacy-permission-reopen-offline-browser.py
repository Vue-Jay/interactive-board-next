"""One real browser tests the actual App restart after a durable hold,
and the ordinary offline path with no membership transition. Local QA only."""
import asyncio,json,os,time,importlib.util
from pathlib import Path
from urllib.parse import urlsplit
import httpx
from playwright.async_api import async_playwright,expect
HERE=Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('participant_roles_browser',str(HERE/'participant-roles-browser.py'))
r=importlib.util.module_from_spec(s);s.loader.exec_module(r)

def guard():
    for url in (r.BASE,r.API,os.environ.get('DATABASE_URL','')):
        if urlsplit(url).hostname not in {'localhost','127.0.0.1','::1'}:raise RuntimeError('Disposable localhost only')
    if not urlsplit(os.environ.get('DATABASE_URL','')).path.endswith('_qa') or os.getenv('LEKTRUS_DISPOSABLE_QA_DB')!='1':
        raise RuntimeError('Dedicated *_qa database required')

async def wait(fn,valid,desc,seconds=35):
    end=time.monotonic()+seconds
    while True:
        result=await fn()
        if valid(result):return result
        if time.monotonic()>end:raise AssertionError(f'{desc}: last {str(result)[:800]}')
        await asyncio.sleep(.2)

def stroke(id,uid,x,y,w=170):
    return {'id':id,'kind':'pen','x':x,'y':y,'width':w,'height':12,'text':'','color':'#202124','weight':12,
            'points':[{'x':0,'y':1},{'x':w,'y':1}],'createdBy':uid}

async def main():
    guard();await r.seed();ident=r.setup_board();uri=f'/api/v1/boards/{ident}';url=uri+'/document'
    async with httpx.AsyncClient(base_url=r.API,headers=r.headers('owner')) as client,async_playwright() as pw:
        async def read():
            rr=await client.get(url);rr.raise_for_status();return rr.json()
        access=(await client.get(uri+'/access')).json()['members']
        student_id=next(x['user_id'] for x in access if x['email']=='learner@roles.example')
        owner_id=(await read())['updated_by']
        prefix=stroke('qa-permission-confirmed-prefix',student_id,300,300)
        denied={**prefix,'width':400,'points':[{'x':0,'y':1},{'x':400,'y':1}]}
        initial=await read()
        async with httpx.AsyncClient(base_url=r.API,headers=r.headers('learner')) as learner:
            res=await learner.patch(url,json={'expected_version':initial['version'],'delta':{'items':{'upsert':[prefix]}}})
            res.raise_for_status()
        server=await read();assert len(server['document']['items'])==1
        accepted={i['id']:i for i in server['document']['items']}
        # Represents a crash after a marked cutoff, BEFORE the separate
        # IndexedDB archive and authoritative acceptance finish.
        raw=json.dumps({**server['document'],'items':[denied],'__lektrusDraft':{'base':server['document'],'version':server['version']}})
        otherRaw=json.dumps({'untouched':'other-account'})
        browser=await pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--renderer-process-limit=2'])
        try:
            ctx=await browser.new_context(viewport={'width':1000,'height':900},service_workers='block')
            page=await ctx.new_page()
            await page.add_init_script('''(()=>{const W=WebSocket;window.qaLinks=[];window.qaBlocked=false;
              window.WebSocket=class extends W {constructor(url,...rest){
                if(window.qaBlocked&&String(url).includes('/events'))throw Error('QA ordinary network outage');
                super(url,...rest);if(String(url).includes('/events'))window.qaLinks.push(this);
              }};
            })()''')
            await page.goto(r.BASE+'/app'); await page.get_by_label('Email',exact=True).fill('learner@roles.example')
            await page.get_by_label('Пароль',exact=True).fill(r.PASSWORD);await page.get_by_role('button',name='Войти',exact=True).click()
            await expect(page.get_by_role('button',name='Я учусь',exact=True)).to_be_visible(timeout=90000)
            await page.evaluate(r.working_copy_probe("""async ({id,student,owner,raw,otherRaw})=>{
              const key='lesson-board.document.v1.board.'+id+'.account.';
              await writeWorkingCopy(key+student,raw);
              await writeWorkingCopy(key+student+'.permission-hold','qa-persisted-cutoff');
              await writeWorkingCopy(key+owner,otherRaw);
            }"""),{'id':ident,'student':student_id,'owner':owner_id,'raw':raw,'otherRaw':otherRaw})
            async def storage():
                return await page.evaluate(r.working_copy_probe("""async ({id,student,owner})=>{
                  const key='lesson-board.document.v1.board.'+id+'.account.';
                  const values=await Promise.all([readWorkingCopyKey(key+student),readWorkingCopyKey(key+student+'.permission-hold'),
                     readWorkingCopyKey(key+student+'.permission-recovery'),readWorkingCopyKey(key+owner)]);
                  return {copy:values[0],hold:values[1],archive:values[2],other:values[3],fallback:localStorage.getItem(key+student+'.permission-recovery')};
                }"""),{'id':ident,'student':student_id,'owner':owner_id})
            def private_archive(state):
                if not state['archive']:return False
                return raw in [entry['raw'] for entry in json.loads(state['archive'])['entries']] and state['other']==otherRaw
            def sealed(state):
                return private_archive(state) and state['hold'] in (None,'0') and state['copy'] and '__lektrusDraft' not in json.loads(state['copy'])
            async def px(x,y):return await r.ink_pixels(page,[{'x':x,'y':y}])
            path=r.BASE+'/board/'+ident
            await page.goto(path)
            await expect(page.locator('section.board')).to_be_visible(timeout=90000)
            await expect(page.locator('[data-interface-control="pen"]:visible').first).to_be_visible(timeout=30000)
            await wait(storage,sealed,'persisted hold archived on opening')
            assert await px(410,301)==[True] and await px(640,301)==[False]
            current=await read();assert current['version']==server['version'] and {i['id']:i for i in current['document']['items']}==accepted
            print('REOPEN FROM CRASH: hold+dirty envelope archived before App replay; confirmed prefix, exact revision and foreign account preserved',flush=True)
            await page.reload();await expect(page.locator('section.board')).to_be_visible(timeout=90000)
            await expect(page.locator('[data-interface-control="pen"]:visible').first).to_be_visible(timeout=30000)
            assert sealed(await storage())
            assert await px(640,301)==[False] and await px(410,301)==[True]
            assert (await read())['version']==server['version']
            print('REOPEN AGAIN: clean authoritative board and archive persisted',flush=True)
            # Ordinary outage, same edit permission, must keep normal pending
            # envelope rather than retire it. Peer update uses real API.
            await page.locator('.zoom-value:visible').first.click()
            await page.locator('[data-interface-control="pen"]:visible').first.click()
            await page.locator('.lektrus-ink-width-button[title="12 px"]:visible').first.click()
            await page.wait_for_function('qaLinks.some(s=>s.readyState===1)',timeout=20000)
            await page.evaluate("()=>{qaBlocked=true;for(const s of qaLinks)if(s.readyState<=1)s.close(4000,'QA ordinary network outage')}")
            await page.wait_for_function('qaLinks.every(s=>s.readyState===3)',timeout=10000)
            await ctx.set_offline(True);await page.wait_for_function('navigator.onLine===false')
            coords=await page.evaluate("""p=>{const w=document.querySelector('.world'),t=w.getBoundingClientRect(),z=new DOMMatrix(getComputedStyle(w).transform).a;return p.map(([x,y])=>[t.left+x*z,t.top+y*z])}""",[[325,500],[570,500]])
            await page.mouse.move(*coords[0]);await page.mouse.down();await page.mouse.move(*coords[1],steps=12);await page.mouse.up()
            await wait(lambda:px(450,500),lambda p:p==[True],'ordinary offline new ink visible')
            pending=await wait(storage,lambda s:private_archive(s) and s['hold'] in (None,'0') and s['copy'] and '__lektrusDraft' in json.loads(s['copy']),'ordinary draft remains in replayable working copy')
            assert pending['archive'] and raw in [e['raw'] for e in json.loads(pending['archive'])['entries']]
            row=await read();assert row['version']==server['version']
            peer=stroke('qa-permission-peer-offline',owner_id,325,650,245)
            rr=await client.patch(url,json={'expected_version':row['version'],'delta':{'items':{'upsert':[peer]}}});rr.raise_for_status()
            await page.evaluate('qaBlocked=false');await ctx.set_offline(False)
            await page.wait_for_function('qaLinks.some(s=>s.readyState===1)',timeout=30000)
            final=await wait(read,lambda row:len(row['document']['items'])==3,'ordinary disconnected work restored',seconds=40)
            assert all({i['id']:i for i in final['document']['items']}.get(k)==v for k,v in accepted.items())
            await wait(lambda:px(450,651),lambda p:p==[True],'peer mark restored')
            assert await px(450,500)==[True] and await px(640,301)==[False]
            stored=await wait(storage,sealed,'ordinary copy clean after reconnection')
            assert stored['archive']==pending['archive'],'ordinary outage must not create another permission archive'
            print('OFFLINE: same participant authority, new local ink replays, peer revision reconciled, old denied suffix never returns; permission archive unchanged',flush=True)
        finally:await browser.close()

if __name__=='__main__':asyncio.run(main())
