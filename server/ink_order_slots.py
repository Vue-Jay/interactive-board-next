"""Bounded durable positions for an explicitly opted-in mixed test stream."""
import json
from ink_membership_fence import order_is_current

MAX_SLOTS = 20000
MAX_LIVE = 10000
MAX_REVISION = (1 << 53) - 1


class OrderSlotsError(ValueError):
    pass


def decode(value):
    return json.loads(value) if isinstance(value, str) else value


def live_order(slots):
    if not isinstance(slots, list) or len(slots) > MAX_SLOTS:
        raise OrderSlotsError("mixed_slots_capacity")
    seen, live = set(), []
    for slot in slots:
        if (not isinstance(slot, list) or len(slot) != 2 or not isinstance(slot[0], str)
                or type(slot[1]) is not bool or slot[0] in seen):
            raise OrderSlotsError("mixed_slots_invalid")
        seen.add(slot[0])
        if slot[1]:
            live.append(slot[0])
    if len(live) > MAX_LIVE:
        raise OrderSlotsError("mixed_slots_capacity")
    return live


def apply_slots(slots, changes):
    """Keep archived slots invisible; replace cuts in place, not at the top."""
    live_order(slots)
    slots = [slot[:] for slot in slots]
    for kind, key, related in changes:
        positions = {slot[0]: i for i, slot in enumerate(slots)}
        if kind == "begin":
            if key in positions:
                raise OrderSlotsError("mixed_slots_identity")
            slots.append([key, True])
            continue
        index = positions.get(key)
        if kind == "discard":
            # The journal has already authorized permanent archive deletion.
            # An anchor may be absent after explicit positional recovery.
            if related or (index is not None and slots[index][1]):
                raise OrderSlotsError("mixed_slots_identity")
            if index is not None:
                slots.pop(index)
            continue
        if index is None:
            raise OrderSlotsError("mixed_slots_missing")
        if kind in ("erase", "cut", "split"):
            if not slots[index][1] or any(k in positions for k in related):
                raise OrderSlotsError("mixed_slots_identity")
            replacement = [[k, True] for k in related]
            if kind == "split":
                slots[index:index+1] = replacement
            else:
                slots[index][1] = False
                slots[index+1:index+1] = replacement
        elif kind == "restore":
            if slots[index][1] or key in related or any(k not in positions for k in related):
                raise OrderSlotsError("mixed_slots_identity")
            slots[index][1] = True
            removed = set(related)
            slots = [s for s in slots if s[0] not in removed]
        else:
            raise OrderSlotsError("mixed_slots_operation")
        live_order(slots)
    return slots, live_order(slots)


async def advance_order(conn, board, *, old_head, old_membership, head, membership, changes):
    """Called under the journal stream lock, only for opted-in membership/archive-discard batches.

    If metadata is stale or no anchor exists, retain the previous stale fence;
    ink durability must not depend on an unavailable order projection.
    """
    row = await conn.fetchrow("""SELECT revision,ink_head,membership_head,legacy_version,object_order,order_slots
        FROM ink_vnext_mixed_orders WHERE board_id=$1""", board)
    if row is None or row["order_slots"] is None or not order_is_current(
            row, head=old_head, membership_head=old_membership, legacy_version=row["legacy_version"]):
        return False
    try:
        prior = decode(row["object_order"])
        slots = decode(row["order_slots"])
        if live_order(slots) != prior:
            return False
        slots, order = apply_slots(slots, changes)
        revision = row["revision"] + int(order != prior)
        if revision > MAX_REVISION:
            return False
    except (OrderSlotsError, json.JSONDecodeError):
        return False
    await conn.execute("""UPDATE ink_vnext_mixed_orders SET revision=$2,ink_head=$3,membership_head=$4,
        object_order=$5::jsonb,order_slots=$6::jsonb WHERE board_id=$1""", board, revision, head,
        membership, json.dumps(order), json.dumps(slots))
    return revision, row["legacy_version"]
