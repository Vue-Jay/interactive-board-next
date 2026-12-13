import pytest
from ink_mixed_order import make_order_frame, next_order_revision, order_entries, MAX_SEQUENCE


def test_exact_interleaving_and_independent_inventory():
    assert make_order_frame(["note", "p", "image"], ["p"], ["image", "note"],
                            head=7, version=2, revision=1) == {
        "revision": 1, "inkSequence": 7, "legacyVersion": 2,
        "entries": [{"id": "note", "layer": "legacy"}, {"id": "p", "layer": "ink"},
                    {"id": "image", "layer": "legacy"}]}
    assert order_entries([], [], []) == []


@pytest.mark.parametrize("order,ink,legacy,reason", [
    (["a", "a"], ["a"], ["b"], "mixed_order_membership"),
    (["a"], ["a"], ["b"], "mixed_order_membership"),
    (["a", "missing"], ["a"], ["b"], "mixed_order_membership"),
    (["a"], ["a"], ["a"], "mixed_inventory_identity"),
    (["a"], ["a", "a"], [], "mixed_inventory_identity"),
    (["bad/id"], ["bad/id"], [], "mixed_inventory_identity"),
    ([[]], ["a"], [], "mixed_order_membership"),
    (["a"] * 10001, [], [], "mixed_order_capacity"),
])
def test_invalid_membership(order, ink, legacy, reason):
    with pytest.raises(ValueError, match=reason):
        order_entries(order, ink, legacy)


@pytest.mark.parametrize("head,version,revision", [(True,1,1),(-1,1,1),(1,0,1),(1,1,0),(MAX_SEQUENCE+1,1,1)])
def test_invalid_fence(head, version, revision):
    with pytest.raises(ValueError, match="mixed_invalid_fence"):
        make_order_frame([], [], [], head=head, version=version, revision=revision)


def test_revision_cas_and_watermarks():
    prior = {"revision": 1, "ink_head": 3, "legacy_version": 2, "object_order": '["a","p"]'}
    assert next_order_revision(None, [], expected_revision=0, head=0, version=1) == 1
    assert next_order_revision(prior, ["a","p"], expected_revision=1, head=8, version=2) == 1
    assert next_order_revision(prior, ["p","a"], expected_revision=1, head=3, version=2) == 2
    for rev,head,version,reason in [(0,3,2,"revision_changed"),(1,2,2,"fence_regressed"),(1,3,1,"fence_regressed")]:
        with pytest.raises(ValueError, match=reason):
            next_order_revision(prior, [], expected_revision=rev, head=head, version=version)
    with pytest.raises(ValueError, match="revision_changed"):
        next_order_revision(None, [], expected_revision=1, head=0, version=1)
