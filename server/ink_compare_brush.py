"""Matched legacy brush setup via real keyboard input and exact UI size."""

BRUSH_DIAMETER = 16
CURSOR_SIZE = """()=>{
    const el=document.querySelector('section.board .eraser-cursor');
    return el ? [parseFloat(el.style.width),parseFloat(el.style.height)] : null;
}"""


async def require_legacy_brush(page):
    try:
        await page.wait_for_function("n=>{const s=("+CURSOR_SIZE+")();return s!==null&&s.every(v=>v===n)}",
                                     arg=BRUSH_DIAMETER,timeout=5000)
    except Exception as error:
        raise AssertionError(("legacy brush diameter mismatch",BRUSH_DIAMETER,
                              await page.evaluate(CURSOR_SIZE))) from error


async def set_legacy_brush(page):
    width=page.locator(".lectris-quick-properties").get_by_role(
        "button",name="Тонко: 16 пикселей",exact=True)
    # The board can intercept pointer input on this dock. Native Enter on a
    # focused button invokes its normal React click handler; Space is bound
    # to the board's pan shortcut. Do not force clicks or assign React state.
    await width.press("Enter",timeout=5000)
    # aria-pressed is the nearest preset, not the actual brush size (22px
    # also highlights 16px). Check the cursor dimensions set by eraserSize.
    await require_legacy_brush(page)
    assert await width.get_attribute("aria-pressed")=="true"
