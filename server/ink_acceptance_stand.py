"""Local-only acceptance setup for the actual app, not an automated test.
Run in the isolated compose API image with the public API stopped.
No external database, production credential, deletion or export upload.
"""
import argparse
import asyncio
import os
import re
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import asyncpg
import bcrypt
import httpx

TEACHER = "teacher@ink-acceptance.invalid"
STUDENT = "student@ink-acceptance.invalid"


def scope():
    dsn = os.environ.get("DATABASE_URL", "")
    url = urlsplit(dsn)
    if (os.getenv("LEKTRUS_ACCEPTANCE_STAND") != "1"
            or url.scheme != "postgresql" or url.hostname != "db"
            or url.username != "lektrus_acceptance" or url.port != 5432
            or url.path != "/lektrus_ink_acceptance" or url.query or url.fragment):
        raise SystemExit("Not the isolated acceptance database")
    if os.getenv("LEKTRUS_ALLOWED_ORIGINS") != "https://localhost":
        raise SystemExit("Not the local acceptance origin")
    mode = os.getenv("LEKTRUS_INK_VNEXT_NEW_BOARDS", "")
    from ink_application_gateway import parse_application_boards
    if mode not in ("", "false", "true"):
        raise SystemExit("Invalid native creation mode")
    imported=parse_application_boards(os.getenv("LEKTRUS_INK_VNEXT_BOARDS", ""))
    motion=parse_application_boards(os.getenv("LEKTRUS_INK_VNEXT_OBJECT_MOTION_BOARDS", ""))
    if not motion<=imported or mode=="true" and motion!=imported:
        raise SystemExit("Mixed mode requires explicit motion admission for every imported copy")
    password = os.environ.get("LEKTRUS_ACCEPTANCE_PASSWORD", "")
    if not 16 <= len(password.encode()) <= 72:
        raise SystemExit("Use a local password of 16–72 UTF-8 bytes")
    return dsn, password


async def identity_fence(conn):
    if await conn.fetchval(
            "SELECT EXISTS(SELECT 1 FROM account_users WHERE email NOT IN ($1,$2) OR is_admin)",
            TEACHER, STUDENT):
        raise ValueError("unexpected_acceptance_accounts")


async def init(dsn, password):
    from schema import apply_schema, apply_native_release_schema
    conn = await asyncpg.connect(dsn)
    try:
        await apply_schema(conn)
        async with conn.transaction():
            await identity_fence(conn)
            # Install the same versioned schema before importing legacy
            # copies, so later mixed admission does not adopt unversioned
            # active streams. Refuse rather than mutate old test volumes.
            await apply_native_release_schema(conn)
            for email, role in ((TEACHER, "teacher"), (STUDENT, "student")):
                hashed = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
                await conn.execute("""INSERT INTO account_users
                    (id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at)
                    VALUES($1,$2,$3,$4,$4,$5,now()) ON CONFLICT(email) DO NOTHING""",
                    uuid4(), email, hashed, role, "approved" if role == "teacher" else "none")
            # Exercise real billing policy rather than increasing hard limits.
            await conn.execute("""UPDATE account_users SET subscription_plan='pro',
                subscription_until=now()+interval '1 day' WHERE email=$1 AND NOT is_admin""", TEACHER)
        print("Local schema and two test accounts ready; existing passwords were not reset.")
    finally:
        await conn.close()


async def activate(dsn, password, boards):
    # The API service must be stopped before this command. This fresh ASGI
    # instance obtains a real authenticated session without opening a socket.
    # No gateway enabled during prepare, no writes from a browser.
    # Activation runs with the public API stopped and neither gateway enabled.
    os.environ["LEKTRUS_INK_VNEXT_NEW_BOARDS"] = "false"
    os.environ["LEKTRUS_INK_VNEXT_INSTALL_SCHEMA"] = "false"
    os.environ["LEKTRUS_INK_VNEXT_BOARDS"] = ""
    os.environ["LEKTRUS_INK_VNEXT_OBJECT_MOTION_BOARDS"] = ""
    from app import app
    from ink_frozen_activation import ensure_frozen_import
    ok = []
    async with app.router.lifespan_context(app):
        pool = app.state.pool
        async with pool.acquire() as conn:
            await identity_fence(conn)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="https://localhost") as client:
            response = await client.post("/api/v1/auth/login", json={"email":TEACHER,"password":password})
            if response.status_code != 200:
                raise ValueError("acceptance_login_failed")
            auth = response.json()
            token = auth["access_token"]
            teacher = UUID(auth["user"]["id"])
            async with pool.acquire() as conn:
                student = await conn.fetchval("SELECT id FROM account_users WHERE email=$1",STUDENT)
            if student is None:
                raise ValueError("acceptance_student_missing")
            for number, board in enumerate(boards, 1):
                try:
                    async with pool.acquire() as conn, conn.transaction():
                        row = await conn.fetchrow("""SELECT b.owner_id,d.version,b.ink_vnext_native
                            FROM boards b JOIN board_documents d ON d.board_id=b.id
                            WHERE b.id=$1 FOR UPDATE OF b""", board)
                        if row is None or row["owner_id"] != teacher or row["version"] < 1 or row["ink_vnext_native"]:
                            raise ValueError("acceptance_copy_not_owned_or_empty")
                        version = row["version"]
                        created = await conn.fetchval("""INSERT INTO ink_vnext_streams(board_id)
                            VALUES($1) ON CONFLICT DO NOTHING RETURNING TRUE""", board)
                        if created:
                            await conn.execute("""INSERT INTO board_members(board_id,user_id,role,participant_role)
                                VALUES($1,$2,'editor','student') ON CONFLICT(board_id,user_id) DO NOTHING""",
                                board, student)
                        # A retry cannot re-grant a revoked seat or promote a viewer.
                        if not await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM board_members
                                WHERE board_id=$1 AND user_id=$2 AND role='editor' AND participant_role='student')""",
                                board, student):
                            raise PermissionError("acceptance_student_seat_changed")
                    changed = await ensure_frozen_import(pool, board, token, expected_version=version)
                    ok.append(str(board))
                    action = "activated" if changed else "verified existing"
                    print(f"copy {number:02}: {action} isolated_test")
                except (ValueError, PermissionError) as error:
                    reason=str(error)
                    if not re.fullmatch(r"[a-z_]{1,100}",reason):
                        reason=type(error).__name__
                    print(f"copy {number:02}: blocked: {reason}")
    print("Successful local board IDs (use only these in ACCEPTANCE_BOARDS):")
    print(",".join(ok))
    return 0 if len(ok)==len(boards) else 1


async def smoke_native(dsn, password):
    """Check the running packaged API, not an in-process substitute."""
    if os.getenv("LEKTRUS_INK_VNEXT_NEW_BOARDS") != "true":
        raise SystemExit("Native board mode is not selected")
    conn = await asyncpg.connect(dsn)
    try:
        await identity_fence(conn)
        async with httpx.AsyncClient(base_url="http://127.0.0.1:8000",timeout=15) as client:
            async def login(email):
                result = await client.post("/api/v1/auth/login",json={"email":email,"password":password})
                if result.status_code != 200:
                    raise ValueError("acceptance_login_failed")
                return {"Authorization":"Bearer "+result.json()["access_token"]}
            teacher, student = await login(TEACHER), await login(STUDENT)
            created = await client.post("/api/v1/boards",headers=teacher,json={"title":"Native acceptance smoke"})
            if created.status_code != 201:
                raise ValueError("acceptance_board_creation_failed")
            board = UUID(created.json()["id"])
            url = f"/api/v1/boards/{board}"
            invited = await client.post(url+"/invitations",headers=teacher,json={
                "email":STUDENT,"role":"editor","participant_role":"student"})
            if invited.status_code not in (200,201):
                raise ValueError("acceptance_invitation_failed")
            for role, headers in (("owner",teacher),("student",student)):
                response = await client.get(url+"/ink-vnext/entry",headers=headers)
                if response.status_code != 200:
                    raise ValueError(f"acceptance_native_entry_failed:{role}:{response.status_code}")
                grant = response.json()
                if not (grant.get("nativeBoard") is True and grant.get("canWrite") is True
                        and grant.get("objectMotion") is True
                        and grant.get("admission")=={"state":"pilot","epoch":1,"version":1}
                        and (grant.get("source") or {}).get("epoch")==1
                        and grant.get("board")==str(board)):
                    raise ValueError(f"acceptance_native_admission_failed:{role}")
            row = await conn.fetchrow("""SELECT b.ink_vnext_native,b.ink_vnext_legacy_frozen,
                s.head,s.writer_mode FROM boards b JOIN ink_vnext_streams s ON s.board_id=b.id
                WHERE b.id=$1""",board)
            if row is None or tuple(row.values()) != (True,True,1,"isolated_test"):
                raise ValueError("acceptance_native_database_state")
            if (await client.get(url+"/document?entry_protocol=true",headers=teacher)).status_code != 409:
                raise ValueError("acceptance_legacy_fence_failed")
        print(f"Packaged native board smoke PASS: {board}, owner/student, epoch 1, legacy fenced")
    finally:
        await conn.close()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="command",required=True)
    commands.add_parser("init")
    commands.add_parser("smoke-native",help="Create one disposable fresh board through the running local API")
    cutover=commands.add_parser("activate")
    cutover.add_argument("--api-stopped",action="store_true",required=True,
                         help="Confirm public API/web are stopped and browser sessions closed")
    cutover.add_argument("boards",type=UUID,nargs="+")
    args=parser.parse_args()
    dsn,password=scope()
    if args.command=="init":
        asyncio.run(init(dsn,password))
        return 0
    if args.command=="smoke-native":
        asyncio.run(smoke_native(dsn,password))
        return 0
    if not 1<=len(args.boards)<=7 or len(set(args.boards))!=len(args.boards):
        parser.error("Provide one to seven distinct imported copy IDs")
    return asyncio.run(activate(dsn,password,args.boards))


if __name__=="__main__":
    raise SystemExit(main())
