import asyncio
import os
import pytest
from playwright.async_api import async_playwright
from ink_compare_brush import set_legacy_brush,require_legacy_brush,CURSOR_SIZE

HTML='''<div class="lectris-quick-properties" style="position:absolute;left:10px;top:10px;z-index:1">
<button aria-label="Тонко: 16 пикселей" aria-pressed="true" onclick="document.querySelector('.eraser-cursor').style.width='16px';document.querySelector('.eraser-cursor').style.height='16px'">16</button></div>
<section class="board" style="position:absolute;inset:0;z-index:2"><div class="eraser-cursor" style="width:22px;height:22px;visibility:hidden"></div></section>
<script>window.addEventListener('keydown',e=>{if(e.code==='Space')e.preventDefault()})</script>'''

@pytest.mark.parametrize('case',['keyboard','nearest_only','wrong_height','missing'])
def test_exact_brush(case):
    async def run():
        async with async_playwright() as pw:
            browser=await pw.chromium.launch(executable_path=os.environ.get('LEKTRUS_TEST_CHROMIUM_EXECUTABLE'),args=['--no-sandbox'])
            try:
                page=await browser.new_page()
                await page.set_content(HTML)
                if case=='keyboard':
                    assert await page.evaluate("document.elementFromPoint(15,15).className")=='board'
                    assert await page.evaluate(CURSOR_SIZE)==[22,22]
                    await set_legacy_brush(page)
                    assert await page.evaluate(CURSOR_SIZE)==[16,16]
                else:
                    if case=='wrong_height': await page.evaluate("document.querySelector('.eraser-cursor').style.width='16px'")
                    if case=='missing': await page.evaluate("document.querySelector('.eraser-cursor').remove()")
                    with pytest.raises(AssertionError,match='legacy brush diameter mismatch'):
                        await require_legacy_brush(page)
            finally: await browser.close()
    asyncio.run(run())
