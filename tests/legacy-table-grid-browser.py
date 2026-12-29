"""Two real teacher browsers; Legacy table structure, CAS recovery and reload.
Only use an explicit disposable local API/PostgreSQL.
"""
import asyncio, importlib.util, json, os, re, time
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
import asyncpg,httpx
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('participant_roles',Path(__file__).with_name('participant-roles-browser.py'))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)

def main():
 assert os.getenv("LEKTRUS_DISPOSABLE_QA_DB")=="1"
 assert all(urlparse(s).hostname in ("127.0.0.1","localhost","::1") for s in (r.BASE,r.API,os.environ["DATABASE_URL"]))
 async def ensure_seed():
  c=await asyncpg.connect(os.environ["DATABASE_URL"])
  try:exists=await c.fetchval("SELECT EXISTS(SELECT 1 FROM account_users WHERE email=$1)","owner@roles.example")
  finally:await c.close()
  if not exists:await r.seed()
 asyncio.run(ensure_seed())
 cas_only=os.getenv("LEKTRUS_TABLE_GRID_PHASE")=="cas"
 ident=r.setup_board();path="/api/v1/boards/"+ident+"/document"
 with httpx.Client(base_url=r.API,headers=r.headers("owner")) as api,sync_playwright() as pw:
  response=api.get(path);response.raise_for_status()
  old=response.json()
  key=str(uuid4());item={"id":key,"kind":"table","x":180,"y":160,"width":440,"height":260,"text":"","tableRows":2,"tableCols":2,"tableCells":["A1","B1","A2","B2"],"tableHeader":True,"fontSize":13}
  if cas_only:item.update(tableRowIds=["legacy:r:0","legacy:r:1"],tableColIds=["legacy:c:0","legacy:c:1"])
  api.put(path,json={"expected_version":old["version"],"document":{**old["document"],"items":[item]}}).raise_for_status()
  browser=pw.chromium.launch(headless=True,executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-gpu","--disable-extensions"])
  contexts=[browser.new_context(viewport={"width":1240,"height":800},service_workers="block",accept_downloads=True) for _ in range(2)]
  pages=[];transport={"hold":False,"writes":[],"revisions":[]}
  def owner_socket(client):
   server=client.connect_to_server()
   def kind(message):
    try:return json.loads(message).get("type")
    except:return None
   def to_server(message):
    if transport["hold"] and kind(message)=="ink_commit":transport["writes"].append((server,message))
    else:server.send(message)
   def to_client(message):
    if transport["hold"] and kind(message)=="document_changed":transport["revisions"].append((client,message))
    else:client.send(message)
   client.on_message(to_server);server.on_message(to_client)

  for ctx,who in zip(contexts,("owner","colleague")):
   ctx.add_init_script("""(() => {
    const Native=WebSocket;
    window.__qaSockets=[];
    window.WebSocket=class extends Native {constructor(...args){super(...args);window.__qaSockets.push(this);}};
   })();""")
   p=ctx.new_page();p.set_default_timeout(12000)
   if who=="owner":p.route_web_socket(re.compile(r"/api/v1/boards/"+ident+r"/events(?:\?.*)?$"),owner_socket)
   p.on("pageerror",lambda e: print("PAGEERROR",e,flush=True))
   r.login(p,who);p.goto(r.BASE+"/board/"+ident)
   expect(p.locator("section.board")).to_be_visible(timeout=90000)
   p.locator(".zoom-value:visible").first.click()
   pages.append(p)
  a,b=pages
  def obj(page):return page.locator(f'.board-object[data-object="{key}"]')
  def dialog(page):return page.locator(".table-editor-modal")
  def cells(page):return dialog(page).locator(".table-editor-grid textarea")
  def server():
   rec=api.get(path);rec.raise_for_status();return rec.json()["document"]["items"][0]
  def wait(pred,msg):
   end=time.monotonic()+15
   while time.monotonic()<end:
    v=server()
    if pred(v): return v
    a.wait_for_timeout(100)
   raise AssertionError(msg+" "+repr(server()))
  def open_modal(p):
   p.locator('[data-interface-control="select"]:visible').first.click()
   # Toolbar remains the legitimate option when peer has the same modal open.
   obj(p).click(position={"x":30,"y":30})
   p.locator('button[title="Редактировать таблицу"]:visible').first.click()
   expect(dialog(p)).to_be_visible()
  def save(p):
   dialog(p).locator(".table-editor-footer .primary").click()
  def durable(v):
   for p in (a,b):
    expect(obj(p)).to_be_visible()
    p.wait_for_function(r.working_copy_probe("""async ({ident,key,ids,cells})=>{
      const raw=await readWorkingCopy(ident);if(!raw)return false;
      const item=JSON.parse(raw).items.find(i=>i.id===key);
      return !!item&&JSON.stringify(item.tableColIds)===JSON.stringify(ids)&&JSON.stringify(item.tableCells)===JSON.stringify(cells);
    }"""),arg={"ident":ident,"key":key,"ids":v["tableColIds"],"cells":v["tableCells"]},timeout=25000)
  if not cas_only:
   open_modal(a);open_modal(b)
   cells(a).nth(3).fill("B2 edited in old modal")
   # Actual UI adds immediately to the right of first column.
   dialog(b).locator('button[title="Добавить столбец справа"]').first.click()
   save(b);expect(dialog(b)).to_have_count(0)
   first=wait(lambda x:x["tableCols"]==3,"Column insertion not persisted")
   assert len(first["tableColIds"])==3 and first["tableColIds"][0]=="legacy:c:0" and first["tableColIds"][2]=="legacy:c:1"
   # Wait for the newer durable revision to reach owner, but not reset draft.
   expect(dialog(a)).to_be_visible()
   expect(cells(a).nth(3)).to_have_value("B2 edited in old modal")
   a.wait_for_timeout(800)
   save(a);expect(dialog(a)).to_have_count(0)
   merged=wait(lambda x:x["tableCells"]==["A1","","B1","A2","","B2 edited in old modal"],"Wrong target after column insertion")
   assert merged["tableColIds"]==first["tableColIds"]
   durable(merged)
   print("PASS open stale editor cell merged into original B2, durable addresses both teachers",flush=True)
   # Independent row/column growth, both modal drafts remain active until Save.
   open_modal(a);open_modal(b)
   dialog(a).get_by_role("button",name="Добавить строку",exact=True).click()
   cells(a).nth(8).fill("new-row-B")
   dialog(b).locator('button[title="Добавить столбец справа"]').first.click()
   save(b);expect(dialog(b)).to_have_count(0)
   wait(lambda x:x["tableCols"]==4,"Second column not persisted")
   a.wait_for_timeout(700);save(a);expect(dialog(a)).to_have_count(0)
   v=wait(lambda x:x["tableRows"]==3 and x["tableCols"]==4 and x["tableCells"][-1]=="new-row-B","Orthogonal merge lost row/column")
   assert len(v["tableCells"])==12;durable(v)
   print("PASS independent row+column growth, 3×4 and new text in correct cell",flush=True)
   # Deleted target: modal must remain open and preserve local edited text.
   open_modal(a);open_modal(b)
   cells(a).last.fill("conflict text for archive")
   dialog(b).locator('button[title="Удалить столбец"]').last.click()
   save(b);expect(dialog(b)).to_have_count(0)
   peer=wait(lambda x:x["tableCols"]==3,"Column deletion not persisted")
   a.wait_for_timeout(800);save(a)
   expect(dialog(a)).to_be_visible();expect(dialog(a).get_by_role("alert")).to_contain_text("черновик сохранён отдельно")
   expect(cells(a).last).to_have_value("conflict text for archive")
   assert server()["tableCells"]==peer["tableCells"]
   with a.expect_download() as downloaded:dialog(a).get_by_role("button",name="Скачать черновик",exact=True).click()
   output=json.loads(Path(downloaded.value.path()).read_text())
   assert output["drafts"][0]["local"]["tableCells"][-1]=="conflict text for archive"
   dialog(a).get_by_role("button",name="Закрыть черновик и открыть актуальную",exact=True).click()
   expect(cells(a)).to_have_count(9)
   dialog(a).get_by_role("button",name="Отмена",exact=True).click()
   print("PASS deleted cell conflict never writes into peer cell; open modal and verified download",flush=True)
  # Delay precisely the real outgoing CAS and incoming authenticated revision;
  # the board remains open and the Save closes the editor before the conflict.
  open_modal(a);open_modal(b)
  cells(a).last.fill("offline pending local text")
  transport["hold"]=True
  # No full network-offline emulation: that activates the unrelated service
  # availability screen. This proxy holds only actual durable WS frames.
  def block_http_write(route):
   if transport["hold"] and route.request.method in ("PATCH","PUT"):route.abort("failed")
   else:route.continue_()
  a.route(re.compile(re.escape(r.API+path)+r"(?:\?.*)?$"),block_http_write)
  save(a);expect(dialog(a)).to_have_count(0)
  a.wait_for_function(r.working_copy_probe("""async ({ident,key})=>{
   const raw=await readWorkingCopy(ident);if(!raw)return false;
   const d=JSON.parse(raw);return !!d.__lektrusDraft&&d.items.find(i=>i.id===key)?.tableCells.at(-1)==="offline pending local text";
  }"""),arg={"ident":ident,"key":key},timeout=15000)
  a.evaluate("""(() => {
    window.__realSetItem=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){if(key.includes('.table-grid-conflicts.v1.'))throw new DOMException('QA quota','QuotaExceededError');return window.__realSetItem.call(this,key,value);};
  })()""")
  dialog(b).locator('button[title="Удалить столбец"]').last.click()
  save(b);expect(dialog(b)).to_have_count(0)
  peer=wait(lambda x:x["tableCols"]==(1 if cas_only else 2),"Peer deletion not persisted")
  a.wait_for_timeout(300)
  assert transport["writes"] and transport["revisions"],transport
  # Deliver the real success revision then the delayed stale CAS. The latter
  # is rejected by the real server, not a synthetic error.
  transport["hold"]=False
  for client,message in transport["revisions"]:client.send(message)
  for socket_route,message in transport["writes"]:socket_route.send(message)
  expect(a.get_by_role("alert").filter(has_text="Синхронизация приостановлена")).to_be_visible(timeout=35000)
  assert server()["tableCells"]==peer["tableCells"]
  a.wait_for_function(r.working_copy_probe("""async ({ident,key})=>{
   const raw=await readWorkingCopy(ident);return JSON.parse(raw).items.find(i=>i.id===key)?.tableCells.at(-1)==="offline pending local text";
  }"""),arg={"ident":ident,"key":key},timeout=15000)
  a.evaluate("()=>{Storage.prototype.setItem=window.__realSetItem}")
  a.get_by_role("alert").filter(has_text="Синхронизация приостановлена").get_by_role("button",name="Повторить",exact=True).click()
  expect(a.get_by_role("alert").filter(has_text="Синхронизация приостановлена")).to_have_count(0,timeout=20000)
  a.wait_for_function("""()=>Object.keys(localStorage).filter(k=>k.includes('.table-grid-conflicts.v1.')).some(k=>JSON.parse(localStorage[k]).local.tableCells.at(-1)==='offline pending local text')""")
  assert server()["tableCells"]==peer["tableCells"]
  print("PASS closed editor CAS blocked on quota, old scoped draft intact, explicit retry archives and rebases",flush=True)
  # New browser document loads exact row/column IDs and archive after reload.
  for p in (a,b):
   p.reload();expect(p.locator("section.board")).to_be_visible(timeout=90000)
   open_modal(p);expect(cells(p)).to_have_count(peer["tableRows"]*peer["tableCols"])
   assert cells(p).evaluate_all("els=>els.map(e=>e.value)")==peer["tableCells"]
   dialog(p).get_by_role("button",name="Отмена",exact=True).click()
  expect(a.get_by_role("alert").filter(has_text="Сохранено конфликтных черновиков")).to_be_visible()
  print("PASS reload both teachers, durable grid; owner recovery persists",flush=True)
  browser.close()
if __name__=="__main__":main()
