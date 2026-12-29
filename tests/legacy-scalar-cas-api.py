"""Disposable PostgreSQL + actual Legacy API, stale scalar CAS and safe client rebase."""
import asyncio,json,os,subprocess
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import asyncpg,bcrypt,httpx
api=os.environ['LEKTRUS_QA_API'];db=os.environ['DATABASE_URL']
assert os.environ.get('LEKTRUS_DISPOSABLE_QA_DB')=='1'
assert all(urlparse(s).hostname in ('127.0.0.1','localhost','::1') for s in (api,db))
pw='Scalar-CAS-local-QA-password';names=('owner','colleague','pupil');helper=Path(__file__).with_name('study-model-merge.mjs')
async def seed():
 c=await asyncpg.connect(db)
 try:
  emails={n:f'{n}-{uuid4()}@scalar-cas.local' for n in names};users={n:uuid4() for n in names};hashed=bcrypt.hashpw(pw.encode(),bcrypt.gensalt(rounds=4)).decode()
  for n,email in emails.items():
   await c.execute('''INSERT INTO account_users(id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at) VALUES($1,$2,$3,$4,$5,$6,now())''',users[n],email,hashed,n,'student' if n=='pupil' else 'teacher','none' if n=='pupil' else 'approved')
  return emails,users
 finally:await c.close()
def model(data):return json.loads(subprocess.run(['node',str(helper)],input=json.dumps(data),text=True,capture_output=True,check=True).stdout)
emails,users=asyncio.run(seed());ids={k:str(uuid4()) for k in ('formula','frame','shape')}
with httpx.Client(base_url=api) as c:
 def login(n):
  r=c.post('/api/v1/auth/login',json={'email':emails[n],'password':pw});r.raise_for_status();return {'Authorization':'Bearer '+r.json()['access_token']}
 owner,colleague,pupil=map(login,names)
 board=c.post('/api/v1/boards',headers=owner,json={'title':'Disposable scalar CAS QA'});board.raise_for_status();bid=board.json()['id'];path='/api/v1/boards/'+bid+'/document'
 for who,role in [('colleague','co_teacher'),('pupil','student')]:c.post('/api/v1/boards/'+bid+'/invitations',headers=owner,json={'email':emails[who],'role':'editor','participant_role':role}).raise_for_status()
 def obj(kind,**props):return {'id':ids[kind],'kind':kind,'x':40,'y':50,'width':300,'height':200,'text':'QA','createdBy':str(users['owner']),**props}
 doc=model({'action':'parse','document':{'version':1,'title':'Scalar CAS QA','view':{'x':0,'y':0,'zoom':1},'items':[obj('formula',text='x+y'),obj('frame',notes='Old note'),obj('shape',shapeType='rectangle')]}})
 saved=c.put(path,headers=owner,json={'expected_version':0,'document':doc});saved.raise_for_status();v1=saved.json()['version'];base=c.get(path,headers=owner).json()['document'];by={i['kind']:i for i in base['items']}
 local=[{**by['formula'],'text':'LOCAL FORMULA','fontSize':40},{**by['frame'],'notes':'LOCAL NOTES'},{**by['shape'],'x':120}]
 blocked_formula={**by['formula'],'locked':True,'text':'Peer locked expression'};peer_shape={**by['shape'],'y':130}
 change=c.patch(path,headers=colleague,json={'expected_version':v1,'delta':{'items':{'upsert':[blocked_formula,peer_shape],'remove':[ids['frame']]}}});change.raise_for_status();v2=change.json()['version'];peer=c.get(path,headers=owner).json()['document']
 stale=c.patch(path,headers=owner,json={'expected_version':v1,'delta':{'items':{'upsert':local}}});assert stale.status_code==409,stale.text
 got=model({'action':'merge','base':base,'local':{**base,'items':local},'peer':peer});recovered={d['kind']:d for d in got['study']['conflicts']};assert set(recovered)=={'frame','formula'} and recovered['formula']['reason']=='locked' and recovered['frame']['reason']=='deleted'
 assert recovered['formula']['local']['text']=='LOCAL FORMULA' and recovered['formula']['local']['fontSize']==40 and recovered['frame']['local']['notes']=='LOCAL NOTES'
 merged={i['kind']:i for i in got['document']['items']};assert set(merged)=={'formula','shape'} and merged['formula']['locked'] is True and merged['formula']['text']=='Peer locked expression';assert merged['shape']['x']==120 and merged['shape']['y']==130
 # Rebase sends independent legal edit only: the archived unavailable text
 # cannot become a document mutation or recreate an old frame.
 canonical_shape=next(i for i in peer['items'] if i['kind']=='shape');v3res=c.patch(path,headers=owner,json={'expected_version':v2,'delta':{'items':{'upsert':[{**canonical_shape,'x':merged['shape']['x']}]}}});v3res.raise_for_status();v3=v3res.json()['version']
 for denied in [local[0],local[1]]:
  err=c.patch(path,headers=pupil,json={'expected_version':v3,'delta':{'items':{'upsert':[denied]}}});assert err.status_code==403,err.text
 for h in (owner,colleague,pupil):
  row=c.get(path,headers=h);row.raise_for_status();assert row.json()['version']==v3;actual={i['kind']:i for i in model({'action':'parse','document':row.json()['document']})['items']};assert set(actual)=={'formula','shape'} and actual['formula']['locked'] and actual['formula']['text']=='Peer locked expression' and actual['shape']['x']==120 and actual['shape']['y']==130
 print('PASS actual API: v1',v1,'peer lock+delete v2',v2,'stale author 409, actual TS archive proposals+rebase, only unrelated legal move v3',v3,'pupil writes denied 403; all roles exact readback.')
async def verify():
 c=await asyncpg.connect(db)
 try:
  rows=await c.fetch('SELECT item::jsonb FROM board_document_items WHERE board_id=$1',bid);actual={i['kind']:i for i in (json.loads(row[0]) for row in rows)}
  assert set(actual)=={'formula','shape'} and actual['formula']['locked'] and actual['formula']['text']=='Peer locked expression' and actual['shape']['x']==120 and actual['shape']['y']==130
  print('PASS PostgreSQL normalized JSONB: locked peer unchanged, deleted frame absent, independent geometry retained.')
 finally:await c.close()
asyncio.run(verify())
