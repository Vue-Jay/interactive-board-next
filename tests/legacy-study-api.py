"""Actual local Legacy API/PostgreSQL contract for stable checklist addresses."""
import asyncio, json, os, subprocess
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import asyncpg,bcrypt,httpx
api=os.environ["LEKTRUS_QA_API"]
db=os.environ["DATABASE_URL"]
assert os.environ.get("LEKTRUS_DISPOSABLE_QA_DB")=="1"
assert all(urlparse(s).hostname in ("127.0.0.1","localhost","::1") for s in (api,db))
pw="Study-grid-QA-test-password"
names=("owner","colleague","pupil")
helper=Path(__file__).with_name("study-model-merge.mjs")
ids=["legacy:check:0","legacy:check:1","legacy:check:2"]
async def seed():
 c=await asyncpg.connect(db)
 try:
  hashed=bcrypt.hashpw(pw.encode(),bcrypt.gensalt(rounds=4)).decode()
  emails={n:f"{n}-{uuid4()}@study-grid.local" for n in names}
  user_ids={n:uuid4() for n in names}
  for n,email in emails.items():
   await c.execute("""INSERT INTO account_users(id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at)
      VALUES($1,$2,$3,$4,$5,$6,now())""",user_ids[n],email,hashed,n,"student" if n=="pupil" else "teacher","none" if n=="pupil" else "approved")
  return emails,user_ids
 finally: await c.close()
def model(data):
 return json.loads(subprocess.run(["node",str(helper)],input=json.dumps(data),text=True,capture_output=True,check=True).stdout)
emails,user_ids=asyncio.run(seed())
with httpx.Client(base_url=api) as c:
 def login(n):
  r=c.post("/api/v1/auth/login",json={"email":emails[n],"password":pw});r.raise_for_status()
  return {"Authorization":"Bearer "+r.json()["access_token"]}
 owner,colleague,pupil=map(login,names)
 board=c.post("/api/v1/boards",headers=owner,json={"title":"Disposable checklist identity QA"});board.raise_for_status()
 bid=board.json()["id"]
 for role,participant in (("colleague","co_teacher"),("pupil","student")):
  c.post(f"/api/v1/boards/{bid}/invitations",headers=owner,json={"email":emails[role],"role":"editor","participant_role":participant}).raise_for_status()
 path=f"/api/v1/boards/{bid}/document"
 item={"id":str(uuid4()),"kind":"checklist","x":100,"y":100,"width":340,"height":260,"text":"Checklist QA","checklistItems":["A","B","C"],"checklistDone":[False,False,False],"fontSize":15,"color":"#5355c9","createdBy":str(user_ids["owner"])}
 doc=model({"action":"parse","document":{"version":1,"title":"Disposable checklist","view":{"x":0,"y":0,"zoom":1},"items":[item]}})
 initial=c.put(path,headers=owner,json={"expected_version":0,"document":doc});initial.raise_for_status()
 v1=initial.json()["version"]
 old=c.get(path,headers=pupil);old.raise_for_status()
 base=old.json()["document"];original=base["items"][0]
 assert original["checklistItems"]==["A","B","C"] and "checklistEntryIds" not in original
 # Real teacher structure change produces stable retained addresses B,C.
 changed={**original,"checklistItems":["B","C"],"checklistDone":[False,False],"checklistEntryIds":ids[1:]}
 cut=c.patch(path,headers=colleague,json={"expected_version":v1,"delta":{"items":{"upsert":[changed]}}});cut.raise_for_status()
 v2=cut.json()["version"]
 # Student held old source and marked original B before teacher's commit.
 stale={**original,"checklistDone":[False,True,False]}
 bad=c.patch(path,headers=pupil,json={"expected_version":v1,"delta":{"items":{"upsert":[stale]}}});assert bad.status_code==409,bad.text
 remote=c.get(path,headers=pupil);remote.raise_for_status()
 peer=remote.json()["document"];target=peer["items"][0]
 assert target["checklistItems"]==["B","C"] and target["checklistEntryIds"]==ids[1:]
 local={**base,"items":[stale]}
 merged=model({"action":"merge","base":base,"local":local,"peer":peer})
 answer=merged["document"]["items"][0]
 assert merged["study"]=={"conflicts":[],"staleResponses":0},merged["study"]
 assert answer["checklistItems"]==["B","C"] and answer["checklistDone"]==[True,False] and answer["checklistEntryIds"]==ids[1:]
 # Preserve the exact canonical protected server fields, like student
 # projection in the actual client. Only the merged response may be written.
 response={**target,"checklistDone":answer["checklistDone"]}
 saved=c.patch(path,headers=pupil,json={"expected_version":v2,"delta":{"items":{"upsert":[response]}}});saved.raise_for_status()
 v3=saved.json()["version"]
 # Student cannot spoof either source text or stable entry identity, even
 # with a valid current revision and otherwise structurally valid document.
 for denied_item in [{**response,"checklistItems":["wrong source","C"]},{**response,"checklistEntryIds":["spoofed",ids[2]]}]:
  denied=c.patch(path,headers=pupil,json={"expected_version":v3,"delta":{"items":{"upsert":[denied_item]}}})
  assert denied.status_code==403,denied.text
 for h in (owner,colleague,pupil):
  row=c.get(path,headers=h);row.raise_for_status()
  assert row.json()["version"]==v3
  validated=model({"action":"parse","document":row.json()["document"]})["items"][0]
  assert validated["checklistItems"]==["B","C"]
  assert validated["checklistEntryIds"]==ids[1:]
  assert validated["checklistDone"]==[True,False]
 print("PASS Legacy real API: initial PUT",v1,"teacher structural PATCH",v2,"stale pupil 409, actual TS rebase, existing B completion PATCH",v3,"pupil source/ID changes 403, all 3 roles exact validated readback.",flush=True)
async def verify():
 c=await asyncpg.connect(db)
 try:
  raw=await c.fetchval("SELECT item::jsonb FROM board_document_items WHERE board_id=$1 AND item_id=$2",bid,item["id"])
  persisted=json.loads(raw)
  assert persisted["checklistEntryIds"]==ids[1:] and persisted["checklistItems"]==["B","C"] and persisted["checklistDone"]==[True,False]
  print("PASS PostgreSQL normalized JSONB: exact retained B/C IDs, definition, and student completion.",flush=True)
 finally: await c.close()
asyncio.run(verify())
