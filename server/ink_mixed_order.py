"""Experimental committed mixed-order metadata, isolated-test streams only.

No production route, writer-mode transition, or geometry mutation. Publication
is explicit and outside the per-point journal path; stale frames fail closed.
"""
import json
import re
from uuid import UUID
from ink_membership_fence import order_is_current
from ink_order_slots import decode, live_order, MAX_SLOTS
from ink_order_recovery import reconcile_slots

MAX_ITEMS = 10000
MAX_SEQUENCE = (1 << 53) - 1
IDENT = re.compile(r"[A-Za-z0-9_-]{1,128}\Z")


def _version(value, minimum=0):
    if type(value) is not int or not minimum <= value <= MAX_SEQUENCE:
        raise ValueError("mixed_invalid_fence")


def order_entries(order, ink_ids, legacy_ids):
    """Derive layers from independent inventories, never a caller's labels."""
    if not isinstance(order, (list, tuple)) or len(order) > MAX_ITEMS:
        raise ValueError("mixed_order_capacity")
    owners = {}
    for layer, ids in (("ink", ink_ids), ("legacy", legacy_ids)):
        for key in ids:
            if not isinstance(key, str) or not IDENT.fullmatch(key) or key in owners:
                raise ValueError("mixed_inventory_identity")
            owners[key] = layer
            if len(owners) > MAX_ITEMS:
                raise ValueError("mixed_order_capacity")
    if len(order) != len(owners):
        raise ValueError("mixed_order_membership")
    entries, seen = [], set()
    for key in order:
        if not isinstance(key, str) or key not in owners or key in seen:
            raise ValueError("mixed_order_membership")
        entries.append({"id": key, "layer": owners[key]})
        seen.add(key)
    return entries


def make_order_frame(order, ink_ids, legacy_ids, *, head, version, revision):
    _version(head)
    _version(version, 1)
    _version(revision, 1)
    return {"revision": revision, "inkSequence": head, "legacyVersion": version,
            "entries": order_entries(order, ink_ids, legacy_ids)}


def next_order_revision(prior, order, *, expected_revision, head, version):
    _version(expected_revision)
    _version(head)
    _version(version, 1)
    if prior is None:
        if expected_revision != 0:
            raise ValueError("mixed_order_revision_changed")
        return 1
    if prior["revision"] != expected_revision:
        raise ValueError("mixed_order_revision_changed")
    if head < prior["ink_head"] or version < prior["legacy_version"]:
        raise ValueError("mixed_order_fence_regressed")
    old_order = prior["object_order"]
    if isinstance(old_order, str):
        old_order = json.loads(old_order)
    revision = expected_revision + int(list(order) != old_order)
    _version(revision, 1)
    return revision


async def _locked_inventory(conn, board, token):
    # Same lock order as legacy reservation/backfill: stream, board, document.
    from app import board_access, lookup_board_session_on_connection
    from ink_mixed_manifest import mixed_manifest
    stream = await conn.fetchrow("""SELECT head,membership_head,stroke_count,guard_count,writer_mode
        FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""", board)
    if stream is None or stream["writer_mode"] != "isolated_test":
        raise ValueError("mixed_order_isolated_only")
    initial = await lookup_board_session_on_connection(conn, board, token)
    _, role = await board_access(conn, board, initial["id"], lock=True)
    fresh = await lookup_board_session_on_connection(conn, board, token)
    if fresh["id"] != initial["id"] or not (role == fresh["role"] == fresh["participant_role"] == "owner"):
        raise PermissionError("mixed_owner_required")
    source = await conn.fetchrow("""SELECT version,item_order,lektrus_board_document(d) AS document
        FROM board_documents d WHERE board_id=$1 FOR UPDATE""", board)
    if source is None:
        raise ValueError("mixed_document_missing")
    manifest = mixed_manifest(source["document"], normalized_order=source["item_order"])
    if manifest.stream_ink_ids:
        # A frozen import is a separate ownership boundary; never silently
        # drop or duplicate standalone legacy ink in a test stream.
        raise ValueError("mixed_legacy_ink_unmigrated")
    legacy = list(manifest.reserved_ids)
    guards = await conn.fetch("""SELECT object_id,guard_type FROM ink_vnext_object_guards
        WHERE board_id=$1 LIMIT 10001""", board)
    if len(guards) != stream["guard_count"] or {g["object_id"] for g in guards if g["guard_type"] == "nonink"} != set(legacy):
        raise ValueError("mixed_order_guard_mismatch")
    if legacy and await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM ink_vnext_strokes
        WHERE board_id=$1 AND stroke_id=ANY($2::text[]))""", board, legacy):
        raise ValueError("mixed_inventory_identity")
    rows = await conn.fetch("""SELECT stroke_id FROM ink_vnext_strokes
        WHERE board_id=$1 AND NOT erased LIMIT 10001""", board)
    if len(rows) != stream["stroke_count"]:
        raise ValueError("mixed_order_stroke_count")
    return stream["head"], stream["membership_head"], source["version"], [r["stroke_id"] for r in rows], legacy


async def publish_mixed_order(pool, board, token, order, *, expected_head, expected_version, expected_revision, automatic=False):
    """CAS publication; opt in explicitly to experimental automatic positions."""
    if type(automatic) is not bool:
        raise ValueError("mixed_order_invalid_mode")
    if not isinstance(board, UUID):
        raise ValueError("mixed_invalid_fence")
    _version(expected_head)
    _version(expected_version, 1)
    _version(expected_revision)
    if not isinstance(order, (list, tuple)) or len(order) > MAX_ITEMS:
        raise ValueError("mixed_order_capacity")
    order = tuple(order)
    async with pool.acquire() as conn, conn.transaction():
        head, membership_head, version, ink, legacy = await _locked_inventory(conn, board, token)
        if head != expected_head or version != expected_version:
            raise ValueError("mixed_inventory_fence")
        prior = await conn.fetchrow("""SELECT revision,ink_head,membership_head,legacy_version,object_order,order_slots
            FROM ink_vnext_mixed_orders WHERE board_id=$1""", board)
        revision = next_order_revision(prior, order, expected_revision=expected_revision, head=head, version=version)
        frame = make_order_frame(order, ink, legacy, head=head, version=version, revision=revision)
        slots = None
        previous_slots = None if prior is None else decode(prior["order_slots"])
        if automatic or previous_slots is not None:
            # Independent durable archive inventory, under the stream lock.
            # An erased identity alone is not evidence that Undo is available.
            rows = await conn.fetch("""SELECT s.stroke_id FROM ink_vnext_strokes s
                JOIN ink_vnext_geometry g ON g.board_id=s.board_id AND g.stroke_id=s.stroke_id
                WHERE s.board_id=$1 AND s.erased AND g.erased_by IS NOT NULL LIMIT $2""",
                board, MAX_SLOTS + 1)
            archived = [row["stroke_id"] for row in rows]
            if len(archived) > MAX_SLOTS:
                raise ValueError("mixed_slots_capacity")
            if previous_slots is not None and live_order(previous_slots) != decode(prior["object_order"]):
                raise ValueError("mixed_order_slots_corrupt")
            if automatic:
                slots = reconcile_slots(previous_slots, order, archived)
            elif archived:
                # Disabling the experimental projection must not silently
                # throw away positions of still-restorable strokes.
                raise ValueError("mixed_order_archive_mode_change")
        await conn.execute("""INSERT INTO ink_vnext_mixed_orders(board_id,revision,ink_head,legacy_version,object_order,membership_head,order_slots)
            VALUES($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb) ON CONFLICT(board_id) DO UPDATE SET
            revision=EXCLUDED.revision,ink_head=EXCLUDED.ink_head,legacy_version=EXCLUDED.legacy_version,
            object_order=EXCLUDED.object_order,membership_head=EXCLUDED.membership_head,
            order_slots=EXCLUDED.order_slots""", board, revision, head, version, json.dumps(order),
            membership_head, json.dumps(slots) if slots is not None else None)
        await conn.execute("UPDATE ink_vnext_streams SET mixed_order_auto=$2 WHERE board_id=$1", board, automatic)
        return frame


async def read_mixed_order(pool, board, token):
    """Do not return an order at a different source fence than the inventory."""
    if not isinstance(board, UUID):
        raise ValueError("mixed_invalid_fence")
    async with pool.acquire() as conn, conn.transaction():
        head, membership_head, version, ink, legacy = await _locked_inventory(conn, board, token)
        row = await conn.fetchrow("""SELECT revision,ink_head,membership_head,legacy_version,object_order
            FROM ink_vnext_mixed_orders WHERE board_id=$1""", board)
        if not order_is_current(row, head=head, membership_head=membership_head, legacy_version=version):
            raise ValueError("mixed_order_stale")
        order = row["object_order"]
        if isinstance(order, str):
            order = json.loads(order)
        return make_order_frame(order, ink, legacy, head=head, version=version, revision=row["revision"])


async def read_mixed_wire_order(conn, board, actor, *, authorize):
    """Authorized committed control-plane frame, for opted-in test readers.

    No legacy bodies, archive anchors, author IDs or private receipts leave
    this function. The owner previously validated the legacy inventory when
    publishing its exact document version. Automatic ink updates retain that
    fence; a subsequent legacy edit requires explicit republication.
    """
    if not isinstance(board, UUID) or not isinstance(actor, UUID) or not callable(authorize):
        raise ValueError("mixed_invalid_fence")
    unavailable = {"status": "unavailable", "order": None}
    async with conn.transaction(isolation="repeatable_read", readonly=True):
        await authorize(conn, board, actor)
        row = await conn.fetchrow("""SELECT s.head,s.membership_head AS current_membership,
            s.stroke_count,s.guard_count,s.writer_mode,s.mixed_order_auto,d.version,
            m.revision,m.ink_head,m.membership_head,m.legacy_version,m.object_order
            FROM ink_vnext_streams s JOIN board_documents d ON d.board_id=s.board_id
            JOIN ink_vnext_mixed_orders m ON m.board_id=s.board_id WHERE s.board_id=$1""", board)
        if (row is None or row["writer_mode"] != "isolated_test" or not row["mixed_order_auto"]
                or not order_is_current(row,head=row["head"],membership_head=row["current_membership"],
                                        legacy_version=row["version"])):
            return unavailable
        guards = await conn.fetch("""SELECT object_id,guard_type FROM ink_vnext_object_guards
            WHERE board_id=$1 LIMIT 10001""", board)
        ink = await conn.fetch("""SELECT stroke_id FROM ink_vnext_strokes
            WHERE board_id=$1 AND NOT erased LIMIT 10001""", board)
        if len(guards) != row["guard_count"] or len(ink) != row["stroke_count"]:
            return unavailable
        legacy = [g["object_id"] for g in guards if g["guard_type"] == "nonink"]
        try:
            frame = make_order_frame(decode(row["object_order"]),[i["stroke_id"] for i in ink],legacy,
                head=row["head"],version=row["version"],revision=row["revision"])
        except ValueError:
            return unavailable
        return {"status": "ready", "order": frame}
