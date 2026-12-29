"""One actual Legacy atlas detached-editor race (owner and co-teacher).
Both users edit the SAME saved map. Local marker A deletion stays in an open
modal while the peer saves a B rename, coordinate and description. Save A,
then own Undo/Redo must preserve B. Use only a labeled artificial geographic
fixture (see contour test), never external providers or a customer's DB.
"""
import asyncio
import os
import runpy
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import httpx
from playwright.sync_api import expect, sync_playwright

fixture=runpy.run_path(str(Path(__file__).with_name('legacy-contour-ink-browser.py')))
roles=fixture['roles'];BASE,API=fixture['BASE'],fixture['API']
assert os.environ.get('LEKTRUS_DISPOSABLE_QA_DB')=='1'
assert all(urlparse(url).hostname in ('localhost','127.0.0.1','::1') for url in (BASE,API,os.environ['DATABASE_URL']))

def main():
    owner=asyncio.run(roles['seed']())
    ident=roles['setup_board']();key=str(uuid4());endpoint=f'/api/v1/boards/{ident}/document'
    def marker(id,lat,lon):return {'id':id,'title':'Метка '+id,'description':'','lat':lat,'lon':lon,'year':1914}
    a,b,c=[marker('A',15,40),marker('B',20,45),marker('C',35,20)]
    editedB={**b,'title':'Исправленная B','lon':48,'description':'Сохранить пояснение B'}
    expectedD={'title':'Независимая D','description':'Новая метка коллеги','lat':-10,'lon':-20,'year':1914}
    initial={'kind':'atlas','scope':'history','title':'QA atlas markers','mode':'historical','year':1914,'showLabels':True,'showGrid':False,'showCoordinates':False,'showCities':False,'showEvents':False,'markers':[a,b,c],'regionId':'world','borderView':'russian','hypsometry':False,'paintedCountries':{}}
    item={'id':key,'kind':'graph','graphFigureId':'history-atlas','graphPurpose':'geometry','graphAxisMode':'none','text':initial['title'],'createdBy':owner,'x':150,'y':115,'width':850,'height':520,'schoolDiagram':initial}
    selector=f'.board-object[data-object="{key}"]'
    def slots(markers):return {m['id']:m for m in markers}
    with httpx.Client(base_url=API,headers=roles['headers']('owner')) as client:
        previous=client.get(endpoint);previous.raise_for_status();p=previous.json()
        client.put(endpoint,json={'expected_version':p['version'],'document':{**p['document'],'items':[item]}}).raise_for_status()
        def read():
            r=client.get(endpoint);r.raise_for_status();v=r.json();value=next(i for i in v['document']['items'] if i['id']==key)
            return v['version'],value['schoolDiagram']['markers']
        def wait(expected,after,page):
            for _ in range(160):
                value=read()
                if value[0]>after and slots(value[1])==slots(expected):return value
                page.wait_for_timeout(100)
            raise AssertionError(('Expected marker identities and fields not saved',expected,read()))
        start,_=read()
        with sync_playwright() as pw:
            opts={'headless':True}
            if os.getenv('CHROMIUM_EXECUTABLE'):opts.update(executable_path=os.environ['CHROMIUM_EXECUTABLE'],args=['--no-sandbox','--disable-dev-shm-usage'])
            browsers=[]
            try:
                browsers=[pw.chromium.launch(**opts) for _ in range(2)]
                contexts=[browser.new_context(viewport={'width':1440,'height':900},service_workers='block') for browser in browsers]
                observed=[[],[]]
                for context,requests in zip(contexts,observed):fixture['set_local_fixture'](context,requests)
                teacher,peer=[context.new_page() for context in contexts]
                for page,name in ((teacher,'owner'),(peer,'colleague')):
                    roles['login'](page,name);roles['assert_board'](page,ident,True,name=='owner')
                def editor(page):return page.get_by_role('dialog',name='Редактор: Исторические карты',exact=True)
                def marker_rows(page):return editor(page).locator('.lektrus-atlas-own-marker')
                def open_editor(page):
                    expect(page.locator(selector)).to_be_visible(timeout=60000)
                    page.locator('[data-interface-control="select"]:visible').first.click();page.keyboard.press('Control+a')
                    page.get_by_role('button',name='Настроить учебный объект',exact=True).click()
                    expect(editor(page)).to_be_visible(timeout=30000)
                    expect(editor(page).locator('.lektrus-atlas-overlay')).to_have_count(0,timeout=30000)
                    expect(editor(page).get_by_text('Карта недоступна',exact=True)).to_have_count(0)
                    toggle=editor(page).locator('.lektrus-atlas-inspector-toggle')
                    if toggle.get_attribute('aria-expanded')!='true':toggle.click()
                    summary=editor(page).locator('.lektrus-atlas-own-markers summary');expect(summary).to_be_visible()
                    if not summary.evaluate('node=>node.parentElement.open'):summary.click()
                def displayed(page):
                    return marker_rows(page).evaluate_all("""rows=>rows.map(row=>{const fields=Array.from(row.querySelectorAll('input'));return {title:fields[0].value,lat:+fields[1].value,lon:+fields[2].value,year:+fields[3].value,description:row.querySelector('textarea').value}})""")
                def values(markers):return sorted(({k:v for k,v in m.items() if k!='id'} for m in markers),key=lambda m:m['title'])
                def check_ui(page,expected):
                    expect(marker_rows(page)).to_have_count(len(expected));assert sorted(displayed(page),key=lambda m:m['title'])==values(expected)
                def save(page):
                    editor(page).get_by_role('button',name='Сохранить изменения',exact=True).click();expect(editor(page)).to_be_hidden(timeout=30000)
                def working(page,expected):
                    page.wait_for_function(roles['working_copy_probe']("""async ({ident,key,expected})=>{
                    const raw=await readWorkingCopy(ident);const v=raw&&JSON.parse(raw).items.find(x=>x.id===key);const marks=v?.schoolDiagram?.markers;if(!marks)return false;
                    const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
                    const entries=x=>canonical([...x].sort((a,b)=>a.id.localeCompare(b.id)));
                    return JSON.stringify(entries(marks))===JSON.stringify(entries(expected));
                    }"""),arg={'ident':ident,'key':key,'expected':expected},polling=100,timeout=30000)
                for page in (teacher,peer):open_editor(page);check_ui(page,[a,b,c])
                assert all('world_1914.geojson' in requests and any('_land.geojson' in name for name in requests) for requests in observed),observed
                # The owner's A deletion remains in its detached editor.
                marker_rows(teacher).nth(0).get_by_role('button',name='Удалить метку',exact=True).click();check_ui(teacher,[b,c])
                assert read()==(start,[a,b,c]),'Detached A deletion was saved before confirmation'
                # Co-teacher changes B through ordinary field controls and saves.
                peer_b=marker_rows(peer).nth(1)
                peer_b.get_by_label('Название',exact=True).fill(editedB['title'])
                peer_b.get_by_label('Долгота',exact=True).fill(str(editedB['lon']))
                peer_b.get_by_label('Пояснение',exact=True).fill(editedB['description'])
                editor(peer).get_by_role('button',name='+ Добавить метку',exact=True).click()
                new_row=marker_rows(peer).last
                new_row.get_by_label('Название',exact=True).fill(expectedD['title'])
                new_row.get_by_label('Широта',exact=True).fill(str(expectedD['lat']))
                new_row.get_by_label('Долгота',exact=True).fill(str(expectedD['lon']))
                new_row.get_by_label('Пояснение',exact=True).fill(expectedD['description'])
                check_ui(peer,[a,editedB,c,expectedD]);save(peer)
                for _ in range(160):
                    peer_version,peer_marks=read()
                    extra=[mark for mark in peer_marks if mark['id'] not in ('A','B','C')]
                    if peer_version>start and len(extra)==1 and {k:v for k,v in extra[0].items() if k!='id'}==expectedD and slots(peer_marks)==slots([a,editedB,c,extra[0]]):break
                    peer.wait_for_timeout(100)
                else:raise AssertionError(('B/D co-teacher update was not saved',read()))
                d=extra[0];working(peer,[a,editedB,c,d])
                check_ui(teacher,[b,c]) # the first editor really is stale
                print('Co-teacher B and new D committed; owner still sees original B in open detached editor',flush=True)
                save(teacher)
                delete_version,_=wait([editedB,c,d],peer_version,teacher)
                for page in (teacher,peer):working(page,[editedB,c,d])
                print('Owner A delete saved without reversing co-teacher B fields or removing D',flush=True)
                # Board personal Undo/Redo is the real keyboard command.
                teacher.keyboard.press('Control+z')
                undo_version,_=wait([a,editedB,c,d],delete_version,teacher)
                for page in (teacher,peer):working(page,[a,editedB,c,d])
                teacher.keyboard.press('Control+y')
                redo_version,_=wait([editedB,c,d],undo_version,teacher)
                for page in (teacher,peer):working(page,[editedB,c,d])
                for page in (teacher,peer):
                    page.reload();open_editor(page);check_ui(page,[editedB,c,d]);working(page,[editedB,c,d])
                assert read()[0]==redo_version and slots(read()[1])==slots([editedB,c,d]),'Reload changed persisted marker state'
                print('PASS: two real teacher editors, stale A deletion vs B update + D add, exact own Undo/Redo and both reloads. Synthetic map background only.',flush=True)
            finally:
                for browser in browsers:browser.close()

if __name__=='__main__':main()
