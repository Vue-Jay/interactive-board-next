"""One Legacy mechanics held-drag regression: a pupil moves A while a teacher
moves B and toggles the grid. Both independent open editors and the durable
board must keep unrelated peer fields, then Undo/Redo restores A only.
Disposable localhost API, PostgreSQL, Chromium; never a production board.
"""
import asyncio
import os
import runpy
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import httpx
from playwright.sync_api import expect, sync_playwright

roles=runpy.run_path(str(Path(__file__).with_name('participant-roles-browser.py')))
BASE,API=roles['BASE'],roles['API']
assert os.environ.get('LEKTRUS_DISPOSABLE_QA_DB')=='1'
assert all(urlparse(url).hostname in ('localhost','127.0.0.1','::1') for url in (BASE,API,os.environ['DATABASE_URL']))

def main():
    asyncio.run(roles['seed']())
    ident=roles['setup_board']();key=str(uuid4());endpoint=f'/api/v1/boards/{ident}/document'
    body={'kind':'block','y':220,'width':90,'height':60,'mass':2,'label':'Тело'}
    initial={'version':1,'bodies':[{**body,'id':'A','x':200},{**body,'id':'B','x':450}],'supports':[],
        'forces':[{'id':'F','bodyId':'A','x':0,'y':0,'angle':0,'length':100,'magnitude':10,'label':'F','showValue':True}],'grid':True,'labels':True}
    graph={'id':key,'kind':'graph','text':'Mechanics peer QA','x':260,'y':190,'width':720,'height':460,'graphPurpose':'geometry','graphFigureId':'physics-forces','graphAxisMode':'none','scienceMechanics':initial}
    selector=f'.board-object[data-object="{key}"]'
    with httpx.Client(base_url=API,headers=roles['headers']('owner')) as client:
        previous=client.get(endpoint);previous.raise_for_status();p=previous.json()
        document=p['document'];document['items']=[graph]
        client.put(endpoint,json={'expected_version':p['version'],'document':document}).raise_for_status()
        def read():
            r=client.get(endpoint);r.raise_for_status();v=r.json();item=next(i for i in v['document']['items'] if i['id']==key)
            return v['version'],item['scienceMechanics']
        base_version,_=read()
        def wait(predicate,reason,page):
            for _ in range(160):
                value=read()
                if predicate(value):return value
                page.wait_for_timeout(100)
            raise AssertionError(reason+': '+repr(read()))
        with sync_playwright() as pw:
            opts={'headless':True}
            if os.getenv('CHROMIUM_EXECUTABLE'):opts.update(executable_path=os.environ['CHROMIUM_EXECUTABLE'],args=['--no-sandbox','--disable-dev-shm-usage'])
            browsers=[]
            try:
                browsers=[pw.chromium.launch(**opts) for _ in range(2)]
                teacher,pupil=[b.new_page(viewport={'width':1440,'height':900},service_workers='block') for b in browsers]
                for page,name in ((teacher,'owner'),(pupil,'learner')):
                    roles['login'](page,name);roles['assert_board'](page,ident,name=='owner',name=='owner')
                def editor(page):return page.get_by_role('dialog',name='Конструктор механики',exact=True)
                def canvas(page):return editor(page).locator('svg[aria-label="Редактируемая физическая схема"]')
                def parts(page):return canvas(page).locator('g.lektrus-mechanics-part')
                def open_editor(page):
                    obj=page.locator(selector);expect(obj).to_be_visible(timeout=60000)
                    page.locator('[data-interface-control="select"]:visible').first.click();obj.dblclick(position={'x':40,'y':55})
                    expect(editor(page)).to_be_visible(timeout=30000)
                def position(page,world):
                    return canvas(page).evaluate("(svg,xy)=>{const p=svg.createSVGPoint();p.x=xy[0];p.y=xy[1];const q=p.matrixTransform(svg.getScreenCTM());return [q.x,q.y]}",world)
                def centers(page):
                    return parts(page).locator('circle[r="3"]').evaluate_all("hits=>hits.map(p=>[+p.getAttribute('cx'),+p.getAttribute('cy')])")
                def assert_rendered(page,expected):
                    wanted=[[b['x'],b['y']] for b in expected['bodies']]
                    page.wait_for_function("""wanted=>{
                    const svg=document.querySelector('[aria-label="Конструктор механики"] svg[aria-label="Редактируемая физическая схема"]');
                    const hits=Array.from(svg?.querySelectorAll('g.lektrus-mechanics-part circle[r="3"]')??[]);
                    return hits.length===wanted.length&&hits.every((p,i)=>Math.abs(+p.getAttribute('cx')-wanted[i][0])<0.1&&Math.abs(+p.getAttribute('cy')-wanted[i][1])<0.1)
                    }""",arg=wanted,polling=100,timeout=20000)
                def assert_grid(page,doc):
                    expect(editor(page).get_by_label('Точки сетки',exact=True)).to_be_checked(checked=doc['grid'])
                def sync(expected):
                    for page in (teacher,pupil):
                        assert_rendered(page,expected);assert_grid(page,expected)
                        page.wait_for_function(roles['working_copy_probe']("""async ({ident,key,expected})=>{
                        const raw=await readWorkingCopy(ident);const v=raw&&JSON.parse(raw).items.find(x=>x.id===key);
                        const d=v?.scienceMechanics;if(!d)return false;
                        const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
                        return JSON.stringify(canonical(d))===JSON.stringify(canonical(expected));
                        }"""),arg={'ident':ident,'key':key,'expected':expected},polling=100,timeout=30000)
                def select_body(page,index,world):
                    x,y=position(page,world)
                    assert page.evaluate("([x,y])=>document.elementFromPoint(x,y)?.matches('rect.mechanics-hit')",[x,y]),(index,world)
                    page.mouse.click(x,y)
                    expect(parts(page).nth(index)).to_have_class('lektrus-mechanics-part selected')
                def begin_drag(page,index,world):
                    x,y=position(page,world)
                    assert page.evaluate("([x,y])=>document.elementFromPoint(x,y)?.matches('rect.mechanics-hit')",[x,y]),(index,world)
                    page.mouse.move(x,y);page.mouse.down();expect(parts(page).nth(index)).to_have_class('lektrus-mechanics-part selected')
                for page in (teacher,pupil):open_editor(page);assert_rendered(page,initial)
                # Open both inspectors before starting the held gesture so the
                # layout cannot move the test target on the first pointerdown.
                select_body(teacher,1,(450,237));select_body(pupil,0,(200,237))
                begin_drag(pupil,0,(200,237))
                try:
                    tx,ty=position(pupil,(280,237));pupil.mouse.move(tx,ty,steps=3)
                    local={**initial,'bodies':[{**initial['bodies'][0],'x':280},initial['bodies'][1]]}
                    assert_rendered(pupil,local)
                    assert read()==(base_version,initial),'preview was committed before release'
                    print('Verified actual pupil drag A held with local preview',flush=True)
                    begin_drag(teacher,1,(450,237))
                    try:
                        tx,ty=position(teacher,(555,237));teacher.mouse.move(tx,ty,steps=3)
                        peer={**initial,'bodies':[initial['bodies'][0],{**initial['bodies'][1],'x':555}]}
                        assert_rendered(teacher,peer)
                    finally:teacher.mouse.up()
                    peer_version,_=wait(lambda v:v[1]==peer and v[0]>base_version,'teacher B move not persisted',teacher)
                    editor(teacher).get_by_label('Точки сетки',exact=True).uncheck();peer={**peer,'grid':False}
                    grid_version,_=wait(lambda v:v[1]==peer and v[0]>peer_version,'teacher grid not persisted',teacher)
                    assert_grid(pupil,peer)
                    merged={**peer,'bodies':[local['bodies'][0],peer['bodies'][1]]}
                    assert_rendered(pupil,merged)
                    print('Peer B and grid visible during held A',flush=True)
                finally:pupil.mouse.up()
                move_version,_=wait(lambda v:v[0]>grid_version and v[1]==merged,'held release reversed peer state',pupil)
                sync(merged);assert move_version==grid_version+1,('unexpected move revisions',grid_version,move_version)
                editor(pupil).get_by_title('Отменить (Ctrl+Z)',exact=True).click()
                undo_version,_=wait(lambda v:v[0]>move_version and v[1]==peer,'Undo did not retain teacher geometry',pupil)
                sync(peer);assert undo_version==move_version+1
                editor(pupil).get_by_title('Повторить (Ctrl+Y)',exact=True).click()
                redo_version,_=wait(lambda v:v[0]>undo_version and v[1]==merged,'Redo did not retain teacher geometry',pupil)
                sync(merged);assert redo_version==undo_version+1
                for page in (teacher,pupil):
                    editor(page).get_by_role('button',name='Закрыть редактор',exact=True).click();expect(editor(page)).to_be_hidden(timeout=30000)
                    page.reload();open_editor(page);assert_rendered(page,merged);assert_grid(page,merged)
                assert read()==(redo_version,merged),'unexpected compensating commit after reload'
                history=client.get(f'/api/v1/boards/{ident}/history?limit=100');history.raise_for_status()
                new=sorted((r['version'],r['saved_by_name']) for r in history.json() if r['version']>base_version)
                assert new==[(peer_version,'owner'),(grid_version,'owner'),(move_version,'learner'),(undo_version,'learner'),(redo_version,'learner')],new
                print('PASS: actual held pupil A release, teacher B/grid survive visible preview and durable merge, exact Undo/Redo/reload and only intended revisions.',flush=True)
            finally:
                for browser in browsers:browser.close()

if __name__=='__main__':main()
