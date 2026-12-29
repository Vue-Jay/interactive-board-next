"""Acceptance: author from the released catalogue, observe as a student, then reload.

Run against a *fresh, disposable local* selfhost server + Postgres. Does not
touch existing boards; credentials are created by the participant roles fixture.
LEKTRUS_QA_BASE, LEKTRUS_QA_API, DATABASE_URL, LEKTRUS_DISPOSABLE_QA_DB=1.
Optional: CHROMIUM_EXECUTABLE for a preinstalled Chromium.
"""
import asyncio
import json
import os
from pathlib import Path
import re
import runpy
import time
from urllib.parse import urlparse

import httpx
from playwright.sync_api import expect, sync_playwright


def main():
    if os.getenv("LEKTRUS_DISPOSABLE_QA_DB") != "1":
        raise RuntimeError("Only a disposable local stack may be used")
    for key in ("LEKTRUS_QA_BASE", "LEKTRUS_QA_API", "DATABASE_URL"):
        if urlparse(os.environ[key]).hostname not in ("127.0.0.1", "::1", "localhost"):
            raise RuntimeError(f"{key} must point to a local disposable stack")
    fixture = runpy.run_path(str(Path(__file__).with_name("participant-roles-browser.py")))
    asyncio.run(fixture["seed"]())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=os.getenv("CHROMIUM_EXECUTABLE"))
        try:
            run(browser, fixture)
        finally:
            browser.close()


def run(browser, f, *, only=None):
    ui = f["BASE"]
    trigger = 'button[aria-label="Предметные инструменты"]:visible'
    panel = '#lektrus-subject-tools-panel'
    combo = panel + ' select'
    tools = panel + ' .lektrus-subject-tools-list button'
    save_labels = re.compile(r'^(Сохранить( на доску)?|Готово|Вывести на доску|Добавить на доску|На доску)$')
    excluded = {"Анатомия человека", "Биологический микроскоп", "Программирование"}
    released = {
        "Математика":{"Математическая формула","Дроби","Построение фигур","Координатная плоскость"},
        "Физика":{"Механика","Графики движения","Оптика","Электрические цепи"},
        "Химия":{"Уравнения реакций","Химические задания","Периодическая система","Органический редактор","Моделирование опытов"},
        "География":{"Географические карты","Контурная карта","Сопоставление","Карточки вопросов"},
        "История":{"Исторические карты"},
        "Иностранный язык":{"Карточки слов","Составление предложений"},
    }
    contexts = [browser.new_context(viewport=dict(width=1440, height=920), service_workers="block") for _ in range(2)]
    # No production tile services, telemetry or external attachments during local QA.
    local_origins = {urlparse(ui).netloc, urlparse(f["API"]).netloc}
    for c in contexts:
        c.route("**/*", lambda route: route.continue_() if
            urlparse(route.request.url).netloc in local_origins or
            urlparse(route.request.url).scheme in {"data","blob"} else route.abort())
    teacher, pupil = [c.new_page() for c in contexts]
    try:
        for page, name in ((teacher, "owner"), (pupil, "learner")):
            f["login"](page, name)
        results = []
        failed = []
        with httpx.Client(base_url=f["API"], headers=f["headers"]("owner")) as client:
            def fresh():
                ident = f["setup_board"]()
                for page in [teacher, pupil]:
                    page.goto(f"{ui}/board/{ident}")
                    expect(page.locator("section.board")).to_be_visible(timeout=90000)
                expect(teacher.locator(trigger)).to_be_visible()
                expect(pupil.locator(trigger)).to_have_count(0)
                return ident
            def items():
                response = client.get(f"/api/v1/boards/{ident}/document")
                response.raise_for_status()
                return response.json()["document"]["items"]
            def picker(subject=None):
                if not teacher.locator(panel).is_visible():
                    teacher.locator(trigger).click()
                if subject is not None:
                    if teacher.locator(combo).input_value()!=subject:
                        teacher.locator(combo).select_option(value=subject)
                    expect(teacher.locator(panel).get_by_role("group", name=subject+" инструменты", exact=True)).to_be_visible()
            ident = fresh()
            picker()
            subjects = teacher.locator(combo+" option").evaluate_all("os=>os.map(o=>o.value).filter(Boolean)")
            assert len(subjects)==11, subjects
            for index, subject in enumerate(s for s in subjects if not only or s in only):
                if index:
                    ident = fresh()
                picker(subject)
                labels = teacher.locator(tools).evaluate_all("bs=>bs.map(b=>b.getAttribute('aria-label'))")
                print("CATALOGUE",subject,labels,flush=True)
                expected = released.get(subject,set()) | {"Задания на доске"}
                assert set(labels)==expected and not excluded.intersection(labels), (subject, labels)
                if only and only[subject]:
                    assert set(only[subject])<=set(labels), (subject,only[subject],labels)
                known = {}
                content = {}
                answered = {}
                for label in labels:
                    if only and only[subject] and label not in only[subject]:
                        continue
                    try:
                        before = {item["id"] for item in items()}
                        picker(subject)
                        teacher.locator(panel).get_by_role("button", name=label, exact=True).click()
                        if label != "Моделирование опытов":
                            # An inserted task must contain a prompt, or closing legitimately discards it.
                            if label in ("Задания на доске", "Химические задания"):
                                if subject in ("Математика","Физика") and label=="Задания на доске":
                                    task_type = "Текстовая задача" if subject=="Математика" else "Расчётная задача"
                                    teacher.get_by_role("button", name=task_type, exact=True).click()
                                teacher.get_by_placeholder("Краткое название задания").fill(f"QA: {subject}")
                                prompt=teacher.locator(".lektrus-subject-task-prompt textarea:visible")
                                if prompt.count(): prompt.fill(f"QA: {subject}")
                            if label in ("Сопоставление","Карточки вопросов"):
                                teacher.get_by_role("button",name=re.compile("Сгенерировать задание")).click()
                            if label == "Контурная карта":
                                teacher.locator("#lektrus-contour-task").fill("Отметьте Волгу.")
                            if label == "Уравнения реакций":
                                teacher.get_by_role("textbox",name="Реагенты",exact=True).fill("CO2 + H2O")
                                teacher.get_by_role("textbox",name="Продукты",exact=True).fill("H2CO3")
                            save = teacher.get_by_role("button",name=save_labels).filter(visible=True)
                            save.last.click(timeout=5500)
                        deadline = time.monotonic() + 10
                        while time.monotonic()<deadline:
                            added = [i for i in items() if i["id"] not in before]
                            if len(added)==1:break
                            teacher.wait_for_timeout(100)
                        assert len(added)==1,(label,"no unique persisted object",len(added))
                        obj = added[0]
                        if label in ("Задания на доске","Химические задания"):
                            assert any(e.get("title")==f"QA: {subject}" for e in obj["subjectBoardEntries"]), obj["id"]
                        key = obj["id"]
                        if label=="Уравнения реакций":
                            expression=obj["graphExpression"]
                            assert all(s in expression for s in ("CO2","H2O","H2CO3")), expression
                            content[key]=("graphExpression",expression)
                        if label in ("Сопоставление","Карточки вопросов"):
                            assert len(set(obj["schoolDiagram"]["countryCodes"]))>=2
                            content[key]=("schoolDiagram",obj["schoolDiagram"])
                        if label=="Контурная карта":
                            assert obj["schoolDiagram"]["contourTask"]=="Отметьте Волгу."
                            content[key]=("schoolDiagram",obj["schoolDiagram"])
                        selector=f'.board-object[data-object="{key}"]'
                        for page in [teacher,pupil]:
                            expect(page.locator(selector)).to_have_count(1,timeout=12000)
                        if label=="Карточки вопросов":
                            countries=obj["schoolDiagram"]["countryCodes"]
                            pupil.locator(selector).get_by_role("button",name="Показать ответ",exact=True).click()
                            expect(teacher.locator(selector).get_by_role("button",name="Скрыть ответ",exact=True)).to_be_visible(timeout=15000)
                            deadline=time.monotonic()+12
                            while time.monotonic()<deadline:
                                current=next(i for i in items() if i["id"]==key)["schoolDiagram"]
                                if current.get("practice",{}).get("revealed"):break
                                pupil.wait_for_timeout(100)
                            assert current.get("practice",{}).get("revealed") and current["countryCodes"]==countries
                            content[key]=("schoolDiagram",current)
                        if subject in ("Математика","Физика") and label=="Задания на доске":
                            answer=selector+' textarea[aria-label="Ответ"]'
                            value="42" if subject=="Математика" else "12 м"
                            pupil.locator(answer).fill(value)
                            expect(teacher.locator(answer)).to_have_value(value,timeout=15000)
                            deadline=time.monotonic()+12
                            while time.monotonic()<deadline:
                                current=next(i for i in items() if i["id"]==key)
                                entry=current["subjectBoardEntries"][0]
                                if entry.get("workedSolution",{}).get("answer")==value:break
                                pupil.wait_for_timeout(100)
                            assert entry.get("workedSolution",{}).get("answer")==value and entry["prompt"]==f"QA: {subject}"
                            answered[answer]=value
                        known[key]=(label,obj.get("kind"),obj.get("graphFigureId"))
                        # Clear selected worksheet before choosing a standalone chemical task/equation.
                        teacher.keyboard.press("Escape")
                        print("PAIR",subject,label,obj.get("kind"),obj.get("graphFigureId"),flush=True)
                    except Exception as e:
                        if "Target crashed" in str(e) or teacher.is_closed():
                            raise
                        controls=teacher.locator('[role="dialog"]:visible button:visible').all_text_contents()
                        failed.append((subject,label,str(e).splitlines()[0],controls[-8:]))
                        print("FAILED",failed[-1],flush=True)
                        teacher.reload();expect(teacher.locator("section.board")).to_be_visible(timeout=85000)
                for page in (teacher,pupil):
                    page.reload()
                    expect(page.locator("section.board")).to_be_visible(timeout=85000)
                    for key in known:
                        expect(page.locator(f'.board-object[data-object="{key}"]')).to_have_count(1,timeout=12000)
                    for answer,value in answered.items():
                        expect(page.locator(answer)).to_have_value(value,timeout=12000)
                latest={i["id"]:i for i in items()}
                for key,(field,value) in content.items():
                    assert latest[key][field]==value, (subject,key,"subject data changed after reload")
                saved={key:(i.get("kind"),i.get("graphFigureId")) for key,i in latest.items()}
                for key,(label,kind,variant) in known.items():
                    assert saved.get(key)==(kind,variant), (subject,label,"changed after reload")
                results.extend((subject,*v) for v in known.values())
                print("RELOAD",subject,len(known),"objects, teacher+student",flush=True)
                # Retire only the disposable board that this run itself created; stay under the free test-account quota.
                # Finish both page lifetimes before archiving the test fixture,
                # so its WebSocket close is not an unexpected user disconnect.
                for page in (teacher,pupil):
                    page.goto("about:blank")
                client.delete(f"/api/v1/boards/{ident}").raise_for_status()
        print(json.dumps({"passed":results,"failed":failed},ensure_ascii=False),flush=True)
        assert not failed, failed
    finally:
        for c in contexts:
            c.close()

if __name__=="__main__":
    main()
