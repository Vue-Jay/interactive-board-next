"""Read-only admission state for the explicitly installed experimental schema.

Not a grant or permission to write. Missing schema, failed authorization and
inconsistent state must never cause fallback to an ordinary editor.
"""
from uuid import UUID

MAX_SEQUENCE = (1 << 53) - 1


def integer(value, minimum=0):
    return type(value) is int and minimum <= value <= MAX_SEQUENCE


def writer_admission(row, *, allow_empty_legacy=False):
    blocked = {"state": "blocked", "epoch": None, "version": None}
    if row is None:
        return blocked
    frozen, epoch, version = row["frozen"], row["epoch"], row["version"]
    if allow_empty_legacy and version is None:
        version = 0
    if type(frozen) is not bool or not integer(epoch) or not integer(version, 0 if allow_empty_legacy else 1):
        return blocked
    mode, head = row["mode"], row["head"]
    required, automatic = row["required"], row["automatic"]
    imported, ordered, staged = row["imported"], row["ordered"], row["staged"]
    stage_epoch, released, stage_head, installed = (row["stage_epoch"], row["released_epoch"],
                                                     row["stage_head"], row["installed_version"])
    if any(type(value) is not bool for value in (imported, ordered, staged)):
        return blocked
    if not staged and any(value is not None for value in (stage_epoch, released, stage_head, installed)):
        return blocked

    def state(name):
        return {"state": name, "epoch": epoch, "version": version}

    if mode is None:
        if (not frozen and epoch == 0 and not (imported or ordered or staged)
                and head is None and required is None and automatic is None):
            return state("legacy")
        return blocked
    if not integer(head) or type(required) is not bool or type(automatic) is not bool:
        return blocked
    if mode == "legacy" and not frozen and epoch == 0 and head == 0:
        if not (required or automatic or imported or ordered or staged):
            return state("legacy")
        return blocked
    if version == 0 or not frozen:
        return blocked
    if mode == "frozen" and epoch == 0 and not staged:
        if (head == 0 and not (required or automatic or imported or ordered)
                or head == 1 and required and imported and not (automatic or ordered)):
            return state("preparing")
        return blocked
    if epoch == 0 or head == 0 or not (required and automatic and imported and ordered):
        return blocked
    if not staged:
        if mode == "isolated_test":
            return state("pilot")
        if mode == "frozen":
            return state("suspended")
        return blocked
    if (mode != "frozen" or not integer(stage_epoch, 1) or not integer(stage_head, 1)
            or not integer(installed, 1) or stage_head != head):
        return blocked
    if released is None and epoch == stage_epoch and version == installed:
        return state("rollback_staged")
    if (integer(released, 1) and released == stage_epoch + 1 and epoch == released
            and version >= installed):
        return state("rollback_grant_required")
    return blocked


async def read_admission_on_connection(conn, board, *, allow_empty_legacy=False):
    # All fields from one MVCC snapshot. Do not recover from missing schema
    # by assuming that legacy is writable.
    row = await conn.fetchrow("""SELECT b.ink_vnext_legacy_frozen AS frozen,
        b.ink_vnext_pilot_epoch AS epoch,d.version,s.writer_mode AS mode,s.head,
        s.requires_pilot_epoch AS required,s.mixed_order_auto AS automatic,
        i.board_id IS NOT NULL AS imported,o.board_id IS NOT NULL AS ordered,
        r.board_id IS NOT NULL AS staged,r.epoch AS stage_epoch,r.released_epoch,
        r.ink_head AS stage_head,r.installed_version
        FROM boards b LEFT JOIN board_documents d ON d.board_id=b.id
        LEFT JOIN ink_vnext_streams s ON s.board_id=b.id
        LEFT JOIN ink_vnext_imports i ON i.board_id=b.id
        LEFT JOIN ink_vnext_mixed_orders o ON o.board_id=b.id
        LEFT JOIN ink_vnext_rollback_stages r ON r.board_id=b.id
        WHERE b.id=$1""", board)
    return writer_admission(row, allow_empty_legacy=allow_empty_legacy)


async def read_board_writer_admission(pool, board, token):
    if not isinstance(board, UUID):
        raise ValueError("invalid_pilot_board")
    from app import lookup_board_session_on_connection
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
        await lookup_board_session_on_connection(conn, board, token)
        return await read_admission_on_connection(conn, board)
