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
