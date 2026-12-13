"""Experimental frozen PDF structural preflight; not an admission grant.

No network/DB access in the parser. The parent supplies integrity-checked bytes.
Limits are process resource limits, not an OS security sandbox or render proof.
"""
import json
import math
import re
import subprocess
import sys
import threading
from pathlib import Path

MAX_PAGES = 256
MAX_FILES = 8
MAX_PREVIEWS = 32
MAX_BYTES = 16 * 1024 * 1024
MAX_TOTAL_BYTES = 32 * 1024 * 1024
MAX_PAGE_PIXELS = 1_500_000
MAX_PIXELS = 16_000_000
MAX_SIDE = 14400
MAX_WORLD = 10_000_000
MAX_WORKER_BYTES = 512 * 1024 * 1024
_WORKER = threading.BoundedSemaphore(1)


def finite(value, limit=MAX_WORLD):
    return type(value) in (int, float) and abs(value) <= limit and math.isfinite(value)


def plan_pdf_source(document):
    """All original references, including hidden slots; no normalization."""
    if not isinstance(document, dict) or not isinstance(document.get("items"), list):
        raise ValueError("pilot_pdf_source")
    result = {}
    for item in document["items"]:
        if not isinstance(item, dict):
            raise ValueError("pilot_pdf_source")
        if item.get("kind") != "pdf":
            continue
        key = item.get("assetId")
        if (not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,160}", key)
                or item.get("mime") != "application/pdf" or not isinstance(item.get("name"), str)
                or not isinstance(item.get("text"), str) or item.get("points") is not None
                or item.get("imageCrop") is not None or item.get("imageSourceAspect") is not None
                or type(item.get("hidden", False)) is not bool):
            raise ValueError("pilot_pdf_source")
        x,y,w,h = (item.get(k) for k in ("x","y","width","height"))
        angle = item.get("rotation", 0)
        if not all(finite(v) for v in (x,y,w,h,angle)) or min(w,h) <= 0 or abs(angle) > 36000:
            raise ValueError("pilot_pdf_geometry")
        c,s = math.cos(math.radians(angle)),math.sin(math.radians(angle))
        cx,cy = x+w/2,y+h/2
        for dx in (-w/2,w/2):
            for dy in (-h/2,h/2):
                if max(abs(cx+dx*c-dy*s),abs(cy+dx*s+dy*c)) > MAX_WORLD:
                    raise ValueError("pilot_pdf_geometry")
        page = item.get("pdfPage")
        if page is None:
            page = 1
        if type(page) is not int or not 1 <= page <= MAX_PAGES:
            raise ValueError("pilot_pdf_page")
        result.setdefault(key,set()).add(page)
        if len(result) > MAX_FILES or sum(map(len,result.values())) > MAX_PREVIEWS:
            raise ValueError("pilot_pdf_capacity")
    return {key: frozenset(pages) for key,pages in result.items()}


def require_pdf_inventory(plan, inventory):
    """Before any file is opened, match every PDF ID and byte budget."""
    if not isinstance(plan, dict) or len(plan) > MAX_FILES:
        raise ValueError("pilot_pdf_capacity")
    count = 0
    for key,pages in plan.items():
        if (not isinstance(key,str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,160}",key)
                or not isinstance(pages,frozenset) or not pages
                or any(type(p) is not int or not 1 <= p <= MAX_PAGES for p in pages)):
            raise ValueError("pilot_pdf_source")
        count += len(pages)
    if count > MAX_PREVIEWS:
        raise ValueError("pilot_pdf_capacity")
    actual,total = set(),0
    for entry in inventory:
        if entry["mime"] != "application/pdf":
            if entry["id"] in plan:
                raise ValueError("pilot_pdf_inventory")
            continue
        key,size = entry["id"],entry["size"]
        if key in actual or key not in plan:
            raise ValueError("pilot_pdf_inventory")
        if type(size) is not int or not 1 <= size <= MAX_BYTES:
            raise ValueError("pilot_pdf_capacity")
        actual.add(key);total += size
    if actual != set(plan):
        raise ValueError("pilot_pdf_inventory")
    if total > MAX_TOTAL_BYTES:
        raise ValueError("pilot_pdf_capacity")


def preview_pixels(width, height):
    if not all(finite(v, MAX_SIDE) and v >= 1 for v in (width,height)):
        raise ValueError("pilot_pdf_viewport")
    scale = min(3, math.sqrt(MAX_PAGE_PIXELS/(width*height)), 2400/max(width,height))
    w,h = math.floor(width*scale),math.floor(height*scale)
    if min(w,h)<1 or w*h>MAX_PAGE_PIXELS:
        raise ValueError("pilot_pdf_pixel_capacity")
    return w*h


def require_pdf_evidence(plan,evidence):
    """Validate an audited page projection before reusing it for reverse cutover."""
    if not isinstance(evidence,dict) or set(evidence)!=set(plan) or not plan:
        raise ValueError("pilot_pdf_evidence")
    total=0
    for key,pages in plan.items():
        entry=evidence[key]
        if (not isinstance(entry,dict) or set(entry)!={"pageCount","pages","pixels"}
                or type(entry["pageCount"]) is not int or not max(pages)<=entry["pageCount"]<=MAX_PAGES
                or not isinstance(entry["pages"],dict) or any(type(p) is not int for p in entry["pages"])
                or set(entry["pages"])!=set(pages)):
            raise ValueError("pilot_pdf_evidence")
        cost=0
        for size in entry["pages"].values():
            if not isinstance(size,list) or len(size)!=2:
                raise ValueError("pilot_pdf_evidence")
            cost+=preview_pixels(*size)
        if type(entry["pixels"]) is not int or entry["pixels"]!=cost:
            raise ValueError("pilot_pdf_evidence")
        total+=cost
    if total>MAX_PIXELS:
        raise ValueError("pilot_pdf_pixel_capacity")


def _inspect_pdf(data):
    """Worker-only structural checks. Does not execute actions or render streams."""
    import io
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(data), strict=True)
    if reader.is_encrypted:
        raise ValueError("pilot_pdf_encrypted")
    root = reader.trailer["/Root"]
    if any(key in root for key in ("/AcroForm","/OpenAction","/AA","/AF","/Collection")):
        raise ValueError("pilot_pdf_interactive")
    names = root.get("/Names")
    if names is not None and any(key in names.get_object() for key in ("/JavaScript","/EmbeddedFiles")):
        raise ValueError("pilot_pdf_interactive")
    declared = root["/Pages"]["/Count"]
    if not isinstance(declared,int) or isinstance(declared,bool) or not 1 <= declared <= MAX_PAGES:
        raise ValueError("pilot_pdf_page_count")
    if len(reader.pages) != declared:
        raise ValueError("pilot_pdf_page_count")
    dimensions = []
    for page in reader.pages:
        if any(key in page for key in ("/AA","/AF","/PresSteps")) or ("/Annots" in page and len(page["/Annots"])):
            raise ValueError("pilot_pdf_interactive")
        if float(page.get("/UserUnit",1)) != 1:
            raise ValueError("pilot_pdf_user_unit")
        rotation = page.get("/Rotate",0)
        if not isinstance(rotation,int) or isinstance(rotation,bool) or rotation%90 or abs(rotation)>36000:
            raise ValueError("pilot_pdf_viewport")
        media = tuple(float(v) for v in page.mediabox)
        crop = tuple(float(v) for v in page.cropbox)
        if not all(finite(v) for v in media+crop):
            raise ValueError("pilot_pdf_viewport")
        if not (media[0]<=crop[0]<crop[2]<=media[2] and media[1]<=crop[1]<crop[3]<=media[3]):
            raise ValueError("pilot_pdf_viewport")
        width,height = crop[2]-crop[0],crop[3]-crop[1]
        if rotation%180:
            width,height = height,width
        preview_pixels(width,height)
        dimensions.append([width,height])
    return dimensions


def _worker_main():
    import resource
    resource.setrlimit(resource.RLIMIT_AS,(MAX_WORKER_BYTES,MAX_WORKER_BYTES))
    resource.setrlimit(resource.RLIMIT_CPU,(3,4))
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    data = sys.stdin.buffer.read(MAX_BYTES+1)
    if not 8 <= len(data) <= MAX_BYTES or not data.startswith(b"%PDF-"):
        raise ValueError("pilot_pdf_bytes")
    return _inspect_pdf(data)


def inspect_pdf_bytes(data, pages, *, include_all_page_costs=False):
    if not 8 <= len(data) <= MAX_BYTES or not data.startswith(b"%PDF-"):
        raise ValueError("pilot_pdf_bytes")
    if not pages or len(pages)>MAX_PREVIEWS or any(type(p) is not int or not 1<=p<=MAX_PAGES for p in pages):
        raise ValueError("pilot_pdf_page")
    if not _WORKER.acquire(blocking=False):
        raise ValueError("pilot_pdf_worker_busy")
    try:
        # Do not inherit application credentials or Python import paths.
        try:
            result = subprocess.run([sys.executable,"-I",str(Path(__file__).resolve())],
                input=bytes(data),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                env={"LANG":"C.UTF-8"},timeout=6,check=False)
        except (OSError,subprocess.TimeoutExpired) as exc:
            raise ValueError("pilot_pdf_worker_failed") from exc
        if result.returncode or len(result.stdout)>65536:
            raise ValueError("pilot_pdf_worker_failed")
        try:
            response = json.loads(result.stdout)
            if not isinstance(response,dict) or set(response)!={"pages"}:
                raise ValueError("invalid_worker_response")
            dimensions = response["pages"]
            if not isinstance(dimensions,list) or not 1<=len(dimensions)<=MAX_PAGES:
                raise ValueError("invalid_worker_response")
            for size in dimensions:
                if not isinstance(size,list) or len(size)!=2:
                    raise ValueError("invalid_worker_response")
                preview_pixels(*size)
        except (ValueError,TypeError) as exc:
            raise ValueError("pilot_pdf_structure") from exc
        if max(pages)>len(dimensions):
            raise ValueError("pilot_pdf_page_count")
        pixels = sum(preview_pixels(*dimensions[p-1]) for p in pages)
        if pixels>MAX_PIXELS:
            raise ValueError("pilot_pdf_pixel_capacity")
        evidence = {"pageCount":len(dimensions),"pages":{p:dimensions[p-1] for p in sorted(pages)},"pixels":pixels}
        if include_all_page_costs:
            evidence["allPageCosts"] = [preview_pixels(*size) for size in dimensions]
        return evidence
    finally:
        _WORKER.release()


if __name__ == "__main__":
    try:
        print(json.dumps({"pages":_worker_main()},allow_nan=False,separators=(",",":")))
    except Exception:
        # Never echo PDF data or parser diagnostics into application logs.
        sys.exit(1)
