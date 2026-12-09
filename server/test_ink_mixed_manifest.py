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
