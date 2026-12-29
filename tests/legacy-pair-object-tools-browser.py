"""Two independent role sessions against a real, local disposable Legacy DB.
Run with the same env as tests/participant-roles-browser.py.
LEKTRUS_QA_PARTNER=guest exercises a real signed invitation instead.
This script intentionally doesn't write assets/documents behind the editor.
"""
import asyncio, importlib.util, os, re, struct, time, zlib
from pathlib import Path
from urllib.parse import urlparse
import httpx
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('participant_roles',Path(__file__).with_name('participant-roles-browser.py'))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)

def main():
    if os.getenv("LEKTRUS_DISPOSABLE_QA_DB")!="1" or any(urlparse(s).hostname not in ("localhost","127.0.0.1","::1") for s in (r.BASE,r.API,os.environ["DATABASE_URL"])):
        raise SystemExit("Local disposable database and API required")
    # Seed only the disposable fixture, never existing users in a real app.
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
            page.set_default_timeout(20000)
            if who=='guest':
                link=api.post(f'/api/v1/boards/{ident}/share-links',json={'role':'editor','participant_role':'student','max_uses':1})
                link.raise_for_status()
                page.goto(r.BASE+'/join/'+link.json()['token'])
                page.get_by_label('Ваше имя на доске',exact=True).fill('Local guest QA')
                page.get_by_role('button',name='Продолжить как гость',exact=True).click()
                expect(page.locator('.student-board-mode')).to_have_text('Гость · ученик',timeout=60000)
            else:
                r.login(page,who);page.goto(r.BASE+path)
            expect(page.locator("section.board")).to_be_visible(timeout=90000)
            page.locator('.zoom-value:visible').first.click()
        for i,p in enumerate((t,s)):p.on('crash',lambda _,i=i:print('CHROMIUM RENDERER CRASH',i,flush=True))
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
        def byid(items,ident):
            return next((i for i in items if i['id']==ident),{})
        def obj(page,id):return page.locator(f'.board-object[data-object="{id}"]')
        def both(id):
            for page in [t,s]:expect(obj(page,id)).to_be_visible(timeout=15000)
        def midpoint(page,id):
            box=obj(page,id).bounding_box();return (box['x']+box['width']/2,box['y']+box['height']/2)
        def create_text(page,x,y,label):
            page.keyboard.press('t');expect(page.locator('section.board')).to_have_class(re.compile(r'\bboard-tool-text\b'))
            point=page.evaluate("""([x,y])=>{for(let r=0;r<=150;r+=12)for(const [dx,dy] of [[0,r],[r,0],[-r,0],[0,-r]]){const a=x+dx,b=y+dy,e=document.elementFromPoint(a,b);if(e&&e.closest('section.board')&&!e.closest('button,input,textarea,.board-object,nav,aside,[role="group"],[role="toolbar"],[data-board-interactive]'))return [a,b]}throw Error('No empty board point')}""",[x,y])
            page.mouse.click(*point)
            field=page.locator('.board-object textarea:visible');expect(field).to_be_visible()
            field.fill(label);field.press('Control+Enter')
            items=wait_server(lambda a:any(i.get('text')==label for i in a),'Text did not save')
            id=next(i['id'] for i in items if i.get('text')==label);both(id)
            for p in (t,s):expect(obj(p,id)).to_contain_text(label)
            return id
        tx=create_text(t,480,340,'Local two-browser QA');print('PASS teacher text creation, exact value on pupil and server',flush=True)
        tx2=create_text(s,520,550,'Independent pupil text')
        print('PASS pupil text creation and delivery to teacher',flush=True)
        s.keyboard.press('r')
        picker=s.locator('.lektrus-figures-floating')
        expect(picker).to_be_visible();picker.locator('button[title="Треугольник"]').click()
        s.mouse.click(830,340)
        items=wait_server(lambda a:any(i['kind']=='shape' and i.get('shapeType')=='triangle' for i in a),'Triangle did not save')
        tri=next(i['id'] for i in items if i['kind']=='shape');both(tri);print('PASS pupil triangle, teacher receives native object',flush=True)
        # Native shift selection and pointer drag; both IDs should have the same delta,
        # without touching the unrelated pupil text.
        t.keyboard.press('v');a=midpoint(t,tx);b=midpoint(t,tri)
        t.mouse.click(*a);t.keyboard.down('Shift');t.mouse.click(*b);t.keyboard.up('Shift')
        before={i['id']:(i['x'],i['y']) for i in server()}
        t.mouse.move(*b);t.mouse.down();t.mouse.move(b[0]+74,b[1]+40,steps=8);t.mouse.up()
        moved=wait_server(lambda a:all(byid(a,k) and abs(byid(a,k)['x']-before[k][0])>30 for k in (tx,tri)),'Group drag did not move both selected objects')
        diff=lambda k:(round(byid(moved,k)['x']-before[k][0],3),round(byid(moved,k)['y']-before[k][1],3))
        assert diff(tx)==diff(tri) and diff(tx2)==(0,0),(diff(tx),diff(tri),diff(tx2))
        for id in (tx,tri):
            t.wait_for_function("""([id,x,y])=>{const el=document.querySelector('[data-object="'+id+'"]'); return el&&Math.abs(parseFloat(el.style.left)-x)<1&&Math.abs(parseFloat(el.style.top)-y)<1}""",arg=[id,byid(moved,id)['x'],byid(moved,id)['y']])
            s.wait_for_function("""([id,x,y])=>{const el=document.querySelector('[data-object="'+id+'"]'); return el&&Math.abs(parseFloat(el.style.left)-x)<1&&Math.abs(parseFloat(el.style.top)-y)<1}""",arg=[id,byid(moved,id)['x'],byid(moved,id)['y']])
        print('PASS two-object pointer drag; equal native delta for both, unrelated object unchanged',diff(tx),flush=True)
        def chunk(tag,data):
            return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data)&0xffffffff)
        png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',24,16,8,2,0,0,0))+chunk(b'IDAT',zlib.compress((b'\0'+b'\x15\x66\xbb'*24)*16))+chunk(b'IEND',b'')
        s.locator('input[aria-label="Добавить фото или PDF"]').set_input_files({'name':'QA_tools.png','mimeType':'image/png','buffer':png})
        expect(t.locator('.teacher-media-request-head')).to_contain_text('QA_tools.png',timeout=20000)
        assert not any(i['kind']=='image' for i in server())
        t.locator('.teacher-media-request-actions button.approve').click()
        items=wait_server(lambda a:any(i['kind']=='image' for i in a),'Approved attachment missing')
        img=next(i['id'] for i in items if i['kind']=='image');both(img)
        for p in (s,t):
            p.wait_for_function("""id=>Array.from(document.querySelectorAll('[data-object="'+id+'"] img')).some(i=>i.complete&&i.naturalWidth>0)""",arg=img)
        print('PASS photo pending before approval, both participants decode uploaded PNG after approval',flush=True)
        def make_pdf():
            streams=[b"0.1 0.4 0.8 rg 10 10 180 180 re f",b"0.8 0.2 0.1 rg 10 10 180 180 re f"]
            objects=[b"<< /Type /Catalog /Pages 2 0 R >>",
                     b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
                     b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 5 0 R >>",
                     b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 6 0 R >>"]
            objects += [b"<< /Length "+str(len(stream)).encode()+b" >>\nstream\n"+stream+b"\nendstream" for stream in streams]
            out=b"%PDF-1.4\n";offsets=[0]
            for index,obj in enumerate(objects,1):
                offsets.append(len(out));out+=str(index).encode()+b" 0 obj\n"+obj+b"\nendobj\n"
            xref=len(out)
            out+=b"xref\n0 "+str(len(offsets)).encode()+b"\n0000000000 65535 f \n"
            out+=b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets[1:])
            return out+b"trailer\n<< /Size "+str(len(offsets)).encode()+b" /Root 1 0 R >>\nstartxref\n"+str(xref).encode()+b"\n%%EOF\n"
        s.locator('input[aria-label="Добавить фото или PDF"]').set_input_files({'name':'QA_tools.pdf','mimeType':'application/pdf','buffer':make_pdf()})
        expect(t.locator('.teacher-media-request-head')).to_contain_text('QA_tools.pdf',timeout=20000)
        assert not any(i['kind']=='pdf' for i in server())
        t.locator('.teacher-media-request-actions button.approve').click()
        items=wait_server(lambda a:any(i['kind']=='pdf' for i in a),'Approved PDF missing')
        pdf=next(i['id'] for i in items if i['kind']=='pdf');both(pdf)
        for actor in (s,t):
            actor.keyboard.press('v')
            # Selection-dependent controls belong to the selected PDF, not all PDFs.
            obj(actor,pdf).click(position={'x':18,'y':18})
            expect(obj(actor,pdf)).to_have_class(re.compile(r'\bselected\b'))
        pager=s.get_by_role('button',name='Следующая страница PDF',exact=True)
        expect(pager).to_be_enabled(timeout=20000);pager.click()
        wait_server(lambda a:byid(a,pdf).get('pdfPage')==2,'PDF second page not committed')
        expect(t.get_by_role('spinbutton',name='Номер страницы PDF')).to_have_value('2',timeout=15000)
        print('PASS two-page student PDF approved by teacher, pupil turns page and teacher sees page 2',flush=True)
        assert not s.locator('button[aria-label="Предметные инструменты"]:visible').count()
        t.locator('button[aria-label="Предметные инструменты"]:visible').first.click()
        subj=t.get_by_role('combobox',name='Предмет доски для набора инструментов')
        option=subj.locator('option').filter(has_text=re.compile(r'^математика$',re.I)).first
        subj.select_option(value=option.get_attribute('value'))
        t.get_by_role('button',name='Координатная плоскость',exact=True).click()
        dialog=t.locator('.lektrus-graph-dialog:visible')
        expect(dialog).to_be_visible();dialog.locator('button.primary').click()
        items=wait_server(lambda a:any(i.get('graphPurpose')=='coordinates' for i in a),'Coordinate plane not persisted')
        coord=next(i['id'] for i in items if i.get('graphPurpose')=='coordinates');both(coord)
        svg=obj(t,coord).locator('svg[aria-label]').last
        box=svg.bounding_box()
        t.mouse.dblclick(box['x']+box['width']*.64,box['y']+box['height']*.36)
        items=wait_server(lambda a:len(byid(a,coord).get('graphPoints',[]))>0,'Double click did not add coordinate point')
        assert len(byid(items,coord)['graphPoints'])==1
        expect(obj(s,coord).locator('.graph-point').first).to_be_visible()
        print('PASS coordinate plane created by teacher, pupil cannot open authoring catalog; double click creates one point and pupil sees it',flush=True)
        for label,kind,actor,other in [('Линейка','ruler',t,s),('Угольник','triangle',s,t),('Транспортир','protractor',s,t)]:
            actor.locator('button[aria-label="Добавить измерительный инструмент"]:visible').first.click()
            actor.get_by_role('button',name='Добавить: '+label,exact=True).click()
            items=wait_server(lambda a:any(i.get('instrumentType')==kind for i in a),kind+' tool not committed')
            inst=next(i for i in items if i.get('instrumentType')==kind)
            selector='[data-shared-instrument="'+inst['id']+'"]';body=selector+' .geometry-instrument-body'
            expect(other.locator(body)).to_be_visible()
            actor.locator(body).click()
            actor.locator(selector+' button[aria-label="Уменьшить инструмент"]').click()
            wait_server(lambda a:byid(a,inst['id']).get('instrumentScale',1)<inst.get('instrumentScale',1),kind+' scale did not persist')
            actor.locator(selector+' button[aria-label="Убрать инструмент"]').click()
            wait_server(lambda a:not byid(a,inst['id']),kind+' not deleted')
            expect(other.locator(body)).to_have_count(0)
            print('PASS '+kind+' create, scale, shared remove',flush=True)
        t.locator('button[aria-label="Предметные инструменты"]:visible').first.click()
        subj=t.get_by_role('combobox',name='Предмет доски для набора инструментов')
        option=subj.locator('option').filter(has_text=re.compile(r'^математика$',re.I)).first
        subj.select_option(value=option.get_attribute('value'))
        t.get_by_role('button',name='Построение фигур',exact=True).click()
        dialog=t.locator('.lektrus-graph-dialog:visible')
        dialog.get_by_role('button',name='2D',exact=True).click()
        dialog.get_by_role('button',name=re.compile('^Прямоугольный треугольник')).click()
        dialog.locator('button.primary').click()
        items=wait_server(lambda a:any(i.get('graphFigureId')=='triangle-right' for i in a),'Native right triangle graph missing')
        geometry=next(i for i in items if i.get('graphFigureId')=='triangle-right')
        assert len(geometry.get('graphPoints',[]))==3
        both(geometry['id'])
        expect(obj(s,geometry['id']).locator('.graph-point')).to_have_count(3,timeout=15000)
        print('PASS native geometry editor: right triangle, three vertices displayed by learner',flush=True)
        before_reload=server()
        for p in (s,t):
            p.reload();expect(p.locator('section.board')).to_be_visible(timeout=60000)
            for id in (tx,tx2,tri,img,pdf,coord,geometry['id']):expect(obj(p,id)).to_be_visible(timeout=15000)
        assert server()==before_reload
        print('PASS exact persisted server items across both reloads',flush=True)
        browser.close()
if __name__=='__main__':main()
