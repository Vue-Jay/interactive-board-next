"""Recover experimental positional metadata without guessing archive anchors."""
from ink_order_slots import live_order, OrderSlotsError, MAX_SLOTS


def reconcile_slots(previous, order, archived_ids):
    """Retain archive barriers; allow reordering within each visible band.

    New visible objects belong to the next surviving object's band, or the
    final band if there is no successor. Retired anchors are removed only
    using the independent authoritative archive inventory.
    """
    order = list(order)
    archived = set(archived_ids)
    current = set(order)
    if len(archived) + len(order) > MAX_SLOTS:
        raise OrderSlotsError("mixed_slots_capacity")
    if archived & current or len(current) != len(order):
        raise OrderSlotsError("mixed_slots_identity")
    if previous is None:
        previous = []
    live_order(previous)
    if not archived <= {slot[0] for slot in previous}:
        raise OrderSlotsError("mixed_order_missing_anchor")
    barriers, bands = [], {}
    for key, _ in previous:
        if key in archived:
            barriers.append(key)
        elif key in current:
            bands[key] = len(barriers)
    next_band = len(barriers)
    targets = []
    for key in reversed(order):
        next_band = bands.get(key, next_band)
        targets.append(next_band)
    targets.reverse()
    result, cursor = [], 0
    for key, band in zip(order, targets):
        if band < cursor:
            raise OrderSlotsError("mixed_order_archived_reorder")
        result.extend([anchor, False] for anchor in barriers[cursor:band])
        cursor = band
        result.append([key, True])
    result.extend([anchor, False] for anchor in barriers[cursor:])
    if live_order(result) != order:
        raise OrderSlotsError("mixed_slots_identity")
    return result
