"""One real two-user Legacy sequence: select B, peer deletes A, link B to D.
Disposable board/API/database only. No UI mocks, no network/production dependencies.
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
    ident=roles['setup_board']()
    endpoint=f'/api/v1/boards/{ident}/document'
    key=str(uuid4())
    # Existing planar construction: the four vertices are distinct, old-format
    # points without IDs, so the exact historical failure remains reproducible.
    geometry={'id':key,'kind':'graph','text':'Геометрическое построение','x':280,'y':200,'width':690,'height':430,'color':'#4267ce','graphPurpose':'geometry','graphFigureId':'free','graphAxisMode':'none','graphXMin':-10,'graphXMax':10,'graphYMin':-6,'graphYMax':6,'graphGrid':True,'graphSnap':False,'graphMagneticSnap':False,'graphShowLabels':True,'graphPoints':[{'x':-5,'y':-3,'label':'A'},{'x':-2,'y':2,'label':'B'},{'x':2,'y':-3,'label':'C'},{'x':5,'y':2,'label':'D'}],'graphSegments':[],'graphPolygons':[],'graphCircles':[],'graphAngles':[],'graphMidpoints':[],'graphConstraints':[],'graphFreePathStart':4}
    selector=f'.board-object[data-object="{key}"]'
    with httpx.Client(base_url=API,headers=roles['headers']('owner')) as client:
        previous=client.get(endpoint);previous.raise_for_status();p=previous.json()
        document=p['document'];document['items']=[geometry]
        client.put(endpoint,json={'expected_version':p['version'],'document':document}).raise_for_status()
        def saved():
            r=client.get(endpoint);r.raise_for_status();return next(v for v in r.json()['document']['items'] if v['id']==key)
        def wait(predicate,reason,page):
            for _ in range(160):
                value=saved()
                if predicate(value):return value
                page.wait_for_timeout(100)
            raise AssertionError(reason+': '+repr(saved()))
        def labels(item):return [p['label'] for p in item['graphPoints']]
        def edges(item):return [[item['graphPoints'][s['a']]['label'],item['graphPoints'][s['b']]['label']] for s in item.get('graphSegments',[])]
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
                def points(page):return obj(page).locator('.graph-point-hit')
                def panel(page):return page.locator('.lektrus-board-geometry-panel:visible')
                def selected_name(page):return panel(page).locator('.lektrus-board-geometry-selection > span')
                def click_vertex(page,index):
                    # The visible dot lies above its larger hit circle. Click
                    # the actual browser hit, not a forced locator event.
                    hit=points(page).nth(index);b=hit.bounding_box();assert b
                    x,y=b['x']+b['width']/2,b['y']+b['height']/2
                    target=page.evaluate("([x,y])=>{const el=document.elementFromPoint(x,y);const point=el?.closest('.graph-point');return point&&Array.from(point.parentElement.querySelectorAll('.graph-point')).indexOf(point)}",[x,y])
                    assert target==index,(index,target,x,y)
                    page.mouse.click(x,y)
                def open_construction(page):
                    expect(obj(page)).to_be_visible(timeout=60000)
                    page.locator('[data-interface-control="select"]:visible').first.click()
                    box=obj(page).bounding_box();assert box
                    # Hit a real free part of the graph, not its editor or points.
                    obj(page).click(position={'x':40,'y':box['height']-35})
                    button=obj(page).get_by_role('button',name='Открыть инструменты построения на чертеже')
                    expect(button).to_be_visible(timeout=12000);button.click()
                    expect(panel(page)).to_be_visible()
                    expect(points(page)).to_have_count(4)
                for page in (teacher,pupil):open_construction(page)
                pupil.get_by_role('button',name='Отрезок',exact=True).click()
                click_vertex(pupil,1)
                expect(selected_name(pupil)).to_have_text('B')
                print('Pupil has selected B, which is currently index 1.',flush=True)
                teacher.get_by_role('button',name='Объекты',exact=True).click()
                teacher.get_by_role('button',name='Удалить точку A',exact=True).click()
                wait(lambda d:labels(d)==['B','C','D'],'peer deletion was not saved',teacher)
                expect(points(pupil)).to_have_count(3,timeout=30000)
                expected='C' if os.getenv('LEKTRUS_QA_EXPECT_STALE')=='1' else 'B'
                expect(selected_name(pupil)).to_have_text(expected,timeout=10000)
                print('After the teacher removed A, the selection now names:',selected_name(pupil).inner_text(),flush=True)
                click_vertex(pupil,2)
                result=wait(lambda d:len(d.get('graphSegments',[]))==1,'pupil segment was not saved',pupil)
                assert labels(result)==['B','C','D'] and edges(result)==[[expected,'D']],result
                for page in (teacher,pupil):
                    page.wait_for_function(roles['working_copy_probe']("""async ({ident,key,edges})=>{
                    const raw=await readWorkingCopy(ident);const v=raw&&JSON.parse(raw).items.find(x=>x.id===key);
                    return v&&JSON.stringify(v.graphPoints.map(p=>p.label))==='["B","C","D"]'&&JSON.stringify(v.graphSegments.map(s=>[v.graphPoints[s.a].label,v.graphPoints[s.b].label]))===JSON.stringify(edges)}"""),arg={'ident':ident,'key':key,'edges':[[expected,'D']]},polling=100,timeout=30000)
                    page.reload();expect(obj(page)).to_be_visible(timeout=60000)
                    expect(obj(page).locator('.graph-point')).to_have_count(3)
                assert edges(saved())==[[expected,'D']]
                print('PASS: persisted segment '+expected+'–D on both browsers after reload.' if expected=='B' else 'REPRODUCED: peer deletion caused unintended segment C–D.',flush=True)
            finally:
                for browser in browsers:browser.close()

if __name__=='__main__':main()
