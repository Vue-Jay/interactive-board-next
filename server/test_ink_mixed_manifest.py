import pytest
from ink_mixed_manifest import mixed_manifest, MAX_ITEMS


def item(key, kind="text", **fields):
    return {"id": key, "kind": kind, **fields}


def document(items, ink=None):
    return {"version": 1, "items": items, **({"ink": ink} if ink is not None else {})}


def test_interleave_identity_order_and_attachment_references():
    data = document([item("photo", "image", assetId="file", createdBy="old-owner", locked=True),
                     item("sheet", "pdf", assetId="file"), item("note", "sticky", stickerInk=[{"id": "nested"}])],
                    [{"after": 0, "stroke": item("a", "pen", locked=True)},
                     {"after": 1, "stroke": item("b", "marker")},
                     {"after": 1, "stroke": item("c", "pen")},
                     {"after": 3, "stroke": item("d", "marker")}])
    result = mixed_manifest(data, normalized_order=["photo", "sheet", "note"])
    assert tuple(x.id for x in result.objects) == ("a", "photo", "b", "c", "sheet", "note", "d")
    assert result.nonink_ids == ("photo", "sheet", "note")
    assert result.ink_ids == ("a", "b", "c", "d")
    assert result.asset_ids == ("file",)
    assert result.objects[1].author == "old-owner" and result.objects[1].locked
    assert result.objects[0].author is None and not result.objects[0].locked
    assert result.objects[4].author is None
    assert data["ink"][0]["stroke"]["locked"] is True


@pytest.mark.parametrize("data,reason", [
    (document([item("x"), item("x", "pen")]), "duplicate_mixed_identity"),
    (document([item("x")], [{"after": 0, "stroke": item("x", "pen")}]), "duplicate_mixed_identity"),
    (document([item("bad:id")]), "unsupported_mixed_identity"),
    (document([item("x", "unknown")]), "unsupported_mixed_identity"),
    (document([item("x", "image")]), "missing_mixed_asset"),
    (document([item("x", "pdf", assetId="../other")]), "invalid_mixed_asset"),
    (document([item("x", createdBy=1)]), "invalid_mixed_author"),
    (document([item("x", locked="true")]), "invalid_mixed_lock"),
    (document([], [{"after": True, "stroke": item("a", "pen")}]), "invalid_mixed_ink_order"),
    (document([item("x")], [{"after": 1, "stroke": item("a", "pen")}, {"after": 0, "stroke": item("b", "pen")}]), "invalid_mixed_ink_order"),
    (document([], [{"after": 0, "stroke": item("a", "shape")}]), "invalid_mixed_ink_order"),
    (document([], [{"after": 0, "stroke": item("a", [])}]), "invalid_mixed_ink_order"),
    (document([item(str(i)) for i in range(MAX_ITEMS + 1)]), "invalid_mixed_items"),
])
def test_invalid_identity_never_silently_discarded(data, reason):
    with pytest.raises(ValueError, match=reason):
        mixed_manifest(data)


def test_normalized_order_missing_or_reordered_rows_refused():
    data = document([item("a"), item("b")])
    for order in (["a", "missing", "b"], ["b", "a"]):
        with pytest.raises(ValueError, match="inconsistent_normalized_order"):
            mixed_manifest(data, normalized_order=order)


@pytest.mark.parametrize("kind",["text","shape","sticky","frame"])
@pytest.mark.parametrize("hidden,group,locked",[(False,None,False),(True,None,True),(False,"g",True),(True,"g",True)])
def test_pilot_static_metadata_preserves_reserved_identity(kind,hidden,group,locked):
    from ink_pilot_static_policy import require_pilot_static_legacy
    manifest=mixed_manifest(document([item("x",kind,hidden=hidden,groupId=group,locked=locked)]))
    require_pilot_static_legacy(manifest)
    assert manifest.reserved_ids==("x",) and not manifest.stream_ink_ids
    assert (manifest.objects[0].hidden,manifest.objects[0].group_id,manifest.objects[0].locked)==(hidden,group,locked)


@pytest.mark.parametrize("kind",["pdf","quiz","instrument"])
def test_hidden_unsupported_object_still_refused(kind):
    from ink_pilot_static_policy import require_pilot_static_legacy
    asset={"assetId":"asset"} if kind=="pdf" else {}
    manifest=mixed_manifest(document([item("x",kind,hidden=True,**asset)]))
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        require_pilot_static_legacy(manifest)


@pytest.mark.parametrize("hidden",[False,True])
def test_raster_identity_reserved_but_source_grant_still_required(hidden):
    from ink_pilot_static_policy import require_pilot_static_legacy
    from ink_pilot_asset_fence import require_raster_source
    image=item("x","image",assetId="asset",hidden=hidden,groupId="g",locked=True,
        x=10,y=20,width=40,height=50,name="photo.png",mime="image/png",text="")
    data=document([image])
    manifest=mixed_manifest(data)
    require_pilot_static_legacy(manifest)
    assert manifest.reserved_ids==("x",) and not manifest.stream_ink_ids
    assert manifest.asset_ids==("asset",) and manifest.objects[0].hidden is hidden
    entry=dict(id="asset",mime="image/png",size=10,sha256="a"*64)
    require_raster_source(data,[entry])
    for bad in ([],[dict(entry,mime="image/jpeg")],[entry,entry]):
        with pytest.raises(ValueError,match="pilot_raster_source_mismatch"):
            require_raster_source(data,bad)


@pytest.mark.parametrize("kind",["text","shape","sticky","frame"])
def test_static_asset_refused(kind):
    from ink_pilot_static_policy import require_pilot_static_legacy
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        require_pilot_static_legacy(mixed_manifest(document([item("x",kind,assetId="asset")])))


def test_pilot_stream_ink_still_allowed():
    from ink_pilot_static_policy import require_pilot_static_legacy
    require_pilot_static_legacy(mixed_manifest(document([item("x","pen")])))


@pytest.mark.parametrize("kind",["pen","marker"])
@pytest.mark.parametrize("hidden,group",[(True,None),(False,"g"),(True,"g")])
def test_pilot_retained_ink_keeps_reserved_ownership(kind,hidden,group):
    from ink_pilot_static_policy import require_pilot_static_legacy
    manifest=mixed_manifest(document([item("x",kind,hidden=hidden,groupId=group),item("live",kind)]))
    require_pilot_static_legacy(manifest)
    assert manifest.retained_ink_ids==manifest.reserved_ids==("x",)
    assert manifest.stream_ink_ids==("live",)
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        require_pilot_static_legacy(mixed_manifest(document([item("x",kind,hidden=hidden,groupId=group,assetId="asset")])))


@pytest.mark.parametrize("kind,nested",[("sticky",[{"id":"nested"}]),("sticky",{}),
    ("sticky",False),("frame",[]),("text",[{}]),("pen",[{}])])
@pytest.mark.parametrize("hidden",[False,True])
def test_embedded_ink_not_admitted_as_plain_object(kind,nested,hidden):
    from ink_pilot_static_policy import require_pilot_static_legacy
    manifest=mixed_manifest(document([item("x",kind,hidden=hidden,stickerInk=nested)]))
    assert manifest.objects[0].has_nested_ink
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        require_pilot_static_legacy(manifest)


def test_empty_sticker_ink_is_plain_note():
    from ink_pilot_static_policy import require_pilot_static_legacy
    manifest=mixed_manifest(document([item("x","sticky",stickerInk=[])]))
    assert not manifest.objects[0].has_nested_ink
    require_pilot_static_legacy(manifest)


def test_valid_nested_geometry_is_reserved_by_parent_only():
    from ink_pilot_static_policy import require_pilot_static_legacy
    ink={"id":"local","kind":"marker","color":"#123456","weight":0.04,
         "points":[{"x":-0.1,"y":0.2},{"x":1.2,"y":0.7}]}
    note=item("note","sticky",x=10,y=20,width=200,height=120,rotation=90,stickerInk=[ink])
    manifest=mixed_manifest(document([note,item("local","pen")]))
    require_pilot_static_legacy(manifest)
    assert manifest.reserved_ids==("note",) and manifest.stream_ink_ids==("local",)
    assert manifest.objects[0].nested_points==2 and manifest.objects[0].has_nested_ink
    bad={**note,"stickerInk":[ink,ink]}
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        require_pilot_static_legacy(mixed_manifest(document([bad])))


@pytest.mark.parametrize("fields",[
    {"x":True},{"width":0},{"rotation":36001},{"x":1e8},{"kind":"frame"},
    {"stickerInk":{}},{"stickerInk":False},
])
def test_nested_geometry_invalid_parent_refused(fields):
    from ink_sticker_geometry import sticker_point_count
    ink={"id":"local","kind":"marker","color":"#123456","weight":0.04,
         "points":[{"x":-0.1,"y":0.2},{"x":1.2,"y":0.7}]}
    note=item("note","sticky",x=10,y=20,width=200,height=120,rotation=90,stickerInk=[ink])
    with pytest.raises(ValueError,match="pilot_invalid_sticker_ink"):
        sticker_point_count({**note,**fields})


@pytest.mark.parametrize("fields",[
    {"id":"bad:id"},{"kind":"text"},{"color":"red"},{"weight":0},{"weight":1e8},
    {"points":[]},{"points":[{"x":True,"y":0}]},{"points":[{"x":1e8,"y":0}]},
    {"points":[{"x":float("nan"),"y":0}]},
])
def test_nested_geometry_invalid_path_refused(fields):
    from ink_sticker_geometry import sticker_point_count
    ink={"id":"local","kind":"marker","color":"#123456","weight":0.04,
         "points":[{"x":-0.1,"y":0.2},{"x":1.2,"y":0.7}],**fields}
    note=item("note","sticky",x=10,y=20,width=200,height=120,rotation=90,stickerInk=[ink])
    with pytest.raises(ValueError,match="pilot_invalid_sticker_ink"):
        sticker_point_count(note)


@pytest.mark.parametrize("kind",["pdf","quiz","instrument"])
@pytest.mark.parametrize("hidden",[False,True])
def test_pdf_preview_policy_does_not_open_writer_gate(kind,hidden):
    from ink_pilot_static_policy import require_pilot_static_legacy,require_pdf_preview_static_legacy
    asset={"assetId":"asset"} if kind=="pdf" else {}
    manifest=mixed_manifest(document([item("x",kind,hidden=hidden,**asset)]))
    with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
        require_pilot_static_legacy(manifest)
    if kind=="pdf":
        require_pdf_preview_static_legacy(manifest)
        assert manifest.reserved_ids==("x",) and not manifest.stream_ink_ids
    else:
        with pytest.raises(ValueError,match="pilot_unsupported_legacy_object"):
            require_pdf_preview_static_legacy(manifest)
