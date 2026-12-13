import pytest
from ink_order_recovery import reconcile_slots
from ink_order_slots import apply_slots, OrderSlotsError


def test_stale_recovery_preserves_old_and_newly_erased_anchors():
    old = [["back", True], ["a", False], ["b", True], ["front", True], ["retired", False]]
    result = reconcile_slots(old, ["back", "new", "front", "latest"], ["a", "b"])
    assert result == [["back", True], ["a", False], ["b", False], ["new", True],
                      ["front", True], ["latest", True]]
    _, visible = apply_slots(result, [("restore", "b", []), ("restore", "a", [])])
    assert visible == ["back", "a", "b", "new", "front", "latest"]
    assert old[2] == ["b", True] and old[-1] == ["retired", False]


def test_reorder_within_bands_and_retired_barriers():
    old = [["a", True], ["b", True], ["hidden", False], ["c", True], ["d", True]]
    reordered = reconcile_slots(old, ["b", "a", "d", "c"], ["hidden"])
    assert reordered == [["b", True], ["a", True], ["hidden", False], ["d", True], ["c", True]]
    with pytest.raises(OrderSlotsError, match="archived_reorder"):
        reconcile_slots(old, ["c", "a", "b", "d"], ["hidden"])
    assert reconcile_slots(old, ["c", "a", "b", "d"], []) == [[k, True] for k in ["c", "a", "b", "d"]]


def test_restored_slots_and_no_surviving_visible_ids():
    old = [["a", False], ["b", False]]
    assert reconcile_slots(old, ["b", "new"], ["a"]) == [["a", False], ["b", True], ["new", True]]
    assert reconcile_slots(old, ["new"], ["a", "b"]) == [["a", False], ["b", False], ["new", True]]
    assert reconcile_slots(old, [], ["a", "b"]) == old


@pytest.mark.parametrize("previous,order,archive,reason", [
    (None, ["x"], ["lost"], "missing_anchor"),
    ([["a", True]], ["a"], ["lost"], "missing_anchor"),
    ([["a", True]], ["a"], ["a"], "identity"),
    (None, ["a", "a"], [], "identity"),
    ([["a", True], ["a", False]], ["a"], [], "invalid"),
    (None, [str(i) for i in range(10001)], [], "capacity"),
])
def test_invalid_recovery_refused(previous, order, archive, reason):
    with pytest.raises(OrderSlotsError, match=reason):
        reconcile_slots(previous, order, archive)
