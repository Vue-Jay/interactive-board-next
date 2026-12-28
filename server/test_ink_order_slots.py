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


def test_discard_reclaims_only_explicitly_retired_anchors():
    slots, order = apply_slots([["back", True], ["a", True], ["b", True], ["front", True]],
                               [("erase", "a", []), ("erase", "b", [])])
    assert order == ["back", "front"]
    cleaned, unchanged = apply_slots(slots, [("discard", "a", []), ("discard", "absent", [])])
    assert unchanged == order
    assert cleaned == [["back", True], ["b", False], ["front", True]]
    assert apply_slots(cleaned, [("restore", "b", [])])[1] == ["back", "b", "front"]
    with pytest.raises(OrderSlotsError, match="missing"):
        apply_slots(cleaned, [("restore", "a", [])])
    with pytest.raises(OrderSlotsError, match="identity"):
        apply_slots(cleaned, [("discard", "back", [])])
    assert len(slots) == 4


def test_discard_only_keeps_visible_revision_and_membership():
    import asyncio
    import json
    from ink_order_slots import advance_order

    class Connection:
        args = None

        async def fetchrow(self, *_):
            return {"revision": 9, "ink_head": 8, "membership_head": 7, "legacy_version": 1,
                    "object_order": ["note"], "order_slots": [["old", False], ["note", True]]}

        async def execute(self, query, *args):
            self.args = args

    conn = Connection()
    assert asyncio.run(advance_order(conn, "board", old_head=10, old_membership=7,
                                    head=11, membership=7, changes=[("discard", "old", [])]))
    assert conn.args[:4] == ("board", 9, 11, 7)
    assert json.loads(conn.args[4]) == ["note"]
    assert json.loads(conn.args[5]) == [["note", True]]


def test_draw_tail_checks_archived_ids_and_all_new_slots():
    original = [["back", True], ["old", False]]
    slots, order = apply_slots(original, [("begin", "x", []), ("begin", "y", [])])
    assert slots == original + [["x", True], ["y", True]]
    assert order == ["back", "x", "y"]
    for duplicate in ("x", "old", "back"):
        with pytest.raises(OrderSlotsError, match="identity"):
            apply_slots(original, [("begin", "x", []), ("begin", duplicate, [])])
    assert original == [["back", True], ["old", False]]
    with pytest.raises(OrderSlotsError, match="capacity"):
        apply_slots([[str(i), True] for i in range(9999)], [("begin", "x", []), ("begin", "y", [])])


@pytest.mark.asyncio
async def test_draw_update_sends_only_new_slots_after_full_validation():
    import json
    from ink_order_slots import advance_order

    class Connection:
        sent = []
        async def fetchrow(self,*args):
            return dict(revision=9,ink_head=8,membership_head=7,legacy_version=1,
                        object_order=["note"],order_slots=[["old",False],["note",True]])

        async def execute(self,query,board,revision,head,membership,order,slots):
            self.sent.append((revision,json.loads(order),json.loads(slots)))

    conn = Connection()
    async def draw(*ids):
        return await advance_order(conn,"board",old_head=10,old_membership=7,head=12,
                                   membership=12,changes=[("begin",key,[]) for key in ids])

    assert not await draw("x","old")
    assert not await draw("x","x")
    assert await draw("x","y") == (10,1)
    assert conn.sent == [(10,["x","y"],[["x",True],["y",True]])]


def test_cut_forest_interleaved_with_archives_and_live_objects():
    slots = [["label",True],["p",True],["old",False],["q",True],["top",True]]
    cuts = [("cut","p",["l","r"]),("cut","q",[]),("cut","l",["a","b"]),("cut","a",[])]
    expanded, order = apply_slots(slots,cuts)
    assert expanded == [["label",True],["p",False],["l",False],["a",False],["b",True],
                        ["r",True],["old",False],["q",False],["top",True]]
    assert order == ["label","b","r","top"]
    for invalid in [("cut","l",[]),("cut","r",["old"]),("cut","top",["a"])]:
        with pytest.raises(OrderSlotsError):
            apply_slots(slots,cuts+[invalid])
