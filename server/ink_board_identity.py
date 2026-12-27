"""Shared identity adapter for isolated vNext ink gateways.

An embedding caller MUST supply the actual per-object write policy and
guarantee exclusive protocol ownership. This adapter does not implement
mixed-object locks or attachment rights. Seat admission is process-local,
with the gateway's registry owning the shared ledger.
Do not mount it on the production route until those boundaries exist.
"""
from contextlib import asynccontextmanager

from fastapi import HTTPException
from app import billing_seat_available, board_access, lookup_board_session, lookup_board_session_on_connection
from billing import limit_detail
from ink_socket import SocketIdentity
from ink_role_policy import ink_participant_capabilities
from ink_protocol_fence import lookup_fenced_board_session, validate_fenced_watermark


def create_ink_authenticator(pool, *, authorize_object, require_eligible_read=False, object_motion=False):
    if not callable(authorize_object) or type(require_eligible_read) is not bool or type(object_motion) is not bool:
        raise ValueError("ink_object_policy_required")

    def check_read_role(row):
        if require_eligible_read:
            _, can_write, can_observe = ink_participant_capabilities(row["role"], row["participant_role"])
            if not (can_write or can_observe):
                raise PermissionError("read_only")
            return can_write, can_observe
        return None

    async def authenticate(board, token):
        row = await lookup_board_session(pool, board, token)
        bound_capabilities = check_read_role(row)
        actor = row["id"]
        bound_seats = None

        def check_bound_role(fresh):
            # Application mounts are either writer or receive-only. A change
            # invalidates the mounted capability even if read access survives.
            # Existing fresh write authorization remains mandatory.
            if check_read_role(fresh) != bound_capabilities:
                raise PermissionError("ink_participant_capability_changed")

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
            check_bound_role(fresh)
            with seats.lease(board, actor, fresh["owner_id"], fresh["unlimited"]):
                bound_seats = seats
                try:
                    yield
                finally:
                    bound_seats = None

        def check_scope(target, uid):
            if target != board or uid != actor:
                raise PermissionError("session_mismatch")

        def check_fresh_read(fresh):
            if fresh["id"] != actor:
                raise PermissionError("session_mismatch")
            check_bound_role(fresh)
            check_seat(fresh)

        async def read(conn, target, uid):
            check_scope(target, uid)
            fresh = await lookup_board_session_on_connection(conn, target, token)
            check_fresh_read(fresh)

        async def read_fenced(conn, target, uid, epoch):
            check_scope(target, uid)
            fresh = await lookup_fenced_board_session(conn, target, token, epoch)
            check_fresh_read(fresh)
            validate_fenced_watermark(fresh, epoch)
            return {"head": fresh["head"], "checkpoint_sequence": fresh["checkpoint_sequence"]}

        async def fresh_writer(conn,target,uid,*,epoch_locked=False):
            check_scope(target, uid)
            if not epoch_locked:
                _, role = await board_access(conn, target, actor, lock=True)
            # The journal already holds FOR UPDATE OF boards in the managed
            # path. Fetch the effective role AFTER the lock on every operation,
            # including duplicate receipts. The session query checks membership,
            # guest scope, account status, readonly billing and deleted boards.
            fresh = await lookup_board_session_on_connection(conn, target, token)
            check_fresh_read(fresh)
            if epoch_locked:
                role = fresh["role"]
                # Preserve the legacy seat gate as well as the vNext seat lease.
                if (role == "editor" and not fresh["unlimited"]
                        and not billing_seat_available(target,fresh["owner_id"],actor)):
                    raise HTTPException(409, limit_detail("participants"))
            participant, can_write, _ = ink_participant_capabilities(fresh["role"], fresh["participant_role"])
            if role not in ("owner", "editor") or not can_write:
                raise PermissionError("read_only")
            # An embedding object's policy may narrow these capabilities,
            # never grant writes to explicit observer/unknown participants.
            if fresh["participant_role"] is None:
                fresh = dict(fresh)
                fresh["participant_role"] = participant
            return fresh

        async def write(conn,target,uid,op,current,duplicate):
            fresh=await fresh_writer(conn,target,uid)
            await authorize_object(conn,target,fresh,op,current,duplicate)

        async def write_epoch_locked(conn,target,uid,op,current,duplicate):
            fresh=await fresh_writer(conn,target,uid,epoch_locked=True)
            await authorize_object(conn,target,fresh,op,current,duplicate)

        async def authorize_motion(conn,target,uid):
            # Motion uses the same bound session, board lock, current
            # participant role and seat as ink; the journal checks the pose.
            if bound_seats is None:
                raise PermissionError("seat_policy_required")
            fresh=await fresh_writer(conn,target,uid)
            return fresh["role"],fresh["participant_role"]

        return SocketIdentity(actor, read, write, seat_lease,
            authorize_object_motion=authorize_motion if object_motion else None,
            read_fenced=read_fenced, authorize_retirement=fresh_writer,
            write_epoch_locked=write_epoch_locked,
            presence_meta={"user_id":str(actor),"name":str(row.get("display_name") or "Участник")[:100],
                "role":row["role"],"participant_role":row["participant_role"] or ("owner" if row["role"]=="owner" else "observer" if row["role"]=="viewer" else "student"),
                "is_admin":bool(row.get("is_admin",False))})

    return authenticate
