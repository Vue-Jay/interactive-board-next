"""UI check after server/test_vnext_retirement.py on the same disposable DB.

Run once with LEKTRUS_QA_EXPECT_PAUSED=false and once with true while the
stand's server has the corresponding PAUSE_NEW_BOARDS setting. The existing
fixture contains exactly the synthetic "Updated Legacy" and "Existing import"
boards. Never run this script against a real deployment.
"""
import os
import re
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect

BASE=os.environ["LEKTRUS_QA_BASE"]
API=os.environ["LEKTRUS_QA_API"]
assert os.environ.get("LEKTRUS_DISPOSABLE_QA_DB")=="1"
assert all(urlparse(url).hostname in ("127.0.0.1","localhost","::1") for url in (BASE,API,os.environ["DATABASE_URL"]))
PAUSED=os.environ["LEKTRUS_QA_EXPECT_PAUSED"]
assert PAUSED in ("true","false")
with sync_playwright() as pw:
    kwargs={"headless":True}
    if os.getenv("CHROMIUM_EXECUTABLE"):
        kwargs.update(executable_path=os.environ["CHROMIUM_EXECUTABLE"],args=["--no-sandbox","--disable-dev-shm-usage"])
    browser=pw.chromium.launch(**kwargs)
    try:
        page=browser.new_page(viewport={"width":1440,"height":900},service_workers="block")
        page.goto(BASE+"/app")
        page.get_by_label("Email",exact=True).fill("outsider@example.test")
        page.get_by_label("Пароль",exact=True).fill("integration-test-password")
        page.get_by_role("button",name="Войти",exact=True).click()
        expect(page.get_by_role("button",name="Я учусь",exact=True)).to_be_visible(timeout=60000)
        page.goto(BASE+"/app?section=admin")
        page.get_by_role("button",name="Миграция",exact=True).click(timeout=30000)
        panel=page.get_by_role("region",name="Миграция досок")
        legacy=panel.locator("article").filter(has_text="Updated Legacy")
        imported=panel.locator("article").filter(has_text="Existing import")
        expect(legacy).to_be_visible(timeout=30000)
        expect(imported).to_be_visible(timeout=30000)
        forward=legacy.get_by_role("button",name="Проверить совместимость",exact=True)
        backward=imported.get_by_role("button",name="Проверить обратную миграцию",exact=True)
        for row in (legacy,imported):
            expect(row.get_by_role("button",name="Открыть",exact=True)).to_be_enabled()
            expect(row.get_by_role("button",name="Выгрузить журнал синхронизации",exact=True)).to_be_enabled()
        expect(backward).to_be_enabled()
        if PAUSED=="true":
            expect(panel.get_by_text("Переход на vNext приостановлен",exact=False)).to_be_visible()
            expect(forward).to_have_count(0)
            expect(panel.get_by_role("button",name=re.compile("Проверить все Legacy"))).to_have_count(0)
            # Actual callback must still reach the API. This fixture has already
            # reversed its imported board; its second reverse is safely rejected.
            with page.expect_response(lambda r:r.url.startswith(API) and r.url.endswith("migration-rollback-preflight")) as response:
                backward.click()
            assert response.value.status==200
        else:
            expect(forward).to_be_enabled()
            expect(panel.get_by_role("button",name=re.compile("Проверить все Legacy"))).to_be_enabled()
            forward.click()
            expect(legacy.get_by_role("button",name="Переключить на vNext",exact=True)).to_be_visible(timeout=30000)
        print("PASS actual migration UI paused="+PAUSED+": forward controls match server, open/journal/reverse preserved",flush=True)
    finally:browser.close()
