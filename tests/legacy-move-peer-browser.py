"""Check actual pen movement with a real guest and a disposable database."""
import os,sys,asyncio,time
from pathlib import Path
import importlib.util
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
spec=importlib.util.spec_from_file_location("roles",str(HERE/"participant-roles-browser.py"));r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
from playwright.sync_api import sync_playwright,expect
import httpx
if os.getenv("LEKTRUS_DISPOSABLE_QA_DB")!="1":
 raise RuntimeError("Only a disposable QA database is allowed.")
asyncio.run(r.seed())
ident=r.setup_board();url=f"/api/v1/boards/{ident}/document"
with httpx.Client(base_url=r.API,headers=r.headers("owner")) as client:
 link=client.post(f"/api/v1/boards/{ident}/share-links",json={"role":"editor","participant_role":"student","max_uses":1});link.raise_for_status()
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,executable_path=os.getenv("CHROMIUM_PATH") or None,args=["--no-sandbox","--disable-dev-shm-usage"])
  ac=browser.new_context(viewport={"width":1363,"height":936},service_workers="block")
  bc=browser.new_context(viewport={"width":1363,"height":936},service_workers="block")
  a,b=ac.new_page(),bc.new_page()
  try:
   r.login(a,"owner");a.goto(r.BASE+"/board/"+ident)
   b.goto(r.BASE+"/join/"+link.json()["token"]);b.get_by_label("Ваше имя на доске",exact=True).fill("Move QA guest");b.get_by_role("button",name="Продолжить как гость",exact=True).click()
   for page in [a,b]:
    expect(page.locator("section.board")).to_be_visible(timeout=90000);page.locator(".zoom-value:visible").first.click()
   def screen(page,x,y):
    return page.evaluate("({x,y})=>{const r=document.querySelector('.world').getBoundingClientRect();const s=new DOMMatrix(getComputedStyle(document.querySelector('.world')).transform).a;return [r.left+x*s,r.top+y*s]}",{"x":x,"y":y})
   points=[{"x":400,"y":300},{"x":400,"y":360}]
   def wait_pixels(page,expected):
    for _ in range(100):
     if r.ink_pixels(page,points)==expected:return
     page.wait_for_timeout(100)
    raise AssertionError((expected,r.ink_pixels(page,points)))
   wait_pixels(b,[False,False])
   a.locator('[data-interface-control="pen"]:visible').first.click()
   a.locator('.lektrus-ink-width-button[title="12 px"]:visible').first.click()
   a.mouse.move(*screen(a,300,300));a.mouse.down();a.mouse.move(*screen(a,500,300),steps=30);a.mouse.up()
   wait_pixels(b,[True,False])
   state=client.get(url).json()["document"];original=next(i for i in state["items"] if i["kind"]=="pen")
   a.locator('[data-interface-control="select"]:visible').first.click()
   x,y=screen(a,400,300);_,dest=screen(a,400,360)
   a.mouse.move(x,y);a.mouse.down()
   try:a.mouse.move(x,dest,steps=12)
   finally:a.mouse.up()
   wait_pixels(b,[False,True]);wait_pixels(a,[False,True])
   for _ in range(100):
    state=client.get(url).json()["document"];moved=next(i for i in state["items"] if i["id"]==original["id"])
    if abs(moved["y"]-original["y"]-60)<2:break
    a.wait_for_timeout(100)
   else:raise AssertionError((original,moved))
   print("PASS: new pen moved by 60 world units, old pixels absent and new pixels visible on both browsers; durable ID unchanged",flush=True)
  finally:ac.close();bc.close();browser.close()
