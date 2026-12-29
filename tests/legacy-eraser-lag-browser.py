"""Two real browsers, asymmetric nominal WebSocket RTT, alternate cuts.
Only disposable local API/PostgreSQL. Diagnostic counts, not private geometry.
"""
import os,sys,asyncio,time,collections,json,re
from pathlib import Path
from uuid import UUID
import importlib.util
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
spec=importlib.util.spec_from_file_location("roles",str(HERE/"participant-roles-browser.py"));r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
from playwright.async_api import async_playwright,expect
import httpx,asyncpg
if os.getenv("LEKTRUS_DISPOSABLE_QA_DB")!="1":
 raise RuntimeError("Only a disposable QA database is allowed.")
asyncio.run(r.seed())
ident=r.setup_board();url=f"/api/v1/boards/{ident}/document"
dense_count=int(os.getenv("LEKTRUS_LAG_DENSE_FILLER","0"))
sweep_pairs=int(os.getenv("LEKTRUS_LAG_SWEEP_PAIRS","14"))
assert 0<=dense_count<=2400 and 1<=sweep_pairs<=14
with httpx.Client(base_url=r.API,headers=r.headers("owner")) as client:
 row=client.get(url).json();owner=row["updated_by"]
 lines=[{"id":f"lag-qa-{i}","kind":"pen","createdBy":owner,"x":190,"y":235+i*17,
         "width":855,"height":6,"points":[{"x":3,"y":3},{"x":852,"y":3}],"weight":6,"color":"#514dc8","text":""} for i in range(24)]
 filler=[{"id":f"dense-qa-{i}","kind":"pen","createdBy":owner,"x":5000+i%20*150,"y":5000+i//20*20,
         "width":106,"height":6,"points":[{"x":3+100*j/17,"y":3} for j in range(18)],"weight":6,"color":"#514dc8","text":""} for i in range(dense_count)]
 client.put(url,json={"expected_version":row["version"],"document":{**row["document"],"items":[*filler,*lines]}}).raise_for_status()
 link=client.post(f"/api/v1/boards/{ident}/share-links",json={"role":"editor","participant_role":"student","max_uses":1});link.raise_for_status();token=link.json()["token"]

async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True,executable_path=os.getenv("CHROMIUM_PATH") or None,args=["--no-sandbox","--disable-dev-shm-usage"])
  ac=await browser.new_context(viewport={"width":1363,"height":936},service_workers="block")
  bc=await browser.new_context(viewport={"width":1363,"height":936},service_workers="block")
  a,b=await ac.new_page(),await bc.new_page()
  loop=asyncio.get_running_loop()
  proxies=[]
  counts=collections.Counter()
  def make_route(delay):
   def handler(route):
    upstream=route.connect_to_server()
    def relay(target,msg):
     def send():
      try:target.send(msg)
      except Exception:pass
     loop.call_later(delay,send)
    route.on_message(lambda msg:relay(upstream,msg))
    upstream.on_message(lambda msg:relay(route,msg))
    proxies.append((route,upstream))
   return handler
  await a.route_web_socket(re.compile(r"/api/v1/boards/[^/]+/events"),make_route(.085))
  await b.route_web_socket(re.compile(r"/api/v1/boards/[^/]+/events"),make_route(.095))
  try:
   await a.goto(r.BASE+"/app")
   await a.get_by_label("Email",exact=True).fill("owner@roles.example")
   await a.get_by_label("Пароль",exact=True).fill(r.PASSWORD)
   await a.get_by_role("button",name="Войти",exact=True).click()
   await expect(a.get_by_role("button",name="Я учусь",exact=True)).to_be_visible(timeout=60000)
   await a.goto(r.BASE+"/board/"+ident)
   await b.goto(r.BASE+"/join/"+token)
   await b.get_by_label("Ваше имя на доске",exact=True).fill("Lag QA guest")
   await b.get_by_role("button",name="Продолжить как гость",exact=True).click()
   for page in [a,b]:
    await expect(page.locator("section.board")).to_be_visible(timeout=90000)
    await page.locator(".zoom-value:visible").first.click()
    await page.locator('[data-interface-control="eraser"]:visible').first.click()
    await page.locator('.lektrus-ink-width-button[title="16 px"]:visible').first.click()
    await page.locator('[data-eraser-mode="partial"]:visible').first.click()
   await asyncio.sleep(.8)
   transforms=[]
   for page in [a,b]:
    transforms.append(await page.evaluate("""()=>{const w=document.querySelector('.world'),r=w.getBoundingClientRect();return {left:r.left,top:r.top,zoom:new DOMMatrix(getComputedStyle(w).transform).a}}"""))
   async def sweep(page,x):
    await page.mouse.move(x,215);await page.mouse.down()
    try:
     for step in range(1,26):
      await page.mouse.move(x,215+490*step/25)
      await asyncio.sleep(.008)
    finally:await page.mouse.up()
   await asyncio.gather(*(asyncio.sleep(0) for _ in range(2)))
   for i in range(sweep_pairs):
    await asyncio.gather(sweep(a,200+i*50),sweep(b,225+i*50))
    if i%4==3:print("pair",i+1,flush=True)
   await asyncio.sleep(4)
   async with httpx.AsyncClient(base_url=r.API,headers=r.headers("owner")) as client:
    current=(await client.get(url)).json();print("items",len(current["document"]["items"]),"version",current["version"],flush=True)
    byroot=collections.defaultdict(list)
    for it in current["document"]["items"]:
     marks=it.get("inkTrace",list(range(len(it["points"]))))
     byroot[it.get("inkRoot",it["id"])].append((marks[0],marks[-1],it))
    overlaps=sum(1 for spans in byroot.values() for (_,end,_),(start,_,_) in zip(sorted(spans,key=lambda t:t[:2]),sorted(spans,key=lambda t:t[:2])[1:]) if start<end-1e-8)
    missing=0;checked=0
    for side,transform in enumerate(transforms):
     for i in range(sweep_pairs):
      x=((200 if side==0 else 225)+i*50-transform["left"])/transform["zoom"]
      for line in range(24):
       y=238+line*17
       if not 193<x<1042 or not (215-transform["top"])/transform["zoom"]<y<(705-transform["top"])/transform["zoom"]:continue
       checked+=1
       for _,_,it in byroot["lag-qa-"+str(line)]:
        xx=[it["x"]+p["x"] for p in it["points"]]
        if min(xx)-1<x<max(xx)+1:missing+=1
    print("lineage overlaps",overlaps,"reappeared sampled cut centers",missing,"samples",checked,flush=True)
    assert overlaps==0 and missing==0 and checked>0
    if filler:
     stored={item["id"]:item for item in current["document"]["items"]}
     assert all(stored.get(item["id"])==item for item in filler), "Unrelated dense objects changed"

   await asyncio.sleep(1)
   c=await asyncpg.connect(os.environ["DATABASE_URL"])
   try:
    rows=await c.fetch("SELECT event FROM board_sync_journal WHERE board_id=$1 AND source='server'",UUID(ident))
    events=[json.loads(row["event"]) for row in rows]
    print("error reasons",collections.Counter((x.get("role"),x.get("cut_rebase_reason"),x.get("conflict_reason")) for x in events if x.get("event")=="save_error" and x.get("status")==409),flush=True)
    print("rebases",collections.Counter(x.get("rebase_kind") for x in events if x.get("event")=="ink_rebased"),flush=True)
   finally:await c.close()
  finally:await ac.close();await bc.close();await browser.close()

asyncio.run(main())
