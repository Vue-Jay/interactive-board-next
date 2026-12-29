"""One real Legacy study regression using a maximum of two browser contexts.
Owner+pupil: checklist CAS, stale quiz preview/answer, card source replacement.
Owner+co_teacher: open modal author conflict, post-close CAS quota/retry/reload.
All traffic and PostgreSQL are explicit disposable local-only.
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
  try:owner=await c.fetchval("SELECT id FROM account_users WHERE email=$1","owner@roles.example")
  finally:await c.close()
  return str(owner) if owner else await r.seed()
 owner=asyncio.run(ensure_seed())
 ident=r.setup_board();path="/api/v1/boards/"+ident+"/document"
 with httpx.Client(base_url=r.API,headers=r.headers("owner")) as api,sync_playwright() as pw:
  response=api.get(path);response.raise_for_status();old=response.json()
  ids={k:str(uuid4()) for k in ("checklist","quiz","flashcard")}
  def item(kind,x,y,w,h,**props):return {"id":ids[kind],"kind":kind,"x":x,"y":y,"width":w,"height":h,"fontSize":15,"color":"#5355c9","createdBy":owner,**props}
  initial=[
   item("checklist",170,140,310,240,text="Checklist race",checklistItems=["A","B","C"],checklistDone=[False,False,False]),
   item("quiz",520,140,340,270,text="Old question",quizOptions=["A","B"],quizCorrect=0,quizRevealed=False),
   item("flashcard",170,410,310,210,text="Old card",flashcardBack="Old answer",flashcardFlipped=True,flashcardMastery="known"),
  ]
  api.put(path,json={"expected_version":old["version"],"document":{**old["document"],"items":initial}}).raise_for_status()
  browser=pw.chromium.launch(headless=True,executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-gpu","--disable-extensions"])
  contexts=[];transport={}
  def connect(who):
   ctx=browser.new_context(viewport={"width":1240,"height":800},service_workers="block",accept_downloads=True)
   p=ctx.new_page();p.set_default_timeout(12000)
   p.on("pageerror",lambda e: print("PAGEERROR",who,e,flush=True))
   gate={"hold":False,"writes":[],"revisions":[]}
   transport[who]=gate
   def kind(message):
    try:return json.loads(message).get("type")
    except:return None
   def socket(client):
    server=client.connect_to_server()
    def to_server(message):
     if gate["hold"] and kind(message)=="ink_commit":gate["writes"].append((server,message))
     else:server.send(message)
    def to_client(message):
     if gate["hold"] and kind(message)=="document_changed":gate["revisions"].append((client,message))
     else:client.send(message)
    client.on_message(to_server);server.on_message(to_client)
   p.route_web_socket(re.compile(r"/api/v1/boards/"+ident+r"/events(?:\?.*)?$"),socket)
   def block_http_write(route):
    if gate["hold"] and route.request.method in ("PATCH","PUT"):route.abort("failed")
    else:route.continue_()
   p.route(re.compile(re.escape(r.API+path)+r"(?:\?.*)?$"),block_http_write)
   r.login(p,who);p.goto(r.BASE+"/board/"+ident)
   expect(p.locator("section.board")).to_be_visible(timeout=90000)
   p.locator(".zoom-value:visible").first.click()
   contexts.append(ctx)
   return p,ctx
  a,owner_ctx=connect("owner")
  b,pupil_ctx=connect("learner")
  def hold(who):
   gate=transport[who];gate["writes"].clear();gate["revisions"].clear();gate["hold"]=True
  def release(who):
   gate=transport[who];assert gate["writes"] and gate["revisions"],(who,len(gate["writes"]),len(gate["revisions"]))
   gate["hold"]=False
   for client,message in gate["revisions"]:client.send(message)
   for socket_route,message in gate["writes"]:socket_route.send(message)
   gate["writes"].clear();gate["revisions"].clear()
  def server(kind):
   rec=api.get(path);rec.raise_for_status()
   return next(i for i in rec.json()["document"]["items"] if i["id"]==ids[kind])
  def wait(kind,pred,msg,timeout=18):
   end=time.monotonic()+timeout
   while time.monotonic()<end:
    v=server(kind)
    if pred(v):return v
    a.wait_for_timeout(100)
   raise AssertionError(msg+" "+repr(server(kind)))
  def obj(p,kind):return p.locator(f'.board-object[data-object="{ids[kind]}"]')
  def dialog(p,kind):return p.locator(f".{kind}-editor-modal")
  def open_modal(p,kind):
   p.locator('[data-interface-control="select"]:visible').first.click()
   obj(p,kind).click(position={"x":30,"y":20})
   title={"checklist":"Редактировать чек-лист","quiz":"Редактировать мини-тест","flashcard":"Редактировать карточку"}[kind]
   if kind=="flashcard":
    # Selection toolbar uses the explicit action title.
    button=p.locator('button[title="Редактировать карточку"]:visible').first
    if button.count()==0:button=p.locator('button[title="Редактировать карточку вопрос–ответ"]:visible').first
   else:button=p.locator(f'button[title="{title}"]:visible').first
   button.click();expect(dialog(p,kind)).to_be_visible()
  def save(p,kind):dialog(p,kind).locator(f".{kind}-editor-footer .primary").click()
  def check_copy(p,kind,fields,pending=None):
   p.wait_for_function(r.working_copy_probe("""async ({ident,key,fields,pending})=>{
      const raw=await readWorkingCopy(ident);if(!raw)return false;
      const d=JSON.parse(raw),item=d.items.find(i=>i.id===key);
      if(pending!==null&&!!d.__lektrusDraft!==pending)return false;
      return !!item&&Object.entries(fields).every(([k,v])=>JSON.stringify(item[k])===JSON.stringify(v));
   }"""),arg={"ident":ident,"key":ids[kind],"fields":fields,"pending":pending},timeout=25000)
  # 1. Hold pupil's real B checkbox CAS while a teacher removes preceding A.
  hold("learner")
  obj(b,"checklist").locator(".checklist-box").nth(1).click()
  check_copy(b,"checklist",{"checklistDone":[False,True,False]},True)
  open_modal(a,"checklist")
  dialog(a,"checklist").locator('button[title="Удалить пункт"]').first.click()
  save(a,"checklist");expect(dialog(a,"checklist")).to_have_count(0)
  cut=wait("checklist",lambda x:x["checklistItems"]==["B","C"],"A deletion not persisted")
  assert cut["checklistEntryIds"]==["legacy:check:1","legacy:check:2"],cut
  b.wait_for_timeout(250);release("learner")
  final=wait("checklist",lambda x:x["checklistDone"]==[True,False],"B completion not remapped")
  assert final["checklistEntryIds"]==cut["checklistEntryIds"]
  for p in (a,b):check_copy(p,"checklist",{"checklistDone":[True,False],"checklistEntryIds":cut["checklistEntryIds"]})
  print("PASS pupil old B completion after real concurrent teacher A deletion, exact durable IDs and both working copies",flush=True)
  # 2. Unsaved author preview of extra quiz option may display, but it
  # must not bind the click to a different durable option list.
  open_modal(a,"quiz")
  dialog(a,"quiz").locator(".quiz-add-option").click()
  dialog(a,"quiz").locator(".quiz-editor-option input:not([type=radio])").last.fill("C")
  expect(obj(b,"quiz").locator(".quiz-option")).to_have_count(3,timeout=15000)
  obj(b,"quiz").locator(".quiz-option").last.click()
  b.wait_for_timeout(350)
  actual=server("quiz")
  assert actual["quizOptions"]==["A","B"] and actual.get("quizSelected") is None,actual
  save(a,"quiz");expect(dialog(a,"quiz")).to_have_count(0)
  wait("quiz",lambda x:x["quizOptions"]==["A","B","C"],"Quiz third choice not persisted")
  check_copy(b,"quiz",{"quizOptions":["A","B","C"]})
  # Hold an actual old C answer while the teacher author changes question.
  hold("learner")
  obj(b,"quiz").locator(".quiz-option").last.click()
  check_copy(b,"quiz",{"quizSelected":2},True)
  open_modal(a,"quiz")
  dialog(a,"quiz").locator(".quiz-question-editor textarea").fill("New question")
  dialog(a,"quiz").locator('button[title="Удалить вариант"]').first.click()
  save(a,"quiz");expect(dialog(a,"quiz")).to_have_count(0)
  wait("quiz",lambda x:x["text"]=="New question" and x["quizOptions"]==["B","C"],"Quiz replacement not persisted")
  b.wait_for_timeout(250);release("learner")
  # Wait for the new source on pupil side, then verify no invalid/stale response.
  check_copy(b,"quiz",{"text":"New question","quizOptions":["B","C"],"quizRevealed":False})
  actual=server("quiz");assert actual.get("quizSelected") is None and actual["quizCorrect"] in [0,1],actual
  print("PASS quiz preview-only third option denied; old C answer cannot attach to replaced question",flush=True)
  # 3. Old card progress cannot survive author content replacement.
  open_modal(a,"flashcard")
  dialog(a,"flashcard").locator(".flashcard-editor-compose textarea").first.fill("New card")
  dialog(a,"flashcard").locator(".flashcard-editor-compose textarea").last.fill("New answer")
  expect(obj(b,"flashcard")).to_contain_text("New card",timeout=15000)
  obj(b,"flashcard").locator(".flashcard-flip-button").click()
  b.wait_for_timeout(350)
  actual=server("flashcard");assert actual["text"]=="Old card" and actual["flashcardFlipped"] is True and actual["flashcardMastery"]=="known",actual
  save(a,"flashcard");expect(dialog(a,"flashcard")).to_have_count(0)
  actual=wait("flashcard",lambda x:x["text"]=="New card","Card replacement not saved")
  assert actual.get("flashcardMastery") is None and not actual["flashcardFlipped"],actual
  check_copy(b,"flashcard",{"text":"New card","flashcardBack":"New answer","flashcardFlipped":False})
  print("PASS stale rendered card flip denied; new content resets old mastery and flip",flush=True)
  # 4. Author conflict, second teacher not an ordinary pupil. Close old
  # pupil context before opening colleague so only two remain active.
  pupil_ctx.close();b,colleague_ctx=connect("colleague")
  open_modal(a,"checklist");open_modal(b,"checklist")
  prompts=lambda p:dialog(p,"checklist").locator(".checklist-editor-row input:not([type=checkbox])")
  prompts(a).first.fill("Local B text");prompts(b).last.fill("Peer C text")
  save(b,"checklist");expect(dialog(b,"checklist")).to_have_count(0)
  peer=wait("checklist",lambda x:x["checklistItems"]==["B","Peer C text"],"Peer source not persisted")
  a.wait_for_timeout(500);save(a,"checklist")
  expect(dialog(a,"checklist")).to_be_visible();expect(dialog(a,"checklist").get_by_role("alert")).to_contain_text("черновик сохранён отдельно")
  assert prompts(a).first.input_value()=="Local B text"
  assert server("checklist")["checklistItems"]==peer["checklistItems"]
  with a.expect_download() as downloaded:dialog(a,"checklist").get_by_role("button",name="Скачать черновик задания",exact=True).click()
  payload=json.loads(Path(downloaded.value.path()).read_text())
  assert payload["drafts"][0]["local"]["checklistItems"][0]=="Local B text"
  dialog(a,"checklist").get_by_role("button",name="Закрыть черновик и открыть актуальное задание",exact=True).click()
  expect(prompts(a).last).to_have_value("Peer C text")
  dialog(a,"checklist").get_by_role("button",name="Отмена",exact=True).click()
  print("PASS concurrent teacher definitions: committed peer intact, owner modal persists and actual JSON contains own text",flush=True)
  # 5. Same author conflict after local Save closed. Force only scoped
  # study recovery quota failure BEFORE peer revision arrives.
  open_modal(a,"checklist");open_modal(b,"checklist")
  prompts(a).first.fill("Pending owner B");prompts(b).last.fill("Another peer C")
  hold("owner");save(a,"checklist");expect(dialog(a,"checklist")).to_have_count(0)
  check_copy(a,"checklist",{"checklistItems":["Pending owner B","Peer C text"]},True)
  a.evaluate("""() => {
   window.__qaStudySet=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){if(key.includes('.study-editor-conflicts.v1.'))throw new DOMException('QA quota','QuotaExceededError');return window.__qaStudySet.call(this,key,value);};
  }""")
  save(b,"checklist");expect(dialog(b,"checklist")).to_have_count(0)
  peer=wait("checklist",lambda x:x["checklistItems"]==["B","Another peer C"],"Peer replacement not persisted")
  a.wait_for_timeout(250);release("owner")
  blocked=a.get_by_role("alert").filter(has_text="Не удалось отдельно сохранить черновик задания")
  expect(blocked).to_be_visible(timeout=35000)
  assert server("checklist")["checklistItems"]==peer["checklistItems"]
  check_copy(a,"checklist",{"checklistItems":["Pending owner B","Peer C text"]},True)
  a.evaluate("()=>{Storage.prototype.setItem=window.__qaStudySet}")
  blocked.get_by_role("button",name="Повторить",exact=True).click()
  expect(blocked).to_have_count(0,timeout=25000)
  a.wait_for_function("""()=>Object.keys(localStorage).filter(k=>k.includes('.study-editor-conflicts.v1.')).some(k=>JSON.parse(localStorage[k]).local.checklistItems[0]==='Pending owner B')""")
  for p in (a,b):
   p.reload();expect(p.locator("section.board")).to_be_visible(timeout=90000)
   check_copy(p,"checklist",{"checklistItems":peer["checklistItems"],"checklistEntryIds":peer["checklistEntryIds"],"checklistDone":peer["checklistDone"]})
  expect(a.get_by_role("alert").filter(has_text="Сохранено конфликтных черновиков заданий")).to_be_visible()
  print("PASS post-close CAS quota fence, private exact working copy, explicit retry archives, both reload peer source and owner recovery",flush=True)
  browser.close()
if __name__=="__main__":main()
