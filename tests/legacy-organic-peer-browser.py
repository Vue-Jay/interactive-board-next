"""One Legacy organic-editor race, using independent real Chromium profiles.
The disposable fixture uses old positional atoms (all same element C). Hold
B without moving, let a second participant delete earlier A, then drag B.
No external service, work board or production database may be used.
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
    ident=roles['setup_board']()
    endpoint=f'/api/v1/boards/{ident}/document'
    key=str(uuid4())
    def atom(x,y):return {'x':x,'y':y,'label':'C','color':'#43566e'}
    def bond(a,b):return {'a':a,'b':b,'kind':'segment','label':'','measure':False,'bondOrder':1}
    original=[atom(-4,0),atom(-2,2),atom(0,-2),atom(2,1)]
    molecule={'id':key,'kind':'graph','text':'Organic race QA','x':280,'y':200,'width':500,'height':360,'color':'#4267ce','graphPurpose':'geometry','graphFigureId':'chem-organic-free','graphAxisMode':'none','graphXMin':-7,'graphXMax':7,'graphYMin':-5,'graphYMax':5,'graphGrid':False,'graphSnap':False,'graphShowLabels':True,'graphPoints':original,'graphSegments':[bond(0,1),bond(1,2),bond(2,3)],'graphPolygons':[],'graphCircles':[],'graphAngles':[],'graphMidpoints':[]}
    selector=f'.board-object[data-object="{key}"]'
    with httpx.Client(base_url=API,headers=roles['headers']('owner')) as client:
        previous=client.get(endpoint);previous.raise_for_status();p=previous.json()
        document=p['document'];document['items']=[molecule]
        client.put(endpoint,json={'expected_version':p['version'],'document':document}).raise_for_status()
        def saved():
            r=client.get(endpoint);r.raise_for_status();return next(v for v in r.json()['document']['items'] if v['id']==key)
        def wait(predicate,reason,page):
            for _ in range(160):
                value=saved()
                if predicate(value):return value
                page.wait_for_timeout(100)
            raise AssertionError(reason+': '+repr(saved()))
        def point_xy(pt):return float(pt['x']),float(pt['y'])
        def near(pt,xy,tol=.08):return math.hypot(pt['x']-xy[0],pt['y']-xy[1])<tol
        def bonds(value):return [(edge['a'],edge['b'],edge.get('bondOrder',1)) for edge in value['graphSegments']]
        with sync_playwright() as pw:
            opts={'headless':True}
            if os.getenv('CHROMIUM_EXECUTABLE'):opts.update(executable_path=os.environ['CHROMIUM_EXECUTABLE'],args=['--no-sandbox','--disable-dev-shm-usage'])
            browsers=[]
            try:
                browsers=[pw.chromium.launch(**opts) for _ in range(2)]
                teacher,pupil=[b.new_page(viewport={'width':1440,'height':900},service_workers='block') for b in browsers]
                for page,name in ((teacher,'owner'),(pupil,'learner')):
                    roles['login'](page,name);roles['assert_board'](page,ident,name=='owner',name=='owner')
                def obj(page):return page.locator(selector)
                def editor(page):return page.get_by_role('dialog',name='Органический редактор',exact=True)
                def canvas(page):return editor(page).locator('svg[aria-label="Рабочая область органического редактора"]')
                def atoms(page):return canvas(page).locator('circle[r="17"][fill="transparent"]')
                def open_editor(page):
                    expect(obj(page)).to_be_visible(timeout=60000)
                    page.locator('[data-interface-control="select"]:visible').first.click()
                    obj(page).dblclick(position={'x':45,'y':70})
                    expect(editor(page)).to_be_visible(timeout=30000)
                def center(page,index):
                    hit=atoms(page).nth(index);b=hit.bounding_box();assert b
                    x,y=b['x']+b['width']/2,b['y']+b['height']/2
                    target=page.evaluate("([x,y])=>{const el=document.elementFromPoint(x,y),svg=el?.closest('svg[aria-label=\"Рабочая область органического редактора\"]');return svg&&Array.from(svg.querySelectorAll('circle[r=\"17\"][fill=\"transparent\"]')).indexOf(el)}",[x,y])
                    assert target==index,(index,target,x,y)
                    return x,y
                def graph_screen(page,xy):
                    return canvas(page).evaluate("(svg,xy)=>{const p=svg.createSVGPoint();p.x=280+32*xy[0];p.y=195-32*xy[1];const q=p.matrixTransform(svg.getScreenCTM());return [q.x,q.y]}",xy)
                def assert_rendered(page,points):
                    expect(atoms(page)).to_have_count(len(points),timeout=30000)
                    wanted=[[280+32*p['x'],195-32*p['y']] for p in points]
                    page.wait_for_function("""wanted=>{
                    const svg=document.querySelector('svg[aria-label="Рабочая область органического редактора"]');
                    const hits=Array.from(svg?.querySelectorAll('circle[r="17"][fill="transparent"]')??[]);
                    return hits.length===wanted.length&&hits.every((p,i)=>Math.abs(+p.getAttribute('cx')-wanted[i][0])<0.1&&Math.abs(+p.getAttribute('cy')-wanted[i][1])<0.1)
                    }""",arg=wanted,polling=100,timeout=30000)
                for page in (teacher,pupil):
                    open_editor(page);assert_rendered(page,original)
                editor(pupil).get_by_role('button',name='Выбор',exact=True).click()
                px,py=center(pupil,1);pupil.mouse.move(px,py);pupil.mouse.down()
                try:
                    editor(teacher).get_by_role('button',name='Удалить',exact=True).click()
                    tx,ty=center(teacher,0);teacher.mouse.click(tx,ty)
                    deleted=wait(lambda v:v['graphPoints']==original[1:] and bonds(v)==[(0,1,1),(1,2,1)],'teacher deletion was not saved',teacher)
                    # Wait for the actual peer editor's geometry, not only the API.
                    assert_rendered(pupil,deleted['graphPoints'])
                    expect(canvas(pupil).locator('circle[r="5"][fill="#93b6e4"]')).to_have_count(1)
                    highlight=canvas(pupil).locator('circle[r="5"][fill="#93b6e4"]')
                    stale=os.getenv('LEKTRUS_QA_EXPECT_STALE')=='1';target_index=1 if stale else 0
                    selected=deleted['graphPoints'][target_index]
                    assert math.isclose(float(highlight.get_attribute('cx')),280+32*selected['x'],abs_tol=.1)
                    assert math.isclose(float(highlight.get_attribute('cy')),195-32*selected['y'],abs_tol=.1)
                    print('Peer removed A during held pointer; highlighted '+('C (wrong target)' if stale else 'B (original target)'),flush=True)
                    target=(-.9,3.0);target_x,target_y=graph_screen(pupil,target)
                    pupil.mouse.move(target_x,target_y,steps=12)
                finally:pupil.mouse.up()
                def correct(v):
                    points=v['graphPoints']
                    return len(points)==3 and near(points[target_index],target) and all(points[i]==deleted['graphPoints'][i] for i in range(3) if i!=target_index) and bonds(v)==[(0,1,1),(1,2,1)]
                moved=wait(correct,'wrong atom moved or deleted atom restored',pupil)
                print('Persisted atom coordinates after drag:',[point_xy(p) for p in moved['graphPoints']],flush=True)
                for page in (teacher,pupil):assert_rendered(page,moved['graphPoints'])
                if not stale:
                    # The teacher's earlier deletion must not be put into the
                    # local drag's undo snapshot. A normal undo/redo only moves B.
                    editor(pupil).get_by_role('button',name='Отменить',exact=True).click()
                    wait(lambda v:v['graphPoints']==deleted['graphPoints'] and bonds(v)==bonds(deleted),'undo changed the teacher deletion',pupil)
                    for page in (teacher,pupil):assert_rendered(page,deleted['graphPoints'])
                    editor(pupil).get_by_role('button',name='Повторить',exact=True).click()
                    moved=wait(correct,'redo did not restore just the pupil move',pupil)
                    for page in (teacher,pupil):assert_rendered(page,moved['graphPoints'])
                for page in (teacher,pupil):
                    editor(page).get_by_role('button',name='Сохранить на доску',exact=True).click()
                    expect(editor(page)).to_be_hidden(timeout=30000)
                    page.reload();open_editor(page);assert_rendered(page,moved['graphPoints'])
                assert correct(saved())
                print('REPRODUCED: stale positional atom moved C.' if stale else 'PASS: original B moved, C/D unchanged, teacher deletion surviving Undo/Redo and both reloads, bonds intact.',flush=True)
            finally:
                for browser in browsers:browser.close()

if __name__=='__main__':main()
