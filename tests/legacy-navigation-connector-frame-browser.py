"""Disposable Legacy role/UI acceptance: hand, lasso group, frame and connector."""
import asyncio, copy, importlib.util, os, re, sys, time
from pathlib import Path
from urllib.parse import urlparse
import httpx
from playwright.sync_api import sync_playwright,expect
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here))
spec=importlib.util.spec_from_file_location('roles',here/'participant-roles-browser.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
assert os.getenv('LEKTRUS_DISPOSABLE_QA_DB')=='1'
assert all(urlparse(s).hostname in ('127.0.0.1','localhost') for s in (r.BASE,r.API,os.environ['DATABASE_URL']))
assert urlparse(os.environ['DATABASE_URL']).path.startswith('/registered_')
owner=asyncio.run(r.seed());board=r.setup_board();docurl=f'/api/v1/boards/{board}/document'
with httpx.Client(base_url=r.API,headers=r.headers('owner')) as api,sync_playwright() as pw:
 def state():
  response=api.get(docurl);response.raise_for_status();return response.json()
 def objs(row):return {i['id']:i for i in row['document']['items']}
 def await_state(predicate,label):
  end=time.monotonic()+15
  while True:
   row=state();items=objs(row)
   if predicate(items):return row
   if time.monotonic()>end:raise AssertionError((label,row))
   a.wait_for_timeout(100)
 def point(page,x,y):
  return page.evaluate('''([x,y])=>{const el=document.querySelector('.world'),rect=el.getBoundingClientRect(),m=new DOMMatrix(getComputedStyle(el).transform);return [rect.left+x*m.a,rect.top+y*m.d]}''',[x,y])
 def view(page):return page.locator('.world').evaluate('el=>getComputedStyle(el).transform')
 def choose(page,shortcut,kind):
  page.locator('[data-interface-control="select"]:visible').first.click();page.keyboard.press(shortcut)
  expect(page.locator('section.board')).to_have_class(re.compile(r'\bboard-tool-'+kind+r'\b'))
 def stroke(page,points):
  page.mouse.move(*point(page,*points[0]));page.mouse.down()
  try:
   for target in points[1:]:page.mouse.move(*point(page,*target),steps=10)
  finally:page.mouse.up()
 def element(page,ident):return page.locator(f'.board-object[data-object="{ident}"]')
 def seen(page,item):
  loc=element(page,item['id']);expect(loc).to_be_visible(timeout=15000)
  loc.evaluate('''(el,pos)=>{if(Math.abs(parseFloat(el.style.left)-pos.x)>.1||Math.abs(parseFloat(el.style.top)-pos.y)>.1)throw Error('geometry mismatch '+el.dataset.object)}''',{'x':item['x'],'y':item['y']})
 def binding_world(item,end):
  p=item['connector'+end];return item['x']+p['x'],item['y']+p['y']
 def near(p1,p2,eps=1):return all(abs(a-b)<eps for a,b in zip(p1,p2))
 # Existing ordinary shape fixture, used only as anchors (creation tested elsewhere).
 row=state();shape=lambda ident,x:{'id':ident,'kind':'shape','shapeType':'rectangle','x':x,'y':190,'width':120,'height':70,'color':'#5355c9','text':'','createdBy':owner}
 anchors=[shape('qa-anchor-a',250),shape('qa-anchor-b',530)]
 response=api.put(docurl,json={'expected_version':row['version'],'document':{**row['document'],'items':anchors}});response.raise_for_status()
 browsers=[pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage']) for _ in range(2)]
 try:
  a,b=[br.new_context(viewport={'width':1363,'height':936},service_workers='block').new_page() for br in browsers]
  for page,name in ((a,'owner'),(b,'learner')):
   page.on('pageerror',lambda error:print('PAGE ERROR:',error,flush=True));r.login(page,name);page.goto(r.BASE+'/board/'+board)
   expect(page.locator('section.board')).to_be_visible(timeout=90000);page.locator('.zoom-value:visible').first.click()
   for item in anchors:expect(element(page,item['id'])).to_be_visible(timeout=15000)
  learner_id=b.evaluate("JSON.parse(localStorage.getItem('lektrus.selfhost.session.v1')).user.id")
  choose(a,'c','connector');stroke(a,[(370,225),(530,225)])
  row=await_state(lambda i:len(i)==3 and any(o['kind']=='connector' for o in i.values()),'owner bound connector')
  bound=next(i for i in objs(row).values() if i['kind']=='connector')
  assert bound['createdBy']==owner and bound['connectorStartBinding']['itemId']=='qa-anchor-a' and bound['connectorEndBinding']['itemId']=='qa-anchor-b',bound
  assert near(binding_world(bound,'Start'),(370,225)) and near(binding_world(bound,'End'),(530,225)),bound
  expect(element(b,bound['id'])).to_be_visible(timeout=15000)
  print('PASS owner bound connector: both physical anchors, persisted, visible to registered learner',flush=True)
  choose(b,'c','connector');stroke(b,[(250,390),(530,430)])
  row=await_state(lambda i:len(i)==4 and sum(o['kind']=='connector' for o in i.values())==2,'student free connector')
  free=next(i for i in objs(row).values() if i['kind']=='connector' and i['id']!=bound['id'])
  assert free['createdBy']==learner_id and not free.get('connectorStartBinding') and not free.get('connectorEndBinding'),free
  expect(element(a,free['id'])).to_be_visible(timeout=15000)
  print('PASS student free connector created with correct author, visible to owner',flush=True)
  choose(a,'f','frame');a.mouse.click(*point(a,850,650))
  field=a.locator('textarea[aria-label="Текст объекта"]');expect(field).to_be_visible(timeout=15000);field.fill('QA frame');field.press('Control+Enter')
  row=await_state(lambda i:len(i)==5 and any(o['kind']=='frame' and o['text']=='QA frame' for o in i.values()),'owner frame')
  frame=next(i for i in objs(row).values() if i['kind']=='frame');assert frame['createdBy']==owner
  expect(element(b,frame['id'])).to_contain_text('QA frame',timeout=15000)
  b.locator('[data-interface-control="select"]:visible').first.click();b.keyboard.press('f')
  expect(b.locator('section.board')).not_to_have_class(re.compile(r'\bboard-tool-frame\b'))
  with httpx.Client(base_url=r.API,headers=r.headers('learner')) as pupil:
   bad={**frame,'id':'student-frame-forbidden','createdBy':learner_id}
   denied=pupil.patch(docurl,json={'expected_version':row['version'],'delta':{'items':{'upsert':[bad]}}})
   assert denied.status_code==403,(denied.status_code,denied.text)
  assert state()['version']==row['version']
  print('PASS owner frame and title retained; learner cannot create frame via UI shortcuts or authorized API token',flush=True)
  # Navigation is local only: blank-canvas space/mouse pan while other client stays still.
  before_view=view(b);peer_view=view(a);before=state()
  b.keyboard.down('Space');stroke(b,[(710,120),(790,170)]);b.keyboard.up('Space')
  b.wait_for_function("(before)=>getComputedStyle(document.querySelector('.world')).transform!==before",arg=before_view,timeout=5000)
  assert view(a)==peer_view and state()['version']==before['version'] and objs(state())==objs(before)
  b.locator('.zoom-value:visible').first.click()
  print('PASS local desktop hand/pan, peer camera and durable geometry unchanged',flush=True)
  # Free-form lasso selects three enclosed objects, not adjacent arrow or frame.
  choose(a,'q','lasso');before=state();selected=['qa-anchor-a','qa-anchor-b',bound['id']]
  stroke(a,[(215,160),(690,160),(690,300),(215,300),(215,160)])
  expect(a.locator('.board-object.selected')).to_have_count(3,timeout=10000)
  for ident in selected:expect(element(a,ident)).to_have_class(re.compile(r'\bselected\b'))
  assert state()['version']==before['version']
  grip=a.locator('[data-group-selection-drag="true"]');expect(grip).to_be_visible();box=grip.bounding_box();x=box['x']+box['width']/2;y=box['y']+box['height']/2
  a.mouse.move(x,y);a.mouse.down();a.mouse.move(x+65,y+45,steps=15);a.mouse.up()
  row=await_state(lambda i:all(abs(i[k]['x']-objs(before)[k]['x'])>50 and abs(i[k]['y']-objs(before)[k]['y'])>25 for k in selected),'group drag')
  prior=objs(before);moved=objs(row);dx=moved[selected[0]]['x']-prior[selected[0]]['x'];dy=moved[selected[0]]['y']-prior[selected[0]]['y']
  assert all(near((moved[k]['x']-prior[k]['x'],moved[k]['y']-prior[k]['y']),(dx,dy),.1) for k in selected)
  assert moved[frame['id']]==prior[frame['id']] and moved[free['id']]==prior[free['id']]
  conn=moved[bound['id']];assert conn['connectorStartBinding']==bound['connectorStartBinding'] and conn['connectorEndBinding']==bound['connectorEndBinding']
  assert near(binding_world(conn,'Start'),(370+dx,225+dy)) and near(binding_world(conn,'End'),(530+dx,225+dy))
  # Wait for the peer DOM to actually show the final saved geometry.
  for page in (a,b):
   for ident in selected:
    page.wait_for_function('''([id,x,y])=>{const e=document.querySelector('.board-object[data-object="'+id+'"]');return e&&Math.abs(parseFloat(e.style.left)-x)<.1&&Math.abs(parseFloat(e.style.top)-y)<.1}''',arg=[ident,moved[ident]['x'],moved[ident]['y']],timeout=15000)
  print('PASS lasso selects exact group; all three move rigidly with both connector bindings; excluded arrow/frame unaffected',flush=True)
  for page in (a,b):
   page.reload();expect(page.locator('section.board')).to_be_visible(timeout=90000)
   for item in moved.values():seen(page,item)
  assert objs(state())==moved
  print(f"PASS reload both clients; all {len(moved)} durable objects exact, revision {state()['version']}",flush=True)
 finally:
  for br in browsers:br.close()
