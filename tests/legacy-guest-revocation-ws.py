"""Real Legacy WebSocket transport, expired/revoked guest and stale offline writes.
Only run against a fresh synthetic local PostgreSQL database. Never production.
"""
import asyncio, json, os, sys
from contextlib import AsyncExitStack
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID
import asyncpg, httpx, websockets
from websockets.exceptions import ConnectionClosed
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here))
import importlib.util
spec=importlib.util.spec_from_file_location('roles',here/'participant-roles-browser.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
assert os.getenv('LEKTRUS_DISPOSABLE_QA_DB')=='1'
assert all(urlparse(s).hostname in ('127.0.0.1','localhost') for s in (r.BASE,r.API,os.environ['DATABASE_URL']))
assert urlparse(os.environ['DATABASE_URL']).path.startswith('/registered_')

async def test():
 owner_id=await r.seed()
 async with httpx.AsyncClient(base_url=r.API,timeout=8) as http,AsyncExitStack() as stack:
  async def request(method,path,headers=None,status=200,**body):
   resp=await http.request(method,path,headers=headers,**body)
   assert resp.status_code==status,(method,path,status,resp.status_code,resp.text[:250]);return resp.json() if resp.content else None
  owner_session=await request('POST','/api/v1/auth/login',json={'email':'owner@roles.example','password':r.PASSWORD})
  auth=lambda session:{'Authorization':'Bearer '+session['access_token']}
  owner=auth(owner_session)
  root='/api/v1/boards/'+(await request('POST','/api/v1/boards',owner,201,json={'title':'Guest lifecycle QA'}))['id'];board=root.rsplit('/',1)[1]
  other='/api/v1/boards/'+(await request('POST','/api/v1/boards',owner,201,json={'title':'Separate fixture'}))['id']
  doc=root+'/document';uri=r.API.replace('http://','ws://',1)+root+'/events'
  def stroke(ident,actor,y):
   return {'id':ident,'kind':'pen','createdBy':actor,'x':50,'y':y,'width':100,'height':5,'color':'#223344','weight':3,'points':[{'x':0,'y':0},{'x':100,'y':5}]}
  original=stroke('owner-keep',owner_id,100)
  await request('PUT',doc,owner,json={'expected_version':0,'document':{'version':1,'title':'Guest lifecycle QA','view':{'x':0,'y':0,'zoom':1},'items':[original]}})
  async def guest(name):
   link=await request('POST',root+'/share-links',owner,201,json={'role':'editor','participant_role':'student','max_uses':1})
   session=await request('POST','/api/v1/auth/guest',json={'name':name,'token':link['token']})
   await request('POST','/api/v1/auth/guest',status=404,json={'name':'Used link','token':link['token']})
   return session
  a,b=await guest('Guest revoke'),await guest('Guest expiry')
  expired_link=await request('POST',root+'/share-links',owner,201,json={'role':'editor','max_uses':1,'expires_at':(datetime.now(timezone.utc)+timedelta(days=1)).isoformat()})
  db=await asyncpg.connect(os.environ['DATABASE_URL']);stack.push_async_callback(db.close)
  await db.execute("UPDATE board_share_links SET expires_at=now()-interval '1 second' WHERE id=$1",UUID(expired_link['id']))
  await request('POST','/api/v1/auth/guest',status=404,json={'token':expired_link['token'],'name':'Expired invite'})
  assert await db.fetchval('SELECT use_count FROM board_share_links WHERE id=$1',UUID(expired_link['id']))==0
  print('PASS one-use guest links cannot reopen; expired link unused and rejected',flush=True)
  for session in (a,b):
   headers=auth(session)
   assert (await request('GET',root,headers))['role']=='editor'
   await request('GET',root+'/history',headers,403)
   await request('GET',root+'/history/1',headers,403)
   await request('GET',other+'/document',headers,404)
   await request('GET','/api/v1/admin/guests',headers,403)
  print('PASS guest cannot read history list, historical snapshot, different board or admin directory',flush=True)
  async def socket(session):
   ws=await stack.enter_async_context(websockets.connect(uri,origin=r.BASE))
   await ws.send(json.dumps({'type':'auth','token':session['access_token'],'durable_ink_commits':True,'durable_object_commits':True,'ink_commit_chain':True,'disjoint_ink_rebase':True,'covered_erase_ack':True,'ink_motion':True}))
   return ws
  async def next_event(ws,predicate,timeout=5):
   async with asyncio.timeout(timeout):
    while True:
     obj=json.loads(await ws.recv())
     if predicate(obj):return obj
  async def ready(ws):return await next_event(ws,lambda m:m['type']=='ready')
  async def commit(ws,request_id,version,delta):
   await ws.send(json.dumps({'type':'ink_commit','request_id':request_id,'expected_version':version,'ink_gesture':request_id,'delta':delta}))
   return await next_event(ws,lambda m:m['type']=='ink_commit_ack' and m['request_id']==request_id)
  async def stale_socket_denied(ws,request_id,version,delta,status):
   try:
    ack=await commit(ws,request_id,version,delta);assert ack.get('status')==status,ack
   except ConnectionClosed as e:
    assert e.code in (4401,4403),e.code
  async def closed(ws):
   try:
    await ws.send(json.dumps({'type':'ping'}))
    async with asyncio.timeout(5):
     while True:
      frame=json.loads(await ws.recv())
      assert frame.get('type') not in ('ready','pong'),frame
   except ConnectionClosed as e:
    assert e.code in (4401,4403),e.code
    return
   raise AssertionError('unauthorized socket remains open')
  async def denied_reentry(session):
   ws=await socket(session)
   try: msg=json.loads(await asyncio.wait_for(ws.recv(),5))
   except ConnectionClosed as e:
    assert e.code in (4401,4403),e.code;return
   raise AssertionError('unauthorized re-entry: '+repr(msg))
  wa,wb=await socket(a),await socket(b)
  assert (await ready(wa))['version']==1 and (await ready(wb))['version']==1
  guest_ink=stroke('guest-preserved',a['user']['id'],200)
  ack=await commit(wa,'initial-guest-ink',1,{'items':{'upsert':[guest_ink]}})
  assert ack.get('version')==2 and 'status' not in ack,ack
  prior=await request('GET',doc,owner)
  assert {i['id'] for i in prior['document']['items']}=={'owner-keep','guest-preserved'}
  # Both guests' offline queues use this formerly authorized revision.
  stale=prior['version'];next_owner=stroke('newer-owner',owner_id,300)
  await request('PATCH',doc,owner,json={'expected_version':stale,'delta':{'items':{'upsert':[next_owner]}}})
  current=await request('GET',doc,owner)
  assert current['version']==stale+1
  def stale_delta(session,ident):return {'items':{'upsert':[stroke(ident,session['user']['id'],400)],'remove':['owner-keep']}}
  def offline_save(session,ident):return {'expected_version':stale,'delta':stale_delta(session,ident)}
  member=root+'/members/'+a['user']['id']
  # Revocation of edit permission, while previously authorized socket is open.
  await request('PATCH',member,owner,json={'role':'viewer','participant_role':'observer'})
  await request('PATCH',doc+'?disjoint_ink_rebase=true&covered_erase_ack=true',auth(a),403,json=offline_save(a,'denied-downgrade-http'))
  await request('PUT',doc,auth(a),403,json={'expected_version':stale,'document':prior['document']})
  await stale_socket_denied(wa,'denied-downgrade-ws',stale,stale_delta(a,'denied-downgrade-ws'),403)
  assert (await request('GET',root,auth(a)))['role']=='viewer'
  print('PASS editor->viewer blocks queued stale HTTP PUT/PATCH and real WebSocket durable save',flush=True)
  # Full membership removal: neither refreshing nor reconnecting restores access.
  await request('DELETE',member,owner,204)
  await request('GET',doc,auth(a),404)
  await request('PATCH',doc,auth(a),404,json=offline_save(a,'denied-revoke-http'))
  await stale_socket_denied(wa,'denied-revoke-ws',stale,stale_delta(a,'denied-revoke-ws'),404)
  await closed(wa);await denied_reentry(a)
  retry=await http.post('/api/v1/auth/refresh',json={'refresh_token':a['refresh_token']})
  assert retry.status_code in (200,401),retry.status_code
  if retry.status_code==200:
   renewed=retry.json();await request('GET',root,auth(renewed),404);await denied_reentry(renewed)
  print('PASS full guest revocation blocks stale saves, closes old socket and prevents reconnect even after token refresh',flush=True)
  # No clock manipulation outside this synthetic row. Expiry is exactly the
  # same path as an elapsed guest lifetime; leave its already saved content intact.
  await db.execute("UPDATE account_users SET guest_expires_at=now()-interval '1 second' WHERE id=$1",UUID(b['user']['id']))
  await request('GET',doc,auth(b),401)
  await request('PATCH',doc,auth(b),401,json=offline_save(b,'denied-expired-http'))
  await request('POST','/api/v1/auth/refresh',status=401,json={'refresh_token':b['refresh_token']})
  await stale_socket_denied(wb,'denied-expired-ws',stale,stale_delta(b,'denied-expired-ws'),401)
  await closed(wb);await denied_reentry(b)
  final=await request('GET',doc,owner)
  assert final['version']==current['version'] and final['document']==current['document'],(final,current)
  print('PASS expired guest loses HTTP+WebSocket+refresh; stale offline writes rejected, both earlier authors and newer teacher stroke preserved',flush=True)

asyncio.run(test())
