"""Real UI and durable state of Legacy study objects and links.
Same isolated API/PG environment as participant-roles-browser.py.
"""
import asyncio, importlib.util, os, re, time
from pathlib import Path
from urllib.parse import urlparse
import httpx
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('participant_roles',Path(__file__).with_name('participant-roles-browser.py'))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)

def main():
    if os.getenv("LEKTRUS_DISPOSABLE_QA_DB")!="1" or any(urlparse(s).hostname not in ("localhost","127.0.0.1","::1") for s in (r.BASE,r.API,os.environ["DATABASE_URL"])):
        raise SystemExit("Local disposable database and API required")
    async def ensure_seed():
        import asyncpg
        c=await asyncpg.connect(os.environ['DATABASE_URL'])
        try: exists=await c.fetchval("SELECT EXISTS(SELECT 1 FROM account_users WHERE email=$1)",'owner@roles.example')
        finally:await c.close()
        if not exists:await r.seed()
    asyncio.run(ensure_seed())
    ident=r.setup_board();path='/board/'+ident
    with httpx.Client(base_url=r.API,headers=r.headers('owner')) as api,sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-extensions'])
        t,s=[browser.new_context(viewport={'width':1240,'height':800},service_workers='block').new_page() for _ in range(2)]
        partner=os.getenv('LEKTRUS_QA_PARTNER','learner')
        if partner not in ('learner','guest'): raise ValueError('Unknown QA partner role')
        for page,who in [(t,'owner'),(s,partner)]:
            page.set_default_timeout(12000)
            if who=='guest':
                link=api.post(f'/api/v1/boards/{ident}/share-links',json={'role':'editor','participant_role':'student','max_uses':1})
                link.raise_for_status()
                page.goto(r.BASE+'/join/'+link.json()['token'])
                page.get_by_label('Ваше имя на доске',exact=True).fill('Local guest QA')
                page.get_by_role('button',name='Продолжить как гость',exact=True).click()
                expect(page.locator('.student-board-mode')).to_have_text('Гость · ученик',timeout=60000)
            else:
                r.login(page,who);page.goto(r.BASE+path)
            expect(page.locator('section.board')).to_be_visible(timeout=90000)
            page.locator('.zoom-value:visible').first.click()
        print('PARTNER',partner,flush=True)
        def server():
            rec=api.get('/api/v1/boards/'+ident+'/document');rec.raise_for_status()
            return rec.json()['document']['items']
        def wait_server(predicate,why):
            end=time.monotonic()+15
            while time.monotonic()<end:
                items=server()
                if predicate(items):return items
                t.wait_for_timeout(100)
            raise AssertionError(why+'; '+repr([(x['kind'],x.get('text','')[:30],x['x'],x['y']) for x in items]))
        def byid(items,id):
            return next((i for i in items if i['id']==id),{})
        def obj(page,id):return page.locator(f'.board-object[data-object="{id}"]')
        def check_copy(id,props):
            for page in [t,s]:
                page.wait_for_function(r.working_copy_probe("""async ({ident,id,props})=>{
                  const raw=await readWorkingCopy(ident);if(!raw)return false;
                  const item=JSON.parse(raw).items.find(i=>i.id===id);
                  return !!item&&Object.entries(props).every(([k,v])=>JSON.stringify(item[k])===JSON.stringify(v))
                }"""),arg={'ident':ident,'id':id,'props':props},timeout=15000)
        def midpoint(page,id):
            b=obj(page,id).bounding_box();return (b['x']+b['width']/2,b['y']+b['height']/2)
        def reset():
            # UI deletion of only the objects this test created.
            t.keyboard.press('v');t.keyboard.press('Control+a');t.keyboard.press('Delete')
            wait_server(lambda a:len(a)==0,'Teacher delete did not persist')
            expect(s.locator('.board-object')).to_have_count(0,timeout=15000)
        def select(page):page.locator('[data-interface-control="select"]:visible').first.click()
        def create(page,letter,kind):
            select(page);page.keyboard.press(letter)
            expect(page.locator('section.board')).to_have_class(re.compile(r'\bboard-tool-'+kind+r'\b'))
            box=page.locator('section.board').bounding_box();x=box['x']+box['width']*.52;y=box['y']+box['height']*.48
            page.mouse.click(x,y)
        def one(kind):
            items=wait_server(lambda a:any(i['kind']==kind for i in a),kind+' missing')
            item=next(i for i in items if i['kind']==kind)
            for p in (t,s):expect(obj(p,item['id'])).to_be_visible(timeout=15000)
            return item
        def persisted(id,props):
            state=wait_server(lambda a:all(byid(a,id).get(k)==v for k,v in props.items()),repr(props)+' not persisted')
            check_copy(id,props)
            return byid(state,id)
        def denied_tool(shortcut,kind):
            select(s);s.keyboard.press(shortcut)
            # Keyboard shortcuts and not just the toolbar must respect this role.
            expect(s.locator('section.board')).not_to_have_class(re.compile(r'\bboard-tool-'+kind+r'\b'))
        # Table is a teaching definition, not an unrestricted pupil draft.
        denied_tool('b','table');create(t,'b','table')
        dialog=t.locator('.table-editor-modal');expect(dialog).to_be_visible()
        dialog.locator('.table-editor-grid textarea').first.fill('Local live table')
        table=one('table');expect(obj(s,table['id'])).to_contain_text('Local live table',timeout=15000)
        dialog.locator('.table-editor-footer .primary').click()
        saved=wait_server(lambda a:byid(a,table['id']).get('tableCells',[''])[0]=='Local live table','Table save missing')
        cells=byid(saved,table['id'])['tableCells'];check_copy(table['id'],{'tableCells':cells})
        select(s);obj(s,table['id']).dblclick(position={'x':40,'y':40})
        expect(s.locator('.table-editor-modal')).to_have_count(0)
        expect(s.locator('button[title="Редактировать таблицу"]:visible')).to_have_count(0)
        print('PASS table live delivery and correct teacher-only editor access',flush=True)
        reset()
        # Shared sticky note is intentionally drawn on rather than typed into.
        create(s,'s','sticky')
        sticky=one('sticky');sid=sticky['id']
        s.locator('[data-interface-control="pen"]:visible').first.click()
        x,y=midpoint(s,sid)
        s.mouse.move(x-35,y-15);s.mouse.down();s.mouse.move(x+35,y+15,steps=10);s.mouse.up()
        st=wait_server(lambda a:bool(byid(a,sid).get('stickerInk')),'Sticker-local ink not saved')
        ink=byid(st,sid)['stickerInk'];check_copy(sid,{'stickerInk':ink})
        for page in (t,s):expect(obj(page,sid).locator('.sticker-ink-layer [data-sticker-ink]')).to_have_count(len(ink))
        print('PASS pupil sticky with local pen marks in both rendered notes and persisted copies',flush=True)
        reset()
        for letter,kind,field,answer,control,label in [
            ('k','checklist','checklistDone',[True],'.checklist-box','Local task'),
            ('g','quiz','quizSelected',0,'.quiz-option','Local quiz'),
            ('j','flashcard','flashcardFlipped',True,'.flashcard-flip-button','Local front'),
            ('u','cover','coverOpen',True,'.cover-toggle',''),
            ('l','linkmedia','mediaTitle','Local web link','.link-web-card','Local web link'),
        ]:
            denied_tool(letter,kind);create(t,letter,kind)
            if kind=='checklist':
                dialog=t.locator('.checklist-editor-modal');dialog.locator('.checklist-title-input input').fill(label)
                dialog.locator('.checklist-editor-row input[placeholder="Пункт 1"]').fill('Local instruction');dialog.locator('.checklist-editor-footer .primary').click()
            elif kind=='quiz':
                dialog=t.locator('.quiz-editor-modal');dialog.locator('textarea[placeholder="Введите вопрос…"]').fill(label)
                dialog.locator('input[placeholder="Вариант A"]').fill('Yes');dialog.locator('input[placeholder="Вариант B"]').fill('No');dialog.locator('.quiz-editor-footer .primary').click()
            elif kind=='flashcard':
                dialog=t.locator('.flashcard-editor-modal');dialog.locator('textarea').nth(0).fill(label)
                dialog.locator('textarea').nth(1).fill('Local back');dialog.locator('.flashcard-editor-footer .primary').click()
            elif kind=='linkmedia':
                dialog=t.locator('.link-media-dialog');dialog.locator('input').first.fill('https://example.test/lesson')
                dialog.locator('input').nth(1).fill(label);dialog.locator('.boards-create').click()
            item=one(kind);id=item['id']
            if label:expect(obj(s,id)).to_contain_text(label,timeout=15000)
            if kind=='cover':
                expect(obj(s,id).locator(control)).to_have_count(0)
                obj(t,id).locator(control).click();persisted(id,{field:answer})
                expect(obj(s,id).locator('.cover-view')).to_have_class(re.compile(r'\bopen\b'))
            elif kind=='linkmedia':
                expect(obj(s,id).locator('a')).to_have_attribute('href','https://example.test/lesson')
                persisted(id,{field:answer,'mediaUrl':'https://example.test/lesson'})
            else:
                obj(s,id).locator(control).first.click();persisted(id,{field:answer})
                if kind=='flashcard':expect(obj(t,id)).to_contain_text('Local back')
                elif kind=='checklist':expect(obj(t,id).locator('.checklist-row.done')).to_have_count(1)
                elif kind=='quiz':expect(obj(t,id).locator('.quiz-option').first).to_have_class(re.compile(r'\bselected\b'))
            # Real reload of the recipient, then compare the independently persisted payload.
            saved=byid(server(),id)
            s.reload();expect(s.locator('section.board')).to_be_visible(timeout=60000)
            expect(obj(s,id)).to_be_visible(timeout=15000)
            check_copy(id,{field:answer})
            assert byid(server(),id)==saved
            print('PASS '+kind+' native UI creation, allowed role action, reload and persisted response',flush=True)
            reset()
        browser.close()
if __name__=='__main__':main()
