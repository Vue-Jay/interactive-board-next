"""One actual two-author Legacy N4 reopen regression (not N1–3 repeated).
Held local Save for formula + notes, close before peer lock/delete, reopen
with archive quota denied, download untouched drafts, then reopen to retry.
All inputs, API, database and browser working copies are disposable local.
"""
import asyncio,importlib.util,json,os,re,time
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
 owner=asyncio.run(owner_id());ident=r.setup_board();path='/api/v1/boards/'+ident+'/document';ids={k:str(uuid4()) for k in ('formula','frame')}
 formula_text='Local unpublished x^3+y';note_text='Local unpublished note with exact text'
 with httpx.Client(base_url=r.API,headers=r.headers('owner')) as api,sync_playwright() as pw:
  old=api.get(path).json();items=[
   {'id':ids['frame'],'kind':'frame','x':180,'y':150,'width':320,'height':240,'text':'QA frame','notes':'Old note','createdBy':owner},
   {'id':ids['formula'],'kind':'formula','x':530,'y':150,'width':380,'height':180,'text':'x+y','createdBy':owner},
  ]
  resp=api.put(path,json={'expected_version':old['version'],'document':{**old['document'],'items':items}});resp.raise_for_status();initial_version=resp.json()['version']
  def get():
   res=api.get(path);res.raise_for_status();return res.json()
  def server(key):return next((i for i in get()['document']['items'] if i['id']==ids[key]),None)
  browser=pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-gpu','--disable-extensions'])
  held={'active':False,'writes':[],'revisions':[]}
  def kind(message):
   try:return json.loads(message).get('type')
   except:return None
  def setup_page(ctx,who):
   p=ctx.new_page();p.set_default_timeout(12000);p.on('pageerror',lambda e: print('PAGEERROR',who,e,flush=True));return p
  def connect(who):
   ctx=browser.new_context(viewport={'width':1240,'height':800},service_workers='block',accept_downloads=True);p=setup_page(ctx,who)
   if who=='owner':
    def socket(client):
     server_sock=client.connect_to_server()
     def send(message):
      if held['active'] and kind(message)=='ink_commit':held['writes'].append((server_sock,message))
      else:server_sock.send(message)
     def receive(message):
      if held['active'] and kind(message)=='document_changed':held['revisions'].append((client,message))
      else:client.send(message)
     client.on_message(send);server_sock.on_message(receive)
    p.route_web_socket(re.compile(r'/api/v1/boards/'+ident+r'/events(?:\?.*)?$'),socket)
    def block(route):
     if held['active'] and route.request.method in ('PATCH','PUT'):route.abort('failed')
     else:route.continue_()
    p.route(re.compile(re.escape(r.API+path)+r'(?:\?.*)?$'),block)
   r.login(p,who);p.goto(r.BASE+'/board/'+ident);expect(p.locator('section.board')).to_be_visible(timeout=90000);p.locator('.zoom-value:visible').first.click();return p,ctx
  a,ac=connect('owner');b,bc=connect('colleague')
  def obj(p,key):return p.locator('.board-object[data-object="'+ids[key]+'"]')
  def select(p,key):p.locator('[data-interface-control="select"]:visible').first.click();obj(p,key).click(position={'x':40,'y':16})
  def formula(p):return p.locator('.formula-editor-modal')
  def notes(p):return p.locator('.notes-editor-modal')
  def open_formula(p):
   select(p,'formula');p.locator('button[title="Редактировать формулу"]:visible').first.click();expect(formula(p)).to_be_visible()
  def open_notes(p):
   select(p,'frame');p.locator('.selection-more summary:visible').first.click();p.get_by_role('button',name='Заметки к фрейму',exact=True).filter(visible=True).first.click();expect(notes(p)).to_be_visible()
  def save(p,modal):modal(p).get_by_role('button',name='Сохранить',exact=True).click();expect(modal(p)).to_have_count(0)
  def raw_copy(p):return p.evaluate(r.working_copy_probe('async ident=>await readWorkingCopy(ident)'),ident)
  def wait_server(key,pred,msg,timeout=18):
   end=time.monotonic()+timeout
   while time.monotonic()<end:
    here=server(key)
    if pred(here):return here
    b.wait_for_timeout(100)
   raise AssertionError(msg+' '+repr(server(key)))
  held['active']=True
  open_formula(a);formula(a).locator('#formula-source').fill(formula_text);formula(a).get_by_label('Размер формулы в пикселях').fill('40');save(a,formula)
  open_notes(a);notes(a).locator('textarea').fill(note_text);save(a,notes)
  a.wait_for_function(r.working_copy_probe('''async ({ident,ids,formula,note})=>{
    const raw=await readWorkingCopy(ident);if(!raw)return false;
    const d=JSON.parse(raw),f=d.items.find(i=>i.id===ids.formula),n=d.items.find(i=>i.id===ids.frame);
    return !!d.__lektrusDraft&&f?.text===formula&&f?.fontSize===40&&n?.notes===note;
  }'''),arg={'ident':ident,'ids':ids,'formula':formula_text,'note':note_text},timeout=25000)
  pending_raw=raw_copy(a);pending=json.loads(pending_raw);assert pending['__lektrusDraft']['version']==initial_version
  assert get()['version']==initial_version and server('formula')['text']=='x+y' and server('frame')['notes']=='Old note'
  # Close the page while exact pending bytes still exist, BEFORE the peer
  # changes the authority. Its context/session/IDB persists; no lost socket
  # packet can accidentally commit later, nor can a live rebase archive first.
  a.close();held['active']=False
  select(b,'formula');b.locator('button[title="Заблокировать"]:visible').first.click();wait_server('formula',lambda i:i and i.get('locked'),'peer lock not saved')
  select(b,'frame');b.keyboard.press('Delete');wait_server('frame',lambda i:i is None,'peer delete not saved')
  peer_version=get()['version'];assert peer_version>initial_version and server('formula')['text']=='x+y'
  print('PASS held real scalar saves remained in exact IDB draft; closed before real peer lock/delete.',flush=True)
  # Force only v2 archive quota failure at page initialization, while actual
  # IndexedDB cache and every network call are unchanged.
  retry=setup_page(ac,'owner-quota');retry.add_init_script('''(() => {
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){if(key.includes('.study-editor-conflicts.v2.'))throw new DOMException('QA quota','QuotaExceededError');return write.call(this,key,value);};
  })()''')
  retry.goto(r.BASE+'/board/'+ident);expect(retry.locator('section.board')).to_be_visible(timeout=90000)
  expect(retry.get_by_role('alert').filter(has_text='Исходная локальная копия защищена; черновики редакторов')).to_be_visible(timeout=15000)
  assert raw_copy(retry)==pending_raw, 'quota changed exact pending envelope'
  assert get()['version']==peer_version and server('formula')['locked'] and server('frame') is None
  assert retry.evaluate("Object.keys(localStorage).filter(k=>k.includes('.study-editor-conflicts.v2.')).length")==0
  with retry.expect_download() as downloaded:retry.get_by_role('button',name='Скачать черновики редакторов',exact=True).click()
  payload=json.loads(Path(downloaded.value.path()).read_text());recs={d['kind']:d for d in payload['drafts']}
  assert recs['formula']['reason']=='locked' and recs['formula']['local']['text']==formula_text and recs['formula']['local']['fontSize']==40 and recs['formula']['remote']['locked'] is True
  assert recs['frame']['reason']=='deleted' and recs['frame']['local']['notes']==note_text and recs['frame']['remote'] is None
  print('PASS actual reopen quota: server authoritative, exact pending bytes retained, actual JSON download contains both unpublished drafts.',flush=True)
  retry.close()
  # New page in SAME context, without the per-page quota injection. App
  # startup should archive before replacing the pending envelope.
  healthy=setup_page(ac,'owner-retry');healthy.goto(r.BASE+'/board/'+ident);expect(healthy.locator('section.board')).to_be_visible(timeout=90000)
  expect(healthy.get_by_role('alert').filter(has_text='Сохранено конфликтных черновиков редакторов: 2')).to_be_visible(timeout=15000)
  prefix='lesson-board.document.v1.board.'+ident+'.account.'+owner+'.study-editor-conflicts.v2.'
  packed=healthy.evaluate('prefix=>Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(k=>JSON.parse(localStorage.getItem(k)))',prefix)
  recovered={d['kind']:d for d in packed};assert len(packed)==2 and recovered['formula']['local']['text']==formula_text and recovered['frame']['local']['notes']==note_text
  healthy.wait_for_function(r.working_copy_probe('''async ({ident,ids})=>{
    const raw=await readWorkingCopy(ident);if(!raw)return false;const d=JSON.parse(raw),f=d.items.find(i=>i.id===ids.formula);
    return !d.__lektrusDraft&&f?.locked===true&&f.text==='x+y'&&!d.items.some(i=>i.id===ids.frame);
  }'''),arg={'ident':ident,'ids':ids},timeout=20000)
  assert get()['version']==peer_version and server('formula')['text']=='x+y' and server('formula')['locked'] and server('frame') is None
  print('PASS real retry reopen: both immutable scoped v2 drafts persisted, ordinary IDB clean, no resurrection/new revision, authoritative lock retained.',flush=True)
  browser.close()
  print('ALL N4 SCALAR REOPEN STEPS PASS',flush=True)
if __name__=='__main__':main()
