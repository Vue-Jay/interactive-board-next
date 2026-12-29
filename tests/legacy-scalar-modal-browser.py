"""One disposable Legacy real two-author regression, N1/N2/N3 only."""
import asyncio,importlib.util,os,time
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import httpx,asyncpg
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('participant_roles',Path(__file__).with_name('participant-roles-browser.py'))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)

def main():
 assert os.getenv('LEKTRUS_DISPOSABLE_QA_DB')=='1'
 assert all(urlparse(s).hostname in ('127.0.0.1','localhost','::1') for s in (r.BASE,r.API,os.environ['DATABASE_URL']))
 async def owner_id():
  c=await asyncpg.connect(os.environ['DATABASE_URL']);owner=await c.fetchval("SELECT id FROM account_users WHERE email='owner@roles.example'");await c.close()
  return str(owner) if owner else await r.seed()
 owner=asyncio.run(owner_id());ident=r.setup_board();path='/api/v1/boards/'+ident+'/document'
 ids={key:str(uuid4()) for key in ('frame','formula')}
 with httpx.Client(base_url=r.API,headers=r.headers('owner')) as api,sync_playwright() as pw:
  old=api.get(path).json();items=[
   {'id':ids['frame'],'kind':'frame','x':180,'y':150,'width':320,'height':240,'text':'QA frame','createdBy':owner},
   {'id':ids['formula'],'kind':'formula','x':530,'y':150,'width':380,'height':180,'text':'x+y','createdBy':owner},
  ]
  res=api.put(path,json={'expected_version':old['version'],'document':{**old['document'],'items':items}});res.raise_for_status()
  def get():
   response=api.get(path);response.raise_for_status();return response.json()
  def server(key):return next((i for i in get()['document']['items'] if i['id']==ids[key]),None)
  assert all(k not in server('formula') for k in ('fontSize','color')) and 'notes' not in server('frame')
  browser=pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-gpu','--disable-extensions'])
  def connect(who):
   ctx=browser.new_context(viewport={'width':1240,'height':800},service_workers='block');p=ctx.new_page();p.set_default_timeout(12000)
   p.on('pageerror',lambda e: print('PAGEERROR',who,e,flush=True))
   r.login(p,who);p.goto(r.BASE+'/board/'+ident);expect(p.locator('section.board')).to_be_visible(timeout=90000);p.locator('.zoom-value:visible').first.click();return p,ctx
  a,ac=connect('owner');b,bc=connect('colleague')
  def wait(key,pred,msg,timeout=18):
   end=time.monotonic()+timeout
   while time.monotonic()<end:
    item=server(key)
    if pred(item):return item
    a.wait_for_timeout(100)
   raise AssertionError(msg+' '+repr(server(key)))
  def obj(p,key):return p.locator('.board-object[data-object="'+ids[key]+'"]')
  def select(p,key):
   p.locator('[data-interface-control="select"]:visible').first.click();obj(p,key).click(position={'x':40,'y':16})
  def formula(p):return p.locator('.formula-editor-modal')
  def notes(p):return p.locator('.notes-editor-modal')
  def open_formula(p):
   select(p,'formula');p.locator('button[title="Редактировать формулу"]:visible').first.click();expect(formula(p)).to_be_visible()
  def open_notes(p):
   select(p,'frame');p.locator('.selection-more summary:visible').first.click();p.get_by_role('button',name='Заметки к фрейму',exact=True).filter(visible=True).first.click();expect(notes(p)).to_be_visible()
  def save(p,which):which(p).get_by_role('button',name='Сохранить',exact=True).click()
  def check_copy(p,key,fields=None,absent=False):
   p.wait_for_function(r.working_copy_probe('''async ({ident,key,fields,absent})=>{
     const raw=await readWorkingCopy(ident);if(!raw)return false;
     const d=JSON.parse(raw),item=d.items.find(i=>i.id===key);
     return absent?!item:!!item&&Object.entries(fields).every(([k,v])=>JSON.stringify(item[k])===JSON.stringify(v));
   }'''),arg={'ident':ident,'key':ids[key],'fields':fields or {},'absent':absent},timeout=25000)
  # N1: both open initially absent notes, untouched owner Save after peer writes.
  open_notes(a);open_notes(b);expect(notes(a).locator('textarea')).to_have_value('');notes(b).locator('textarea').fill('Peer note saved from real colleague editor');save(b,notes)
  expect(notes(b)).to_have_count(0);note=wait('frame',lambda i:i and i.get('notes')=='Peer note saved from real colleague editor','peer note not saved');check_copy(a,'frame',{'notes':note['notes']})
  version=get()['version'];save(a,notes);expect(notes(a)).to_have_count(0);a.wait_for_timeout(500)
  assert server('frame')['notes']==note['notes'] and get()['version']==version
  print('PASS N1 two authors: untouched absent note saves no revision and peer note remains.',flush=True)
  # N3: A changes expression only from missing defaults, B changes style only.
  open_formula(a);open_formula(b);expect(formula(a).locator('#formula-source')).to_have_value('x+y')
  formula(a).locator('#formula-source').fill('x^2+y');formula(b).get_by_label('Размер формулы в пикселях').fill('42');formula(b).get_by_role('button',name='Цвет формулы #dc4c64',exact=True).click();save(b,formula)
  expect(formula(b)).to_have_count(0);styled=wait('formula',lambda i:i and i.get('fontSize')==42 and i.get('color')=='#dc4c64','peer style not persisted');assert styled['text']=='x+y';check_copy(a,'formula',{'fontSize':42,'color':'#dc4c64'})
  save(a,formula);expect(formula(a)).to_have_count(0);combined=wait('formula',lambda i:i and i['text']=='x^2+y','owner text not persisted');assert combined['fontSize']==42 and combined['color']=='#dc4c64'
  for p in (a,b):check_copy(p,'formula',{'text':'x^2+y','fontSize':42,'color':'#dc4c64'})
  print('PASS N3 two authors: actual local expression and peer font 42/color both persisted on both working copies.',flush=True)
  # N2 lock: author A draft remains open, B locks via actual selection toolbar.
  open_formula(a);formula(a).locator('#formula-source').fill('x^3+y');select(b,'formula');b.locator('button[title="Заблокировать"]:visible').first.click()
  wait('formula',lambda i:i and i.get('locked'),'peer lock not saved');check_copy(a,'formula',{'locked':True});version=get()['version'];save(a,formula)
  expect(formula(a)).to_be_visible();expect(formula(a).get_by_role('alert')).to_contain_text('Черновик оставлен открытым');expect(formula(a).locator('#formula-source')).to_have_value('x^3+y');assert server('formula')['text']=='x^2+y' and get()['version']==version
  formula(a).get_by_role('button',name='Отмена',exact=True).click();expect(formula(a)).to_have_count(0)
  print('PASS N2 formula lock before Save: actual editor keeps draft and alert, no new revision or overwrite.',flush=True)
  # N2 delete: B removes frame; owner A keeps unsaved notes and does not resurrect.
  open_notes(a);notes(a).locator('textarea').fill('Local notes to retain after deletion');select(b,'frame');b.keyboard.press('Delete')
  wait('frame',lambda i:i is None,'peer frame delete not persisted');check_copy(a,'frame',absent=True);version=get()['version'];save(a,notes)
  expect(notes(a)).to_be_visible();expect(notes(a).get_by_role('alert')).to_contain_text('Черновик оставлен открытым');expect(notes(a).locator('textarea')).to_have_value('Local notes to retain after deletion');assert server('frame') is None and get()['version']==version
  notes(a).get_by_role('button',name='Отмена',exact=True).click();expect(notes(a)).to_have_count(0)
  print('PASS N2 frame delete before Save: actual editor keeps exact notes and alert, deleted frame stays deleted.',flush=True)
  browser.close()
  print('ALL 4 SCALAR MODAL CASES PASS',flush=True)
if __name__=='__main__':main()
