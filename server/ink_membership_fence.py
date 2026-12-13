"""Independent committed ink membership watermark (not an order revision)."""

MEMBERSHIP_OPERATIONS = frozenset({"begin", "erase", "split", "cut_circle", "cut_sweep", "cut_whole",
                                   "restore", "undo_cut", "undo_cut_tree"})


def membership_head_after(previous, sequence, kind):
    """Call only for a newly committed, validated operation, never a receipt retry."""
    return sequence if kind in MEMBERSHIP_OPERATIONS else previous


def order_is_current(row, *, head, membership_head, legacy_version):
    """A geometry-only head advance does not invalidate a published order.

    Null membership_head means an old experimental row needs republishing.
    """
    return (row is not None and row["membership_head"] is not None
            and row["membership_head"] == membership_head
            and 0 <= membership_head <= row["ink_head"] <= head
            and row["legacy_version"] == legacy_version)
