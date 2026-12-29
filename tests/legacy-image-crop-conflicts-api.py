"""One actual disposable Legacy API/PG image crop conflict + source and permissions."""
import asyncio,hashlib,json,math,os,struct,subprocess,zlib
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import asyncpg,bcrypt,httpx
api=os.environ['LEKTRUS_QA_API'];db=os.environ['DATABASE_URL']
assert os.environ.get('LEKTRUS_DISPOSABLE_QA_DB')=='1';assert all(urlparse(s).hostname in ('127.0.0.1','localhost','::1') for s in (api,db))
pw='Image-crop-local-QA-password';names=('owner','colleague','pupil');helper=Path(__file__).with_name('image-crop-model.mjs')
def model(data):return json.loads(subprocess.run(['node',str(helper)],input=json.dumps(data),text=True,capture_output=True,check=True).stdout)
def png():
 def chunk(tag,body):return struct.pack('>I',len(body))+tag+body+struct.pack('>I',zlib.crc32(tag+body)&0xffffffff)
 h=struct.pack('>IIBBBBB',400,200,8,2,0,0,0);rows=b''.join(b'\x00'+bytes([y%256,80,170])*400 for y in range(200))
 return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',h)+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')
async def seed():
 c=await asyncpg.connect(db)
 try:
  emails={n:f'{n}-{uuid4()}@image-crop.local' for n in names};users={n:uuid4() for n in names};hashed=bcrypt.hashpw(pw.encode(),bcrypt.gensalt(rounds=4)).decode()
  for n,email in emails.items():await c.execute('''INSERT INTO account_users(id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at) VALUES($1,$2,$3,$4,$5,$6,now())''',users[n],email,hashed,n,'student' if n=='pupil' else 'teacher','none' if n=='pupil' else 'approved')
  return emails,users
 finally:await c.close()
emails,users=asyncio.run(seed());image_id=str(uuid4());asset_id=str(uuid4());original=png()
with httpx.Client(base_url=api) as c:
 def login(n):
  r=c.post('/api/v1/auth/login',json={'email':emails[n],'password':pw});r.raise_for_status();return {'Authorization':'Bearer '+r.json()['access_token']}
 owner,colleague,pupil=map(login,names)
 board=c.post('/api/v1/boards',headers=owner,json={'title':'Disposable image crop QA'});board.raise_for_status();bid=board.json()['id'];path='/api/v1/boards/'+bid+'/document';asset_path='/api/v1/boards/'+bid+'/assets/'+asset_id
 for who,role in [('colleague','co_teacher'),('pupil','student')]:c.post('/api/v1/boards/'+bid+'/invitations',headers=owner,json={'email':emails[who],'role':'editor','participant_role':role}).raise_for_status()
 upload=c.post(asset_path,headers={**owner,'content-type':'image/png'},content=original);upload.raise_for_status()
 obj={'id':image_id,'kind':'image','assetId':asset_id,'name':'qa.png','mime':'image/png','text':'','createdBy':str(users['owner']),'x':200,'y':100,'width':160,'height':100,'imageCrop':{'x':.2,'y':.2,'width':.4,'height':.5},'imageSourceAspect':2}
 doc=model({'action':'parse','document':{'version':1,'title':'Image crop QA','view':{'x':0,'y':0,'zoom':1},'items':[obj]}});save=c.put(path,headers=owner,json={'expected_version':0,'document':doc});save.raise_for_status();v1=save.json()['version'];base=c.get(path,headers=owner).json()['document']
 local=model({'action':'crop','document':base,'crop':{'x':.6,'y':.2,'width':.4,'height':.5}});peer=model({'action':'crop','document':base,'transform':{'x':260,'y':112},'crop':{'x':.2,'y':.2,'width':.8,'height':.5}})
 saved=c.patch(path,headers=colleague,json={'expected_version':v1,'delta':{'items':{'upsert':peer['items']}}});saved.raise_for_status();v2=saved.json()['version'];remote=c.get(path,headers=owner).json()['document']
 stale=c.patch(path,headers=owner,json={'expected_version':v1,'delta':{'items':{'upsert':local['items']}}});assert stale.status_code==409,stale.text
 merged=model({'action':'merge','base':base,'local':local,'peer':remote})['items'][0];expected=local['items'][0]
 assert merged['imageCrop']==expected['imageCrop'] and merged['assetId']==asset_id
 assert math.isclose(merged['x'],expected['x']+60,abs_tol=1e-6) and math.isclose(merged['y'],expected['y']+12,abs_tol=1e-6)
 assert math.isclose(merged['width']/merged['height'],2*merged['imageCrop']['width']/merged['imageCrop']['height'],rel_tol=1e-8)
 v3res=c.patch(path,headers=owner,json={'expected_version':v2,'delta':{'items':{'upsert':[merged]}}});v3res.raise_for_status();v3=v3res.json()['version']
 pupil_crop={**merged,'imageCrop':{'x':0,'y':0,'width':.5,'height':.5}};denied=c.patch(path,headers=pupil,json={'expected_version':v3,'delta':{'items':{'upsert':[pupil_crop]}}});assert denied.status_code==403,denied.text
 for h in (owner,colleague,pupil):
  response=c.get(path,headers=h);response.raise_for_status();assert response.json()['version']==v3;row=model({'action':'parse','document':response.json()['document']})['items'][0];assert row['assetId']==asset_id and row['imageCrop']==merged['imageCrop']
  for key in ('x','y','width','height'):assert math.isclose(row[key],merged[key],abs_tol=1e-7)
  download=c.get(asset_path,headers=h);download.raise_for_status();assert download.content==original
 print('PASS actual API:',v1,'peer valid crop+move',v2,'stale author 409, actual TS valid coherent crop and independent move saved',v3,'pupil unauthorized crop 403; all roles exact readback+original bytes SHA256',hashlib.sha256(original).hexdigest(),flush=True)
async def verify():
 c=await asyncpg.connect(db)
 try:
  raw=await c.fetchval('SELECT item::jsonb FROM board_document_items WHERE board_id=$1 AND item_id=$2',bid,image_id);row=json.loads(raw);assert row['assetId']==asset_id and row['imageCrop']==merged['imageCrop']
  for key in ('x','y','width','height'):assert math.isclose(row[key],merged[key],abs_tol=1e-7)
  print('PASS PostgreSQL normalized exact valid crop/frame, same original asset ID.',flush=True)
 finally:await c.close()
asyncio.run(verify())
