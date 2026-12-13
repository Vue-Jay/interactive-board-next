import pytest
from ink_membership_fence import membership_head_after, order_is_current


@pytest.mark.parametrize("kind", ["begin", "erase", "split", "cut_circle", "cut_sweep", "cut_whole",
                                  "restore", "undo_cut", "undo_cut_tree"])
def test_membership_operation_advances(kind):
    assert membership_head_after(4, 9, kind) == 9


@pytest.mark.parametrize("kind", ["append", "finish", "translate", "rotate", "discard_undo"])
def test_geometry_or_archive_does_not_invalidate_order(kind):
    assert membership_head_after(4, 9, kind) == 4


def test_equal_count_replacement_still_changes_membership():
    head = membership_head_after(4, 5, "begin")
    head = membership_head_after(head, 6, "erase")
    assert head == 6


def test_order_freshness():
    row = {"ink_head": 7, "membership_head": 4, "legacy_version": 3}
    assert order_is_current(row, head=20, membership_head=4, legacy_version=3)
    assert not order_is_current(row, head=20, membership_head=8, legacy_version=3)
    assert not order_is_current(row, head=20, membership_head=4, legacy_version=4)
    assert not order_is_current(row, head=6, membership_head=4, legacy_version=3)
    assert not order_is_current({**row, "ink_head": 3}, head=20, membership_head=4, legacy_version=3)
    assert not order_is_current({**row, "membership_head": None}, head=20, membership_head=4, legacy_version=3)
    assert not order_is_current(None, head=20, membership_head=4, legacy_version=3)
