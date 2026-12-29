"""Real Legacy contour pencil acceptance with synthetic GeoJSON (no live atlas provider).

Run against a fresh disposable PostgreSQL/API, not a customer's database. The
atlas loader receives a minimal, deliberately fictional geometry fixture; all
board edits, role authorization, WebSocket synchronization and reloads are real.
This tests neither historical/geographical accuracy nor provider availability.
"""
import asyncio
import json
import os
import re
import runpy
import sys
from pathlib import Path
from urllib.parse import urlparse

import httpx
from playwright.sync_api import expect, sync_playwright

roles = runpy.run_path(str(Path(__file__).with_name("participant-roles-browser.py")))
BASE, API = roles["BASE"], roles["API"]
assert os.environ.get("LEKTRUS_DISPOSABLE_QA_DB") == "1", "Only a disposable database is permitted"
for endpoint in (BASE, API, os.environ["DATABASE_URL"]):
    assert urlparse(endpoint).hostname in ("localhost", "127.0.0.1", "::1"), endpoint

# This deliberately artificial rectangle is local test data, not a geographic
# reconstruction. Only the required pinned atlas GeoJSON request is fulfilled.
# Unexpected external accesses fail instead of contacting any remote service.
ATLAS_GEOJSON = re.compile(r"https://(?:raw\.githubusercontent\.com|cdn\.jsdelivr\.net)/.*(?:natural-earth-vector|historical-basemaps).*/[^/]+\.geojson$")
RING = [[-85,-45],[85,-45],[85,65],[-85,65],[-85,-45]]

def fixture_for(filename):
    if any(fragment in filename for fragment in ("coastline", "centerlines", "provinces_lines")):
        geometry={"type":"LineString","coordinates":RING}
    elif any(fragment in filename for fragment in ("populated_places", "_points")):
        geometry={"type":"Point","coordinates":[0,0]}
    else:
        geometry={"type":"Polygon","coordinates":[RING]}
    return {"type":"FeatureCollection","features":[{"type":"Feature","geometry":geometry,"properties":{
        "NAME":"Synthetic QA geometry", "ADMIN":"Synthetic QA geometry", "ADM0_A3":"QA1", "ISO_A3":"QA1", "FEATURECLA":"QA fixture"
    }}]}

def set_local_fixture(context, observed):
    def respond(route):
        url=route.request.url
        if ATLAS_GEOJSON.fullmatch(url):
            filename=url.rsplit("/",1)[-1]
            observed.append(filename)
            route.fulfill(status=200,headers={"Access-Control-Allow-Origin":"*","Content-Type":"application/geo+json"},json=fixture_for(filename))
        elif urlparse(url).hostname in ("localhost","127.0.0.1","::1"):
            route.continue_()
        else:
            route.abort()
    context.route(re.compile(r"^https?://(?!localhost(?::|/)|127\.0\.0\.1(?::|/)|\[::1\](?::|/))"),respond)


def main():
    owner=asyncio.run(roles["seed"]())
    ident=roles["setup_board"]()
    url=f"/api/v1/boards/{ident}/document"
    contour={"kind":"graph","graphPurpose":"geometry","graphAxisMode":"none","x":120,"y":100,"width":820,"height":500,
        "createdBy":owner,"id":"qa-contour-pencil","graphFigureId":"contour-atlas","text":"Контурная карта",
        "schoolDiagram":{"kind":"atlas","scope":"geography","title":"Контурная карта","mode":"contour","year":1914,
            "showLabels":True,"showGrid":False,"showEvents":False,"markers":[],"regionId":"world","borderView":"russian",
            "contourTask":"Обозначьте точку","contourMarks":[],"contourStrokes":[],"paintedCountries":{}}}
    editor_selector=".lektrus-contour-editor-fullscreen"
    with httpx.Client(base_url=API,headers=roles["headers"]("owner")) as client:
        def read():
            response=client.get(url);response.raise_for_status();return response.json()
        row=read();client.put(url,json={"expected_version":row["version"],"document":{**row["document"],"items":[contour]}}).raise_for_status()
        def strokes():
            return read()["document"]["items"][0]["schoolDiagram"]["contourStrokes"]
        with sync_playwright() as pw:
            kwargs={"headless":True}
            if os.environ.get("CHROMIUM_EXECUTABLE"):
                kwargs["executable_path"]=os.environ["CHROMIUM_EXECUTABLE"]
                kwargs["args"]=["--no-sandbox","--disable-dev-shm-usage"]
            browsers=[]
            try:
                browsers=[pw.chromium.launch(**kwargs)]
                print("Chromium launched",flush=True)
                observed=[[],[]]
                contexts=[browsers[0].new_context(viewport={"width":1440,"height":900},service_workers="block") for _ in range(2)]
                print("Independent browser profiles created",flush=True)
                for context, requests in zip(contexts,observed):set_local_fixture(context,requests)
                pages=[context.new_page() for context in contexts]
                teacher,pupil=pages
                print("Pages created",flush=True)
                for page,name in zip(pages,("owner","learner")):
                    print("Logging in",name,flush=True)
                    roles["login"](page,name)
                    roles["assert_board"](page,ident,name=="owner",name=="owner")
                def open_editor(page):
                    page.locator('[data-interface-control="select"]:visible').first.click()
                    page.keyboard.press("Control+a")
                    page.get_by_role("button",name="Настроить учебный объект",exact=True).click()
                    editor=page.locator(editor_selector)
                    expect(editor).to_be_visible(timeout=30000)
                    expect(editor.locator(".lektrus-atlas-overlay")).to_have_count(0,timeout=30000)
                    expect(editor.get_by_text("Карта недоступна",exact=True)).to_have_count(0)
                    return editor
                editors=[open_editor(page) for page in pages]
                assert all(any("_land.geojson" in f for f in names) and any("_coastline.geojson" in f for f in names) and any("countries" in f for f in names) for names in observed),observed
                print("Both atlas editors loaded valid synthetic base/coastline/country fixture:",observed,flush=True)
                ink_selector=".lektrus-atlas-contour-work > g[mask] > path"
                def drawn_paths(editor):
                    return editor.locator(ink_selector).evaluate_all("els=>els.map(e=>({'d':e.getAttribute('d'),'stroke':e.getAttribute('stroke')})).sort((a,b)=>a.d.localeCompare(b.d))")
                for idx,(page,editor) in enumerate(zip(pages,editors),1):
                    editor.get_by_role("button",name="Карандаш",exact=True).click()
                    svg=editor.locator("svg[data-contour-brush=pen]")
                    expect(svg).to_be_visible()
                    box=svg.bounding_box();x=box["x"]+box["width"]*.45;y=box["y"]+box["height"]*(.44 if idx==1 else .58)
                    hit=page.evaluate("([x,y])=>Boolean(document.elementFromPoint(x,y)?.closest('svg[data-contour-brush=pen]'))",[x,y])
                    assert hit,"Pencil point is outside the actual map hit target"
                    page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+55,y+12,steps=12);page.mouse.up()
                    for _ in range(200):
                        persisted=strokes()
                        if len(persisted)==idx:break
                        page.wait_for_timeout(100)
                    else:raise AssertionError(f"Real pencil gesture {idx} was not saved: {persisted!r}")
                    assert all(len(line["points"])>=2 for line in persisted),persisted
                    for peer in editors:expect(peer.locator(ink_selector)).to_have_count(idx,timeout=30000)
                    assert drawn_paths(editors[0])==drawn_paths(editors[1]),"Peer rendered path geometry differs"
                    print(f"{'teacher' if idx==1 else 'registered student'}: real pencil stroke persisted; both rendered {idx} matching path(s)",flush=True)
                persisted=strokes();before=drawn_paths(editors[0]);assert len({s['id'] for s in persisted})==2
                # Fresh independent page load. Check both rendered paths and
                # exact persisted stroke IDs/points after reopening the editor.
                for page in pages:
                    page.reload();expect(page.locator("section.board")).to_be_visible(timeout=90000)
                editors=[open_editor(page) for page in pages]
                for editor in editors:
                    expect(editor.locator(ink_selector)).to_have_count(2,timeout=30000)
                    assert drawn_paths(editor)==before
                assert strokes()==persisted
                print("PASS: two pencil strokes persisted and both independently reloaded identical line geometry; IDs/points unchanged",flush=True)
            finally:
                for browser in browsers:browser.close()

if __name__=="__main__":main()
