"""Real PDF parser subprocess and private attachment integrity regressions."""
import hashlib
import io
from uuid import uuid4
from types import SimpleNamespace

import pytest
from pypdf import PdfWriter
from pypdf.generic import NameObject, NumberObject

from ink_pilot_pdf_preflight import (plan_pdf_source, require_pdf_inventory,
    inspect_pdf_bytes, preview_pixels, MAX_BYTES)
from ink_frozen_assets import verify_asset_files

ITEM=dict(kind="pdf",assetId="sheet",mime="application/pdf",name="sheet.pdf",text="",
    x=10,y=20,width=100,height=200,pdfPage=2)


def pdf(*,count=2,encrypted=False,rotate=False,interactive=False,large=False):
    writer=PdfWriter()
    for i in range(count):
        page=writer.add_blank_page(width=40 if not large else 15000,height=30)
        if rotate and i==1:
            page.rotate(90)
    if encrypted:
        writer.encrypt("private")
    if interactive:
        writer.pages[0][NameObject("/AA")]=NumberObject(1)
    target=io.BytesIO();writer.write(target)
    return target.getvalue()


def test_source_includes_hidden_and_deduplicates():
    assert plan_pdf_source({"items":[ITEM,dict(ITEM,hidden=True),dict(ITEM,pdfPage=3,hidden=True),
        dict(ITEM,pdfPage=None)]})=={"sheet":frozenset({1,2,3})}


@pytest.mark.parametrize("patch",[dict(pdfPage=True),dict(pdfPage=1.5),dict(pdfPage=0),dict(pdfPage=257),
    dict(width=0),dict(rotation=36001),dict(x=10_000_000),dict(assetId="../x"),dict(mime="image/png"),
    dict(imageCrop={}),dict(hidden=1),dict(points=[])])
def test_invalid_hidden_source_refused(patch):
    with pytest.raises(ValueError,match="pilot_pdf_"):
        plan_pdf_source({"items":[dict(dict(ITEM,hidden=True),**patch)]})


def test_source_budget():
    for items in ([dict(ITEM,assetId=str(i)) for i in range(9)],
                  [dict(ITEM,pdfPage=i+1) for i in range(33)]):
        with pytest.raises(ValueError,match="pilot_pdf_capacity"):
            plan_pdf_source({"items":items})


def test_worker_real_count_rotation_and_exact_pages():
    data=pdf(rotate=True)
    evidence=inspect_pdf_bytes(data,{1,2})
    assert evidence=={"pageCount":2,"pages":{1:[40.,30.],2:[30.,40.]},"pixels":21600}
    with pytest.raises(ValueError,match="pilot_pdf_page_count"):
        inspect_pdf_bytes(data,{3})
    assert inspect_pdf_bytes(data,{2})["pages"]=={2:[30.,40.]}


@pytest.mark.parametrize("kwargs",[dict(encrypted=True),dict(interactive=True),dict(large=True),dict(count=257)])
def test_worker_refuses_unsupported_documents(kwargs):
    with pytest.raises(ValueError,match="pilot_pdf_worker_failed"):
        inspect_pdf_bytes(pdf(**kwargs),{1})


def test_worker_malformed_and_non_pdf():
    for data in (b"not a PDF", b"%PDF-1.7\ntruncated"):
        with pytest.raises(ValueError,match="pilot_pdf_"):
            inspect_pdf_bytes(data,{1})


def test_worker_timeout_and_busy(monkeypatch):
    import subprocess
    import ink_pilot_pdf_preflight as module
    def timeout(*args,**kwargs):
        raise subprocess.TimeoutExpired(args[0],kwargs["timeout"])
    monkeypatch.setattr(module.subprocess,"run",timeout)
    for _ in range(2):
        with pytest.raises(ValueError,match="pilot_pdf_worker_failed"):
            inspect_pdf_bytes(b"%PDF-1.4\n",{1})
    assert module._WORKER.acquire(blocking=False)
    try:
        with pytest.raises(ValueError,match="pilot_pdf_worker_busy"):
            inspect_pdf_bytes(b"%PDF-1.4\n",{1})
    finally:
        module._WORKER.release()


def entry(root,board,key,data,mime="application/pdf"):
    storage=uuid4();path=root/str(board)/storage.hex
    path.parent.mkdir(exist_ok=True);path.write_bytes(data)
    return dict(id=key,mime=mime,size=len(data),sha256=hashlib.sha256(data).hexdigest(),storage=str(storage)),path


def test_inventory_limits_before_any_file_read():
    plan={"sheet":frozenset({2})}
    valid=dict(id="sheet",mime="application/pdf",size=MAX_BYTES)
    require_pdf_inventory(plan,[valid])
    for bad in ([],[valid,valid],[dict(valid,id="other")],[dict(valid,mime="image/png")]):
        with pytest.raises(ValueError,match="pilot_pdf_inventory"):
            require_pdf_inventory(plan,bad)
    with pytest.raises(ValueError,match="pilot_pdf_capacity"):
        require_pdf_inventory(plan,[dict(valid,size=MAX_BYTES+1)])
    with pytest.raises(ValueError,match="pilot_pdf_capacity"):
        require_pdf_inventory({str(i):frozenset({1}) for i in range(3)},[dict(valid,id=str(i)) for i in range(3)])


def test_frozen_bytes_before_decoder_and_legacy_gate_unchanged(tmp_path,monkeypatch):
    import ink_pilot_pdf_preflight as module
    data=pdf();board=uuid4();record,path=entry(tmp_path,board,"sheet",data)
    plan={"sheet":frozenset({2})}
    assert verify_asset_files(tmp_path,board,[record],validate_rasters=True,pdf_plan=plan)["sheet"]["pageCount"]==2
    assert path.read_bytes()==data
    def no_parser(*args):
        pytest.fail("decoder must not run")
    monkeypatch.setattr(module,"inspect_pdf_bytes",no_parser)
    verify_asset_files(tmp_path,board,[record])
    with pytest.raises(ValueError,match="pilot_pdf_inventory"):
        verify_asset_files(tmp_path,board,[record],validate_rasters=True,pdf_plan={})
    with pytest.raises(ValueError,match="pilot_pdf_requires_raster_audit"):
        verify_asset_files(tmp_path,board,[record],pdf_plan=plan)
    path.write_bytes(b"x"*len(data))
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        verify_asset_files(tmp_path,board,[record],validate_rasters=True,pdf_plan=plan)
    with pytest.raises(ValueError,match="mixed_asset_file_missing"):
        verify_asset_files(tmp_path,uuid4(),[record],validate_rasters=True,pdf_plan=plan)


def test_shared_raster_and_pdf_pixel_limit(tmp_path,monkeypatch):
    import ink_pilot_raster_policy as raster
    import ink_pilot_pdf_preflight as module
    board=uuid4();sheet,_=entry(tmp_path,board,"sheet",pdf());image,_=entry(tmp_path,board,"image",b"bytes","image/png")
    # Real byte integrity still runs; inject only decoder costs to test combined budget.
    monkeypatch.setattr(raster,"decode_static_raster",lambda *args,**kw: 20_000_000 if kw["remaining"]>=20_000_000 else (_ for _ in ()).throw(ValueError("pilot_raster_pixel_capacity")))
    monkeypatch.setattr(module,"inspect_pdf_bytes",lambda *args:{"pageCount":2,"pages":{2:[40,30]},"pixels":13_000_000})
    for records in ([image,sheet],[sheet,image]):
        with pytest.raises(ValueError,match="pixel_capacity"):
            verify_asset_files(tmp_path,board,records,validate_rasters=True,pdf_plan={"sheet":frozenset({2})})


@pytest.mark.asyncio
async def test_imported_pdf_candidate_exact_inventory_and_source(tmp_path,monkeypatch):
    import sys
    from uuid import UUID
    from ink_pilot_asset_fence import audit_imported_pdf_preflight
    import ink_pilot_pdf_preflight as module
    board=uuid4();record,path=entry(tmp_path,board,"sheet",pdf())
    row=dict(asset_id=record["id"],content_type=record["mime"],size_bytes=record["size"],
        sha256=record["sha256"],storage_name=UUID(record["storage"]))
    monkeypatch.setitem(sys.modules,"assets",SimpleNamespace(assets_root=lambda:tmp_path))
    class Conn:
        async def fetch(self,query,requested,keys):
            assert requested==board and keys==["sheet"] and "board_id=$1" in query
            return [row]
    source=SimpleNamespace(objects=[SimpleNamespace(asset_id="sheet",kind="pdf")])
    args=(Conn(),board,source,{"items":[ITEM]},[record])
    assert (await audit_imported_pdf_preflight(*args))["sheet"]["pageCount"]==2
    public,evidence=await audit_imported_pdf_preflight(*args,with_inventory=True)
    assert public==[{k:v for k,v in record.items() if k!="storage"}]
    assert evidence["sheet"]["pages"]=={2:[40.,30.]}
    assert record["storage"] not in str(public)
    assert hashlib.sha256(path.read_bytes()).hexdigest()==record["sha256"]
    monkeypatch.setattr(module,"inspect_pdf_bytes",lambda *args:pytest.fail("decoder must not run"))
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await audit_imported_pdf_preflight(*args[:-1],[dict(record,sha256="a"*64)])
    with pytest.raises(ValueError,match="pilot_pdf_inventory"):
        await audit_imported_pdf_preflight(*args[:3],{"items":[dict(ITEM,assetId="other",hidden=True)]},args[-1])
    with pytest.raises(ValueError,match="pilot_pdf_inventory"):
        await audit_imported_pdf_preflight(None,board,SimpleNamespace(objects=[]),{"items":[ITEM]},[])


def test_reverse_pdf_evidence_requires_exact_referenced_pages():
    from ink_pilot_pdf_preflight import require_pdf_evidence
    plan={"sheet":frozenset({1,2})}
    good={"pageCount":2,"pages":{1:[40.,30.],2:[30.,40.]},"pixels":21600}
    require_pdf_evidence(plan,{"sheet":good})
    for bad in ({}, {"other":good}, {"sheet":dict(good,pageCount=1)},
                {"sheet":dict(good,pages={1:[40.,30.]})}, {"sheet":dict(good,pixels=1)},
                {"sheet":dict(good,pixels=True)}):
        with pytest.raises(ValueError,match="pilot_pdf_evidence"):
            require_pdf_evidence(plan,bad)
