"""Default-off application gateway for explicitly selected, frozen boards.

The embedding server must use one process, install the experimental schema
explicitly, and quiesce the legacy socket before activation. No migration,
freeze, grant issuance for a legacy writer or board selection happens here.
"""
from uuid import UUID

from ink_board_identity import create_ink_authenticator
from ink_pilot_gateway import InkPilotGateway
from ink_room_registry import InkRoomRegistry
from ink_socket import SocketIdentity
from ink_role_policy import ink_participant_capabilities


def parse_application_boards(raw):
    if not isinstance(raw, str):
        raise ValueError("invalid_application_ink_boards")
    if not raw.strip():
        return frozenset()
    values = raw.split(",")
    if len(values) > 64:
        raise ValueError("invalid_application_ink_boards")
    try:
        boards = frozenset(UUID(value.strip()) for value in values)
    except ValueError as exc:
        raise ValueError("invalid_application_ink_boards") from exc
    if len(boards) != len(values) or UUID(int=0) in boards:
        raise ValueError("invalid_application_ink_boards")
    return boards


_SHARED_OPERATIONS = frozenset(("erase", "split", "cut_circle", "cut_sweep", "cut_whole", "translate", "rotate"))
_PERSONAL_HISTORY = frozenset(("restore", "undo_cut", "undo_cut_tree", "discard_undo"))


async def authorize_application_ink(conn, board, identity, op, current, duplicate):
    """Policy for the supported pen/marker operation subset only.

    The journal checks protected/reserved IDs in the same transaction, including
    implicit cut descendants. It binds new ink to the authenticated actor,
    validates generations and restricts restoration/discard to the erasing actor.
    Shared unlocked ink may be erased/moved by a student, just as in the
    legacy policy. No generic object, metadata, lock or attachment operation is
    exposed here. Receipts never bypass fresh role or guard authorization.
    """
    _, can_write, _ = ink_participant_capabilities(identity["role"], identity["participant_role"])
    if not can_write:
        raise PermissionError("read_only")
    if op.kind in ("begin", "append", "finish"):
        if (op.kind != "begin" or duplicate) and (current is None or current["author"] != identity["id"]):
            raise PermissionError("wrong_stroke_author")
    elif op.kind not in _SHARED_OPERATIONS | _PERSONAL_HISTORY:
        raise PermissionError("unsupported_application_ink_operation")


def create_application_gateway(pool, boards, origins, *, legacy_busy, object_motion=False):
    if not boards:
        return None
    if not callable(legacy_busy) or type(object_motion) is not bool:
        raise ValueError("legacy_socket_policy_required")
    registry = InkRoomRegistry(pool, max_rooms=len(boards), max_connections=256,
                               max_room_connections=64,room_options={"object_motion":object_motion})
    authenticate = create_ink_authenticator(pool, authorize_object=authorize_application_ink,
                                            require_eligible_read=True,object_motion=object_motion)

    def exclusive(board):
        if legacy_busy(board):
            raise PermissionError("legacy_socket_still_open")

    async def bound_authenticate(board, token):
        exclusive(board)
        identity = await authenticate(board, token)
        exclusive(board)
        # An old client must never resume at the current cursor and silently
        # render frozen positions after a motion-capable test stream moved.
        # This is handshake-only, not an extra per-packet inventory scan.
        async with pool.acquire() as conn:
            if object_motion:
                ready=await conn.fetchval("""SELECT i.object_pose_index_ready AND s.object_pose_checkpoint IS NOT NULL
                    FROM ink_vnext_imports i JOIN ink_vnext_streams s USING(board_id) WHERE i.board_id=$1""",board)
                if ready is not True:
                    raise PermissionError("object_pose_checkpoint_required")
            elif await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM ink_vnext_object_poses
                    WHERE board_id=$1 AND generation>1)""",board):
                raise PermissionError("object_motion_delivery_not_enabled")
        async def read(conn, target, actor):
            exclusive(target)
            await identity.read(conn, target, actor)
        async def write(conn, target, actor, op, current, duplicate):
            exclusive(target)
            await identity.write(conn, target, actor, op, current, duplicate)
        async def authorize_motion(conn,target,actor):
            exclusive(target)
            return await identity.authorize_object_motion(conn,target,actor)
        return SocketIdentity(identity.actor, read, write, identity.seat_lease, identity.authorize_batch,
            authorize_object_motion=authorize_motion if object_motion else None)

    return InkPilotGateway(registry, boards=boards, allowed_origins=frozenset(origins),
                           authenticate=bound_authenticate, require_frozen_legacy=True)
