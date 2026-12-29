"""Three isolated participant sessions: concurrent partial cuts with a guest offline.
Uses real browser input, local WebSockets, authenticated API and disposable PostgreSQL.
Checks data correctness; intentionally no wall-clock performance threshold.
"""
import asyncio, json, os, time, importlib.util
from pathlib import Path
from urllib.parse import urlsplit
import asyncpg, httpx
from playwright.async_api import async_playwright, expect
HERE=Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('participant_roles_browser',str(HERE/'participant-roles-browser.py'))
r=importlib.util.module_from_spec(s);s.loader.exec_module(r)

def guard():
    for url in (r.BASE,r.API,os.environ.get('DATABASE_URL','')):
        if urlsplit(url).hostname not in {'localhost','127.0.0.1','::1'}:
            raise RuntimeError('Only disposable localhost fixtures are allowed')
    if not urlsplit(os.environ.get('DATABASE_URL','')).path.endswith('_qa'):
        raise RuntimeError('A dedicated database named *_qa is required')
    if os.getenv('LEKTRUS_DISPOSABLE_QA_DB')!='1':
        raise RuntimeError('LEKTRUS_DISPOSABLE_QA_DB=1 required')
async def wait(fn,valid,desc,seconds=28):
    end=time.monotonic()+seconds
    while True:
        result=await fn()
        if valid(result): return result
        if time.monotonic()>end: raise AssertionError(f'{desc}: last {str(result)[:800]}')
        await asyncio.sleep(.2)

async def main():
    guard()
    c=await asyncpg.connect(os.environ['DATABASE_URL'])
    try: have=await c.fetchval("SELECT EXISTS(SELECT 1 FROM account_users WHERE email='owner@roles.example')")
    finally: await c.close()
    if not have: await r.seed()
    ident=r.setup_board(); print('three-role board',ident,flush=True)
    async with httpx.AsyncClient(base_url=r.API,headers=r.headers('owner')) as client, async_playwright() as pw:
        url=f'/api/v1/boards/{ident}/document'
        link=await client.post(f'/api/v1/boards/{ident}/share-links',json={'role':'editor','participant_role':'student','max_uses':1});link.raise_for_status()
        async def read():
            res=await client.get(url);res.raise_for_status();return res.json()
        browser=await pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
        try:
            ctx=[await browser.new_context(viewport={'width':1363,'height':936},service_workers='block') for _ in range(3)]
            pages=[await c.new_page() for c in ctx];owner,student,guest=pages
            await guest.add_init_script("""(()=>{const W=WebSocket;window.qaLinks=[];window.qaBlocked=false;window.qaAttempts=0;
              window.WebSocket=class extends W{constructor(url,...rest){
                if(String(url).includes('/events')&&window.qaBlocked){window.qaAttempts++;throw Error('QA offline');}
                super(url,...rest);if(String(url).includes('/events'))window.qaLinks.push(this);
              }};})()""")
            async def join(page,role):
                if role=='guest':
                    await page.goto(r.BASE+'/join/'+link.json()['token'])
                    await page.get_by_label('Ваше имя на доске',exact=True).fill('Third participant guest')
                    await page.get_by_role('button',name='Продолжить как гость',exact=True).click()
                else:
                    await page.goto(r.BASE+'/app'); await page.get_by_label('Email',exact=True).fill(role+'@roles.example')
                    await page.get_by_label('Пароль',exact=True).fill(r.PASSWORD);await page.get_by_role('button',name='Войти',exact=True).click()
                    await expect(page.get_by_role('button',name='Я учусь',exact=True)).to_be_visible(timeout=90000)
                    await page.goto(r.BASE+'/board/'+ident)
                await expect(page.locator('section.board')).to_be_visible(timeout=90000);await page.locator('.zoom-value:visible').first.click()
            await asyncio.gather(*(join(p,n) for p,n in zip(pages,('owner','learner','guest'))))
            await guest.wait_for_function('qaLinks.some(s=>s.readyState===1)',timeout=20000)
            async def tool(page,kind,width):
                await page.locator('[data-interface-control="'+kind+'"]:visible').first.click()
                await page.locator(f'.lektrus-ink-width-button[title="{width} px"]:visible').first.click()
                if kind=='eraser': await page.locator('[data-eraser-mode="partial"]:visible').first.click()
            async def swipe(page,x1,y1,x2,y2):
                start,end=await page.evaluate("""p=>{const w=document.querySelector('.world'), t=w.getBoundingClientRect(), z=new DOMMatrix(getComputedStyle(w).transform).a;return p.map(([x,y])=>[t.left+x*z,t.top+y*z])}""",[[x1,y1],[x2,y2]])
                await page.mouse.move(*start);await page.mouse.down()
                try: await page.mouse.move(*end,steps=24)
                finally: await page.mouse.up()
            async def pen(page,y,kind='pen'):
                await tool(page,kind,12 if kind=='pen' else 28);await swipe(page,300,y,650,y)
            ys=(300,410,510,610)
            points=[{'x':x,'y':ys[0]} for x in (350,415,495,560)]+[{'x':550,'y':y} for y in ys[1:]]
            def pixels(page):
                return r.ink_pixels(page,points)
            async def all_pixels():
                return await asyncio.gather(*(pixels(p) for p in pages))
            async def matches(mask,label):
                await wait(all_pixels,lambda observed:observed==[mask]*3,label)
            async def copies():
                return await asyncio.gather(*(p.evaluate(r.working_copy_probe("""async id=>{const raw=await readWorkingCopy(id);return raw?JSON.parse(raw).items:null}"""),ident) for p in pages))
            def spans(row):
                return [(it['id'],it.get('inkRoot'),it.get('createdBy'),it['x'],it['y'],it.get('width')) for it in row['document']['items']]
            def normalized(items):
                return json.dumps(items,sort_keys=True,ensure_ascii=False,separators=(',',':'))
            await pen(owner,ys[0]);await matches([True]*4+[False]*3,'initial teacher stroke visible at all three')
            row=await wait(read,lambda row:len(row['document']['items'])==1,'teacher stroke persisted')
            origin=row['document']['items'][0]['id'];print('initial teacher stroke persisted',row['version'],flush=True)
            await guest.evaluate("""()=>{qaBlocked=true;for(const s of qaLinks)if(s.readyState<=1)s.close(4000,'QA isolated offline')}""")
            await guest.wait_for_function('qaLinks.every(s=>s.readyState===3)',timeout=10000)
            await ctx[2].set_offline(True);await guest.wait_for_function('navigator.onLine===false')
            await asyncio.gather(tool(owner,'eraser',16),tool(student,'eraser',16),tool(guest,'marker',28))
            # Both online actors cut one root, guest edits a stale copy while isolated.
            await asyncio.gather(swipe(owner,415,245,415,355),swipe(student,495,245,495,355),swipe(guest,300,ys[3],650,ys[3]))
            await asyncio.gather(pen(owner,ys[1]),pen(student,ys[2]))
            mask=[True,False,False,True,True,True,False]
            await wait(all_pixels,lambda v:v==[mask,mask,[True,True,True,True,False,False,True]],'outage must isolate 3rd while first two converge')
            row=await wait(read,lambda row:len(row['document']['items'])==5,'three cut pieces and two online additions')
            previous={it['id']:it for it in row['document']['items']};assert len([it for it in previous.values() if it.get('inkRoot')==origin])==3,spans(row)
            print('partition verified',row['version'],'durable count',len(previous),'blocked',await guest.evaluate('qaAttempts'),flush=True)
            await guest.evaluate('qaBlocked=false');await ctx[2].set_offline(False)
            await guest.wait_for_function('qaLinks.some(s=>s.readyState===1)',timeout=20000)
            final=[True,False,False,True,True,True,True]
            await matches(final,'three users converge after reconnect without cut resurrection')
            row=await wait(read,lambda row:len(row['document']['items'])==6,'recovered independent guest mark')
            items=row['document']['items'];current={it['id']:it for it in items}
            assert all(current.get(k)==v for k,v in previous.items()),spans(row)
            added=set(current)-set(previous);assert len(added)==1;guest_id=added.pop()
            assert current[guest_id]['kind']=='marker';stable=normalized(items)
            print('rejoin verified',row['version'],'durable count',len(items),flush=True)
            history=guest.locator('.mobile-undo-redo')
            undo=history.get_by_role('button',name='Отменить',exact=True);redo=history.get_by_role('button',name='Повторить',exact=True)
            await expect(undo).to_be_enabled(timeout=10000);await undo.click()
            await matches(mask,'guest Undo must remove only its own offline mark on all three')
            row=await wait(read,lambda row:len(row['document']['items'])==5,'guest Undo persisted')
            assert {it['id']:it for it in row['document']['items']}==previous
            await expect(redo).to_be_enabled(timeout=10000);await redo.click()
            await matches(final,'guest Redo visible on three')
            row=await wait(read,lambda row:normalized(row['document']['items'])==stable,'guest Redo preserves original data and order')
            wc=await wait(copies,lambda arr:all(normalized(items)==stable for items in arr),'all three IndexedDB item arrays match durable JSON',seconds=35)
            print('Undo/Redo verified: all three persisted identical items at',row['version'],flush=True)
            # Guest fresh reload may require a new grant in this product: verify
            # reload only for the durable registered roles, guest stays connected.
            await asyncio.gather(owner.reload(),student.reload())
            for p in (owner,student):
                await expect(p.locator('section.board')).to_be_visible(timeout=90000)
            await matches(final,'reloaded registered sessions still agree with connected guest')
            row=await read();assert normalized(row['document']['items'])==stable
            print('PASS: 3 isolated browser contexts; actual guest outage; 2 simultaneous cuts; 3 independent writes; safe Undo/Redo; exact durable items and local copies; reload.',flush=True)
        finally:await browser.close()

if __name__=='__main__': asyncio.run(main())
