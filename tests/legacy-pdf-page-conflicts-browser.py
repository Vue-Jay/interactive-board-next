"""One actual Legacy teacher/pupil PDF page CAS vs lock, independent own shape.
Uses a real five-page PDF, held transport, actual user gestures, actual API,
PostgreSQL normalized records and both browsers' scoped IndexedDB copies.
"""
import asyncio,importlib.util,json,math,os,re,time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import httpx,asyncpg
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('participant_roles',Path(__file__).with_name('participant-roles-browser.py'))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
def pdf(count):
 pages=[3+2*i for i in range(count)];objects=[b'<< /Type /Catalog /Pages 2 0 R >>',('<< /Type /Pages /Kids ['+' '.join(f'{i} 0 R' for i in pages)+f'] /Count {count} >>').encode()]
 for i,page in enumerate(pages):
  stream=f'{.15+i*.12:.2f} 0.4 0.8 rg 10 10 180 260 re f'.encode();objects+=[f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents {page+1} 0 R >>'.encode(),b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream']
 out=b'%PDF-1.4\n';offsets=[]
 for index,obj in enumerate(objects,1):offsets.append(len(out));out+=str(index).encode()+b' 0 obj\n'+obj+b'\nendobj\n'
 xref=len(out);out+=b'xref\n0 '+str(len(objects)+1).encode()+b'\n0000000000 65535 f \n'+b''.join(f'{offset:010d} 00000 n \n'.encode() for offset in offsets)
 return out+b'trailer\n<< /Size '+str(len(objects)+1).encode()+b' /Root 1 0 R >>\nstartxref\n'+str(xref).encode()+b'\n%%EOF\n'
def main():
 assert os.getenv('LEKTRUS_DISPOSABLE_QA_DB')=='1';assert all(urlparse(s).hostname in ('127.0.0.1','localhost','::1') for s in (r.BASE,r.API,os.environ['DATABASE_URL']))
 async def users():
  c=await asyncpg.connect(os.environ['DATABASE_URL']);owner=await c.fetchval("SELECT id FROM account_users WHERE email='owner@roles.example'");await c.close()
  if not owner:owner=await r.seed()
  c=await asyncpg.connect(os.environ['DATABASE_URL']);learner=await c.fetchval("SELECT id FROM account_users WHERE email='learner@roles.example'");await c.close();return str(owner),str(learner)
 owner,learner=asyncio.run(users());ident=r.setup_board();path='/api/v1/boards/'+ident+'/document';pdf_id=str(uuid4());asset=str(uuid4());shape_id=str(uuid4());asset_path='/api/v1/boards/'+ident+'/assets/'+asset;original=pdf(5)
 with httpx.Client(base_url=r.API,headers=r.headers('owner')) as api,sync_playwright() as pw:
  old=api.get(path).json();api.post(asset_path,headers={'content-type':'application/pdf'},content=original).raise_for_status()
  original_pdf={'id':pdf_id,'kind':'pdf','assetId':asset,'name':'qa-five-pages.pdf','mime':'application/pdf','text':'','createdBy':owner,'x':180,'y':120,'width':200,'height':300,'pdfPage':1}
  shape={'id':shape_id,'kind':'shape','shapeType':'rectangle','text':'','createdBy':learner,'x':590,'y':180,'width':100,'height':90}
  res=api.put(path,json={'expected_version':old['version'],'document':{**old['document'],'items':[original_pdf]}});res.raise_for_status();version=res.json()['version']
  with httpx.Client(base_url=r.API,headers=r.headers('learner')) as pupil_api:
   res=pupil_api.patch(path,json={'expected_version':version,'delta':{'items':{'upsert':[shape]}}});res.raise_for_status();version=res.json()['version']
  def get():
   row=api.get(path);row.raise_for_status();return row.json()
  def server():return {i['id']:i for i in get()['document']['items']}
  browser=pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-gpu','--disable-extensions'])
  gate={'hold':False,'writes':[],'revisions':[]}
  def kind(message):
   try:return json.loads(message).get('type')
   except:return None
  def connect(who):
   ctx=browser.new_context(viewport={'width':1240,'height':800},service_workers='block');p=ctx.new_page();p.set_default_timeout(12000);p.on('pageerror',lambda e: print('PAGEERROR',who,e,flush=True))
   if who=='learner':
    def socket(client):
     server_sock=client.connect_to_server()
     def send(message):
      if gate['hold'] and kind(message)=='ink_commit':gate['writes'].append((server_sock,message))
      else:server_sock.send(message)
     def receive(message):
      if gate['hold'] and kind(message)=='document_changed':gate['revisions'].append((client,message))
      else:client.send(message)
     client.on_message(send);server_sock.on_message(receive)
    p.route_web_socket(re.compile(r'/api/v1/boards/'+ident+r'/events(?:\?.*)?$'),socket)
    def block(route):
     if gate['hold'] and route.request.method in ('PATCH','PUT','GET'):route.abort('failed')
     else:route.continue_()
    p.route(re.compile(re.escape(r.API+path)+r'(?:\?.*)?$'),block)
   r.login(p,who);p.goto(r.BASE+'/board/'+ident);expect(p.locator('section.board')).to_be_visible(timeout=90000);p.locator('.zoom-value:visible').first.click();return p,ctx
  t,tc=connect('owner');s,sc=connect('learner')
  def obj(p,id):return p.locator('.board-object[data-object="'+id+'"]')
  def select(p,id):p.locator('[data-interface-control="select"]:visible').first.click();obj(p,id).click(position={'x':18,'y':18});expect(obj(p,id)).to_have_class(re.compile(r'\bselected\b'))
  def wait(pred,msg,timeout=25):
   end=time.monotonic()+timeout
   while time.monotonic()<end:
    here=server()
    if pred(here):return here
    s.wait_for_timeout(100)
   raise AssertionError(msg+' '+repr(server()))
  def raw_copy(p):return p.evaluate(r.working_copy_probe('async ident=>await readWorkingCopy(ident)'),ident)
  # Actual pupil UI exercises the authorized old unlocked page. Hold its
  # durable write and all incoming document revisions before peer lock.
  select(s,pdf_id);pager=s.get_by_role('button',name='Следующая страница PDF',exact=True);expect(pager).to_be_enabled(timeout=20000)
  gate['hold']=True;pager.click();expect(s.get_by_role('spinbutton',name='Номер страницы PDF')).to_have_value('2')
  select(s,shape_id);box=obj(s,shape_id).bounding_box();x,y=box['x']+box['width']/2,box['y']+box['height']/2
  s.mouse.move(x,y);s.mouse.down();s.mouse.move(x+72,y+26,steps=9);s.mouse.up()
  s.wait_for_function(r.working_copy_probe('''async ({ident,pdfId,shapeId})=>{const raw=await readWorkingCopy(ident);if(!raw)return false;const d=JSON.parse(raw),p=d.items.find(i=>i.id===pdfId),s=d.items.find(i=>i.id===shapeId);return !!d.__lektrusDraft&&p?.pdfPage===2&&s?.x>630&&s?.y>195;}'''),arg={'ident':ident,'pdfId':pdf_id,'shapeId':shape_id},timeout=25000)
  pending=json.loads(raw_copy(s));loc={i['id']:i for i in pending['items']};assert pending['__lektrusDraft']['version']==version and get()['version']==version;assert server()[pdf_id]['pdfPage']==1 and server()[shape_id]['x']==590
  # Owner locks actual teacher PDF while pupil's still-unacknowledged legal
  # page+move are in its ordinary working copy.
  select(t,pdf_id);t.locator('button[title="Заблокировать"]:visible').first.click();peer=wait(lambda i:i[pdf_id].get('locked'),'Teacher lock not persisted');assert peer[pdf_id]['pdfPage']==1 and peer[shape_id]['x']==590
  peer_version=get()['version'];assert peer_version>version and json.loads(raw_copy(s))['__lektrusDraft']['version']==version
  gate['hold']=False
  for client,msg in gate['revisions']:client.send(msg)
  for sock,msg in gate['writes']:sock.send(msg)
  settled=wait(lambda i:math.isclose(i[shape_id]['x'],loc[shape_id]['x'],abs_tol=.01) and math.isclose(i[shape_id]['y'],loc[shape_id]['y'],abs_tol=.01),'Independent pupil shape remained blocked',35)
  assert settled[pdf_id]['locked'] and settled[pdf_id]['pdfPage']==1 and settled[pdf_id]['assetId']==asset and settled[shape_id]['createdBy']==learner
  for p in (t,s):
   p.wait_for_function(r.working_copy_probe('''async ({ident,pdfId,shapeId,x,y,asset})=>{const raw=await readWorkingCopy(ident);if(!raw)return false;const d=JSON.parse(raw),p=d.items.find(i=>i.id===pdfId),s=d.items.find(i=>i.id===shapeId);return !d.__lektrusDraft&&p?.locked===true&&p.pdfPage===1&&p.assetId===asset&&Math.abs(s.x-x)<.00001&&Math.abs(s.y-y)<.00001;}'''),arg={'ident':ident,'pdfId':pdf_id,'shapeId':shape_id,'x':settled[shape_id]['x'],'y':settled[shape_id]['y'],'asset':asset},timeout=25000)
   select(p,pdf_id);expect(p.get_by_role('spinbutton',name='Номер страницы PDF')).to_have_value('1');expect(p.get_by_role('button',name='Следующая страница PDF',exact=True)).to_be_disabled()
  async def check_pg():
   c=await asyncpg.connect(os.environ['DATABASE_URL'])
   try:
    rows=await c.fetch('SELECT item::jsonb FROM board_document_items WHERE board_id=$1',ident);items={i['id']:i for i in (json.loads(row[0]) for row in rows)}
    assert items[pdf_id]['locked'] and items[pdf_id]['pdfPage']==1 and items[pdf_id]['assetId']==asset
    assert math.isclose(items[shape_id]['x'],loc[shape_id]['x'],abs_tol=.00001) and math.isclose(items[shape_id]['y'],loc[shape_id]['y'],abs_tol=.00001)
   finally:await c.close()
  # Playwright's sync runtime owns an event loop in this thread. Run the
  # independent asyncpg read in a separate thread, never nest asyncio.run.
  print('PASS real UI/API/IDB page+shape lock race and protected pager.',flush=True)
  with ThreadPoolExecutor(max_workers=1) as pool:pool.submit(lambda:asyncio.run(check_pg())).result(timeout=15)
  assert api.get(asset_path).content==original
  print('PASS actual pupil page2+own shape move held before teacher lock; after release teacher PDF locked page1, exact independent pupil geometry persisted, both IDB copies clean, actual toolbar protected, normalized PG and original PDF bytes exact.',flush=True)
  browser.close();print('ALL PDF PAGE CAS CASE STEPS PASS',flush=True)
if __name__=='__main__':main()
