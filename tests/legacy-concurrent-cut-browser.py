"""Real disposable API/PG + Chromium regression for concurrent Legacy partial erasure."""
import os,sys,asyncio,time,collections
from pathlib import Path
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import importlib.util
spec=importlib.util.spec_from_file_location("roles",str(HERE/"participant-roles-browser.py"));r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
from playwright.sync_api import sync_playwright,expect
import httpx
if not os.environ.get("LEKTRUS_DISPOSABLE_QA_DB")=="1":
 raise RuntimeError("Only run this regression against a disposable QA database (LEKTRUS_DISPOSABLE_QA_DB=1).")
pairs=int(os.getenv("LEKTRUS_CUT_QA_PAIRS","28"))
identical=os.getenv("LEKTRUS_CUT_QA_IDENTICAL")=="1"
if not 1<=pairs<=28:raise ValueError("Invalid pair count")
asyncio.run(r.seed())
ident=r.setup_board();url=f"/api/v1/boards/{ident}/document"
with httpx.Client(base_url=r.API,headers=r.headers("owner")) as client:
 row=client.get(url).json()
 lines=[{"id":f"lineage-qa-{i}","kind":"marker" if i%2 else "pen","createdBy":row["updated_by"],"x":150,"y":198+i*9,"width":940,"height":6,"points":[{"x":3,"y":3},{"x":937,"y":3}],"weight":6,"color":"#3444aa","text":""} for i in range(48)]
 client.put(url,json={"expected_version":row["version"],"document":{**row["document"],"items":lines}}).raise_for_status()
 link=client.post(f"/api/v1/boards/{ident}/share-links",json={"role":"editor","participant_role":"student","max_uses":1});link.raise_for_status();token=link.json()["token"]
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,executable_path=os.getenv("CHROMIUM_PATH") or None,args=["--no-sandbox","--disable-dev-shm-usage"])
  ctxa=browser.new_context(viewport={"width":1363,"height":936},service_workers="block");ctxb=browser.new_context(viewport={"width":1363,"height":936},service_workers="block")
  a,b=ctxa.new_page(),ctxb.new_page()
  try:
   r.login(a,"owner");a.goto(r.BASE+"/board/"+ident)
   b.goto(r.BASE+"/join/"+token);b.get_by_label("Ваше имя на доске",exact=True).fill("Cut lineage guest");b.get_by_role("button",name="Продолжить как гость",exact=True).click()
   for page in [a,b]:
    expect(page.locator("section.board")).to_be_visible(timeout=90000);page.locator(".zoom-value:visible").first.click()
    page.locator('[data-interface-control="eraser"]:visible').first.click()
    page.locator('.lektrus-ink-width-button[title="16 px"]:visible').first.click()
    page.locator('[data-eraser-mode="partial"]:visible').first.click()
   def screen(page,x,y):
    return page.evaluate("({x,y})=>{const r=document.querySelector('.world').getBoundingClientRect();const s=new DOMMatrix(getComputedStyle(document.querySelector('.world')).transform).a;return [r.left+x*s,r.top+y*s]}",{"x":x,"y":y})
   for pair in range(pairs):
    xs=[180+pair*30,(180 if identical else 194)+pair*30]
    coordinates=[(screen(page,x,180),screen(page,x,660)) for page,x in zip([a,b],xs)]
    for page,(start,finish) in zip([a,b],coordinates):
     page.mouse.move(*start);page.mouse.down()
    try:
     for step in range(1,21):
      for page,(start,finish) in zip([a,b],coordinates):page.mouse.move(start[0],start[1]+(finish[1]-start[1])*step/20)
    finally:
     for page in [a,b]:page.mouse.up()
    if pair%4==3:
     current=client.get(url).json();print("round",pair+1,"stored",len(current["document"]["items"]),"version",current["version"],flush=True)
   previous=None
   for _ in range(80):
    current=client.get(url).json();count=len(current["document"]["items"]);roots=collections.defaultdict(list)
    for it in current["document"]["items"]:
     assert it["kind"] in ("pen","marker")
     root=it.get("inkRoot",it["id"]);marks=it.get("inkTrace",list(range(len(it["points"]))))
     roots[root].append((marks[0],marks[-1]))
    overlaps=sum(1 for spans in roots.values() for (_,end),(start,_) in zip(sorted(spans),sorted(spans)[1:]) if start<end-1e-8)
    if previous==current["version"] and not overlaps:
     print("settled",count,"root count",len(roots),"version",current["version"],"overlap",overlaps,flush=True)
     # Reload both from server and sample actual intended cut centers. A row is
     # straight; every swept x must be erased if it remained in the line.
     gaps=[{"x":180+i*30+d,"y":201+j*9} for i in range(pairs) for d in ((0,) if identical else (0,14)) for j in (0,15,32,47)]
     def present(points,stroke):
      if stroke.get("inkRoot","")=="" and stroke["id"].startswith("lineage-qa-"): pass
      xx=[stroke["x"]+p["x"] for p in stroke["points"]]
      yy=sum(stroke["y"]+p["y"] for p in stroke["points"])/len(stroke["points"])
      return any(abs(q["y"]-yy)<1 and min(xx)-1<q["x"]<max(xx)+1 for q in points)
     remaining=sum(present(gaps,it) for it in current["document"]["items"])
     if remaining==0:
      print(f"PASS: 48 source lines, {pairs*2} simultaneous cuts, no overlapping pieces or resurrected sample centers",flush=True)
      # Read metadata only from the disposable test database, independent
      # of the browser admin status and the asynchronous UI export.
      async def journal():
       import asyncpg,json
       c=await asyncpg.connect(os.environ["DATABASE_URL"])
       try:
        rows=await c.fetch("SELECT event FROM board_sync_journal WHERE board_id=$1 AND source='server'",__import__("uuid").UUID(ident))
        events=[json.loads(row["event"]) for row in rows]
        overlaps=[x for x in events if x.get("event")=="ink_rebased" and x.get("rebase_kind")=="overlapping_erase"]
        delays=sorted(x.get("elapsed_ms",0) for x in overlaps)
        print("server overlaps merged",len(overlaps),
              "covered erases",sum(x.get("event")=="ink_rebased" and x.get("rebase_kind")=="covered_erase" for x in events),
              "server 409",sum(x.get("event")=="save_error" and x.get("status")==409 for x in events),
              "409 reasons",__import__("collections").Counter(x.get("cut_rebase_reason",x.get("conflict_reason")) for x in events if x.get("event")=="save_error" and x.get("status")==409),
              "other rebases",sum(x.get("event")=="ink_rebased" and not x.get("rebase_kind") for x in events),
              "overlap p95_ms",delays[int(.95*(len(delays)-1))] if delays else None,flush=True)
       finally:await c.close()
      from concurrent.futures import ThreadPoolExecutor
      a.wait_for_timeout(1500)
      with ThreadPoolExecutor(max_workers=1) as pool:pool.submit(lambda:asyncio.run(journal())).result()
      break
     print("pending intended cut centers",remaining,flush=True)
    previous=current["version"];a.wait_for_timeout(500)
   else:raise AssertionError(f"Concurrent cuts did not converge: count={count}, overlaps={overlaps}")
  finally:
   ctxa.close();ctxb.close();browser.close()
