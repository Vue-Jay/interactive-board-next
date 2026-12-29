"""API persistence contract; only explicit disposable local DB."""
from urllib.parse import urlparse
import asyncio, os
from uuid import uuid4
import asyncpg,bcrypt,httpx
api=os.environ["LEKTRUS_QA_API"]
db=os.environ["DATABASE_URL"]
assert os.environ.get("LEKTRUS_DISPOSABLE_QA_DB")=="1"
assert all(urlparse(s).hostname in ("127.0.0.1","localhost","::1") for s in (api,db))
pw="Table-grid-test-password-2026"
rows=["legacy:r:0","legacy:r:1"]
cols=["legacy:c:0","legacy:c:1"]
async def seed():
 c=await asyncpg.connect(db)
 try:
  hashed=bcrypt.hashpw(pw.encode(),bcrypt.gensalt(rounds=4)).decode()
  emails={n:f"{n}-{uuid4()}@table-grid.local" for n in ("owner","teacher","student")}
  for n,email in emails.items():
   await c.execute("""INSERT INTO account_users(id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at)
      VALUES($1,$2,$3,$4,$5,$6,now())""",uuid4(),email,hashed,n,"student" if n=="student" else "teacher","none" if n=="student" else "approved")
  return emails
 finally: await c.close()
emails=asyncio.run(seed())
with httpx.Client(base_url=api) as c:
 def login(n):
  r=c.post("/api/v1/auth/login",json={"email":emails[n],"password":pw});r.raise_for_status()
  return {"Authorization":"Bearer "+r.json()["access_token"]}
 owner,teacher,student=map(login,("owner","teacher","student"))
 board=c.post("/api/v1/boards",headers=owner,json={"title":"Disposable table identity QA"});board.raise_for_status()
 bid=board.json()["id"]
 for role,headers,participant in (("teacher",teacher,"co_teacher"),("student",student,"student")):
  c.post(f"/api/v1/boards/{bid}/invitations",headers=owner,json={"email":emails[role],"role":"editor","participant_role":participant}).raise_for_status()
 path=f"/api/v1/boards/{bid}/document"
 item={"id":str(uuid4()),"kind":"table","x":0,"y":0,"width":440,"height":260,"text":"","tableRows":2,"tableCols":2,"tableCells":["A1","B1","A2","B2"],"tableHeader":True,"fontSize":13}
 doc={"version":1,"title":"Disposable grid","view":{"x":0,"y":0,"zoom":1},"items":[item]}
 initial=c.put(path,headers=owner,json={"expected_version":0,"document":doc});initial.raise_for_status()
 ver=initial.json()["version"]
 struct={**item,"tableCols":3,"tableCells":["","A1","B1","","A2","B2"],"tableRowIds":rows,"tableColIds":["inserted",*cols]}
 save=c.patch(path,headers=teacher,json={"expected_version":ver,"delta":{"items":{"upsert":[struct]}}});save.raise_for_status()
 ver2=save.json()["version"]
 stale={**item,"tableCells":["A1","B1","A2","B2 edited"],"tableRowIds":rows,"tableColIds":cols}
 bad=c.patch(path,headers=owner,json={"expected_version":ver,"delta":{"items":{"upsert":[stale]}}});assert bad.status_code==409,bad.text
 fresh=c.get(path,headers=owner);fresh.raise_for_status()
 read=fresh.json()["document"]["items"][0]
 assert read["tableRowIds"]==rows and read["tableColIds"]==["inserted",*cols],read
 merged={**struct,"tableCells":["","A1","B1","","A2","B2 edited"]}
 final=c.patch(path,headers=owner,json={"expected_version":ver2,"delta":{"items":{"upsert":[merged]}}});final.raise_for_status()
 finalver=final.json()["version"]
 for h in (owner,teacher,student):
  r=c.get(path,headers=h);r.raise_for_status()
  v=r.json()["document"]["items"][0]
  assert all(v[k]==merged[k] for k in ("tableRows","tableCols","tableCells","tableRowIds","tableColIds")),v
 denied=c.patch(path,headers=student,json={"expected_version":finalver,"delta":{"items":{"upsert":[{**merged,"tableCells":["bad","A1","B1","","A2","B2 edited"]}]}}})
 assert denied.status_code==403,denied.text
 print("PASS API full PUT, concurrent 409, valid PATCH, GET both teachers/student, protected definition",ver,ver2,finalver)
async def verify():
 c=await asyncpg.connect(db)
 try:
  x=await c.fetchval("SELECT item::jsonb->'tableRowIds' FROM board_document_items WHERE board_id=$1 AND item_id=$2",bid,item["id"])
  import json
  assert json.loads(x)==rows,x
  y=await c.fetchval("SELECT item::jsonb->'tableColIds' FROM board_document_items WHERE board_id=$1 AND item_id=$2",bid,item["id"])
  assert json.loads(y)==["inserted",*cols],y
  print("PASS PostgreSQL normalized item row and column identity persisted")
 finally: await c.close()
asyncio.run(verify())
