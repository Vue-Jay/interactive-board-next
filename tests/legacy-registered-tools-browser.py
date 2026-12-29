"""Focused local acceptance: authenticated learner and owner, isolated browsers/PostgreSQL."""
import asyncio, importlib.util, json, os, sys, time
from pathlib import Path
from urllib.parse import urlparse
import httpx
from playwright.sync_api import sync_playwright,expect
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
spec=importlib.util.spec_from_file_location('roles',HERE/'participant-roles-browser.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
assert os.getenv('LEKTRUS_DISPOSABLE_QA_DB')=='1'
assert all(urlparse(s).hostname in ('127.0.0.1','localhost') for s in (r.BASE,r.API,os.environ['DATABASE_URL']))
assert urlparse(os.environ['DATABASE_URL']).path.startswith('/registered_')
asyncio.run(r.seed());board=r.setup_board();docurl=f'/api/v1/boards/{board}/document'
print('Start test with two signed-in accounts, no guest joins; board',board,flush=True)
with httpx.Client(base_url=r.API,headers=r.headers('owner')) as api,sync_playwright() as pw:
 def state():
  res=api.get(docurl);res.raise_for_status();return res.json()
 def wait_state(test,label):
  end=time.monotonic()+15
  while True:
   s=state()
   if test(s['document']['items']):return s
   if time.monotonic()>end:raise AssertionError((label,s))
   a.wait_for_timeout(100)
 def ids(items):return {i['id'] for i in items}
 def screen(page,x,y):
  return page.evaluate('''([x,y])=>{const el=document.querySelector('.world'),rect=el.getBoundingClientRect(),m=new DOMMatrix(getComputedStyle(el).transform);return [rect.left+x*m.a,rect.top+y*m.d]}''',[x,y])
 def tool(page,kind):
  page.locator(f'[data-interface-control="{kind}"]:visible').first.click()
 def gesture(page,p1,p2,steps=22):
  page.mouse.move(*screen(page,*p1));page.mouse.down()
  try:page.mouse.move(*screen(page,*p2),steps=steps)
  finally:page.mouse.up()
 def draw(page,kind,y):
  tool(page,kind);previous=ids(state()['document']['items'])
  gesture(page,(300,y),(540,y))
  s=wait_state(lambda items:any(i['id'] not in previous and i['kind']==kind and i.get('width',0)>210 for i in items),'draw '+kind)
  return next(i for i in s['document']['items'] if i['id'] not in previous and i['kind']==kind)
 def pixels(points,bits):
  pts=[{'x':x,'y':y} for x,y in points]
  for page,label in ((a,'teacher'),(b,'registered learner')):
   end=time.monotonic()+12
   while True:
    seen=r.ink_pixels(page,pts)
    if seen==bits:break
    if time.monotonic()>end:raise AssertionError((label,'render',pts,bits,seen))
    page.wait_for_timeout(100)
 def history(page,label):
  ctrl=page.locator('.mobile-undo-redo').get_by_role('button',name=label,exact=True)
  expect(ctrl).to_be_enabled(timeout=10000);ctrl.click()
 def erase(page,x,y):
  tool(page,'eraser')
  page.locator('[data-eraser-mode="partial"]:visible').first.click()
  gesture(page,(x,y-28),(x,y+28))
 def phase(text):print('PASS',text,flush=True)
 def init_browser():
  return pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
 browsers=[init_browser(),init_browser()]
 try:
  ctx=[bb.new_context(viewport={'width':1363,'height':936},service_workers='block') for bb in browsers]
  a,b=[c.new_page() for c in ctx]
  for p,name in ((a,'owner'),(b,'learner')):
   r.login(p,name);p.goto(r.BASE+'/board/'+board)
   expect(p.locator('section.board')).to_be_visible(timeout=90000);p.locator('.zoom-value:visible').first.click()
  auth=lambda page:page.evaluate("JSON.parse(localStorage.getItem('lektrus.selfhost.session.v1')).user")
  owner,learner=auth(a),auth(b)
  assert owner['id']!=learner['id'] and owner['email']=='owner@roles.example' and learner['email']=='learner@roles.example'
  phase('two independent Chromium processes, two distinct registered logins')
  one=draw(a,'pen',260);two=draw(b,'marker',405);three=draw(a,'pen',570)
  assert one['createdBy']==three['createdBy']==owner['id'] and two['createdBy']==learner['id']
  key={one['id'],two['id'],three['id']}
  pts=[(420,260),(420,405),(420,570)]
  pixels(pts,[True]*3)
  phase('bidirectional teacher pen/learner marker, all three marks visible on both and durable')
  history(b,'Отменить')
  wait_state(lambda items:ids(items)==key-{two['id']},'learner own undo')
  pixels(pts,[True,False,True]);history(b,'Повторить')
  wait_state(lambda items:ids(items)==key,'learner own redo');pixels(pts,[True]*3)
  phase('learner Undo/Redo after later teacher write preserves both teacher strokes')
  history(a,'Отменить');wait_state(lambda items:ids(items)==key-{three['id']},'teacher undo');pixels(pts,[True,True,False])
  history(a,'Повторить');wait_state(lambda items:ids(items)==key,'teacher redo');pixels(pts,[True]*3)
  phase('teacher Undo/Redo preserves learner marker')
  tool(b,'select');gesture(b,(365,405),(365,470),steps=15)
  moved=wait_state(lambda items:ids(items)==key and any(i['id']==two['id'] and abs(i['y']-two['y']-65)<1 and abs(i['x']-two['x'])<1 for i in items),'student move')
  pixels([(420,405),(420,470),(420,260),(420,570)],[False,True,True,True])
  phase(f"student moves own marker +65; same durable ID; old position blank, new one visible on both; rev {moved['version']}")
  def spans(items,source):
   return sorted([i for i in items if i['id']==source['id'] or i.get('inkRoot')==source['id']],key=lambda i:i['x'])
  erase(b,415,260);wait_state(lambda items:len(spans(items,one))==2,'learner partial eraser')
  erase(a,465,470);s=wait_state(lambda items:len(spans(items,one))==2 and len(spans(items,two))==2,'teacher partial eraser')
  finalpts=[(355,260),(415,260),(510,260),(355,470),(465,470),(510,470),(420,405),(420,570)]
  bits=[True,False,True,True,False,True,False,True];pixels(finalpts,bits)
  s=state();items=s['document']['items'];assert len(items)==5 and next(i for i in items if i['id']==three['id'])==three
  phase(f"each role partially erases the other's stroke, both gaps and all four surviving sides on both screens; {len(items)} durable objects")
  for p in (a,b):p.reload();expect(p.locator('section.board')).to_be_visible(timeout=90000)
  pixels(finalpts,bits);assert state()['document']['items']==items
  phase(f"both pages reloaded, identical converged observations, PostgreSQL snapshot unchanged. Final revision {state()['version']}, {len(items)} objects.")
 finally:
  for bb in browsers:bb.close()
