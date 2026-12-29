"""One actual disposable Legacy API/PG fixture for pupil PDF page CAS/lock and asset replacement."""
import asyncio,hashlib,json,os,subprocess
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import asyncpg,bcrypt,httpx
api=os.environ['LEKTRUS_QA_API'];db=os.environ['DATABASE_URL']
assert os.environ.get('LEKTRUS_DISPOSABLE_QA_DB')=='1';assert all(urlparse(s).hostname in ('127.0.0.1','localhost','::1') for s in (api,db))
pw='PDF-page-local-QA-password';names=('owner','pupil');helper=Path(__file__).with_name('study-model-merge.mjs')
def model(data):return json.loads(subprocess.run(['node',str(helper)],input=json.dumps(data),text=True,capture_output=True,check=True).stdout)
def pdf(count):
 pages=[3+2*i for i in range(count)];objects=[b'<< /Type /Catalog /Pages 2 0 R >>',('<< /Type /Pages /Kids ['+' '.join(f'{i} 0 R' for i in pages)+f'] /Count {count} >>').encode()]
 for i,page in enumerate(pages):
  stream=f'{.15+i*.12:.2f} 0.4 0.8 rg 10 10 180 260 re f'.encode()
  objects += [f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents {page+1} 0 R >>'.encode(),b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream']
 out=b'%PDF-1.4\n';offsets=[]
 for index,obj in enumerate(objects,1):offsets.append(len(out));out+=str(index).encode()+b' 0 obj\n'+obj+b'\nendobj\n'
 xref=len(out);out+=b'xref\n0 '+str(len(objects)+1).encode()+b'\n0000000000 65535 f \n'+b''.join(f'{offset:010d} 00000 n \n'.encode() for offset in offsets)
 return out+b'trailer\n<< /Size '+str(len(objects)+1).encode()+b' /Root 1 0 R >>\nstartxref\n'+str(xref).encode()+b'\n%%EOF\n'
async def seed():
 c=await asyncpg.connect(db)
 try:
  emails={n:f'{n}-{uuid4()}@pdf-race.local' for n in names};users={n:uuid4() for n in names};hashed=bcrypt.hashpw(pw.encode(),bcrypt.gensalt(rounds=4)).decode()
  for n,email in emails.items():await c.execute('''INSERT INTO account_users(id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at) VALUES($1,$2,$3,$4,$5,$6,now())''',users[n],email,hashed,n,'student' if n=='pupil' else 'teacher','none' if n=='pupil' else 'approved')
  return emails,users
 finally:await c.close()
emails,users=asyncio.run(seed());pdf_id=str(uuid4());asset_id=str(uuid4());shape_id=str(uuid4());old_file=pdf(5);new_file=pdf(1)
with httpx.Client(base_url=api) as c:
 def login(n):
  r=c.post('/api/v1/auth/login',json={'email':emails[n],'password':pw});r.raise_for_status();return {'Authorization':'Bearer '+r.json()['access_token']}
 owner,pupil=map(login,names);board=c.post('/api/v1/boards',headers=owner,json={'title':'Disposable PDF page QA'});board.raise_for_status();bid=board.json()['id'];path='/api/v1/boards/'+bid+'/document';assets='/api/v1/boards/'+bid+'/assets/'
 c.post('/api/v1/boards/'+bid+'/invitations',headers=owner,json={'email':emails['pupil'],'role':'editor','participant_role':'student'}).raise_for_status()
 c.post(assets+asset_id,headers={**owner,'content-type':'application/pdf'},content=old_file).raise_for_status()
 p={'id':pdf_id,'kind':'pdf','assetId':asset_id,'name':'five-pages.pdf','mime':'application/pdf','text':'','createdBy':str(users['owner']),'x':200,'y':100,'width':200,'height':300,'pdfPage':1}
 shape={'id':shape_id,'kind':'shape','shapeType':'rectangle','text':'','createdBy':str(users['pupil']),'x':20,'y':40,'width':50,'height':50}
 doc=model({'action':'parse','document':{'version':1,'title':'PDF page QA','view':{'x':0,'y':0,'zoom':1},'items':[p]}})
 saved=c.put(path,headers=owner,json={'expected_version':0,'document':doc});saved.raise_for_status();v=saved.json()['version']
 def get(h=owner):
  r=c.get(path,headers=h);r.raise_for_status();return r.json()
 def patch(h,v,items):return c.patch(path,headers=h,json={'expected_version':v,'delta':{'items':{'upsert':items}}})
 v=patch(pupil,v,[shape]).raise_for_status().json()['version'];base=get(pupil)['document'];by={i['kind']:i for i in base['items']}
 # Positive permission control: unlocked teacher PDF is pageable by pupil.
 v=patch(pupil,v,[{**by['pdf'],'pdfPage':2}]).raise_for_status().json()['version'];base=get(pupil)['document'];by={i['kind']:i for i in base['items']}
 v=patch(pupil,v,[{**by['pdf'],'pdfPage':1}]).raise_for_status().json()['version'];base=get(pupil)['document'];by={i['kind']:i for i in base['items']};base_version=v
 # Pupil local valid page+figure update against the old unlocked revision.
 local={**base,'items':[{**by['pdf'],'pdfPage':2},{**by['shape'],'x':120}]}
 v=patch(owner,v,[{**by['pdf'],'locked':True}]).raise_for_status().json()['version'];locked_version=v;peer=get(pupil)['document'];peer_by={i['kind']:i for i in peer['items']}
 stale=patch(pupil,base_version,local['items']);assert stale.status_code==409,stale.text
 # The previously reproduced old mixed candidate at the current revision
 # is denied by real PostgreSQL student permission, including unrelated work.
 invalid=patch(pupil,v,[{**peer_by['pdf'],'pdfPage':2},{**peer_by['shape'],'x':120}]);assert invalid.status_code==403,invalid.text;assert get()['version']==v and next(i for i in get()['document']['items'] if i['kind']=='shape')['x']==20
 merged=model({'action':'merge','base':base,'local':local,'peer':peer,'respectRemoteLocks':True,'actorId':str(users['pupil'])})['document'];merged_by={i['kind']:i for i in merged['items']};assert merged_by['pdf']['locked'] and merged_by['pdf']['pdfPage']==1 and merged_by['pdf']['assetId']==asset_id and merged_by['shape']['x']==120
 # Derive only changed objects against canonical peer exactly as the client
 # does: PDF unchanged, independent legal shape remains saveable.
 canonical={i['id']:i for i in model({'action':'parse','document':peer})['items']};upserts=[i for i in merged['items'] if canonical.get(i['id'])!=i];assert [i['id'] for i in upserts]==[shape_id],upserts
 v=patch(pupil,v,upserts).raise_for_status().json()['version'];legal_version=v
 for h in (owner,pupil):
  r=get(h);assert r['version']==v;xs={i['kind']:i for i in model({'action':'parse','document':r['document']})['items']};assert xs['pdf']['locked'] and xs['pdf']['pdfPage']==1 and xs['shape']['x']==120 and c.get(assets+asset_id,headers=h).raise_for_status().content==old_file
 print('PASS actual API: unlocked page allowed; teacher lock',locked_version,'stale page+shape 409; old mixed candidate 403; actual TS legal rebase saved independent shape',legal_version,'locked page unchanged, original five-page PDF bytes intact.',flush=True)
 # The same source fence also covers a permitted teacher API replacement.
 # Unlock original, then pupil holds legitimate page4; teacher replaces with
 # actual one-page PDF. Old page index must not attach to that source.
 unlocked={**peer_by['pdf']};unlocked.pop('locked',None)
 v=patch(owner,v,[unlocked]).raise_for_status().json()['version'];replacement_base=get(pupil)['document'];orig=next(i for i in replacement_base['items'] if i['kind']=='pdf');stale_page={**orig,'pdfPage':4};vbase=v
 new_asset=str(uuid4());c.post(assets+new_asset,headers={**owner,'content-type':'application/pdf'},content=new_file).raise_for_status()
 replacement={**orig,'assetId':new_asset,'name':'one-page.pdf','pdfPage':1};v=patch(owner,v,[replacement]).raise_for_status().json()['version'];new_peer=get(pupil)['document']
 stale=patch(pupil,vbase,[stale_page]);assert stale.status_code==409,stale.text
 local={**replacement_base,'items':[{**stale_page} if i['id']==pdf_id else i for i in replacement_base['items']]};safe=model({'action':'merge','base':replacement_base,'local':local,'peer':new_peer,'respectRemoteLocks':True,'actorId':str(users['pupil'])})['document'];actual=next(i for i in safe['items'] if i['id']==pdf_id)
 assert actual['assetId']==new_asset and actual['name']=='one-page.pdf' and actual['pdfPage']==1
 for h in (owner,pupil):
  r=get(h);assert r['version']==v and next(i for i in r['document']['items'] if i['kind']=='pdf')['assetId']==new_asset and c.get(assets+new_asset,headers=h).raise_for_status().content==new_file
 print('PASS actual same-ID replacement API: stale old source page4 409; actual TS retained new one-page source/page1, no stale write. Original source was never modified; new PDF SHA256',hashlib.sha256(new_file).hexdigest(),flush=True)
async def verify():
 c=await asyncpg.connect(db)
 try:
  rows=await c.fetch('SELECT item::jsonb FROM board_document_items WHERE board_id=$1',bid);xs={i['kind']:i for i in (json.loads(row[0]) for row in rows)};assert xs['pdf']['assetId']==new_asset and xs['pdf']['pdfPage']==1 and xs['shape']['x']==120
  print('PASS PostgreSQL normalized exact current PDF source/page and independent pupil geometry.',flush=True)
 finally:await c.close()
asyncio.run(verify())
