from types import SimpleNamespace
import pytest
from ink_legacy_partition import legacy_visibility, retained_ink, ordered_baseline_entries


@pytest.mark.parametrize("item,expected", [
    ({}, (False,None)), ({"hidden":True}, (True,None)),
    ({"groupId":"g"}, (False,"g")), ({"hidden":True,"groupId":"g"}, (True,"g")),
    ({"groupId":""}, (False,None)),
])
def test_visibility_and_group(item, expected):
    assert legacy_visibility(item) == expected
    assert retained_ink("pen",*expected) == (expected[0] or expected[1] is not None)
    assert retained_ink("marker",*expected) == (expected[0] or expected[1] is not None)
    assert not retained_ink("text",*expected)


@pytest.mark.parametrize("item,reason", [
    ({"hidden":1},"invalid_mixed_hidden"), ({"hidden":"true"},"invalid_mixed_hidden"),
    ({"hidden":None},"invalid_mixed_hidden"), ({"groupId":1},"invalid_mixed_group"),
    ({"groupId":[]},"invalid_mixed_group"), ({"groupId":"a"*129},"invalid_mixed_group"),
])
def test_invalid_metadata_refused(item, reason):
    with pytest.raises(ValueError,match=reason):
        legacy_visibility(item)


def fixture():
    doc={"items":[{"id":"note","kind":"text","groupId":"g","text":"before"},
                  {"id":"live","kind":"pen"}],
         "ink":[{"after":0,"stroke":{"id":"hidden","kind":"pen","hidden":True,"points":[{"x":1,"y":2}]}},
                {"after":1,"stroke":{"id":"grouped","kind":"marker","groupId":"g","points":[{"x":3,"y":4}]}}]}
    def obj(key,hidden=False,group_id=None):
        return SimpleNamespace(id=key,hidden=hidden,group_id=group_id)
    manifest=SimpleNamespace(objects=(obj("hidden",True),obj("note",group_id="g"),
                                     obj("grouped",group_id="g"),obj("live")),
                             stream_ink_ids=("live",))
    snapshot={"strokes":[{"id":"live","points":[[1,2]]}]}
    return manifest,doc,snapshot


def test_ordered_projection_is_disjoint_and_detached():
    manifest,doc,snapshot=fixture()
    entries=ordered_baseline_entries(manifest,doc,snapshot)
    assert [e["id"] for e in entries]==["hidden","note","grouped","live"]
    assert [e["layer"] for e in entries]==["legacy","legacy","legacy","ink"]
    assert entries[0]["hidden"] and entries[1]["groupId"]==entries[2]["groupId"]=="g"
    assert entries[2]["item"]==doc["ink"][1]["stroke"]
    entries[0]["item"]["points"][0]["x"]=99
    entries[-1]["stroke"]["points"][0][0]=99
    assert doc["ink"][0]["stroke"]["points"][0]["x"]==1
    assert snapshot["strokes"][0]["points"][0][0]==1


@pytest.mark.parametrize("strokes", [[], [{"id":"live"},{"id":"live"}],
                                      [{"id":"live"},{"id":"hidden"}]])
def test_wrong_or_duplicate_ink_projection_refused(strokes):
    manifest,doc,snapshot=fixture()
    with pytest.raises(ValueError,match="mixed_projection_ink_mismatch"):
        ordered_baseline_entries(manifest,doc,{"strokes":strokes})


def test_missing_source_object_refused():
    manifest,doc,snapshot=fixture()
    doc["ink"].pop()
    with pytest.raises(ValueError,match="mixed_projection_source_mismatch"):
        ordered_baseline_entries(manifest,doc,snapshot)
