"""Synthetic optional adapter tests. No real board DB, user images or model weights."""
import asyncio, copy, hashlib, io, json, os, struct, tempfile
from pathlib import Path
from uuid import uuid4
from unittest import IsolatedAsyncioTestCase, TestCase, main
from unittest.mock import patch
from PIL import Image
from fastapi import FastAPI, Header, HTTPException, Request
import httpx
from formula_ocr import (FormulaPhotoInput, Refuse, Source, MODELS, crop_formula, source_item, validate_request,
                         validate_reply, identity, load_asset, read_source, worker_socket, worker_call, make_formula_ocr_router)

BOARD,ACTOR,STORAGE=uuid4(),uuid4(),uuid4()
USER={"id":ACTOR,"account_role":"teacher","teacher_status":"approved","guest_board_id":None}
ITEM={"id":"img","kind":"image","assetId":"asset","x":10,"y":10,"width":100,"height":100,"imageCrop":{"x":.25,"y":0,"width":.5,"height":1}}
DOC={"version":1,"items":[ITEM]}

def image_bytes():
    im=Image.new("RGB",(80,40),"red")
    im.paste("green",(20,0,60,40));im.paste("blue",(40,0,60,40))
    out=io.BytesIO();im.save(out,format="PNG");return out.getvalue()
RAW=image_bytes();SHA=hashlib.sha256(RAW).hexdigest()

def payload():return {"requestNonce":str(uuid4()),"objectId":"img","assetId":"asset","assetSha256":SHA,"sourceRevision":9,"configuredCrop":ITEM["imageCrop"],"region":{"x":.5,"y":0,"width":.5,"height":1},"sourceGeometry":{"x":10,"y":10,"width":100,"height":100,"rotation":0}}
def source():return Source(str(ACTOR),"owner","owner",9,json.dumps(ITEM),"asset",STORAGE,len(RAW),SHA,"image/png")
def candidate(raw):return {"status":"candidate","raw":raw,"actual":raw,"eos":True,"warnings":[]}
def worker_reply(i):return {"v":1,"identity":i,"status":"ok","models":MODELS,"candidates":{"S":candidate("−12,3"),"U":candidate("12,3")},"agreement":"disagreement","requiresReview":True,"automaticAccept":False,"warnings":[]}

class Pure(TestCase):
 def test_model_and_crop(self):
    data=FormulaPhotoInput.model_validate(payload());validate_request(data);self.assertEqual(source_item(DOC,data),ITEM)
    png,w,h=crop_formula(RAW,source(),data);self.assertEqual((w,h),(20,40));im=Image.open(io.BytesIO(png));self.assertEqual(im.mode,"RGB");self.assertEqual(set(im.getdata()),{(0,0,255)})
    # Neither red hidden outer crop nor green source outside selected region.
    self.assertEqual(identity(BOARD,data,png,w,h)["cropSha256"],hashlib.sha256(png).hexdigest())
 def test_denials(self):
    data=FormulaPhotoInput.model_validate(payload())
    for items in [[{**ITEM,"hidden":True}],[{**ITEM,"locked":True}],[{**ITEM,"assetId":"other"}],[{**ITEM,"imageCrop":{"x":0,"y":0,"width":1,"height":1}}],[{**ITEM,"x":11}],[ITEM,ITEM],[ITEM,{"id":"cover","kind":"cover","x":30,"y":30,"width":15,"height":15,"coverOpacity":.2}],[{"id":"r","kind":"instrument","instrumentType":"ruler","x":50,"y":50,"width":410,"height":88},ITEM]]:
        with self.subTest(items=items),self.assertRaises(Refuse):source_item({"version":1,"items":items},data)
    for extra in [{"url":"https://invalid.test/image"},{"png":"raw"},{"region":{"x":0,"y":0,"width":2,"height":1}}]:
        d={**payload(),**extra}
        with self.assertRaises((ValueError,Refuse)):validate_request(FormulaPhotoInput.model_validate(d))
    with self.assertRaises(Refuse):source_item({"version":1,"items":[ITEM],"ink":[{"after":1}]},data)
 def test_orientation(self):
    im=Image.new("RGB",(80,40));exif=im.getexif();exif[274]=6;out=io.BytesIO();im.save(out,format="JPEG",exif=exif);raw=out.getvalue();s=source().__class__(**{**source().__dict__,"size":len(raw),"sha256":hashlib.sha256(raw).hexdigest(),"mime":"image/jpeg"})
    with self.assertRaises(Refuse):crop_formula(raw,s,FormulaPhotoInput.model_validate(payload()))
 def test_reply_identity(self):
    i={"requestNonce":"nonce","boardId":"board","objectId":"img","assetSha256":SHA,"sourceRevision":9,"cropSha256":"b"*64,"byteLength":100,"width":10,"height":10}
    r=validate_reply(worker_reply(i),i);self.assertTrue(r["rawDisagreement"]);self.assertFalse(r["automaticAccept"])
    actual=json.loads((Path(__file__).parent.parent/"scripts/fixtures/formula-photo-worker-reply.json").read_text());self.assertTrue(validate_reply(actual,actual["identity"])["rawDisagreement"])
    for invalid in [r"\frac{1}",r"\sqrt{}",r"x^{}",r"x_{ }",r"\sqrt[]{x}",r"\frac{ }{2}"]:
        with self.assertRaises(Refuse):validate_reply({**worker_reply(i),"candidates":{"S":candidate(invalid),"U":candidate("y")}},i)
    for change in [{"agreement":"agreement"},{"candidates":{"S":candidate(" "),"U":candidate("y")}},{"candidates":{"S":candidate("x<unk_1>"),"U":candidate("y")}},{"candidates":{"S":candidate("x{"),"U":candidate("y")}},{"automaticAccept":True},{"identity":{**i,"sourceRevision":True}},{"identity":{**i,"cropSha256":"a"*64}},{"models":{"S":"fake","U":MODELS["U"]}},{"candidates":{"S":{**candidate("x"),"eos":False},"U":candidate("y")}}]:
        with self.assertRaises(Refuse):validate_reply({**worker_reply(i),**change},i)

class Conn:
 def __init__(self,state):self.state=state
 def transaction(self,**kwargs):
    self.state['snapshots']+=1;assert kwargs=={"isolation":"repeatable_read","readonly":True};return self
 async def __aenter__(self):return self
 async def __aexit__(self,*args):return None
 async def fetchval(self,q,*args):return self.state['billing'] if 'billing_readonly' in q else self.state['approved']
 async def fetchrow(self,q,*args):
    if 'board_documents' in q:return {"version":self.state['version'],"document":self.state['doc']}
    if 'board_assets' in q:return self.state['asset']
    raise AssertionError(q)
class Pool:
 def __init__(self,state):self.state=state
 def acquire(self):return Conn(self.state)

def fixture_state():return {"version":9,"doc":copy.deepcopy(DOC),"asset":{"asset_id":"asset","storage_name":STORAGE,"content_type":"image/png","size_bytes":len(RAW),"sha256":SHA,"requires_approval":False},"billing":False,"approved":True,"snapshots":0,"user":dict(USER),"role":"owner","participant":"owner","calls":0}

class Api(IsolatedAsyncioTestCase):
 async def test_real_private_socket_frame(self):
    data=FormulaPhotoInput.model_validate(payload());png,w,h=crop_formula(RAW,source(),data);expected=identity(BOARD,data,png,w,h)
    with tempfile.TemporaryDirectory() as d:
      path=str(Path(d)/'worker.sock')
      async def worker(reader,writer):
        n=struct.unpack('>I',await reader.readexactly(4))[0];header=json.loads(await reader.readexactly(n));self.assertEqual(header,{"v":1,**expected});self.assertEqual(await reader.readexactly(header['byteLength']),png);self.assertEqual(await reader.read(1),b'');raw=json.dumps(worker_reply(expected)).encode();writer.write(struct.pack('>I',len(raw))+raw);await writer.drain();writer.close();await writer.wait_closed()
      try:server=await asyncio.start_unix_server(worker,path)
      except PermissionError:self.skipTest("AF_UNIX denied by execution sandbox")
      os.chmod(path,0o660)
      try:
       with patch.dict(os.environ,{"LEKTRUS_ENABLE_FORMULA_OCR":"true","LEKTRUS_FORMULA_OCR_SOCKET":path}):self.assertEqual(worker_socket(),path)
       self.assertTrue((await worker_call(path,expected,png))["rawDisagreement"])
      finally:server.close();await server.wait_closed()
 async def test_memory_worker_frame_and_limits(self):
    data=FormulaPhotoInput.model_validate(payload());png,w,h=crop_formula(RAW,source(),data);expected=identity(BOARD,data,png,w,h);raw=json.dumps(worker_reply(expected)).encode()
    class Writer:
      def __init__(self):self.body=b"";self.eof=False;self.closed=False
      def write(self,b):self.body+=b
      async def drain(self):pass
      def write_eof(self):self.eof=True
      def close(self):self.closed=True
      async def wait_closed(self):pass
    def pair(response):
      reader=asyncio.StreamReader();reader.feed_data(response);reader.feed_eof();return reader,Writer()
    reader,writer=pair(struct.pack('>I',len(raw))+raw)
    with patch('formula_ocr.asyncio.open_unix_connection',return_value=(reader,writer)):
      self.assertTrue((await worker_call('/private',expected,png))['rawDisagreement']);self.assertTrue(writer.eof and writer.closed)
      n=struct.unpack('>I',writer.body[:4])[0];self.assertEqual(json.loads(writer.body[4:4+n]),{'v':1,**expected});self.assertEqual(writer.body[4+n:],png)
    for corrupt in [struct.pack('>I',65537),struct.pack('>I',len(raw))+raw+b'extra']:
      reader,writer=pair(corrupt)
      with patch('formula_ocr.asyncio.open_unix_connection',return_value=(reader,writer)):
        with self.assertRaises(Refuse):await worker_call('/private',expected,png)
        self.assertTrue(writer.closed)
    reader=asyncio.StreamReader();writer=Writer()
    with patch('formula_ocr.asyncio.open_unix_connection',return_value=(reader,writer)):
      task=asyncio.create_task(worker_call('/private',expected,png));await asyncio.sleep(0);task.cancel()
      with self.assertRaises(asyncio.CancelledError):await task
      self.assertTrue(writer.closed)
 async def test_authoritative_route(self):
    state=fixture_state()
    with tempfile.TemporaryDirectory() as d:
      root=Path(d);path=root/str(BOARD)/STORAGE.hex;path.parent.mkdir();path.write_bytes(RAW)
      async def current(request:Request,authorization:str|None=Header(default=None)):
        if authorization!='Bearer synthetic' or state['user'] is None:raise HTTPException(401)
        return state['user']
      async def access(conn,board,actor,**kwargs):
        if board!=BOARD or actor!=ACTOR:raise HTTPException(404)
        return {"legacy_frozen":False,"native_ink":False,"has_ink_fence":False,"has_ink_epoch":False},state['role']
      async def participant(*args):return state['participant']
      app=FastAPI();app.state.pool=Pool(state);app.include_router(make_formula_ocr_router(current,access,participant,lambda:root,lambda r,b,s:r/str(b)/s.hex))
      async def call(client,body=None):return await client.post(f'/api/v1/boards/{BOARD}/formula-ocr',json=body or payload(),headers={'Authorization':'Bearer synthetic'})
      async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test') as client:
       with patch.dict(os.environ,{"LEKTRUS_ENABLE_FORMULA_OCR":"false"}):self.assertEqual((await call(client)).status_code,404)
       async def worker(_path,expected,png):
        state['calls']+=1;self.assertEqual(set(Image.open(io.BytesIO(png)).getdata()),{(0,0,255)});self.assertEqual(state['snapshots'],3);return validate_reply(worker_reply(expected),expected)
       with patch('formula_ocr.worker_socket',return_value='/private.sock'),patch('formula_ocr.worker_call',side_effect=worker):
        result=await call(client);self.assertEqual(result.status_code,200,result.text);self.assertEqual(state['snapshots'],4);self.assertEqual(state['calls'],1);self.assertEqual(result.headers['cache-control'],'no-store');self.assertTrue(result.json()['requiresReview']);self.assertFalse(result.json()['automaticAccept'])
        for change in [dict(role='viewer',participant='observer'),dict(role='editor',participant='student'),dict(user={**USER,'guest_board_id':BOARD}),dict(version=10),dict(doc={'version':1,'items':[{**ITEM,'hidden':True}]}),dict(billing=True),dict(asset={**state['asset'],'requires_approval':True},approved=False)]:
         state.update(fixture_state());state.update(change);self.assertIn((await call(client)).status_code,(403,409));self.assertEqual(state['calls'],0)
        state.update(fixture_state());self.assertEqual((await call(client,{**payload(),'url':'https://invalid.test'})).status_code,422);self.assertEqual(state['calls'],0)
        self.assertEqual((await call(client,{**payload(),'raw':'x'*5000})).status_code,413);self.assertEqual(state['calls'],0)
        bad=await client.post(f'/api/v1/boards/{BOARD}/formula-ocr',content=b'raw',headers={'Authorization':'Bearer synthetic','Content-Type':'image/png'});self.assertEqual(bad.status_code,415)
       state.update(fixture_state());state['role']='editor';state['participant']='student';body_reads=[]
       async def slow_unauthorized():
        body_reads.append(True);await asyncio.sleep(10);yield b'{}'
       with patch('formula_ocr.worker_socket',return_value='/private.sock'):
        refused=await client.post(f'/api/v1/boards/{BOARD}/formula-ocr',content=slow_unauthorized(),headers={'Authorization':'Bearer synthetic','Content-Type':'application/json'});self.assertEqual(refused.status_code,403);self.assertEqual(body_reads,[])
       state.update(fixture_state())
       async def slow_teacher():
        yield b'{';await asyncio.sleep(1);yield b'}'
       with patch('formula_ocr.worker_socket',return_value='/private.sock'),patch('formula_ocr.METADATA_TIMEOUT',.02),patch('formula_ocr.worker_call',side_effect=worker):
        timed=await client.post(f'/api/v1/boards/{BOARD}/formula-ocr',content=slow_teacher(),headers={'Authorization':'Bearer synthetic','Content-Type':'application/json'});self.assertEqual(timed.status_code,408);self.assertEqual(state['calls'],0)
        nested=await client.post(f'/api/v1/boards/{BOARD}/formula-ocr',content=b'['*1500+b']'*1500,headers={'Authorization':'Bearer synthetic','Content-Type':'application/json'});self.assertEqual(nested.status_code,422)
       state.update(fixture_state());started=asyncio.Event();cancelled=asyncio.Event();disconnect=False
       async def waiting(_path,expected,png):
        started.set()
        try:await asyncio.wait_for(asyncio.Future(),2)
        finally:cancelled.set()
       async def is_disconnected(_request):return disconnect
       with patch('formula_ocr.worker_socket',return_value='/private.sock'),patch('formula_ocr.worker_call',side_effect=waiting),patch('starlette.requests.Request.is_disconnected',is_disconnected):
        pending=asyncio.create_task(call(client));await asyncio.wait_for(started.wait(),1)
        self.assertEqual((await call(client)).status_code,429);disconnect=True
        result=await asyncio.wait_for(pending,1);self.assertEqual(result.status_code,409);await asyncio.wait_for(cancelled.wait(),1)
       state.update(fixture_state())
       def changed_during_crop(*args):
        value=crop_formula(*args);state['version']=10;return value
       with patch('formula_ocr.worker_socket',return_value='/private.sock'),patch('formula_ocr.crop_formula',side_effect=changed_during_crop),patch('formula_ocr.worker_call',side_effect=worker):
        self.assertEqual((await call(client)).status_code,409);self.assertEqual(state['calls'],0)
       for mutation in [lambda:state.update(version=10),lambda:state.update(user=None),lambda:state.update(role='viewer',participant='observer'),lambda:state.update(doc={'version':1,'items':[{**ITEM,'locked':True}]}),lambda:state.update(asset={**state['asset'],'sha256':'a'*64}),lambda:path.write_bytes(b'changed')]:
        state.update(fixture_state());path.write_bytes(RAW)
        async def changed(_path,expected,png):
         state['calls']+=1;self.assertEqual(state['snapshots'],3);mutation();return validate_reply(worker_reply(expected),expected)
        with patch('formula_ocr.worker_socket',return_value='/private.sock'),patch('formula_ocr.worker_call',side_effect=changed):
         result=await call(client);self.assertEqual(result.status_code,409,result.text);self.assertNotIn('12,3',result.text);self.assertEqual(state['calls'],1)

if __name__=='__main__':main()
