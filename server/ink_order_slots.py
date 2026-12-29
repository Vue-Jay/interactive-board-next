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


def _inspect_slots(slots):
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
    return live, seen


def live_order(slots):
    return _inspect_slots(slots)[0]


def apply_slots(slots, changes):
    """Keep archived slots invisible; replace cuts in place, not at the top."""
    prior, seen = _inspect_slots(slots)
    return _apply_checked(slots, list(changes), prior, seen)


def _draw_tail(slots, changes, prior, seen):
    # Validate against archived IDs as well as visible objects.
    if len(slots) + len(changes) > MAX_SLOTS or len(prior) + len(changes) > MAX_LIVE:
        raise OrderSlotsError("mixed_slots_capacity")
    added = []
    for _, key, _ in changes:
        if not isinstance(key, str) or key in seen:
            raise OrderSlotsError("mixed_slots_identity")
        seen.add(key)
        added.append(key)
    return [[key, True] for key in added], added


def _cut_slots(slots, changes, prior, seen):
    """Expand the ordered cut forest once. Each old position remains an
    undo anchor, including children consumed later in this transaction."""
    live = set(prior)
    children = {}
    for _, key, related in changes:
        if key not in live:
            raise OrderSlotsError("mixed_slots_identity" if key in seen else "mixed_slots_missing")
        live.remove(key)
        for child in related:
            if not isinstance(child, str) or child in seen:
                raise OrderSlotsError("mixed_slots_identity")
            seen.add(child)
            live.add(child)
        if len(seen) > MAX_SLOTS or len(live) > MAX_LIVE:
            raise OrderSlotsError("mixed_slots_capacity")
        children[key] = related
    result, order = [], []
    stack = [slot[0] for slot in reversed(slots)]
    while stack:
        key = stack.pop()
        result.append([key,key in live])
        if key in live:
            order.append(key)
        elif key in children:
            stack.extend(reversed(children[key]))
    return result, order


def _apply_checked(slots, changes, prior, seen):
    if changes and all(kind == "begin" for kind, _, _ in changes):
        new_slots, added = _draw_tail(slots, changes, prior, seen)
        return slots + new_slots, prior + added
    if changes and all(kind == "cut" for kind, _, _ in changes):
        return _cut_slots(slots, changes, prior, seen)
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
        live, seen = _inspect_slots(slots)
        if live != prior:
            return False
        append_only = bool(changes) and all(kind == "begin" for kind, _, _ in changes)
        if append_only:
            slots, order = _draw_tail(slots, changes, live, seen)
        else:
            slots, order = _apply_checked(slots, changes, live, seen)
        revision = row["revision"] + int(append_only or order != prior)
        if revision > MAX_REVISION:
            return False
    except (OrderSlotsError, json.JSONDecodeError) as error:
        # Capacity on a current automatic order must roll back the mutation.
        # Committing the stroke without its slot leaves every peer waiting
        # for an inventory that cannot be published.
        if str(error)=="mixed_slots_capacity":
            from ink_operations import InvalidInkOperation
            raise InvalidInkOperation("mixed_slots_capacity") from error
        return False
    # The stream lock serializes order changes. For new strokes send only
    # their validated IDs back to PostgreSQL, preserving every prior slot.
    update = ("""UPDATE ink_vnext_mixed_orders SET revision=$2,ink_head=$3,membership_head=$4,
        object_order=object_order || $5::jsonb,order_slots=order_slots || $6::jsonb WHERE board_id=$1"""
        if append_only else
        """UPDATE ink_vnext_mixed_orders SET revision=$2,ink_head=$3,membership_head=$4,
        object_order=$5::jsonb,order_slots=$6::jsonb WHERE board_id=$1""")
    await conn.execute(update, board, revision, head, membership, json.dumps(order), json.dumps(slots))
    return revision, row["legacy_version"]
