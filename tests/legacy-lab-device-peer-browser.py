"""One actual Legacy shared lab race with a delayed learner save.
Two independent Chromium processes, disposable localhost API/PostgreSQL.
Only real UI actions generate packets. Delay learner mutations and durable
requests while the teacher returns the apparatus, then release them unchanged.
"""
import asyncio
import json
import os
import re
import runpy
import time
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
    target='qa-plate';other='qa-stand'
    vessel={'id':'v1','kind':'beaker','x':61,'y':77,'reagents':[],'environment':'aqueous','observed':False}
    plate={'id':target,'kind':'hotplate','x':30,'y':73,'powered':False,'heatLevel':2,'temperatureC':22,'targetTemperatureC':150}
    stand={'id':other,'kind':'tripod','x':75,'y':64,'powered':False,'standHeight':.88}
    bench={'event':0,'selectedId':'','mode':'reactions','tableEpoch':'qalab-device1','vessels':[vessel],'devices':['hotplate','tripod'],'placedDevices':[plate,stand],'simulationPaused':True}
    lab={'id':key,'kind':'graph','graphFigureId':'chem-experiment-free','graphPurpose':'geometry','graphAxisMode':'none','text':'Lab device peer QA','x':140,'y':120,'width':1000,'height':650,'scienceLabBench':bench}
    selector=f'.board-object[data-object="{key}"]'
    with httpx.Client(base_url=API,headers=roles['headers']('owner')) as client:
        previous=client.get(endpoint);previous.raise_for_status();p=previous.json()
        document=p['document'];document['items']=[lab]
        client.put(endpoint,json={'expected_version':p['version'],'document':document}).raise_for_status()
        def read():
            r=client.get(endpoint);r.raise_for_status();v=r.json();item=next(i for i in v['document']['items'] if i['id']==key)
            return v['version'],item['scienceLabBench']
        def ids(value):return [d['id'] for d in value.get('placedDevices',[])]
        def safe(value):return ids(value)==[other] and value['placedDevices']==[stand] and value['vessels']==[vessel] and value['tableEpoch']==bench['tableEpoch']
        base_version,saved=read();assert ids(saved)==[target,other]
        with sync_playwright() as pw:
            opts={'headless':True}
            if os.getenv('CHROMIUM_EXECUTABLE'):opts.update(executable_path=os.environ['CHROMIUM_EXECUTABLE'],args=['--no-sandbox','--disable-dev-shm-usage'])
            browsers=[]
            holding={'active':False};held=[];captured=[];wire_releases=[]
            try:
                browsers=[pw.chromium.launch(**opts) for _ in range(2)]
                teacher,pupil=[b.new_page(viewport={'width':1440,'height':900},service_workers='block') for b in browsers]
                # Preserve actual browser payloads and transport order. No fake
                # board state or direct event handler invocation is injected.
                def ws_route(route):
                    upstream=route.connect_to_server()
                    def outgoing(msg):
                        try:frame=json.loads(msg)
                        except (TypeError,ValueError):return upstream.send(msg)
                        if holding['active'] and frame.get('type') in ('editor_mutation','ink_commit'):
                            captured.append(frame);held.append((lambda:upstream.send(msg),frame));return
                        upstream.send(msg)
                    route.on_message(outgoing)
                    upstream.on_message(route.send)
                pupil.route_web_socket(re.compile(r'/api/v1/boards/[^/]+/events'),ws_route)
                def http_route(route):
                    if holding['active'] and route.request.method in ('PUT','PATCH'):
                        frame=route.request.post_data_json
                        captured.append(frame);held.append((route.continue_,frame));return
                    route.continue_()
                pupil.route(re.compile(re.escape(API+endpoint)+r'(?:\?.*)?$'),http_route)
                for page,name in ((teacher,'owner'),(pupil,'learner')):
                    roles['login'](page,name);roles['assert_board'](page,ident,name=='owner',name=='owner')
                def editor(page):return page.get_by_role('dialog',name='Химический стол',exact=True)
                def stage(page):return editor(page).locator('.lektrus-lab-bench')
                def hotplate(page):return stage(page).locator('.lektrus-lab-placed-device.is-hotplate')
                def stand_ui(page):return stage(page).locator('.lektrus-lab-placed-device.is-tripod')
                def grip(page):return hotplate(page).locator('.lektrus-lab-device-grip')
                def open_editor(page):
                    obj=page.locator(selector);expect(obj).to_be_visible(timeout=60000)
                    page.locator('[data-interface-control="select"]:visible').first.click()
                    obj.get_by_role('button',name='Развернуть химическую лабораторию на весь экран',exact=True).click()
                    expect(editor(page)).to_be_visible(timeout=30000);expect(stand_ui(page)).to_be_visible()
                def exact_ui(page):
                    expect(hotplate(page)).to_have_count(0,timeout=30000)
                    expect(stand_ui(page)).to_have_count(1)
                    expect(stage(page).locator('[data-lab-vessel-id="v1"]')).to_have_count(1)
                def working(page):
                    page.wait_for_function(roles['working_copy_probe']("""async ({ident,key,other,vessel,stand,epoch})=>{
                    const raw=await readWorkingCopy(ident);const v=raw&&JSON.parse(raw).items.find(x=>x.id===key);const d=v?.scienceLabBench;if(!d)return false;
                    const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
                    return d.tableEpoch===epoch&&d.placedDevices?.length===1&&d.placedDevices[0].id===other&&JSON.stringify(canonical(d.placedDevices[0]))===JSON.stringify(canonical(stand))&&JSON.stringify(canonical(d.vessels))===JSON.stringify(canonical([vessel]));
                    }"""),arg={'ident':ident,'key':key,'other':other,'stand':stand,'vessel':vessel,'epoch':bench['tableEpoch']},polling=100,timeout=30000)
                for page in (teacher,pupil):open_editor(page);expect(hotplate(page)).to_have_count(1)
                # Real keyboard selection on the teacher; Delete returns the
                # selected apparatus, rather than deleting the lab graph.
                grip(teacher).focus();grip(teacher).press('Enter');expect(grip(teacher)).to_have_attribute('aria-pressed','true')
                grip(pupil).focus();grip(pupil).press('Enter');expect(grip(pupil)).to_have_attribute('aria-pressed','true')
                holding['active']=True
                # Choose a genuine grip hit away from its nested controls.
                x,y=grip(pupil).evaluate("""e=>{const r=e.getBoundingClientRect();for(const fy of [.2,.4,.6])for(const fx of [.2,.4,.6]){const x=r.left+fx*r.width,y=r.top+fy*r.height,h=document.elementFromPoint(x,y);if(h?.closest('.lektrus-lab-device-grip')===e&&!h.closest('button,input,[role=spinbutton],.lektrus-lab-device-face-controls'))return [x,y]}throw Error('No actual apparatus grip hit') }""")
                bounds=stage(pupil).bounding_box();assert bounds
                tx=x-bounds['width']*.09;ty=y
                pupil.mouse.move(x,y);pupil.mouse.down()
                try:
                    pupil.mouse.move(tx,ty,steps=6)
                    pupil.wait_for_function("""()=>{const p=document.querySelector('[aria-label="Химический стол"] .lektrus-lab-placed-device.is-hotplate');return p&&Math.abs(parseFloat(p.style.left)-21)<1}""",timeout=10000)
                finally:pupil.mouse.up()
                print('Actual pupil move displayed in the laboratory',flush=True)
                power=hotplate(pupil).get_by_role('button',name='Включить Плитка',exact=True)
                power.click();expect(hotplate(pupil).get_by_role('button',name='Выключить Плитка',exact=True)).to_have_attribute('aria-pressed','true')
                print('Actual pupil power command displayed',flush=True)
                # The intercepted message itself proves that a genuine stale
                # durable write existed before we advanced the teacher revision.
                def stale_durable(frame):return (frame.get('type')=='ink_commit' or 'document' in frame or 'delta' in frame) and frame.get('expected_version')==base_version and target in json.dumps(frame,ensure_ascii=False)
                for _ in range(50):
                    if any(stale_durable(frame) for frame in captured):break
                    pupil.wait_for_timeout(100)
                assert any(stale_durable(frame) for frame in captured),('No real delayed durable request',[(f.get('type'),f.get('expected_version')) for f in captured])
                assert read()[0]==base_version,'Learner stale request was not actually delayed'
                # Teacher returns the actual existing device, using the visible
                # keyboard tool, and the server has committed deletion first.
                grip(teacher).press('Delete')
                for _ in range(150):
                    deleted_version,deleted=read()
                    if deleted_version>base_version and safe(deleted):break
                    teacher.wait_for_timeout(100)
                else:raise AssertionError(('Teacher return not persisted',read()))
                exact_ui(teacher)
                print('Teacher deletion committed first; releasing genuine stale request at base',base_version,'against',deleted_version,flush=True)
                holding['active']=False
                for release,frame in held:
                    release();wire_releases.append(frame.get('type','http'))
                held.clear()
                assert wire_releases and any(stale_durable(frame) for frame in captured)
                # Permit conflict recovery. A stale request may cause a
                # legitimate retry, but no sampled durable state may restore
                # the apparatus or lose independent equipment/vessels.
                for _ in range(40):
                    assert safe(read()[1]),('Device resurrected in durable state',read())
                    pupil.wait_for_timeout(100)
                for page in (teacher,pupil):exact_ui(page);working(page)
                for page in (teacher,pupil):
                    editor(page).get_by_role('button',name='Закрыть лабораторию',exact=True).click();expect(editor(page)).to_be_hidden(timeout=30000)
                    page.reload();open_editor(page);exact_ui(page);working(page)
                assert safe(read()[1]),'Final reload restored returned device'
                print('PASS: delayed real learner edit against older revision did not recreate apparatus. Both UI, working copies and reload preserve independent vessel and stand, same epoch.',flush=True)
            finally:
                holding['active']=False
                for release,_ in held:
                    try:release()
                    except Exception:pass
                for browser in browsers:browser.close()

if __name__=='__main__':main()
