"""Focused desktop UI + API role contract on an explicitly disposable DB."""
import asyncio, importlib.util, os, sys
from pathlib import Path
from urllib.parse import urlparse
import asyncpg
import httpx
from playwright.sync_api import sync_playwright, expect
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here))
spec=importlib.util.spec_from_file_location('roles',here/'participant-roles-browser.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
assert os.getenv('LEKTRUS_DISPOSABLE_QA_DB')=='1'
assert all(urlparse(s).hostname in ('127.0.0.1','localhost') for s in (r.BASE,r.API,os.environ['DATABASE_URL']))
assert urlparse(os.environ['DATABASE_URL']).path.startswith('/registered_')
owner_id=asyncio.run(r.seed())
async def seed_admin():
 conn=await asyncpg.connect(os.environ['DATABASE_URL'])
 try: await conn.execute("UPDATE account_users SET is_admin=true WHERE email='colleague@roles.example'")
 finally: await conn.close()
asyncio.run(seed_admin())
board=r.setup_board();root=f'/api/v1/boards/{board}';docurl=root+'/document'
def request(name,method,path,expected=200,**kwargs):
 with httpx.Client(base_url=r.API,headers=r.headers(name)) as client:
  resp=client.request(method,path,**kwargs)
  assert resp.status_code==expected,(name,method,path,expected,resp.status_code,resp.text[:300]);return resp.json()
def state():return request('owner','GET',docurl)
# Seed via real owner UI below rather than constructing an incomplete stroke.
baseline=state()
with sync_playwright() as pw:
 browser=pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
 try:
  for name,expected_role,author,owner,editable,admin in (
      ('owner','owner',True,True,True,False),
      ('learner','student',False,False,True,False),
      ('observer','observer',False,False,False,False),
      ('colleague','observer',False,False,False,True)):
   if os.getenv('LEKTRUS_QA_ADMIN_ONLY')=='1' and not admin:continue
   context=browser.new_context(viewport={'width':1363,'height':936},service_workers='block')
   page=context.new_page();page.on('pageerror',lambda err:print('PAGE ERROR:',err,flush=True));r.login(page,name);page.goto(r.BASE+'/board/'+board)
   expect(page.locator('section.board')).to_be_visible(timeout=90000)
   got=request(name,'GET',root);assert got['participant_role']==expected_role,got
   # Test capability, not exact typography, unrelated layout or small screen geometry.
   expect(page.locator('.topbar input[aria-label="Название доски"]')).to_have_count(int(author))
   expect(page.locator('.topbar [role="combobox"][aria-label="Выбрать предмет доски"]')).to_have_count(int(author))
   expect(page.locator('.topbar h1.lektrus-board-title-static')).to_have_count(int(not author))
   expect(page.locator('button[aria-label="Добавить участника"]:visible')).to_have_count(int(owner))
   r.assert_role_toolbar(page,editable,author);r.assert_history_controls(page,editable)
   if owner:
    page.locator('.zoom-value:visible').first.click();page.locator('[data-interface-control="pen"]:visible').first.click()
    start,end=page.evaluate('''()=>{const el=document.querySelector('.world'),rect=el.getBoundingClientRect(),m=new DOMMatrix(getComputedStyle(el).transform);return [[rect.left+300*m.a,rect.top+380*m.d],[rect.left+540*m.a,rect.top+380*m.d]]}''')
    page.mouse.move(*start);page.mouse.down();page.mouse.move(*end,steps=22);page.mouse.up()
    for _ in range(150):
     row=state();items=row['document']['items']
     if len(items)==1 and items[0].get('width',0)>210:break
     page.wait_for_timeout(100)
    else:raise AssertionError('owner fixture stroke not saved')
    page.wait_for_timeout(1000);baseline=state()
    assert len(baseline['document']['items'])==1
   if name=='learner':
    # Nothing of this freshly joined other user's history is undoable.
    expect(page.locator('.mobile-undo-redo').get_by_role('button',name='Отменить',exact=True)).to_be_disabled()
    expect(page.locator('.mobile-undo-redo').get_by_role('button',name='Повторить',exact=True)).to_be_disabled()
   if name=='observer':
    r.assert_viewer_mode(page)
    writes=[]
    page.on('request',lambda req:writes.append(req.url) if req.method in ('PATCH','PUT') and req.url.split('?')[0]==r.API+docurl else None)
    page.locator('.zoom-value:visible').first.click()
    # Standard tool keyboard shortcuts cannot unlock viewer or enable history.
    for key in ('v','p','e','Control+z','Control+Shift+z','Delete'):
     page.keyboard.press(key);r.assert_viewer_mode(page)
    p=page.evaluate('''()=>{const el=document.querySelector('.world'),rect=el.getBoundingClientRect(),m=new DOMMatrix(getComputedStyle(el).transform);return [rect.left+420*m.a,rect.top+380*m.d]}''')
    page.mouse.move(*p);page.mouse.down();page.mouse.move(p[0],p[1]+35,steps=10);page.mouse.up()
    page.wait_for_timeout(900);r.assert_viewer_mode(page)
    assert not writes,writes
    assert state()['document']==baseline['document'] and state()['version']==baseline['version']
   # Site admin section, data list and journal: owner rights are board-local,
   # distinct from platform admin. Student and observer never receive them.
   for endpoint in ('/api/v1/admin/users','/api/v1/admin/boards',root+'/sync-journal'):
    request(name,'GET',endpoint,200 if admin else 403)
   page.goto(r.BASE+'/app?section=admin')
   expect(page.locator('.lectris-workspace-stage')).to_be_visible(timeout=30000)
   expect(page.locator('.lectris-section-loading')).to_have_count(0,timeout=30000)
   expect(page.locator('.admin-section-nav')).to_have_count(int(admin),timeout=30000)
   if admin:
    page.locator('.admin-control-panel summary').click();switch=page.get_by_role('switch',name='Редактирование',exact=True)
    expect(switch).not_to_be_checked();switch.check()
    page.locator('.admin-section-nav button').filter(has_text='Доски').click()
    card=page.locator('.admin-board-card').filter(has_text=board)
    expect(card).to_have_count(1,timeout=30000);card.get_by_role('button',name='Открыть',exact=True).click()
    expect(page.locator('section.board')).to_be_visible(timeout=90000)
    expect(page.locator('.board-access-status.is-admin')).to_be_visible()
    expect(page.locator('.topbar input[aria-label="Название доски"]')).to_be_editable()
    r.assert_role_toolbar(page,True,True)
    print('PASS separate platform admin opens foreign board in explicit maintenance edit mode',flush=True)
   context.close();print('PASS',name,'board role',expected_role,'editable',editable,'author',author,'owner',owner,'global admin',admin,flush=True)
 finally:browser.close()
assert state()['document']==baseline['document'] and state()['version']==baseline['version']
print('PASS original revision unchanged; explicit admin maintenance permitted' if os.getenv('LEKTRUS_QA_ADMIN_ONLY')=='1' else 'PASS viewer and initial learner shortcuts did not save/erase; non-admin API+UI access denied; separate admin permitted. Original revision unchanged.',flush=True)
