"""Concurrent coordinate-point edits in real Legacy Chromium; disposable DB only."""
import asyncio
import os
import re
import runpy
from pathlib import Path
from urllib.parse import urlparse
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
    with httpx.Client(base_url=API,headers=roles['headers']('owner')) as client:
        def read():
            r=client.get(endpoint);r.raise_for_status();return r.json()['document']['items']
        def wait(predicate,reason,page):
            for _ in range(160):
                items=read()
                if predicate(items):return items
                page.wait_for_timeout(100)
            raise AssertionError(reason+': '+repr(items))
        with sync_playwright() as pw:
            opts={'headless':True}
            if os.getenv('CHROMIUM_EXECUTABLE'):opts.update(executable_path=os.environ['CHROMIUM_EXECUTABLE'],args=['--no-sandbox','--disable-dev-shm-usage'])
            browsers=[]
            try:
                browsers=[pw.chromium.launch(**opts) for _ in range(2)]
                teacher,pupil=[b.new_page(viewport={'width':1440,'height':900},service_workers='block') for b in browsers]
                for page,name in ((teacher,'owner'),(pupil,'learner')):
                    roles['login'](page,name);roles['assert_board'](page,ident,name=='owner',name=='owner')
                teacher.locator('button[aria-label="Предметные инструменты"]:visible').first.click()
                subj=teacher.get_by_role('combobox',name='Предмет доски для набора инструментов')
                option=subj.locator('option').filter(has_text=re.compile(r'^математика$',re.I)).first
                subj.select_option(value=option.get_attribute('value'))
                teacher.get_by_role('button',name='Координатная плоскость',exact=True).click()
                dialog=teacher.locator('.lektrus-graph-dialog:visible')
                expect(dialog).to_be_visible();dialog.locator('button.primary').click()
                initial=wait(lambda a:any(i.get('graphPurpose')=='coordinates' for i in a),'coordinate plane missing',teacher)
                key=next(i['id'] for i in initial if i.get('graphPurpose')=='coordinates')
                selector=f'.board-object[data-object="{key}"]'
                def obj(page):return page.locator(selector)
                def svg(page):return obj(page).locator('svg[aria-label]').last
                def points(page):return obj(page).locator('.graph-point-hit')
                def saved():return next(i for i in read() if i['id']==key)
                def sync_count(count):
                    for p in (teacher,pupil):expect(points(p)).to_have_count(count,timeout=30000)
                for p in (teacher,pupil):
                    expect(obj(p)).to_be_visible();p.locator('[data-interface-control="select"]:visible').first.click()
                for i,(fx,fy) in enumerate(((.25,.68),(.48,.50),(.72,.65)),1):
                    box=svg(teacher).bounding_box(); x=box['x']+box['width']*fx;y=box['y']+box['height']*fy
                    hit=teacher.evaluate("([x,y])=>{const e=document.elementFromPoint(x,y);return [e?.tagName,e?.getAttribute('class'),!!e?.closest('svg[aria-label]')]}",[x,y])
                    print('Adding coordinate point',i,x,y,hit,flush=True)
                    assert hit[2],hit
                    teacher.mouse.dblclick(x,y)
                    wait(lambda _items:len(saved()['graphPoints'])==i,'point not saved',teacher)
                    sync_count(i)
                baseline=saved();before=baseline['graphPoints'];print('Three real coordinate points saved on both browsers:',before,flush=True)
                # Explicit coordinate-plane zoom must preserve graph point values
                # and the board object size, and be visible on the peer.
                old_span=baseline['graphXMax']-baseline['graphXMin']
                pupil.get_by_role('button',name='Увеличить масштаб плоскости',exact=True).click()
                wait(lambda _:saved()['graphXMax']-saved()['graphXMin']<old_span,'zoom not saved',pupil)
                zoom=saved();assert zoom['graphPoints']==before and zoom['width']==baseline['width'] and zoom['height']==baseline['height']
                for p in (teacher,pupil):
                    p.wait_for_function(roles['working_copy_probe']("""async ({ident,key,min,max})=>{
                    const raw=await readWorkingCopy(ident);const i=raw&&JSON.parse(raw).items.find(x=>x.id===key);
                    return i&&i.graphXMin===min&&i.graphXMax===max}"""),arg={'ident':ident,'key':key,'min':zoom['graphXMin'],'max':zoom['graphXMax']},polling=100,timeout=30000)
                pupil.get_by_role('button',name='Уменьшить масштаб плоскости',exact=True).click()
                wait(lambda _:abs(saved()['graphXMax']-saved()['graphXMin']-old_span)<1e-6,'zoom restore missing',pupil)
                print('Pupil range zoom and restoration persisted without losing points',flush=True)
                def concurrent_drag_before_delete(before, label):
                    # Hold one point in pupil browser while teacher deletes an EARLIER
                    # point. Re-indexed arrays must not retarget the held gesture.
                    def centre(hit):
                        box=hit.bounding_box();assert box
                        return box['x']+box['width']/2,box['y']+box['height']/2
                    pupil_x,pupil_y=centre(points(pupil).nth(1))
                    original_c=centre(points(pupil).nth(2))
                    pupil.mouse.move(pupil_x,pupil_y);pupil.mouse.down();pupil.mouse.move(pupil_x+75,pupil_y+60,steps=10)
                    try:
                        teacher_x,teacher_y=centre(points(teacher).nth(0))
                        teacher.mouse.dblclick(teacher_x,teacher_y)
                        wait(lambda _:len(saved()['graphPoints'])==2,'teacher deletion not saved',teacher)
                        sync_count(2)
                        print(label, 'teacher deletion delivered while pupil held point',saved()['graphPoints'],flush=True)
                        pupil.mouse.move(pupil_x+75,pupil_y+72,steps=4)
                        preview_b,preview_c=centre(points(pupil).nth(0)),centre(points(pupil).nth(1))
                        # The retained C should not jump to the dragged point during the gesture either.
                        assert abs(preview_c[0]-original_c[0])+abs(preview_c[1]-original_c[1])<2,(preview_c,original_c)
                        assert abs(preview_b[0]-pupil_x)+abs(preview_b[1]-pupil_y)>20,preview_b
                    finally:pupil.mouse.up()
                    wait(lambda _:saved()['graphPoints']!=before[1:],'pupil drag not saved',pupil)
                    after=saved()['graphPoints'];print(label,'persisted concurrent outcome',after,flush=True)
                    assert len(after)==2 and after[0]!=before[1] and after[1]==before[2],f'Wrong coordinate moved or lost: before={before!r}, after={after!r}'
                    if before[1].get('id'):assert after[0]['id']==before[1]['id']
                    for page in (teacher,pupil):
                        page.wait_for_function(roles['working_copy_probe']("""async ({ident,key,points})=>{
                        const raw=await readWorkingCopy(ident);const i=raw&&JSON.parse(raw).items.find(x=>x.id===key);
                        return i&&JSON.stringify(i.graphPoints.map(p=>[p.x,p.y]))===JSON.stringify(points)}"""),arg={'ident':ident,'key':key,'points':[[p['x'],p['y']] for p in after]},polling=100,timeout=30000)
                        page.reload();expect(obj(page)).to_be_visible(timeout=60000);expect(points(page)).to_have_count(2)
                    assert saved()['graphPoints']==after
                    print('PASS '+label+': correct held point moved, unrelated point unchanged, both reloaded identical data',flush=True)
                assert len({point.get('id') for point in before})==3 and all(point.get('id') for point in before)
                concurrent_drag_before_delete(before,'new stable points')
                # Simulate one older document saved before coordinate points had IDs.
                # Seed only our disposable fixture; no real user board is rewritten.
                historical=[{k:v for k,v in point.items() if k!='id'} for point in before]
                current=client.get(endpoint).json()
                document=current['document']
                document['items']=[{**item,'graphPoints':historical} if item['id']==key else item for item in document['items']]
                response=client.put(endpoint,json={'expected_version':current['version'],'document':document});response.raise_for_status()
                for page in (teacher,pupil):
                    page.reload();expect(obj(page)).to_be_visible(timeout=60000);expect(points(page)).to_have_count(3)
                assert saved()['graphPoints']==historical
                concurrent_drag_before_delete(historical,'old points without IDs')
            finally:
                for browser in browsers:browser.close()

if __name__=='__main__':main()
