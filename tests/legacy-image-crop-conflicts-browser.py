"""One actual two-author Legacy image crop case: overlapping crop gestures,
held owner save, peer crop+drag, durable frame/aspect and personal Undo/Redo,
then untouched inline crop after another peer edit. Disposable local only.
"""
import asyncio,importlib.util,json,math,os,re,struct,time,zlib
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import httpx,asyncpg
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('participant_roles',Path(__file__).with_name('participant-roles-browser.py'))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
def png():
 def chunk(tag,body):return struct.pack('>I',len(body))+tag+body+struct.pack('>I',zlib.crc32(tag+body)&0xffffffff)
 h=struct.pack('>IIBBBBB',400,200,8,2,0,0,0);rows=b''.join(b'\x00'+bytes([y%256,80,170])*400 for y in range(200))
 return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',h)+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')
def main():
 assert os.getenv('LEKTRUS_DISPOSABLE_QA_DB')=='1';assert all(urlparse(s).hostname in ('127.0.0.1','localhost','::1') for s in (r.BASE,r.API,os.environ['DATABASE_URL']))
 async def owner_id():
  c=await asyncpg.connect(os.environ['DATABASE_URL']);owner=await c.fetchval("SELECT id FROM account_users WHERE email='owner@roles.example'");await c.close();return str(owner) if owner else await r.seed()
 owner=asyncio.run(owner_id());ident=r.setup_board();path='/api/v1/boards/'+ident+'/document';image=str(uuid4());asset=str(uuid4());asset_path='/api/v1/boards/'+ident+'/assets/'+asset;original=png()
 with httpx.Client(base_url=r.API,headers=r.headers('owner')) as api,sync_playwright() as pw:
  old=api.get(path).json();api.post(asset_path,headers={'content-type':'image/png'},content=original).raise_for_status()
  initial={'id':image,'kind':'image','assetId':asset,'name':'qa-real-source.png','mime':'image/png','text':'','createdBy':owner,'x':200,'y':150,'width':160,'height':100,'imageCrop':{'x':.2,'y':.2,'width':.4,'height':.5},'imageSourceAspect':2}
  res=api.put(path,json={'expected_version':old['version'],'document':{**old['document'],'items':[initial]}});res.raise_for_status();version=res.json()['version']
  def get():
   row=api.get(path);row.raise_for_status();return row.json()
  def server():return get()['document']['items'][0]
  browser=pw.chromium.launch(headless=True,executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-gpu','--disable-extensions'])
  gate={'hold':False,'writes':[],'revisions':[]}
  def kind(message):
   try:return json.loads(message).get('type')
   except:return None
  def connect(who):
   ctx=browser.new_context(viewport={'width':1240,'height':800},service_workers='block');p=ctx.new_page();p.set_default_timeout(12000)
   p.on('pageerror',lambda e: print('PAGEERROR',who,e,flush=True))
   if who=='owner':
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
     if gate['hold'] and (route.request.method in ('PATCH','PUT') or route.request.method=='GET'):route.abort('failed')
     else:route.continue_()
    p.route(re.compile(re.escape(r.API+path)+r'(?:\?.*)?$'),block)
   r.login(p,who);p.goto(r.BASE+'/board/'+ident);expect(p.locator('section.board')).to_be_visible(timeout=90000);p.locator('.zoom-value:visible').first.click();return p,ctx
  a,ac=connect('owner');b,bc=connect('colleague')
  def obj(p):return p.locator('.board-object[data-object="'+image+'"]')
  for p in (a,b):p.wait_for_function("id=>Array.from(document.querySelectorAll('[data-object=\"'+id+'\"] img')).some(i=>i.complete&&i.naturalWidth===400)",arg=image,timeout=20000)
  def select(p):p.locator('[data-interface-control="select"]:visible').first.click();obj(p).click(position={'x':40,'y':25})
  def open_crop(p):
   select(p);p.get_by_role('button',name='Обрезать изображение',exact=True).filter(visible=True).first.click();expect(p.locator('.inline-image-crop-preview')).to_be_visible(timeout=15000)
   p.wait_for_function("document.querySelector('.inline-image-crop-preview')?.naturalWidth===400")
  def drag(p,selector,dx_fraction,dy_fraction=0):
   box=p.locator('.inline-image-crop').bounding_box();grip=p.locator(selector).bounding_box();assert box and grip
   x,y=grip['x']+grip['width']/2,grip['y']+grip['height']/2
   p.mouse.move(x,y);p.mouse.down();p.mouse.move(x+box['width']*dx_fraction,y+box['height']*dy_fraction,steps=9);p.mouse.up();p.wait_for_timeout(100)
  def finish_crop(p):
   pt=p.evaluate("""()=>{for(const y of [620,650,530,700])for(const x of [1000,900,1100,800]){const e=document.elementFromPoint(x,y);if(e&&e.closest('section.board')&&!e.closest('button,input,textarea,.board-object,nav,aside,[role=group],[role=toolbar],[data-board-interactive]'))return [x,y]}throw Error('No empty board point')}""")
   p.mouse.click(*pt);expect(p.locator('.inline-image-crop')).to_have_count(0)
  def wait(pred,msg,timeout=20):
   until=time.monotonic()+timeout
   while time.monotonic()<until:
    i=server()
    if pred(i):return i
    a.wait_for_timeout(100)
   raise AssertionError(msg+' '+repr(server()))
  def raw_copy(p):return p.evaluate(r.working_copy_probe('async ident=>await readWorkingCopy(ident)'),ident)
  def check_copy(p,expected,pending=False):
   p.wait_for_function(r.working_copy_probe('''async ({ident,key,expected,pending})=>{
      const raw=await readWorkingCopy(ident);if(!raw)return false;const d=JSON.parse(raw),i=d.items.find(i=>i.id===key);
      if(!!d.__lektrusDraft!==pending||!i)return false;
      return i.assetId===expected.assetId&&JSON.stringify(i.imageCrop)===JSON.stringify(expected.imageCrop)&&['x','y','width','height'].every(k=>Math.abs(i[k]-expected[k])<.00001);
   }'''),arg={'ident':ident,'key':image,'expected':expected,'pending':pending},timeout=25000)
  def good(i):
   c=i['imageCrop'];assert c['x']>=0 and c['y']>=0 and c['width']>0 and c['height']>0 and c['x']+c['width']<=1.000001 and c['y']+c['height']<=1.000001
   assert i['assetId']==asset and math.isclose(i['width']/i['height'],2*c['width']/c['height'],rel_tol=1e-6)
  def close(a,b,tol=.08):return math.isclose(a,b,abs_tol=tol)
  # Both editors start from exactly the same partial crop. A shifts the
  # window right; B independently extends its right edge. Without the fix,
  # this combination produced x=.6,w=.8 and an invalid parser state.
  open_crop(a);open_crop(b);drag(a,'.inline-crop-frame',.4);drag(b,'.inline-crop-handle.e',.4)
  gate['hold']=True;finish_crop(a)
  a.wait_for_function(r.working_copy_probe('''async ({ident,key})=>{const raw=await readWorkingCopy(ident);if(!raw)return false;const d=JSON.parse(raw),i=d.items.find(x=>x.id===key);return !!d.__lektrusDraft&&i?.imageCrop?.x>.58&&Math.abs(i.imageCrop.width-.4)<.02;}'''),arg={'ident':ident,'key':image},timeout=25000)
  pending=json.loads(raw_copy(a));local=pending['items'][0];assert pending['__lektrusDraft']['version']==version;good(local);assert get()['version']==version
  finish_crop(b);peer_crop=wait(lambda i:i['imageCrop']['width']>.78,'Peer resize crop not persisted');good(peer_crop)
  # Peer then performs an ordinary image drag while A's CAS is held.
  select(b);box=obj(b).bounding_box();x,y=box['x']+box['width']/2,box['y']+box['height']/2
  b.mouse.move(x,y);b.mouse.down();b.mouse.move(x+64,y+28,steps=9);b.mouse.up()
  peer=wait(lambda i:abs(i['x']-peer_crop['x'])>35 and abs(i['y']-peer_crop['y'])>12,'Independent peer image drag not persisted');good(peer)
  dx,dy=peer['x']-peer_crop['x'],peer['y']-peer_crop['y']
  assert peer['imageCrop']==peer_crop['imageCrop'];assert json.loads(raw_copy(a))['__lektrusDraft']['version']==version
  gate['hold']=False
  for client,msg in gate['revisions']:client.send(msg)
  for sock,msg in gate['writes']:sock.send(msg)
  final=wait(lambda i:i['imageCrop']['x']>.58 and abs(i['imageCrop']['width']-.4)<.02,'Owner rebased crop not saved',30);good(final)
  assert close(final['x'],local['x']+dx) and close(final['y'],local['y']+dy),[final,local,dx,dy]
  for p in (a,b):check_copy(p,final);box=obj(p).bounding_box();assert math.isclose(box['width']/box['height'],final['width']/final['height'],rel_tol=.02)
  print('PASS simultaneous actual crop x≈.6/w≈.4 and peer w≈.8 plus drag: valid coherent persisted crop, exact independent translation, both working copies and visible ratio.',flush=True)
  # Personal undo/redo of the winning crop should not undo B's actual move.
  a.get_by_role('button',name='Отменить',exact=True).filter(visible=True).first.click();undone=wait(lambda i:close(i['imageCrop']['x'],.2,.01),'Local crop Undo not saved');good(undone)
  assert close(undone['x'],initial['x']+dx) and close(undone['y'],initial['y']+dy)
  a.get_by_role('button',name='Повторить',exact=True).filter(visible=True).first.click();redone=wait(lambda i:i['imageCrop']['x']>.58,'Local crop Redo not saved');good(redone)
  assert close(redone['x'],final['x']) and close(redone['y'],final['y'])
  for p in (a,b):check_copy(p,redone)
  print('PASS actual personal crop Undo/Redo keeps peer translation and coherent source aspect.',flush=True)
  # A opens without touching anything; B makes another real crop, then A
  # closes. An untouched stale editor must not overwrite the peer's crop.
  open_crop(a);open_crop(b);drag(b,'.inline-crop-handle.w',-.12);finish_crop(b)
  latest=wait(lambda i:i['imageCrop']['x']<redone['imageCrop']['x']-.08,'Peer later crop not saved');good(latest);check_copy(a,latest)
  v=get()['version'];finish_crop(a);a.wait_for_timeout(500)
  assert get()['version']==v and server()['imageCrop']==latest['imageCrop'];assert api.get(asset_path).content==original
  print('PASS untouched stale crop closes without a write, peer exact crop retained, original PNG bytes unchanged.',flush=True)
  browser.close();print('ALL IMAGE CROP CASE STEPS PASS',flush=True)
if __name__=='__main__':main()
