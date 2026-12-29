"""One direct Legacy peer-echo regression with a passive open organic editor.
Real Chromium/HTTP/PostgreSQL on a disposable board only. No external services.
Exactly one local atom move, Undo, and Redo must create exactly three revisions;
receiving or displaying those revisions cannot author compensating saves.
"""
import asyncio
import math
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
    def atom(x,y):return {'x':x,'y':y,'label':'C','color':'#43566e'}
    def bond(a,b):return {'a':a,'b':b,'kind':'segment','label':'','measure':False,'bondOrder':1}
    points=[atom(-2,2),atom(0,-2),atom(2,1)];segments=[bond(0,1),bond(1,2)]
    molecule={'id':key,'kind':'graph','text':'Organic redo QA','x':280,'y':200,'width':500,'height':360,'color':'#4267ce','graphPurpose':'geometry','graphFigureId':'chem-organic-free','graphAxisMode':'none','graphXMin':-7,'graphXMax':7,'graphYMin':-5,'graphYMax':5,'graphGrid':False,'graphSnap':False,'graphShowLabels':True,'graphPoints':points,'graphSegments':segments,'graphPolygons':[],'graphCircles':[],'graphAngles':[],'graphMidpoints':[]}
    selector=f'.board-object[data-object="{key}"]'
    with httpx.Client(base_url=API,headers=roles['headers']('owner')) as client:
        previous=client.get(endpoint);previous.raise_for_status();p=previous.json()
        document=p['document'];document['items']=[molecule]
        client.put(endpoint,json={'expected_version':p['version'],'document':document}).raise_for_status()
        def read():
            r=client.get(endpoint);r.raise_for_status();v=r.json();item=next(i for i in v['document']['items'] if i['id']==key)
            return v['version'],item['graphPoints'],item['graphSegments']
        base_version,_,_=read()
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
                def editor(page):return page.get_by_role('dialog',name='Органический редактор',exact=True)
                def canvas(page):return editor(page).locator('svg[aria-label="Рабочая область органического редактора"]')
                def atoms(page):return canvas(page).locator('circle[r="17"][fill="transparent"]')
                def open_editor(page):
                    obj=page.locator(selector);expect(obj).to_be_visible(timeout=60000)
                    page.locator('[data-interface-control="select"]:visible').first.click();obj.dblclick(position={'x':45,'y':70})
                    expect(editor(page)).to_be_visible(timeout=30000)
                def assert_rendered(page,expected):
                    expect(atoms(page)).to_have_count(len(expected));wanted=[[280+32*p['x'],195-32*p['y']] for p in expected]
                    try:page.wait_for_function("""wanted=>{
                    const svg=document.querySelector('svg[aria-label="Рабочая область органического редактора"]');
                    const hits=Array.from(svg?.querySelectorAll('circle[r="17"][fill="transparent"]')??[]);
                    return hits.length===wanted.length&&hits.every((p,i)=>Math.abs(+p.getAttribute('cx')-wanted[i][0])<0.1&&Math.abs(+p.getAttribute('cy')-wanted[i][1])<0.1)
                    }""",arg=wanted,polling=100,timeout=20000)
                    except Exception:
                        print('Render mismatch',('teacher' if page is teacher else 'pupil'),'wanted',wanted,'observed',atoms(page).evaluate_all("hits=>hits.map(p=>[p.getAttribute('cx'),p.getAttribute('cy')])"),'server',read(),flush=True)
                        raise
                def sync(expected):
                    for page in (teacher,pupil):
                        assert_rendered(page,expected)
                        page.wait_for_function(roles['working_copy_probe']("""async ({ident,key,points,bonds})=>{
                        const raw=await readWorkingCopy(ident);const v=raw&&JSON.parse(raw).items.find(x=>x.id===key);
                        return v&&JSON.stringify(v.graphPoints.map(p=>[p.x,p.y,p.label]))===JSON.stringify(points)&&JSON.stringify(v.graphSegments.map(s=>[s.a,s.b,s.bondOrder]))===JSON.stringify(bonds)
                        }"""),arg={'ident':ident,'key':key,'points':[[p['x'],p['y'],p['label']] for p in expected],'bonds':[[0,1,1],[1,2,1]]},polling=100,timeout=30000)
                for page in (teacher,pupil):open_editor(page);assert_rendered(page,points)
                select=editor(pupil).get_by_role('button',name='Выбор',exact=True);select.click();expect(select).to_have_attribute('aria-pressed','true')
                b=atoms(pupil).nth(0).bounding_box();assert b
                x,y=b['x']+b['width']/2,b['y']+b['height']/2
                assert pupil.evaluate("([x,y])=>document.elementFromPoint(x,y)?.matches('circle[r=\"17\"][fill=\"transparent\"]')",[x,y])
                target=(-.9,3.0)
                tx,ty=canvas(pupil).evaluate("(svg,xy)=>{const p=svg.createSVGPoint();p.x=280+32*xy[0];p.y=195-32*xy[1];const q=p.matrixTransform(svg.getScreenCTM());return [q.x,q.y]}",target)
                pupil.mouse.move(x,y);pupil.mouse.down()
                try:
                    highlight=canvas(pupil).locator('circle[r="5"][fill="#93b6e4"]');expect(highlight).to_have_count(1)
                    assert math.isclose(float(highlight.get_attribute('cx')),280+32*points[0]['x'],abs_tol=.1)
                    print('Verified actual pointer down on B',flush=True)
                    # Start with a sub-threshold mouse movement so Chromium has
                    # processed pointer capture; only the full movement is an edit.
                    sx=x+(tx-x)*.04;sy=y+(ty-y)*.04
                    pupil.mouse.move(sx,sy,steps=1);assert_rendered(pupil,points)
                    pupil.mouse.move(tx,ty,steps=1)
                    local=[{**points[0],'x':target[0],'y':target[1]},*points[1:]]
                    assert_rendered(pupil,local)
                    print('Verified actual locally rendered move before pointer up',flush=True)
                finally:pupil.mouse.up()
                move_version,moved,moved_bonds=wait(lambda v:v[0]>base_version and len(v[1])==3 and math.hypot(v[1][0]['x']-target[0],v[1][0]['y']-target[1])<.003 and v[1][1:]==points[1:] and v[2]==segments,'move did not persist',pupil)
                sync(moved);assert move_version==base_version+1,('unexpected move revisions',base_version,move_version);print('Move synced at revision',move_version,flush=True)
                editor(pupil).get_by_role('button',name='Отменить',exact=True).click()
                undo_version,_,_=wait(lambda v:v[0]>move_version and v[1]==points and v[2]==segments,'Undo did not persist',pupil)
                sync(points);assert undo_version==move_version+1,('unexpected Undo revisions',undo_version);print('Undo synced at revision',undo_version,flush=True)
                editor(pupil).get_by_role('button',name='Повторить',exact=True).click()
                redo_version,_,_=wait(lambda v:v[0]>undo_version and v[1]==moved and v[2]==segments,'Redo did not persist',pupil)
                sync(moved);assert redo_version==undo_version+1,('unexpected Redo revisions',redo_version);print('Redo synced at revision',redo_version,flush=True)
                for page in (teacher,pupil):
                    editor(page).get_by_role('button',name='Сохранить на доску',exact=True).click();expect(editor(page)).to_be_hidden(timeout=30000)
                    page.reload();open_editor(page);assert_rendered(page,moved)
                assert read()==(redo_version,moved,segments),'unexpected compensating commit after Redo/reload'
                history=client.get(f'/api/v1/boards/{ident}/history?limit=100');history.raise_for_status()
                new=sorted((r['version'],r['saved_by_name']) for r in history.json() if r['version']>base_version)
                assert new==[(move_version,'learner'),(undo_version,'learner'),(redo_version,'learner')],new
                print('PASS: exactly three local learner revisions, no passive teacher echo, both open editors and both reloads retain Redo geometry and unchanged bonds.',flush=True)
            finally:
                for browser in browsers:browser.close()

if __name__=='__main__':main()
