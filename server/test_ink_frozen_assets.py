"""Offline file integrity regressions, no network/PG needed."""
import hashlib
from types import SimpleNamespace
from uuid import uuid4

import pytest

from ink_frozen_assets import attachment_requirements, checked_asset_inventory, verify_asset_files


def manifest(*refs):
    return SimpleNamespace(objects=[SimpleNamespace(asset_id=key,kind=kind) for key,kind in refs])


def fixture_file(tmp_path, body=b"image bytes", mime="image/png"):
    board,storage=uuid4(),uuid4()
    path=tmp_path/str(board)/storage.hex
    path.parent.mkdir()
    path.write_bytes(body)
    row={"asset_id":"photo","content_type":mime,"size_bytes":len(body),
         "sha256":hashlib.sha256(body).hexdigest(),"storage_name":storage}
    return board,path,row


def test_inventory_deduplicates_hidden_and_visible_references(tmp_path):
    board,path,row=fixture_file(tmp_path)
    required=attachment_requirements(manifest(("photo","image"),("photo","image"),(None,"text")))
    inventory=checked_asset_inventory(required,[row])
    assert len(inventory)==1 and inventory[0]["sha256"]==row["sha256"]
    verify_asset_files(tmp_path,board,inventory)
    assert path.read_bytes()==b"image bytes"


@pytest.mark.parametrize("refs",[(("photo","text"),),(("photo","image"),("photo","pdf"))])
def test_conflicting_asset_kind_refused(refs):
    with pytest.raises(ValueError,match="mixed_asset_kind"):
        attachment_requirements(manifest(*refs))


@pytest.mark.parametrize("fields,reason",[
    ({"content_type":"application/pdf"},"mixed_asset_mime"),
    ({"content_type":"text/html"},"mixed_asset_mime"),
    ({"size_bytes":True},"mixed_asset_metadata"),
    ({"size_bytes":0},"mixed_asset_metadata"),
    ({"size_bytes":50*1024*1024+1},"mixed_asset_metadata"),
    ({"sha256":"X"*64},"mixed_asset_metadata"),
    ({"storage_name":"../outside"},"mixed_asset_metadata"),
    ({"asset_id":"other"},"mixed_asset_missing"),
])
def test_bad_row_refused_before_file_read(tmp_path,fields,reason):
    _,_,row=fixture_file(tmp_path)
    with pytest.raises(ValueError,match=reason):
        checked_asset_inventory({"photo":"image"},[{**row,**fields}])


def test_duplicate_missing_and_total_budget(tmp_path):
    _,_,row=fixture_file(tmp_path)
    for rows in ([],[row,row]):
        with pytest.raises(ValueError,match="mixed_asset_missing"):
            checked_asset_inventory({"photo":"image"},rows)
    with pytest.raises(ValueError,match="mixed_asset_capacity"):
        checked_asset_inventory({"photo":"image"},[row],max_total=row["size_bytes"]-1)
    assert checked_asset_inventory({"photo":"image"},[row],max_total=row["size_bytes"])


@pytest.mark.parametrize("damage,reason",[
    ("missing","mixed_asset_file_missing"),("short","mixed_asset_size"),
    ("long","mixed_asset_size"),("same_size","mixed_asset_digest"),("symlink","mixed_asset_path"),
    ("directory","mixed_asset_path"),("other_board","mixed_asset_file_missing"),
])
def test_file_damage_refused(tmp_path,damage,reason):
    board,path,row=fixture_file(tmp_path)
    inventory=checked_asset_inventory({"photo":"image"},[row])
    if damage=="missing":
        path.unlink()
    elif damage=="short":
        path.write_bytes(b"x")
    elif damage=="long":
        path.write_bytes(b"x"*(row["size_bytes"]+1))
    elif damage=="same_size":
        path.write_bytes(b"x"*row["size_bytes"])
    elif damage=="symlink":
        target=tmp_path/"other"
        target.write_bytes(path.read_bytes())
        path.unlink()
        path.symlink_to(target)
    elif damage=="directory":
        path.unlink()
        path.mkdir()
    else:
        board=uuid4()
    with pytest.raises(ValueError,match=reason):
        verify_asset_files(tmp_path,board,inventory)


def test_pdf_and_mime_mismatch(tmp_path):
    board,_,row=fixture_file(tmp_path,b"%PDF-1.4\n","application/pdf")
    verify_asset_files(tmp_path,board,checked_asset_inventory({"photo":"pdf"},[row]))
    with pytest.raises(ValueError,match="mixed_asset_mime"):
        checked_asset_inventory({"photo":"image"},[row])


def test_board_directory_redirect_refused(tmp_path):
    board,path,row=fixture_file(tmp_path)
    directory=tmp_path/"redirected"
    path.parent.rename(directory)
    path.parent.symlink_to(directory,target_is_directory=True)
    with pytest.raises(ValueError,match="mixed_asset_path"):
        verify_asset_files(tmp_path,board,checked_asset_inventory({"photo":"image"},[row]))


def test_asset_count_budget():
    with pytest.raises(ValueError,match="mixed_asset_capacity"):
        attachment_requirements(manifest(*[(str(i),"image") for i in range(2001)]))



def test_pilot_inventory_exact_private_fence_and_public_projection(tmp_path):
    import json
    from ink_pilot_asset_fence import require_exact_inventory, public_raster_inventory
    _,_,row=fixture_file(tmp_path,b"x")
    actual=checked_asset_inventory({"photo":"image"},[row])
    require_exact_inventory(json.dumps(actual),actual)
    require_exact_inventory(actual,actual)
    require_exact_inventory([],[])
    for bad in (None, {}, [], "broken", [dict(actual[0],size=True)],
                [dict(actual[0],size=1.0)], [dict(actual[0],storage=str(uuid4()))],
                [dict(actual[0],sha256="b"*64)], actual*2, [dict(actual[0],extra="x")]):
        with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
            require_exact_inventory(bad,actual)
    assert public_raster_inventory(actual)==[{k:v for k,v in actual[0].items() if k!="storage"}]
    for mime in ("image/svg+xml","application/pdf","image/gif"):
        with pytest.raises(ValueError,match="pilot_raster_unsupported_mime"):
            public_raster_inventory([dict(actual[0],mime=mime)])


@pytest.mark.asyncio
async def test_pilot_inventory_metadata_grant_and_disk_cutover(tmp_path,monkeypatch):
    from ink_pilot_asset_fence import require_imported_asset_inventory
    import assets
    board,path,row=fixture_file(tmp_path)
    other=uuid4()
    monkeypatch.setattr(assets,"assets_root",lambda:tmp_path)
    class Conn:
        async def fetch(self,query,requested,keys):
            assert "board_id=$1" in query and keys==["photo"]
            return [row] if requested==board else []
    conn=Conn()
    source=manifest(("photo","image"))
    stored=checked_asset_inventory({"photo":"image"},[row])
    assert await require_imported_asset_inventory(conn,board,source,stored,verify_files=True)==stored
    path.write_bytes(b"x"*row["size_bytes"])
    # The authenticated source grant is metadata only; the browser checks
    # the exact downloaded digest. Offline cutover must check bytes again.
    assert await require_imported_asset_inventory(conn,board,source,stored,verify_files=False)==stored
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        await require_imported_asset_inventory(conn,board,source,stored,verify_files=True)
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await require_imported_asset_inventory(conn,board,source,[],verify_files=False)
    with pytest.raises(ValueError,match="mixed_asset_missing"):
        await require_imported_asset_inventory(conn,other,source,stored,verify_files=False)
    # No asset table query or storage root access for an empty source.
    assert await require_imported_asset_inventory(None,board,manifest(),[],verify_files=True)==[]
    with pytest.raises(ValueError,match="mixed_asset_inventory_changed"):
        await require_imported_asset_inventory(None,board,manifest(),stored,verify_files=False)


# The exact public grant is checked against every original image body,
# including hidden duplicate references, before activation or reverse cutover.
IMAGE=dict(id="image",kind="image",assetId="file",mime="image/png",name="pic.png",text="",
    x=10,y=20,width=200,height=100,rotation=90,imageCrop=dict(x=.5,y=0,width=.5,height=1))
ENTRY=dict(id="file",mime="image/png",size=100,sha256="a"*64)


def test_pilot_raster_source_dedup():
    from ink_pilot_asset_fence import require_raster_source
    require_raster_source(dict(items=[IMAGE,dict(IMAGE,id="hidden",hidden=True)]),[ENTRY])
    require_raster_source(dict(items=[]),[])


@pytest.mark.parametrize("bad",[None,[],[ENTRY,ENTRY],[dict(ENTRY,mime="image/jpeg")],
    [dict(ENTRY,size=True)],[dict(ENTRY,id="other")],[dict(ENTRY,storage="private")],
    [dict(ENTRY,mime=[])],[dict(ENTRY,sha256="x")]])
def test_pilot_raster_source_bad_grant(bad):
    from ink_pilot_asset_fence import require_raster_source
    with pytest.raises(ValueError,match="pilot_raster_source_mismatch"):
        require_raster_source(dict(items=[IMAGE]),bad)


@pytest.mark.parametrize("patch",[dict(mime=[]),dict(mime="image/jpeg"),dict(assetId="../file"),
    dict(points=[]),dict(name=None),dict(imageSourceAspect=True)])
def test_pilot_raster_source_bad_body(patch):
    from ink_pilot_asset_fence import require_raster_source
    with pytest.raises(ValueError,match="pilot_raster_source_mismatch"):
        require_raster_source(dict(items=[dict(IMAGE,**patch)]),[ENTRY])


def test_pilot_raster_source_geometry():
    from ink_pilot_asset_fence import require_raster_source
    with pytest.raises(ValueError,match="pilot_raster_crop"):
        require_raster_source(dict(items=[dict(IMAGE,imageCrop=dict(x=.6,y=0,width=.6,height=1),hidden=True)]),[ENTRY])


def test_pilot_raster_static_policy():
    from ink_pilot_static_policy import require_pilot_static_legacy
    def manifest(kind,asset):
        return SimpleNamespace(reserved_ids=("image",),
            objects=[SimpleNamespace(id="image",kind=kind,asset_id=asset,nested_points=0)])
    require_pilot_static_legacy(manifest("image","file"))
    for kind,asset in [("image",None),("pdf","file"),("quiz",None),("text","file")]:
        with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
            require_pilot_static_legacy(manifest(kind,asset))


def test_capture_returns_exact_validated_raster_bytes(tmp_path,monkeypatch):
    import io
    from PIL import Image
    import ink_frozen_assets
    png=io.BytesIO()
    Image.new("RGB",(4,2),"red").save(png,format="PNG")
    body=png.getvalue()
    board,path,row=fixture_file(tmp_path,body)
    inventory=checked_asset_inventory({"photo":"image"},[row])
    assert verify_asset_files(tmp_path,board,inventory,validate_rasters=True,capture_bytes=True)=={"photo":body}
    with pytest.raises(ValueError,match="pilot_raster_decoder_policy"):
        verify_asset_files(tmp_path,board,inventory,capture_bytes=True)
    with monkeypatch.context() as limit:
        limit.setattr(ink_frozen_assets,"MAX_PREPARATION_ASSET_BYTES",len(body)-1)
        with pytest.raises(ValueError,match="attachment_backup_capacity"):
            verify_asset_files(tmp_path,board,inventory,validate_rasters=True,capture_bytes=True)
    path.write_bytes(b"x"*len(body))
    with pytest.raises(ValueError,match="mixed_asset_digest"):
        verify_asset_files(tmp_path,board,inventory,validate_rasters=True,capture_bytes=True)
