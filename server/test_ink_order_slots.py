import pytest
from ink_order_slots import apply_slots, live_order, OrderSlotsError


def test_cut_nested_restore_preserves_interleaving():
    original = [["note", True], ["p", True], ["front", True]]
    slots, order = apply_slots(original, [("cut", "p", ["left", "right"])])
    assert order == ["note", "left", "right", "front"]
    slots, order = apply_slots(slots, [("cut", "left", ["leaf"]), ("begin", "new", [])])
    assert order == ["note", "leaf", "right", "front", "new"]
    slots, order = apply_slots(slots, [("restore", "p", ["left", "leaf", "right"])])
    assert order == ["note", "p", "front", "new"]
    assert original == [["note", True], ["p", True], ["front", True]]


def test_erase_restore_and_split():
    slots, order = apply_slots([["a", True], ["b", True]], [("erase", "a", []), ("begin", "c", [])])
    assert order == ["b", "c"]
    slots, order = apply_slots(slots, [("restore", "a", []), ("split", "b", ["x", "y"])])
    assert order == ["a", "x", "y", "c"]
    assert [s[0] for s in slots] == order


@pytest.mark.parametrize("changes", [[("restore", "missing", [])], [("begin", "a", [])],
    [("cut", "a", ["b"])], [("restore", "a", [])], [("erase", "a", []), ("erase", "a", [])],
    [("cut", "a", ["x", "x"])], [("unknown", "a", [])]])
def test_invalid_changes_leave_input_intact(changes):
    original = [["a", True], ["b", True]]
    with pytest.raises(OrderSlotsError):
        apply_slots(original, changes)
    assert original == [["a", True], ["b", True]]


def test_capacity():
    with pytest.raises(OrderSlotsError, match="capacity"):
        live_order([[str(i), True] for i in range(10001)])
    with pytest.raises(OrderSlotsError, match="capacity"):
        live_order([[str(i), False] for i in range(20001)])
