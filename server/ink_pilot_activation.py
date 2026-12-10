"""Owner-authorized activation of an already prepared disposable mixed pilot.

No production writer mode, schema installation, route or rollback is enabled.
The caller must keep all experimental gateways closed during preparation.
"""
from uuid import UUID

MAX_SEQUENCE = (1 << 53) - 1


def validate_activation_request(board, head, version, revision):
    if not isinstance(board, UUID) or any(
            type(value) is not int or not minimum <= value <= MAX_SEQUENCE
            for value, minimum in ((head, 0), (version, 1), (revision, 1))):
        raise ValueError("invalid_pilot_activation_fence")


def require_inactive_pilot(frozen, epoch, automatic):
    if frozen is not False or type(epoch) is not int or epoch != 0:
        raise ValueError("pilot_already_activated_or_frozen")
    if automatic is not True:
        raise ValueError("pilot_automatic_order_required")


async def activate_prepared_pilot(pool, board, token, *, expected_head,
                                  expected_version, expected_revision):
    """Freeze legacy and grant epoch 1 in the same owner-checked transaction."""
    validate_activation_request(board, expected_head, expected_version, expected_revision)
    from ink_mixed_order import _locked_inventory, make_order_frame
    from ink_membership_fence import order_is_current
    from ink_order_slots import decode, live_order

    async with pool.acquire() as conn, conn.transaction():
        # Stream -> authorized board -> legacy document, same as publication.
        head, membership, version, ink, legacy = await _locked_inventory(conn, board, token)
        if (head, version) != (expected_head, expected_version):
            raise ValueError("mixed_inventory_fence")
        flags = await conn.fetchrow("""SELECT b.ink_vnext_legacy_frozen AS frozen,
            b.ink_vnext_pilot_epoch AS epoch, s.mixed_order_auto AS automatic
            FROM boards b JOIN ink_vnext_streams s ON s.board_id=b.id
            WHERE b.id=$1 FOR UPDATE OF b""", board)
        require_inactive_pilot(flags["frozen"], flags["epoch"], flags["automatic"])
        row = await conn.fetchrow("""SELECT revision,ink_head,membership_head,legacy_version,
            object_order,order_slots FROM ink_vnext_mixed_orders WHERE board_id=$1""", board)
        if not order_is_current(row, head=head, membership_head=membership, legacy_version=version):
            raise ValueError("mixed_order_stale")
        if row["revision"] != expected_revision:
            raise ValueError("mixed_order_revision_changed")
        order = decode(row["object_order"])
        if live_order(decode(row["order_slots"])) != order:
            raise ValueError("mixed_order_slots_corrupt")
        make_order_frame(order, ink, legacy, head=head, version=version, revision=expected_revision)
        await conn.execute("""UPDATE boards SET ink_vnext_legacy_frozen=TRUE,
            ink_vnext_pilot_epoch=1 WHERE id=$1""", board)
        return 1
