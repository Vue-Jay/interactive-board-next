"""Actual guest WebSocket interruption and local drawing during an 8s outage.
Run exclusively against a disposable local API and PostgreSQL."""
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
  # Track and close the real browser WebSocket; prevent constructors only
  # while offline. No route interception or simulated revision injection.
  b.add_init_script("""(() => {
    const Native=window.WebSocket;window.qaSockets=[];window.qaBlocked=false;window.qaAttempts=0;
    window.WebSocket=class extends Native{
      constructor(url,...args){
        if(window.qaBlocked){window.qaAttempts++;throw new Error('QA offline');}
        super(url,...args);if(String(url).includes('/events'))window.qaSockets.push(this);
      }
    };
  })()""")
  def draw(page,y,tool="pen",width=12):
   page.locator(f'[data-interface-control="{tool}"]:visible').first.click()
   page.locator(f'.lektrus-ink-width-button[title="{width} px"]:visible').first.click()
   def screen(x):
    return page.evaluate("({x,y})=>{const w=document.querySelector('.world'),r=w.getBoundingClientRect(),s=new DOMMatrix(getComputedStyle(w).transform).a;return [r.left+x*s,r.top+y*s]}",{"x":x,"y":y})
   page.mouse.move(*screen(300));page.mouse.down();page.mouse.move(*screen(500),steps=30);page.mouse.up()
  points=[{"x":400,"y":300},{"x":400,"y":390}]
  try:
   r.login(a,"owner");a.goto(r.BASE+"/board/"+ident)
   b.goto(r.BASE+"/join/"+link.json()["token"]);b.get_by_label("Ваше имя на доске",exact=True).fill("Recovery QA guest");b.get_by_role("button",name="Продолжить как гость",exact=True).click()
   for page in [a,b]:
    expect(page.locator("section.board")).to_be_visible(timeout=90000);page.locator(".zoom-value:visible").first.click()
   b.wait_for_function("qaSockets.some(s=>s.readyState===1)",timeout=15000)
   print("both board sessions ready",flush=True)
   b.evaluate("()=>{qaBlocked=true;for(const s of qaSockets)if(s.readyState<=1)s.close(4000,'QA offline');}")
   b.wait_for_function("qaSockets.every(s=>s.readyState===3)",timeout=10000)
   bc.set_offline(True);b.wait_for_function("navigator.onLine===false")
   offline_at=time.monotonic()
   print("guest offline",flush=True)
   draw(a,300);draw(b,390,"marker",28)
   print("both local gestures completed, pixel masks",r.ink_pixels(a,points),r.ink_pixels(b,points),flush=True)
   b.wait_for_timeout(max(1,8000-int((time.monotonic()-offline_at)*1000)))
   assert r.ink_pixels(a,points)==[True,False] and r.ink_pixels(b,points)==[False,True],"offline did not isolate local marks"
   attempts=b.evaluate("qaAttempts");assert attempts>=2,attempts
   start=time.monotonic();bc.set_offline(False)
   b.wait_for_function("navigator.onLine===true")
   # Force the first post-online attempt to fail, as when an OS announces
   # connectivity before DNS/origin is ready. Then allow real sockets.
   b.wait_for_function("n=>qaAttempts>n",arg=attempts,timeout=2000)
   b.evaluate("qaBlocked=false")
   deadline=start+10;arrivals={}
   socket_ms=None
   while time.monotonic()<deadline:
    if socket_ms is None and b.evaluate("qaSockets.filter(s=>s.readyState===1).length>0"):socket_ms=round((time.monotonic()-start)*1000)
    for name,page in (("teacher",a),("guest",b)):
     if name not in arrivals and r.ink_pixels(page,points)==[True,True]:arrivals[name]=round((time.monotonic()-start)*1000)
    if len(arrivals)==2 and socket_ms is not None:break
    b.wait_for_timeout(50)
   row=client.get(url).json()
   print("offline blocked reconnects",attempts,"new socket ms",socket_ms,"two-way pixels ms",arrivals,"durable items",len(row["document"]["items"]),flush=True)
   assert len(arrivals)==2 and socket_ms is not None and len(row["document"]["items"])==2
   assert socket_ms<2500 and max(arrivals.values())<3500, "Offline retry still stalled"
  finally:ac.close();bc.close();browser.close()
