"""Shared identity adapter for isolated vNext ink gateways.

An embedding caller MUST supply the actual per-object write policy and
guarantee exclusive protocol ownership. This adapter does not implement
mixed-object locks or attachment rights. Seat admission is process-local,
with the gateway's registry owning the shared ledger.
Do not mount it on the production route until those boundaries exist.
"""
from contextlib import asynccontextmanager

from app import board_access, lookup_board_session, lookup_board_session_on_connection
from ink_socket import SocketIdentity


def create_ink_authenticator(pool, *, authorize_object):
    if not callable(authorize_object):
        raise ValueError("ink_object_policy_required")

    async def authenticate(board, token):
        row = await lookup_board_session(pool, board, token)
        actor = row["id"]
        bound_seats = None

        def check_seat(fresh):
            if bound_seats is not None:
                bound_seats.require(board, actor, fresh["owner_id"], fresh["unlimited"])

        @asynccontextmanager
        async def seat_lease(conn, seats):
            nonlocal bound_seats
            if bound_seats is not None:
                raise PermissionError("seat_already_bound")
            fresh = await lookup_board_session_on_connection(conn, board, token)
            if fresh["id"] != actor:
                raise PermissionError("session_mismatch")
            with seats.lease(board, actor, fresh["owner_id"], fresh["unlimited"]):
                bound_seats = seats
                try:
                    yield
                finally:
                    bound_seats = None

        def check_scope(target, uid):
            if target != board or uid != actor:
                raise PermissionError("session_mismatch")

        async def read(conn, target, uid):
            check_scope(target, uid)
            fresh = await lookup_board_session_on_connection(conn, target, token)
            if fresh["id"] != actor:
                raise PermissionError("session_mismatch")
            check_seat(fresh)

        async def write(conn, target, uid, op, current, duplicate):
            check_scope(target, uid)
            # Retain the existing board-row lock/seat admission. Read the
            # effective session role after acquiring the lock: no reliance on
            # an admission-time role or an old duplicate receipt.
            _, role = await board_access(conn, target, actor, lock=True)
            fresh = await lookup_board_session_on_connection(conn, target, token)
            if fresh["id"] != actor:
                raise PermissionError("session_mismatch")
            check_seat(fresh)
            if role not in ("owner", "editor") or fresh["role"] not in ("owner", "editor"):
                raise PermissionError("read_only")
            # Existing memberships may predate participant_role. Match the
            # live board's fallback only after both write-role checks pass.
            # Never elevate an explicit observer or an unknown role.
            if fresh["participant_role"] is None:
                fresh = dict(fresh)
                fresh["participant_role"] = "owner" if fresh["role"] == "owner" else "student"
            await authorize_object(conn, target, fresh, op, current, duplicate)

        return SocketIdentity(actor, read, write, seat_lease)

    return authenticate
