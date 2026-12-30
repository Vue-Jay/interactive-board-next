"""Lektrus self-hosted core API. Not a Supabase drop-in until migration gates pass.

Run one Uvicorn worker in the pilot: WebSocket listeners are in-process.
PostgreSQL sessions/permissions remain authoritative for every HTTP operation.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import secrets
import time
from collections import defaultdict, deque
from contextlib import AsyncExitStack, asynccontextmanager, nullcontext
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import bcrypt
import jwt
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from board_pair import PairRegistry, PairRequest
from realtime_events import EventRateLimit, InvalidLiveEvent, LiveFrameReader, validate_live_event
from document_delta import (
    DeltaHistory, MAX_DELTA_BYTES, apply_delta, item_map, encode as encode_delta,
    encoded_bytes, document_bytes_from_parts, expand_point_edits, student_ink_delta_keys, student_object_delta_keys,
    independent_ink_keys, rebase_disjoint_ink, MAX_CUT_BASE_BYTES, MAX_CUT_BASE_ITEMS, encode_cut_base, replay_cut_base,
)
from legacy_ink_rebase import rebase_overlapping_erase
from sticky_disjoint_rebase import sticky_candidate_key, disjoint_sticky_candidate, ink_conflict_shape
from sticky_mixed_rebase import mixed_sticky_key, mixed_sticky_candidate, last_tail_shape, actor_tail_chain_proven
from schema import apply_schema
from billing import MESSAGES, limit_detail, make_billing_router
from finance import make_finance_router
from fastapi.responses import JSONResponse, Response
from board_history import ensure_baseline, record_revision, make_history_router, ink_history_group, run_history_compactor, HistoryPruneQueue, load_small_cut_base
from ink_board_metadata import read_metadata as read_vnext_metadata, save_metadata as save_vnext_metadata
from board_sync_journal import write_sync_events, SyncJournalBatch, read_sync_events, server_sync_journal, export_metadata, SyncTraceEnvelope, TRACE_KINDS, read_vnext_export_state
import attachment_approvals as approvals
from board_visits import make_visit_router
from feedback_mail import run_feedback_mail
from telegram_editor import telegram_enabled, run_telegram_editor, make_telegram_router
from android_updates import router as android_updates_router, run_android_release_mirror, android_release_mirror_enabled

ISSUER = "lektrus-selfhost"
AUDIENCE = "lektrus"
ACCESS_SECONDS = 900
REFRESH_DAYS = 30
MAX_DOCUMENT_BYTES = 24 * 1024 * 1024
MAX_DOCUMENT_ITEMS = 10_000


class DatabaseUnavailable(RuntimeError):
    """The driver could not establish a connection to the database."""


DATABASE_UNAVAILABLE_ERRORS = (
    DatabaseUnavailable, asyncpg.PostgresConnectionError,
    asyncpg.CannotConnectNowError, asyncpg.TooManyConnectionsError,
)
DATABASE_UNAVAILABLE_MESSAGE = "База данных временно недоступна."


async def connect_database(*args, **kwargs):
    try:
        return await asyncpg.connect(*args, **kwargs)
    except (OSError, TimeoutError) as exc:
        # Only tag transport failures at the PostgreSQL connect boundary.
        # An unrelated refused connection elsewhere must not be a DB error.
        raise DatabaseUnavailable(DATABASE_UNAVAILABLE_MESSAGE) from exc


class DatabaseAvailabilityMiddleware:
    """Return a retryable failure even when maintenance/auth cannot reach PostgreSQL."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        response_started = False

        async def send_with_status(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, send_with_status)
        except DATABASE_UNAVAILABLE_ERRORS:
            if response_started:
                raise
            response = JSONResponse(
                {"detail": DATABASE_UNAVAILABLE_MESSAGE, "code": "database_unavailable"},
                status_code=503, headers={"Retry-After": "2", "Cache-Control": "no-store"},
            )
            await response(scope, receive, send)

def setting(name: str) -> str:
    value = os.getenv(name, "")
    if not value:
        raise RuntimeError(f"Required server setting {name} is missing")
    return value

def jwt_secret() -> str:
    value = setting("LEKTRUS_JWT_SECRET")
    if len(value.encode()) < 32:
        raise RuntimeError("LEKTRUS_JWT_SECRET must contain at least 32 bytes")
    return value

def allowed_origins() -> list[str]:
    # Capacitor bundles are served from exact local origins. The API and
    # WebSocket handlers still require valid bearer/session credentials.
    configured = (x.strip().rstrip("/") for setting_name in (
        "LEKTRUS_ALLOWED_ORIGINS", "LEKTRUS_DEPLOYMENT_ORIGINS"
    ) for x in os.getenv(setting_name, "").split(",") if x.strip())
    return list(dict.fromkeys([*configured, "https://localhost", "capacitor://localhost"]))

from board_engine import unified_only, require_unified

# Route registration and startup must agree for the entire process lifetime.
UNIFIED_ONLY = unified_only()


@asynccontextmanager
async def lifespan(app: FastAPI):
    jwt_secret()
    setting("DATABASE_URL")
    app.state.pool = await asyncpg.create_pool(
        dsn=setting("DATABASE_URL"), min_size=1, max_size=5, command_timeout=20,
        connect=connect_database
    )
    app.state.document_deltas = DeltaHistory()
    app.state.history_prune_queue = HistoryPruneQueue()
    app.state.live_transport_closes = set()
    app.state.feedback_mail_wakeup = asyncio.Event()
    mail_task = None
    telegram_task = None
    android_mirror_task = None
    guest_cleanup_task = None
    history_compactor_task = None
    ink_reaper_task = None
    app.state.ink_vnext_gateway = None
    try:
        async with app.state.pool.acquire() as conn:
            if os.getenv("LEKTRUS_APPLY_SCHEMA") == "true":
                await apply_schema(conn)
            else:
                await conn.fetchval("SELECT 1")
        ink_setting = os.getenv("LEKTRUS_INK_VNEXT_BOARDS", "")
        motion_setting = os.getenv("LEKTRUS_INK_VNEXT_OBJECT_MOTION_BOARDS", "")
        native_setting=os.getenv("LEKTRUS_INK_VNEXT_NEW_BOARDS","")
        if native_setting not in ("","false","true"):
            raise ValueError("invalid_native_gateway_scope")
        native_boards=native_setting=="true"
        # Pause only admission of newly created boards. Existing native
        # boards must retain their gateway and exclusive durable writer.
        pause_creation=os.getenv("LEKTRUS_INK_VNEXT_PAUSE_NEW_BOARDS","")
        if pause_creation not in ("","false","true") or (pause_creation=="true" and not native_boards):
            raise ValueError("native_creation_pause_requires_gateway")
        app.state.ink_vnext_creation_paused=pause_creation=="true"
        install_native=os.getenv("LEKTRUS_INK_VNEXT_INSTALL_SCHEMA","")
        if install_native not in ("","false","true") or install_native=="true" and (
                not native_boards or os.getenv("LEKTRUS_APPLY_SCHEMA")!="true"):
            raise ValueError("native_release_schema_requires_explicit_scope")
        if install_native=="true":
            from schema import apply_native_release_schema
            async with app.state.pool.acquire() as conn:
                await apply_native_release_schema(conn)
        if motion_setting.strip() and not ink_setting.strip():
            raise ValueError("object_motion_board_not_allowlisted")
        if UNIFIED_ONLY and (not native_boards or ink_setting.strip() or motion_setting.strip() or pause_creation=="true"):
            raise ValueError("unified_board_requires_native_creation")
        if ink_setting.strip() or native_boards:
            from ink_application_gateway import parse_application_boards, create_application_gateway
            ink_boards = parse_application_boards(ink_setting)
            motion_boards = parse_application_boards(motion_setting)
            if not motion_boards<=ink_boards:
                raise ValueError("object_motion_board_not_allowlisted")
            if native_boards and motion_boards!=ink_boards:
                raise ValueError("mixed_gateway_requires_imported_motion")
            # Without the explicit versioned installer opt-in, an enabled
            # service must have its schema preinstalled. Fail closed otherwise.
            async with app.state.pool.acquire() as conn:
                await conn.fetchval("SELECT ink_vnext_pilot_epoch FROM boards LIMIT 1")
                await conn.fetchval("SELECT count(*) FROM ink_vnext_streams WHERE FALSE")
                await conn.fetchval("SELECT count(*) FROM ink_vnext_rollback_stages WHERE FALSE")
                if native_boards:
                    await conn.fetchval("SELECT ink_vnext_native FROM boards LIMIT 1")
                    await conn.fetchval("SELECT count(*) FROM board_migration_admissions WHERE FALSE")
                if UNIFIED_ONLY:
                    await require_unified(conn)
            app.state.ink_vnext_gateway = create_application_gateway(
                app.state.pool, ink_boards, allowed_origins(),
                legacy_busy=lambda board: bool(_subscribers.get(board)),object_motion_boards=motion_boards,
                new_boards=native_boards,persistent_imports=native_boards)
            async def reap_ink_rooms():
                while True:
                    await asyncio.sleep(30)
                    await app.state.ink_vnext_gateway.reap_idle()
            ink_reaper_task = asyncio.create_task(reap_ink_rooms())
        if os.getenv("LEKTRUS_SMTP_HOST", "").strip():
            mail_task = asyncio.create_task(run_feedback_mail(app.state.pool, app.state.feedback_mail_wakeup))
        if telegram_enabled():
            telegram_task = asyncio.create_task(run_telegram_editor(app.state.pool))
        # Only the dedicated persistent release cache is proactively populated.
        # Ordinary local/test API instances do not poll the public release host.
        if android_release_mirror_enabled():
            android_mirror_task = asyncio.create_task(run_android_release_mirror())
        from share_links import run_guest_cleanup
        guest_cleanup_task = asyncio.create_task(run_guest_cleanup(app.state.pool))
        history_compactor_task = asyncio.create_task(run_history_compactor(app.state.pool, app.state.history_prune_queue))
        yield
    finally:
        if ink_reaper_task:
            ink_reaper_task.cancel()
            await asyncio.gather(ink_reaper_task, return_exceptions=True)
        if app.state.ink_vnext_gateway is not None:
            await app.state.ink_vnext_gateway.aclose()
            app.state.ink_vnext_gateway = None
        if history_compactor_task:
            history_compactor_task.cancel()
            await asyncio.gather(history_compactor_task, return_exceptions=True)
        if guest_cleanup_task:
            guest_cleanup_task.cancel()
            await asyncio.gather(guest_cleanup_task, return_exceptions=True)
        if android_mirror_task:
            android_mirror_task.cancel()
            await asyncio.gather(android_mirror_task, return_exceptions=True)
        if telegram_task:
            telegram_task.cancel()
            await asyncio.gather(telegram_task, return_exceptions=True)
        if mail_task:
            mail_task.cancel()
            await asyncio.gather(mail_task, return_exceptions=True)
        transport_closes = tuple(app.state.live_transport_closes)
        if transport_closes:
            for task in transport_closes:
                task.cancel()
            await asyncio.gather(*transport_closes, return_exceptions=True)
        await server_sync_journal(app).close()
        await app.state.pool.close()

app = FastAPI(
    title="Lektrus API (migration pilot)",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan
)
app.include_router(android_updates_router)


def legacy_route(register):
    # No route for old writes, events or rollback grants after cutover.
    return (lambda handler: handler) if UNIFIED_ONLY else register


@app.exception_handler(asyncpg.PostgresError)
async def handle_database_error(request: Request, exc: asyncpg.PostgresError):
    if exc.sqlstate == 'PT409' and isinstance(exc.message, str):
        resource = exc.message.removeprefix('LEKTRUS_PLAN:')
        if resource in MESSAGES:
            return JSONResponse(status_code=409, content={'detail': limit_detail(resource)})
    raise exc




class SlowRequestLogger:
    """Measure completed HTTP requests using route patterns, never request URLs.

    ASGI wrapping does not read request bodies, alter responses, or wrap the
    long-lived WebSocket connections. Non-HTTP traffic is passed through.
    """

    def __init__(self, app, threshold_ms: int = 1000):
        self.app = app
        self.threshold_ms = threshold_ms

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started = time.perf_counter()
        status = 500

        async def capture_status(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = int(message["status"])
            await send(message)

        try:
            await self.app(scope, receive, capture_status)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000)
            if duration_ms >= self.threshold_ms:
                # FastAPI/Starlette populate "route" with the template; never
                # log scope["path"], query strings, headers or response bodies.
                route = scope.get("route")
                pattern = getattr(route, "path", "unmatched")
                logging.getLogger("lektrus.slow_http").warning(
                    "Slow HTTP %s %s status=%d duration_ms=%d",
                    scope.get("method", "?"), pattern, status, duration_ms
                )


app.add_middleware(SlowRequestLogger)

def error(status: int, message: str):
    raise HTTPException(status_code=status, detail=message)

def jwt_claims(token: str) -> dict[str, Any]:
    try:
        data = jwt.decode(
            token, jwt_secret(), algorithms=["HS256"], audience=AUDIENCE,
            issuer=ISSUER, options={"require": ["sub", "sid", "exp", "iat"]},
        )
        UUID(data["sub"])
        UUID(data["sid"])
        return data
    except (jwt.PyJWTError, ValueError, KeyError, TypeError):
        error(401, "Сессия недействительна. Войдите снова.")

def account_view(row: asyncpg.Record) -> dict[str, Any]:
    guest_board = row.get("guest_board_id")
    return {
        "id": str(row["id"]),
        "email": "" if guest_board else row["email"],
        "guest_board_id": str(guest_board) if guest_board else None,
        "user_metadata": {
            "display_name": row["display_name"],
            "first_name": row["first_name"],
            "last_name": row["last_name"],
        },
        "account_role": row["account_role"],
        "teacher_status": row["teacher_status"],
        "is_admin": row["is_admin"],
        "requested_at": row["teacher_requested_at"].isoformat() if row.get("teacher_requested_at") else None,
        "reviewed_at": row["teacher_reviewed_at"].isoformat() if row.get("teacher_reviewed_at") else None,
        "subscription_plan": "pro" if row["subscription_plan"] == "pro" and row["subscription_until"] and row["subscription_until"] > datetime.now(timezone.utc) else "free",
        "subscription_until": row["subscription_until"].isoformat() if row["subscription_until"] else None,
    }

async def lookup_session(pool: asyncpg.Pool, token: str) -> asyncpg.Record:
    claims = jwt_claims(token)
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """SELECT u.id,u.email,u.password_hash,u.display_name,u.first_name,
                      u.last_name,u.account_role,u.teacher_status,u.is_admin,
                      u.teacher_requested_at,u.teacher_reviewed_at,
                      u.subscription_plan,u.subscription_until,u.guest_board_id,u.guest_expires_at
                 FROM account_users u JOIN account_sessions s ON s.user_id=u.id
                WHERE u.id=$1 AND s.id=$2
                  AND s.revoked_at IS NULL AND s.expires_at>now()
                  AND (u.email_confirmed_at IS NOT NULL OR u.guest_expires_at>now())
                  AND (u.guest_board_id IS NULL OR u.guest_expires_at>now())""",
            UUID(claims["sub"]), UUID(claims["sid"]),
        )
    if row is None:
        error(401, "Сессия завершена. Войдите снова.")
    return row

async def current_user(request: Request, authorization: str | None = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        error(401, "Требуется авторизация.")
    user = await lookup_session(request.app.state.pool, authorization[7:])
    if user["guest_board_id"] is not None:
        # Default deny: guest tokens cannot reach account, education, other
        # board, share-link, admin or private-chat endpoints.
        path = request.scope["route"].path
        board_paths = {
            "/api/v1/boards/{board_id}", "/api/v1/boards/{board_id}/document",
            "/api/v1/boards/{board_id}/assets", "/api/v1/boards/{board_id}/assets/{asset_id}",
            "/api/v1/boards/{board_id}/comments", "/api/v1/boards/{board_id}/comment-participants",
            "/api/v1/boards/{board_id}/visits", "/api/v1/boards/{board_id}/ink-vnext/metadata",
        }
        # Bind guest requests to the invited board before the endpoint checks
        # participant capabilities. Journal reads remain administrator-only.
        board_requests = {
            ("GET", "/api/v1/boards/{board_id}/ink-vnext/presence"),
            ("GET", "/api/v1/boards/{board_id}/attachment-requests"),
            ("POST", "/api/v1/boards/{board_id}/attachment-requests"),
            ("POST", "/api/v1/boards/{board_id}/sync-journal"),
        }
        if path in board_paths or (request.method, path) in board_requests:
            if str(request.path_params.get("board_id")) != str(user["guest_board_id"]):
                error(404, "Доска не найдена.")
        elif path not in {"/api/v1/auth/me", "/api/v1/comments/{comment_id}"}:
            error(403, "Гостевой доступ ограничен приглашённой доской.")
    return user

def access_token(user_id: UUID, session_id: UUID) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {"sub": str(user_id), "sid": str(session_id), "iss": ISSUER,
         "aud": AUDIENCE, "iat": now, "exp": now + timedelta(seconds=ACCESS_SECONDS)},
        jwt_secret(), algorithm="HS256",
    )

def refresh_sha(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()

async def issue_tokens(conn: asyncpg.Connection, user: asyncpg.Record) -> dict[str, Any]:
    session_id = uuid4()
    refresh = secrets.token_urlsafe(48)
    await conn.execute(
        """INSERT INTO account_sessions(id,user_id,refresh_sha256,expires_at)
           VALUES($1,$2,$3,LEAST(now()+interval '30 days',COALESCE($4::timestamptz,now()+interval '30 days')))""",
        session_id, user["id"], refresh_sha(refresh), user.get("guest_expires_at")
    )
    return {
        "access_token": access_token(user["id"], session_id),
        "refresh_token": refresh,
        "token_type": "bearer",
        "expires_in": ACCESS_SECONDS,
        "user": account_view(user),
    }

class LoginInput(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=200)

class RefreshInput(BaseModel):
    refresh_token: str = Field(min_length=32, max_length=256)

class NewBoardInput(BaseModel):
    title: str = Field(default="Новая доска", min_length=1, max_length=160)
    is_pilot: bool = False

class UpdateBoardInput(BaseModel):
    title: str = Field(min_length=1, max_length=160)

class SaveDocumentInput(BaseModel):
    expected_version: int = Field(ge=0)
    document: dict[str, Any]

class PatchDocumentInput(BaseModel):
    expected_version: int = Field(ge=1)
    delta: dict[str, Any]

_login_attempts: dict[str, deque[float]] = defaultdict(deque)

def login_rate_limit(email: str):
    # Single-process pilot limit; put persistent rate limiting at the reverse
    # proxy before enabling public registration or high-volume access.
    attempts = _login_attempts[email]
    now = time.monotonic()
    while attempts and now - attempts[0] > 600:
        attempts.popleft()
    if len(attempts) >= 8:
        error(429, "Слишком много попыток. Попробуйте позже.")
    attempts.append(now)

@app.get("/api/v1/health")
async def health(request: Request):
    try:
        async with request.app.state.pool.acquire() as conn:
            await conn.fetchval("SELECT 1")
    except Exception:
        error(503, "База данных недоступна.")
    return {"ok": True, "service": "lektrus-selfhost"}

# Distinct from the existing connectivity endpoint: an external router
# must not send writes to a reachable but read-only PostgreSQL standby.
# No credentials, storage paths or database error details leave this route.
@app.get("/api/v1/ready")
async def readiness(request: Request):
    ready = False
    try:
        async with asyncio.timeout(3):
            async with request.app.state.pool.acquire(timeout=2) as conn:
                writable = await conn.fetchval(
                    "SELECT NOT pg_is_in_recovery() AND current_setting('transaction_read_only') = 'off'"
                )
            root = os.getenv("LEKTRUS_ASSETS_DIR", "").strip()
            ready = bool(writable and os.path.isabs(root) and os.path.isdir(root)
                         and os.access(root, os.R_OK | os.W_OK | os.X_OK))
    except (TimeoutError, OSError, asyncpg.PostgresError, DatabaseUnavailable, AttributeError):
        pass
    return JSONResponse({"ok": ready, "service": "lektrus-selfhost"},
                        status_code=200 if ready else 503,
                        headers={"Cache-Control": "no-store"})

@app.post("/api/v1/auth/login")
async def login(data: LoginInput, request: Request):
    email = data.email.strip().lower()
    login_rate_limit(email)
    pool = request.app.state.pool
    async with pool.acquire() as conn:
        user = await conn.fetchrow(
            """SELECT id,email,password_hash,display_name,first_name,last_name,
                      account_role,teacher_status,is_admin,teacher_requested_at,
                      teacher_reviewed_at,subscription_plan,subscription_until
                 FROM account_users
                WHERE email=$1 AND email_confirmed_at IS NOT NULL AND guest_board_id IS NULL""", email
        )
        valid = bool(user) and await asyncio.to_thread(
            bcrypt.checkpw, data.password.encode(), user["password_hash"].encode()
        )
        if not valid:
            error(401, "Неверный email или пароль.")
        return await issue_tokens(conn, user)

@app.post("/api/v1/auth/refresh")
async def refresh(data: RefreshInput, request: Request):
    pool = request.app.state.pool
    async with pool.acquire() as conn:
        async with conn.transaction():
            session = await conn.fetchrow(
                """SELECT id,user_id FROM account_sessions
                   WHERE refresh_sha256=$1 AND revoked_at IS NULL
                     AND expires_at>now() FOR UPDATE""",
                refresh_sha(data.refresh_token),
            )
            if session is None:
                error(401, "Сессия истекла или уже обновлена.")
            user = await conn.fetchrow(
                """SELECT id,email,password_hash,display_name,first_name,last_name,
                          account_role,teacher_status,is_admin,teacher_requested_at,
                          teacher_reviewed_at,subscription_plan,subscription_until,guest_board_id,guest_expires_at
                   FROM account_users
                   WHERE id=$1 AND (email_confirmed_at IS NOT NULL OR guest_expires_at>now())
                   AND (guest_board_id IS NULL OR guest_expires_at>now())""",
                session["user_id"],
            )
            if user is None:
                error(401, "Аккаунт недоступен.")
            await conn.execute(
                "UPDATE account_sessions SET revoked_at=now() WHERE id=$1",
                session["id"],
            )
            return await issue_tokens(conn, user)

@app.post("/api/v1/auth/logout")
async def logout(request: Request, authorization: str | None = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        error(401, "Требуется авторизация.")
    claims = jwt_claims(authorization[7:])
    # Idempotent logout for validly signed tokens.
    async with request.app.state.pool.acquire() as conn:
        await conn.execute(
            "UPDATE account_sessions SET revoked_at=now() WHERE id=$1 AND user_id=$2",
            UUID(claims["sid"]), UUID(claims["sub"]),
        )
        await conn.execute("""UPDATE board_visits SET left_at=LEAST(now(),last_seen+interval '120 seconds')
            WHERE user_id=$1 AND left_at IS NULL AND EXISTS
            (SELECT 1 FROM account_users WHERE id=$1 AND guest_board_id IS NOT NULL)""", UUID(claims["sub"]))
    return {"ok": True}

@app.get("/api/v1/auth/me")
async def me(user=Depends(current_user)):
    return account_view(user)

from maintenance import install_maintenance
install_maintenance(app, lookup_session, current_user)
app.add_middleware(DatabaseAvailabilityMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(),
    allow_credentials=False,
    allow_methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-File-Name", "X-Material-Title", "X-Material-Folder", "X-Lektrus-Rollback-Grant"],
)


def billing_seat_available(board_id: UUID, owner: UUID, actor: UUID) -> bool:
    if actor == owner:
        return True
    peers = []
    for peer_token in _subscribers.get(board_id, {}).values():
        try:
            peer = jwt_claims(peer_token)["sub"]
        except HTTPException:
            continue
        if peer != str(owner) and peer not in peers:
            peers.append(peer)
    return str(actor) in peers[:5] if len(peers)>=5 else True


async def board_access(conn: asyncpg.Connection, board_id: UUID, user_id: UUID,
                       lock: bool = False, *, entry_protocol: bool = False):
    # Board row lock serializes the initial save against concurrent clients.
    suffix = " FOR UPDATE" if lock else ""
    # Only ordinary board entry needs protocol discovery. Keep the existing
    # per-operation authorization query unchanged and support pre-fence DBs.
    protocol_columns = (",to_jsonb(boards) ? 'ink_vnext_legacy_frozen' AS has_ink_fence"
                        ",to_jsonb(boards) ? 'ink_vnext_pilot_epoch' AS has_ink_epoch"
                        ",COALESCE((to_jsonb(boards)->>'ink_vnext_native')::boolean,false) AS native_ink") if entry_protocol else ""
    board = await conn.fetchrow(
        "SELECT id,owner_id,title,created_at,updated_at,deleted_at,is_pilot"
        + protocol_columns + " FROM boards WHERE id=$1" + suffix, board_id,
    )
    if board is None or board["deleted_at"] is not None:
        error(404, "Доска не найдена.")
    if board["owner_id"] == user_id:
        return board, "owner"
    account = await conn.fetchrow(
        "SELECT is_admin,guest_board_id,guest_expires_at>now() AS guest_active FROM account_users WHERE id=$1", user_id
    )
    if account and account["guest_board_id"] is not None and (
        account["guest_board_id"] != board_id or not account["guest_active"]):
        error(404, "Доска не найдена.")
    if account and account["is_admin"]:
        return board, "viewer"
    role = await conn.fetchval(
        "SELECT role FROM board_members WHERE board_id=$1 AND user_id=$2",
        board_id, user_id,
    )
    if role not in ("editor", "viewer"):
        # Do not reveal whether the board ID exists to outsiders.
        error(404, "Доска не найдена.")
    if lock and not billing_seat_available(board_id, board["owner_id"], user_id) and not await conn.fetchval("SELECT billing_unlimited($1)",board["owner_id"]):
        raise HTTPException(409, limit_detail("participants"))
    return board, role

async def board_participant(conn, board_id, user, role):
    if role == "owner":
        return "owner"
    if role == "viewer":
        return "observer"
    participant = await conn.fetchval(
        "SELECT participant_role FROM board_members WHERE board_id=$1 AND user_id=$2", board_id, user["id"]
    )
    if participant == "co_teacher" and (user["account_role"] != "teacher" or user["teacher_status"] != "approved"):
        return "student"
    return participant


def can_edit_board_metadata(user, participant):
    return bool(user["is_admin"] or participant in ("owner", "co_teacher"))


def board_view(row, role: str, participant: str | None = None, plan_read_only: bool = False) -> dict[str, Any]:
    return {
        "id": str(row["id"]), "owner_id": str(row["owner_id"]),
        "title": row["title"], "role": role, "plan_read_only": bool(row.get("plan_read_only", plan_read_only)),
        "participant_role": participant or ("owner" if role == "owner" else "observer" if role == "viewer" else "student"),
        "created_at": row["created_at"].isoformat(),
        "updated_at": row["updated_at"].isoformat(),
        "deleted_at": row["deleted_at"].isoformat() if row["deleted_at"] else None,
    }

@app.get("/api/v1/boards")
async def list_boards(request: Request, user=Depends(current_user)):
    async with request.app.state.pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT b.id,b.owner_id,b.title,b.created_at,b.updated_at,b.deleted_at,
                      billing_readonly(b.id) AND NOT $3::boolean AS plan_read_only,
                      CASE WHEN b.owner_id=$1 THEN 'owner' ELSE m.role END AS role,
                      CASE WHEN b.owner_id=$1 THEN 'owner'
                           WHEN m.role='viewer' THEN 'observer'
                           WHEN m.participant_role='co_teacher' AND $2::boolean THEN 'co_teacher'
                           ELSE 'student' END AS participant_role
                 FROM boards b LEFT JOIN board_members m
                   ON m.board_id=b.id AND m.user_id=$1
                WHERE b.deleted_at IS NULL
                  AND (b.owner_id=$1 OR m.user_id IS NOT NULL)
                ORDER BY b.updated_at DESC LIMIT 500""", user["id"],
            user["account_role"] == "teacher" and user["teacher_status"] == "approved", user["is_admin"],
        )
    return [board_view(row, row["role"], row["participant_role"]) for row in rows]

@app.post("/api/v1/boards", status_code=201)
async def create_board(data: NewBoardInput, request: Request,
                       user=Depends(current_user)):
    gateway=getattr(request.app.state,"ink_vnext_gateway",None)
    if UNIFIED_ONLY and (data.is_pilot or gateway is None or not gateway.new_boards or request.app.state.ink_vnext_creation_paused):
        error(409,"Нельзя создать доску без единого журнала.")
    async with request.app.state.pool.acquire() as conn, conn.transaction():
        row = await conn.fetchrow(
            """INSERT INTO boards(id,owner_id,title,is_pilot) VALUES($1,$2,$3,$4)
               RETURNING id,owner_id,title,created_at,updated_at,deleted_at""",
            uuid4(), user["id"], data.title.strip(), data.is_pilot,
        )
        if (gateway is not None and gateway.new_boards and not data.is_pilot
                and not request.app.state.ink_vnext_creation_paused):
            from ink_native_creation import initialize_native_board
            await initialize_native_board(conn,row["id"],user["id"],row["title"])
            return dict(board_view(row, "owner"),native_created=True)
    return board_view(row, "owner")

@app.get("/api/v1/boards/trash")
async def list_trashed_boards(request: Request, user=Depends(current_user)):
    async with request.app.state.pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT id,owner_id,title,created_at,updated_at,deleted_at
                 FROM boards WHERE owner_id=$1 AND deleted_at IS NOT NULL
                ORDER BY deleted_at DESC LIMIT 500""", user["id"],
        )
    return [board_view(row, "owner") for row in rows]

@app.post("/api/v1/boards/{board_id}/restore")
async def restore_trashed_board(board_id: UUID, request: Request, user=Depends(current_user)):
    async with request.app.state.pool.acquire() as conn:
        row = await conn.fetchrow(
            """UPDATE boards SET deleted_at=NULL,updated_at=now()
                WHERE id=$1 AND owner_id=$2 AND deleted_at IS NOT NULL
                RETURNING id,owner_id,title,created_at,updated_at,deleted_at""",
            board_id, user["id"],
        )
        if row is None:
            error(404, "Доска в корзине не найдена.")
    return board_view(row, "owner")

class PermanentBoardDeleteInput(BaseModel):
    confirmation: str = Field(min_length=1, max_length=160)

@app.post("/api/v1/boards/{board_id}/permanent-delete")
async def permanently_delete_board(board_id: UUID, data: PermanentBoardDeleteInput,
                                   request: Request, user=Depends(current_user)):
    from assets import assets_root, file_path
    async with request.app.state.pool.acquire() as conn:
        async with conn.transaction():
            board = await conn.fetchrow(
                "SELECT title FROM boards WHERE id=$1 AND owner_id=$2 AND deleted_at IS NOT NULL FOR UPDATE",
                board_id, user["id"],
            )
            if board is None:
                error(404, "Доска в корзине не найдена.")
            if data.confirmation != board["title"]:
                error(400, "Название доски не совпадает.")
            files = await conn.fetch("SELECT storage_name FROM board_assets WHERE board_id=$1", board_id)
            await conn.execute("DELETE FROM boards WHERE id=$1", board_id)
    # Remove only server-generated paths after the SQL transaction commits.
    # Personal templates own independent snapshots and are not affected.
    deleted, pending = 0, 0
    for row in files:
        try:
            await asyncio.to_thread(file_path(assets_root(), board_id, row["storage_name"]).unlink, missing_ok=True)
            deleted += 1
        except (OSError, RuntimeError):
            pending += 1
            logging.getLogger("lektrus.assets").warning("Private board asset cleanup pending for %s", board_id)
    return {"deleted_assets": deleted, "files_pending": pending}

@app.get("/api/v1/boards/{board_id}")
async def get_board(board_id: UUID, request: Request, user=Depends(current_user)):
    async with request.app.state.pool.acquire() as conn:
        board, role = await board_access(conn, board_id, user["id"])
        participant = await board_participant(conn, board_id, user, role)
        return board_view(board, role, participant, not user["is_admin"] and await conn.fetchval("SELECT billing_readonly($1)", board_id))


async def set_shared_board_metadata(board_id: UUID, request: Request, user, changes):
    # Direct catalogue changes must update an existing document revision too.
    # Use the ordinary version-checked save path, not an unversioned JSON overwrite.
    async with request.app.state.pool.acquire() as conn:
        async with conn.transaction():
            board, role = await board_access(conn, board_id, user["id"], lock=True)
            participant = await board_participant(conn, board_id, user, role)
            if not can_edit_board_metadata(user, participant):
                error(403, "Название и предмет доступны владельцу, сопреподавателю и администратору.")
            if not user["is_admin"] and await conn.fetchval("SELECT billing_readonly($1)", board_id):
                error(403, "Доска доступна только для просмотра.")
            frozen=await conn.fetchval("SELECT COALESCE((to_jsonb(b)->>\'ink_vnext_legacy_frozen\')::boolean,false) FROM boards b WHERE id=$1",board_id)
            if frozen:
                from ink_protocol_fence import read_pilot_epoch
                try: await read_pilot_epoch(conn,board_id)
                except PermissionError: error(409,"Новый режим синхронизации недоступен.")
                await save_vnext_metadata(conn,board_id,changes,can_background=role=="owner")
                updated=await conn.fetchrow("SELECT id,owner_id,title,created_at,updated_at,deleted_at FROM boards WHERE id=$1",board_id)
                return board_view(updated,role,participant)
            version = await conn.fetchval("SELECT version FROM board_documents WHERE board_id=$1", board_id)
            if version is None:
                # Do not initialize the document here: template imports and
                # first-open creation expect version zero on an empty board.
                if "title" in changes:
                    await conn.execute("UPDATE boards SET title=$2,updated_at=now() WHERE id=$1", board_id, changes["title"])
                if "subject" in changes:
                    await conn.execute("""INSERT INTO board_organization(board_id,subject) VALUES($1,$2)
                        ON CONFLICT(board_id) DO UPDATE SET subject=excluded.subject,updated_at=now()""",board_id,changes["subject"])
    if version is not None:
        await persist_document(board_id, version, request, user, True, delta={"set":changes})
    async with request.app.state.pool.acquire() as conn:
        board, role = await board_access(conn, board_id, user["id"])
        participant = await board_participant(conn, board_id, user, role)
        return board_view(board, role, participant)


@app.patch("/api/v1/boards/{board_id}")
async def update_board(board_id: UUID, data: UpdateBoardInput,
                       request: Request, user=Depends(current_user)):
    title = data.title.strip()
    if not title:
        error(422, "Укажите название доски.")
    return await set_shared_board_metadata(board_id, request, user, {"title":title})

@app.delete("/api/v1/boards/{board_id}")
async def trash_board(board_id: UUID, request: Request,
                      user=Depends(current_user)):
    async with request.app.state.pool.acquire() as conn:
        async with conn.transaction():
            _, role = await board_access(conn, board_id, user["id"], lock=True)
            if role != "owner":
                error(403, "Только владелец может переместить доску в корзину.")
            await conn.execute(
                "UPDATE boards SET deleted_at=now(),updated_at=now() WHERE id=$1",
                board_id,
            )
    return {"ok": True}


def document_view(row, board_id: UUID, extra=None):
    if row is None:
        return {"board_id": str(board_id), "document": None,
                "version": 0, "updated_at": None, "updated_by": None, **(extra or {})}
    envelope = {
        "board_id": str(board_id),
        "version": row["version"],
        "updated_at": row["updated_at"].isoformat(),
        "updated_by": str(row["updated_by"]) if row["updated_by"] is not None else None,
        **(extra or {}),
    }
    value = row["document"]
    if isinstance(value, str):
        # asyncpg returns PostgreSQL JSONB as already-validated JSON text.
        # Avoid parsing millions of point coordinates into Python objects,
        # walking them again in FastAPI's encoder, and re-encoding them on
        # the event loop. Only the small trusted envelope needs encoding.
        return Response(content='{"document":'+value+','+encode_delta(envelope)[1:],
                        media_type="application/json")
    # Keep compatibility with decoded JSON codecs/test drivers.
    return {"document": value, **envelope}

@app.get("/api/v1/boards/{board_id}/document")
async def get_document(board_id: UUID, request: Request, version_only: bool = False,
                       since_version: int | None = None, ink_point_deltas: bool = False,
                       include_board: bool = False, entry_protocol: bool = False, user=Depends(current_user)):
    async with request.app.state.pool.acquire() as conn, (
        conn.transaction(isolation="repeatable_read", readonly=True) if entry_protocol else nullcontext()
    ):
        board, role = (await board_access(conn, board_id, user["id"], entry_protocol=True)
                       if entry_protocol else await board_access(conn, board_id, user["id"]))
        if UNIFIED_ONLY:
            # Existing clients discover the authority through this response.
            # Do not expose a stale source document, even on an old client.
            raise HTTPException(409,detail={"code":"ink_writer_admission_required",
                "message":"Откройте доску через единый журнал."},headers={"Cache-Control":"no-store"})
        admission = None
        if entry_protocol:
            # One snapshot for authorization, exclusive writer state, and
            # document/version. Only a pristine legacy board may enter the
            # normal legacy editor. No source body or patches on refusal.
            if board["has_ink_fence"] or board["has_ink_epoch"]:
                from ink_writer_admission import read_admission_on_connection
                admission = (await read_admission_on_connection(conn, board_id, allow_empty_legacy=True)
                    if board["has_ink_fence"] and board["has_ink_epoch"]
                    else {"state":"blocked","epoch":None,"version":None})
                if admission["state"] != "legacy":
                    rollback_entry=False
                    if admission["state"]=="rollback_grant_required":
                        from admin_migration_cutover import imported_rollback_entry_available
                        rollback_entry=board["native_ink"] or await imported_rollback_entry_available(
                            conn,getattr(request.app.state,"ink_vnext_gateway",None),board_id)
                    # Preserve the existing client code for the scoped
                    # recovery route. Ordinary legacy entry remains denied.
                    code=("ink_native_rollback_entry_required" if rollback_entry
                          else "ink_writer_admission_required")
                    raise HTTPException(409, detail={"code":code,
                        "message":"Доска переведена на другой режим синхронизации. Обычный редактор недоступен.",
                        "admission":admission},headers={"Cache-Control":"no-store"})
        def entry_state(version):
            if not entry_protocol:
                return {}
            if admission is not None and admission != {"state":"legacy","epoch":0,"version":version}:
                raise HTTPException(409, detail={"code":"ink_writer_admission_required",
                    "message":"Режим синхронизации доски изменился. Откройте доску заново."})
            return {"writer_admission":{"state":"legacy","epoch":0,"version":version}}
        if version_only:
            version = await conn.fetchval(
                "SELECT version FROM board_documents WHERE board_id=$1", board_id
            ) or 0
            return {"version":version, **entry_state(version)}
        # An authorized entry request can return exactly the same summary
        # as GET /boards/{id}, without repeating auth/board-access and a
        # second sequential network round trip. Old document clients retain
        # the existing response shape and query cost.
        summary = {}
        if include_board:
            participant = await board_participant(conn, board_id, user, role)
            summary["board"] = board_view(board, role, participant,
                not user["is_admin"] and await conn.fetchval("SELECT billing_readonly($1)", board_id))
        if since_version is not None and since_version >= 1:
            revision = await conn.fetchrow(
                "SELECT version,updated_at,updated_by FROM board_documents WHERE board_id=$1", board_id,
            )
            if revision:
                patches = request.app.state.document_deltas.chain(board_id, since_version, revision["version"], ink_point_deltas)
                if patches is not None:
                    return {"board_id": str(board_id), "document": None,
                            "version": revision["version"], "base_version": since_version,
                            "updated_at": revision["updated_at"].isoformat(),
                            "updated_by": str(revision["updated_by"]) if revision["updated_by"] is not None else None,
                            "patches": patches, **summary, **entry_state(revision["version"]),
                            **({"ink_point_deltas": True} if ink_point_deltas else {})}
        row = await conn.fetchrow(
            "SELECT lektrus_board_document(d) AS document,version,updated_at,updated_by FROM board_documents d WHERE board_id=$1",
            board_id,
        )
        initial_subject = {}
        if row is None:
            # A catalogue assignment can exist before the first document revision.
            subject = await conn.fetchval("SELECT subject FROM board_organization WHERE board_id=$1",board_id)
            if subject is not None:
                initial_subject["initial_subject"] = subject
        return document_view(row, board_id, {**initial_subject, **summary,
            **entry_state(row["version"] if row is not None else 0),
            **({"ink_point_deltas": True} if ink_point_deltas else {})})

@legacy_route(app.post("/api/v1/boards/{board_id}/legacy-rollback/entry"))
async def application_native_rollback_entry(board_id: UUID, request: Request,
                                            authorization: str | None = Header(None)):
    """Fresh, scoped admission only AFTER owner suspension, stage and release.
    Never release a board here, never unfreeze the ordinary legacy writer.
    """
    if not authorization or not authorization.startswith("Bearer "):
        error(401,"Требуется авторизация.")
    token=authorization[7:]
    pool=request.app.state.pool
    from ink_writer_admission import read_admission_on_connection
    from ink_legacy_writer_release import (issue_legacy_editor_grant,document_digest,
                                            HISTORY_POLICY,PENDING_POLICY)
    try:
        async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
            identity=await lookup_board_session_on_connection(conn,board_id,token)
            if identity["role"] not in ("owner","editor"):
                error(403,"Доступ к восстановлению закрыт.")
            if identity.get("native_ink") is not True:
                from admin_migration_cutover import imported_rollback_entry_available
                if not await imported_rollback_entry_available(
                        conn,getattr(request.app.state,"ink_vnext_gateway",None),board_id):
                    error(403,"Доступ к восстановлению закрыт.")
            admission=await read_admission_on_connection(conn,board_id)
            if admission["state"]!="rollback_grant_required":
                error(409,"Обратный перенос ещё не завершён.")
            row=await conn.fetchrow("""SELECT version,lektrus_board_document(d) AS document
                FROM board_documents d WHERE board_id=$1""",board_id)
            if row is None or row["version"]!=admission["version"]:
                error(409,"Версия восстановления изменилась.")
            from ink_order_slots import decode
            digest=await asyncio.to_thread(document_digest,decode(row["document"]))
        result=await issue_legacy_editor_grant(pool,board_id,token,
            expected_epoch=admission["epoch"],expected_version=admission["version"],
            expected_digest=digest,history_policy=HISTORY_POLICY,pending_policy=PENDING_POLICY,allow_pdf=True)
    except PermissionError:
        error(403,"Доступ к восстановлению закрыт.")
    except ValueError:
        error(409,"Состояние восстановления изменилось. Откройте доску заново.")
    return JSONResponse({**result,"board":str(board_id),"actor":str(identity["id"])},
                        headers={"Cache-Control":"no-store"})


@app.get("/api/v1/boards/{board_id}/ink-vnext/entry")
async def application_ink_entry(board_id: UUID, request: Request, authorization: str | None = Header(None)):
    gateway = getattr(request.app.state, "ink_vnext_gateway", None)
    kind=await gateway.board_kind(board_id) if gateway is not None else None
    if kind is None:
        error(404, "Доска недоступна.")
    if not authorization or not authorization.startswith("Bearer "):
        error(401, "Требуется авторизация.")
    from ink_pilot_source_grant import read_controlled_writer_entry
    try:
        result = await read_controlled_writer_entry(request.app.state.pool, board_id,
                                                    authorization[7:], allow_pdf=True,
                                                    object_motion=gateway.motion_enabled(board_id))
    except PermissionError:
        error(403, "Доступ к доске закрыт.")
    except ValueError:
        error(409, "Новый режим синхронизации недоступен.")
    if result["admission"]["state"] != "pilot" or result["source"] is None or _subscribers.get(board_id):
        error(409, "Новый режим синхронизации недоступен.")
    if kind=="native":
        result["nativeBoard"]=True
    elif result["source"].get("editableImport") and gateway.persistent_imports:
        result["importedEditor"]=True
        result["editableImport"]=True
    elif gateway.new_boards and gateway.motion_enabled(board_id):
        from ink_mixed_manifest import mixed_manifest
        from admin_board_migration import require_ordinary_editor_source
        source=result["source"]
        document=source["document"]
        manifest=mixed_manifest(document)
        # Historical explicit allowlists used a different renderer and a
        # larger offline pixel budget. Preserve their original routing.
        # Administrative cutovers additionally attest exact prepared bytes
        # within the ordinary editor's 32M decode budget.
        ordinary_budget=(len(manifest.asset_ids)<=2 and
            sum(obj.kind=="image" for obj in manifest.objects)<=8)
        if not ordinary_budget:
            async with request.app.state.pool.acquire() as conn:
                ordinary_budget=bool(await conn.fetchval("""SELECT EXISTS(
                    SELECT 1 FROM board_migration_preparations p
                    JOIN ink_vnext_imports i ON i.board_id=p.board_id
                    WHERE p.board_id=$1 AND p.source_version=i.source_version
                    AND p.source_digest=i.source_digest
                    AND p.source_digest=$2)""",board_id,source["sourceDigest"]))
        if ordinary_budget:
            try:
                require_ordinary_editor_source(document,manifest)
            except ValueError:
                pass
            else:
                result["importedEditor"]=True
    return JSONResponse(result, headers={"Cache-Control":"no-store"})


@app.get("/api/v1/boards/{board_id}/ink-vnext/metadata")
async def get_ink_metadata(board_id: UUID, request: Request, epoch: int = Query(..., ge=1), user=Depends(current_user)):
    from ink_protocol_fence import require_pilot_epoch
    async with request.app.state.pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        await board_access(conn,board_id,user["id"])
        try: await require_pilot_epoch(conn,board_id,epoch)
        except PermissionError: error(409,"Режим доски изменился.")
        value=await read_vnext_metadata(conn,board_id)
    return JSONResponse(value,headers={"Cache-Control":"no-store"})

@app.patch("/api/v1/boards/{board_id}/ink-vnext/metadata")
async def patch_ink_metadata(board_id: UUID, changes: dict, request: Request, epoch: int = Query(..., ge=1), user=Depends(current_user)):
    from ink_protocol_fence import require_pilot_epoch
    async with request.app.state.pool.acquire() as conn, conn.transaction():
        _,role=await board_access(conn,board_id,user["id"],lock=True)
        participant=await board_participant(conn,board_id,user,role)
        if not can_edit_board_metadata(user,participant) or user["guest_board_id"] is not None:
            error(403,"Настройки доступны преподавателю.")
        if not user["is_admin"] and await conn.fetchval("SELECT billing_readonly($1)",board_id):
            error(403,"Доска доступна только для просмотра.")
        try: await require_pilot_epoch(conn,board_id,epoch)
        except PermissionError: error(409,"Режим доски изменился.")
        value=await save_vnext_metadata(conn,board_id,changes,can_background=role=="owner")
    return JSONResponse(value,headers={"Cache-Control":"no-store"})

_board_pairs = PairRegistry()


@app.post("/api/v1/boards/{board_id}/pair")
async def exchange_board_pair(board_id: UUID, body: PairRequest, request: Request, user=Depends(current_user)):
    from ink_role_policy import ink_participant_capabilities
    async with request.app.state.pool.acquire() as conn:
        await board_access(conn, board_id, user["id"])
    gateway = getattr(request.app.state, "ink_vnext_gateway", None)
    roster = _unique_presence(board_id)
    if gateway is not None:
        roster = roster + gateway.board_presence(board_id)
    # No viewer, hidden admin, group, or caller-supplied identity can join.
    members = [UUID(str(row["user_id"])) for row in roster]
    if len(roster) != 2 or any(not ink_participant_capabilities(row["role"], row.get("participant_role"))[1] for row in roster):
        members = []
    result = _board_pairs.exchange(board_id, UUID(str(user["id"])), members, body)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@app.get("/api/v1/boards/{board_id}/ink-vnext/presence")
async def application_ink_presence(board_id: UUID, request: Request, user=Depends(current_user)):
    # Read-only board-scoped roster. Never open a Legacy subscriber or grant a writer.
    async with request.app.state.pool.acquire() as conn:
        await board_access(conn, board_id, user["id"])
    gateway = getattr(request.app.state, "ink_vnext_gateway", None)
    if gateway is None or not await gateway.allows_board(board_id):
        error(409, "Новый режим синхронизации недоступен.")
    return JSONResponse(gateway.board_presence(board_id), headers={"Cache-Control":"no-store"})


@app.websocket("/api/v1/boards/{board_id}/ink-vnext/events")
async def application_ink_events(websocket: WebSocket, board_id: UUID):
    gateway = getattr(websocket.app.state, "ink_vnext_gateway", None)
    if gateway is None:
        await websocket.close(code=4403)
        return
    await gateway.serve(websocket, board_id, journal=server_sync_journal(websocket.app))


_subscribers: dict[UUID, dict[WebSocket, str]] = defaultdict(dict)
from board_presence_policy import TEACHER_COLOR, participant_color, valid_idle_age, idle_deadline, background_deadline

_subscriber_users: dict[UUID, dict[WebSocket, dict[str, str]]] = defaultdict(dict)
# Per-board allocation cursor: only live visible users count; discard at empty room.
_board_color_slots: dict[UUID, int] = {}
_presence_watchers: dict[UUID, set[WebSocket]] = defaultdict(set)
_compact_ink_subscribers: set[WebSocket] = set()
_document_patch_subscribers: set[WebSocket] = set()
_ink_point_delta_subscribers: set[WebSocket] = set()
_sticker_stroke_subscribers: set[WebSocket] = set()
_sticker_erase_subscribers: set[WebSocket] = set()

# Each WebSocket reads, authorizes and relays frames in order. A saturated
# pool must not leave the reader holding all later ink and pings behind a
# permission read, or leave a committed write waiting for best-effort fan-out.
LIVE_AUTHORIZATION_TIMEOUT_SECONDS = 3.0


async def fetch_live_authorization_rows(pool: asyncpg.Pool, query: str, *args):
    timeout = LIVE_AUTHORIZATION_TIMEOUT_SECONDS
    try:
        # One budget for pool acquisition and the query, not one full timeout
        # for each. Pass the same bound to asyncpg's pool cleanup as well.
        async with asyncio.timeout(timeout):
            async with pool.acquire(timeout=timeout) as conn:
                return await conn.fetch(query, *args)
    except TimeoutError as exc:
        # Do not mistake unavailable fresh permissions for a revoked session.
        # This path only reads; no deadline is added to a durable transaction.
        raise DatabaseUnavailable(DATABASE_UNAVAILABLE_MESSAGE) from exc


# Shared verbatim live authorization query; the isolated ink pilot can
# reuse it on its own transaction without acquiring a second connection.
BOARD_SESSION_AUTH_SQL = """WITH board_context AS MATERIALIZED (
                    SELECT b.id,b.is_pilot,b.owner_id,
                           billing_unlimited(b.owner_id) AS unlimited,
                           billing_readonly(b.id) AS readonly,
                           COALESCE((to_jsonb(b)->>'ink_vnext_legacy_frozen')::boolean,false) AS legacy_frozen,
                           COALESCE((to_jsonb(b)->>'ink_vnext_native')::boolean,false) AS native_ink
                    FROM boards b WHERE b.id=$1 AND b.deleted_at IS NULL
                 )
                 SELECT u.id, s.id AS session_id, u.display_name, u.is_admin, u.account_role, u.teacher_status,
                      b.is_pilot, b.owner_id, b.unlimited, b.legacy_frozen, b.native_ink, COALESCE(d.version, 0) AS version,
                      CASE WHEN b.id IS NULL THEN NULL
                           WHEN b.readonly AND NOT u.is_admin AND (b.owner_id=u.id OR m.user_id IS NOT NULL) THEN 'viewer'
                           WHEN b.owner_id = u.id THEN 'owner'
                           WHEN u.is_admin THEN 'viewer'
                           ELSE m.role END AS role,
                      CASE WHEN b.readonly AND NOT u.is_admin THEN 'observer'
                           WHEN b.owner_id=u.id THEN 'owner'
                           WHEN u.is_admin OR m.role='viewer' THEN 'observer'
                           WHEN m.participant_role='co_teacher' AND u.account_role='teacher' AND u.teacher_status='approved' THEN 'co_teacher'
                           WHEN m.participant_role IS NOT NULL THEN 'student'
                           ELSE NULL END AS participant_role
                 FROM unnest($2::uuid[], $3::uuid[]) AS requested(user_id, session_id)
                 JOIN account_users u ON u.id = requested.user_id
                 JOIN account_sessions s ON s.id = requested.session_id AND s.user_id = u.id
                 LEFT JOIN board_context b ON TRUE
                 LEFT JOIN board_members m ON m.board_id = b.id AND m.user_id = u.id
                 LEFT JOIN board_documents d ON $4::boolean AND d.board_id = b.id
                WHERE s.revoked_at IS NULL AND s.expires_at > now()
                  AND (u.email_confirmed_at IS NOT NULL OR u.guest_expires_at>now())
                  AND (u.guest_board_id IS NULL OR (u.guest_board_id=$1 AND u.guest_expires_at>now()))
                  AND NOT EXISTS (
                    SELECT 1 FROM service_maintenance sm
                    WHERE sm.starts_at<=now() AND (sm.ends_at IS NULL OR sm.ends_at>now())
                      AND NOT (u.guest_board_id IS NULL AND (u.is_admin OR u.id=ANY(sm.allowed_accounts)))
                  )"""


async def lookup_board_session_on_connection(conn: asyncpg.Connection, board_id: UUID,
                                             token: str) -> asyncpg.Record:
    claims = jwt_claims(token)
    rows = await conn.fetch(BOARD_SESSION_AUTH_SQL, board_id,
                            [UUID(claims["sub"])], [UUID(claims["sid"])], False)
    return require_board_session({token: rows[0]} if rows else {}, token)


async def lookup_board_sessions(pool: asyncpg.Pool, board_id: UUID, tokens,
                                include_version: bool = False) -> dict[str, asyncpg.Record]:
    """Fresh authorization for a whole fan-out, using one database round trip.

    No TTL/permission cache: session revocation, board deletion, admin changes
    and membership updates are still checked on every event.
    """
    identities = {}
    for token in set(tokens):
        try:
            claims = jwt_claims(token)
            identities[token] = (UUID(claims["sub"]), UUID(claims["sid"]))
        except HTTPException:
            continue
    if not identities:
        return {}
    pairs = list(set(identities.values()))
    rows = await fetch_live_authorization_rows(
        pool,
        BOARD_SESSION_AUTH_SQL,
        board_id, [pair[0] for pair in pairs], [pair[1] for pair in pairs], include_version,
    )
    by_identity = {(row["id"], row["session_id"]): row for row in rows}
    return {token: by_identity[pair] for token, pair in identities.items() if pair in by_identity}


async def lookup_board_session(pool: asyncpg.Pool, board_id: UUID, token: str,
                               include_version: bool = False) -> asyncpg.Record:
    return require_board_session(await lookup_board_sessions(pool, board_id, [token], include_version), token)


def require_board_session(rows: dict[str, asyncpg.Record], token: str) -> asyncpg.Record:
    row = rows.get(token)
    if row is None:
        error(401, "Сессия завершена. Войдите снова.")
    if row["role"] not in ("owner", "editor", "viewer"):
        error(404, "Доска не найдена.")
    return row


# Only detached transport failures can be closed off the sender's live path.
# If the shared budget is exhausted, use the existing bounded close in-line.
MAX_DEFERRED_LIVE_CLOSES = 100


async def broadcast_checked(board_id: UUID, event: dict[str, Any], pool: asyncpg.Pool,
                            peers: dict[WebSocket, str], *, notify: bool = True,
                            authorized: dict[str, asyncpg.Record] | None = None,
                            transport_closes: set[asyncio.Task] | None = None):
    if not peers:
        return
    try:
        if authorized is None:
            authorized = await lookup_board_sessions(pool, board_id, peers.values())
    except Exception:
        # Fail closed if the database is temporarily unavailable. Durable saves
        # have already committed; reconnect/version polling recovers the notice.
        logging.getLogger("lektrus.realtime").warning("Board fan-out authorization unavailable")
        return
    point_only = event.get("_ink_point_delta", False)
    if point_only:
        event = {key: value for key, value in event.items() if key != "_ink_point_delta"}
    target = event.get("target_user_id") if event["type"] in ("focus_view", "attachment_result") else None
    # Modern ink-only classrooms need only the compact representation. Use a
    # fixed encoding choice for each socket throughout this fan-out.
    compact_peers = ({peer for peer in peers if peer in _compact_ink_subscribers}
                     if event["type"] in ("live_ink", "live_erase") else set())
    payload = (json.dumps(event, ensure_ascii=False, separators=(",", ":"))
               if len(compact_peers) != len(peers) else "")
    compact_payload = (json.dumps({**event, "points": [[p["x"], p["y"]] for p in event["points"]]},
                                  ensure_ascii=False, separators=(",", ":"))
                       if compact_peers else payload)

    patch_peers = ({peer for peer in peers if peer in _document_patch_subscribers and (not point_only or peer in _ink_point_delta_subscribers)}
                   if event["type"] == "document_changed" and "delta" in event else set())
    legacy_payload = (json.dumps({"type":"document_changed","version":event["version"]}, separators=(",", ":"))
                      if event["type"] == "document_changed" and "delta" in event else payload)

    async def send(client, token):
        row = authorized.get(token)
        if row is None or row["role"] not in ("owner", "editor", "viewer"):
            return client, 4403
        durable_attachment = event.get("durable") is True and event["type"] in ("attachment_request", "attachment_result")
        teaching = approvals.can_decide(row["role"], row["participant_role"]) if durable_attachment else False
        if durable_attachment and event["type"] == "attachment_request" and not teaching:
            return None
        if target is not None and str(row["id"]) != target and not teaching:
            return None
        if _subscribers.get(board_id, {}).get(client) != token:
            return None
        try:
            await asyncio.wait_for(client.send_text(compact_payload if client in compact_peers else payload if client in patch_peers else legacy_payload), timeout=1)
            return None
        except Exception:
            return client, 1011

    # Serialize once and deliver concurrently. One stalled browser can no longer
    # delay all of the other participants in the loop.
    results = await asyncio.gather(*(send(client, token) for client, token in peers.items()))
    failed = [(client, code) for result in results if result is not None
              for client, code in (result,)
              if _subscribers.get(board_id, {}).get(client) == peers[client]]
    if not failed:
        return
    # Remove all failed peers before awaiting anything. A classroom reconnect
    # must not do one presence fan-out and one 1s close timeout per old socket.
    leaves = _detach_subscribers(board_id, [client for client, _ in failed])

    async def close_failed(client, code):
        try:
            await asyncio.wait_for(client.close(code=code), timeout=1)
        except Exception:
            pass

    closing = []
    for client, code in failed:
        close = close_failed(client, code)
        if code == 1011 and transport_closes is not None and len(transport_closes) < MAX_DEFERRED_LIVE_CLOSES:
            # The failed socket is already detached and won't be sent the
            # next frame. Its close handshake must not hold that frame up.
            task = asyncio.create_task(close)
            transport_closes.add(task)
            task.add_done_callback(transport_closes.discard)
        else:
            # Keep revocations and budget overflow on the synchronous path.
            closing.append(close)
    if notify and leaves:
        closing.append(announce_presence(board_id, leaves=leaves, pool=pool))
    if closing:
        await asyncio.gather(*closing)


def _unique_presence(board_id: UUID) -> list[dict[str, str]]:
    users: dict[str, dict[str, str]] = {}
    for meta in _subscriber_users.get(board_id, {}).values():
        user_id = meta.get("user_id", "")
        if user_id and user_id not in users:
            users[user_id] = dict(meta)
    return sorted(users.values(), key=lambda item: (item["role"] != "owner", item["name"].casefold()))


async def announce_presence(board_id: UUID, *, joins: list[dict[str, str]] | None = None,
                            leaves: list[dict[str, str]] | None = None,
                            pool: asyncpg.Pool, exclude: WebSocket | None = None):
    message = {
        "type": "presence_diff",
        "joins": joins or [],
        "leaves": leaves or [],
    }
    watchers = _presence_watchers.get(board_id, set())
    await broadcast_checked(board_id, message, pool, {
        client: token for client, token in _subscribers.get(board_id, {}).items()
        if client is not exclude and client in watchers
    }, notify=False)


def _detach_subscribers(board_id: UUID, clients) -> list[dict[str, str]]:
    departed = {}
    for client in clients:
        _subscribers.get(board_id, {}).pop(client, None)
        _compact_ink_subscribers.discard(client)
        _document_patch_subscribers.discard(client)
        _ink_point_delta_subscribers.discard(client)
        _sticker_stroke_subscribers.discard(client)
        _sticker_erase_subscribers.discard(client)
        _presence_watchers.get(board_id, set()).discard(client)
        meta = _subscriber_users.get(board_id, {}).pop(client, None)
        if meta:
            departed[meta["user_id"]] = meta
    remaining = {meta["user_id"] for meta in _subscriber_users.get(board_id, {}).values()}
    if not _subscribers.get(board_id):
        _subscribers.pop(board_id, None)
        _subscriber_users.pop(board_id, None)
        _presence_watchers.pop(board_id, None)
    if not _presence_watchers.get(board_id):
        _presence_watchers.pop(board_id, None)
    if not _subscriber_users.get(board_id):
        _subscriber_users.pop(board_id, None)
        _board_color_slots.pop(board_id, None)
    return [meta for user_id, meta in departed.items() if user_id not in remaining]


async def announce(board_id: UUID, version: int, pool: asyncpg.Pool):
    await announce_board_event(board_id, {"type": "document_changed", "version": version}, pool)


async def announce_comments(board_id: UUID, pool: asyncpg.Pool):
    await announce_board_event(board_id, {"type": "comments_changed"}, pool)


async def announce_board_event(board_id: UUID, event: dict[str, Any], pool: asyncpg.Pool):
    # Permission and session membership are checked at SEND TIME. A user who
    # was removed from a board or logged out must not receive future notices.
    await broadcast_checked(board_id, event, pool, dict(_subscribers.get(board_id, {})))


async def relay_live_event(board_id: UUID, sender: WebSocket,
                           event: dict[str, Any], pool: asyncpg.Pool):
    # Transient events never contain durable document or file bytes. Every
    # recipient's current session and board membership are rechecked.
    await broadcast_checked(board_id, event, pool, {
        peer: token for peer, token in _subscribers.get(board_id, {}).items() if peer is not sender
    })


# These frames need no additional asynchronous validation between checking
# permissions and starting peer delivery. Target/pilot events still perform
# their separate database checks and use a fresh recipient lookup afterwards.
INLINE_RELAY_TYPES = ("cursor", "live_ink", "live_erase", "ink_motion", "ink_motion_ack", "work_state", "editor_mutation",
                      "object_transform", "teacher_view", "guided_follow", "attachment_request")


async def authorize_live_frame(pool, board_id, sender, token, kind):
    if kind in INLINE_RELAY_TYPES:
        peers = {peer: peer_token for peer, peer_token in _subscribers.get(board_id, {}).items()
                 if peer is not sender}
        rows = await lookup_board_sessions(pool, board_id, [token, *peers.values()])
        return require_board_session(rows, token), peers, rows
    return await lookup_board_session(pool, board_id, token, include_version=kind == "ping"), None, None


def validate_document_shape(document: dict):
    items = document.get("items")
    ink = document.get("ink", [])
    if not isinstance(items, list) or not isinstance(ink, list):
        error(422, "Документ должен содержать массивы items и ink.")
    if len(items) + len(ink) > MAX_DOCUMENT_ITEMS:
        error(413, "Слишком много объектов на доске.")


def serialize_document(document: dict) -> str:
    validate_document_shape(document)
    try:
        serialized = encode_delta(document)
    except (ValueError, OverflowError):
        error(422, "Недопустимые данные документа.")
    if len(serialized.encode("utf-8")) > MAX_DOCUMENT_BYTES:
        error(413, "Документ превышает ограничение 24 МБ.")
    return serialized


def decode_document(value):
    return json.loads(value) if isinstance(value, str) else value


def patched_document(base, delta):
    try:
        return apply_delta(base, delta)
    except ValueError:
        error(422, "Некорректные изменения документа.")


async def persist_normalized_items(conn, board_id, previous, base, document, delta, user_id, fast):
    """Read only changed item sizes, not their previous JSON bodies.

    The caller holds the board lock throughout validation and writing.
    """
    next_items = item_map(document["items"])
    old_items = item_map(base["items"]) if previous["normalized"] else {}
    deleted = list(old_items.keys() - next_items.keys())
    prior_bytes = previous["item_bytes"]
    # An older normalized board has no summary yet. Bootstrap it once from
    # the full document, not from the placeholder IDs used by fast saves.
    changed = [(item["id"], encode_delta(item)) for item in
               (next_items.values() if prior_bytes is None else delta.get("items", {}).get("upsert", []))]
    if prior_bytes is not None:
        replaced = list((set(deleted) | {key for key, _ in changed}) & old_items.keys())
        rows = await conn.fetch(
            "SELECT item_id,byte_size FROM board_document_items WHERE board_id=$1 AND item_id=ANY($2::text[])",
            board_id, replaced,
        ) if replaced else []
        if len(rows) != len(replaced) or any(row["byte_size"] is None for row in rows):
            raise RuntimeError("Incomplete board document size summary")
        remaining_bytes = prior_bytes - sum(row["byte_size"] for row in rows)
    else:
        remaining_bytes = 0
    metadata = {key: value for key, value in document.items() if key != "items"}
    if fast:
        validate_document_shape(document)
        try:
            size = document_bytes_from_parts(
                metadata, remaining_bytes + sum(len(value.encode("utf-8")) for _, value in changed), len(next_items),
            )
        except (ValueError, OverflowError):
            error(422, "Недопустимые данные документа.")
        if size > MAX_DOCUMENT_BYTES:
            error(413, "Документ превышает ограничение 24 МБ.")
    if deleted:
        await conn.execute(
            "DELETE FROM board_document_items WHERE board_id=$1 AND item_id=ANY($2::text[])", board_id, deleted,
        )
    if changed:
        ids = [key for key, _ in changed]
        encoded = [value for _, value in changed]
        # JSONB can normalize numeric spellings (e.g. 1e20). Measure the
        # persisted representation exactly as a later full read would.
        canonical = await conn.fetch(
            """SELECT entry.item_id,entry.item::jsonb AS item
               FROM unnest($1::text[],$2::text[]) AS entry(item_id,item)""",
            ids, encoded,
        )
        sizes = {row["item_id"]: encoded_bytes(decode_document(row["item"])) for row in canonical}
        await conn.execute(
            """INSERT INTO board_document_items(board_id,item_id,item,byte_size)
               SELECT $1,entry.item_id,entry.item::jsonb,entry.byte_size
               FROM unnest($2::text[],$3::text[],$4::integer[]) AS entry(item_id,item,byte_size)
               ON CONFLICT(board_id,item_id) DO UPDATE SET item=EXCLUDED.item,byte_size=EXCLUDED.byte_size""",
            board_id, ids, encoded, [sizes[key] for key in ids],
        )
        remaining_bytes += sum(sizes.values())
    return await conn.fetchrow(
        """UPDATE board_documents SET
              document_metadata=CASE WHEN document_metadata IS DISTINCT FROM $2::jsonb THEN $2::jsonb ELSE document_metadata END,
              item_order=CASE WHEN item_order IS DISTINCT FROM $3::text[] THEN $3::text[] ELSE item_order END,
              item_bytes=$5,version=version+1,updated_by=$4,updated_at=now()
            WHERE board_id=$1 RETURNING version,updated_at""",
        board_id, encode_delta(metadata), list(next_items), user_id, remaining_bytes,
    )


async def _persist_document(board_id: UUID, expected_version: int, request: Request | WebSocket,
                           user, version_only: bool, document: dict | None = None,
                           delta: dict | None = None, ink_gesture: str | None = None, ink_cursor: dict | None = None,
                           approval_request_id: str | None = None, timings: dict | None = None, diagnostics: dict | None = None,
                           allow_disjoint_rebase: bool = False, rollback_grant=None, rollback_token=None, allow_covered_erase_ack: bool = False):
    phase_started = time.monotonic()
    def mark(phase):
        nonlocal phase_started
        now = time.monotonic()
        if timings is not None:
            timings[phase] = round((now-phase_started)*1000)
        phase_started = now
    # Full saves remain supported for older clients and initial/recovery saves.
    serialized = serialize_document(document) if document is not None else None
    wire_delta = None
    rebased = False
    protected_erase_roots = None
    approval_events = []
    if delta is not None:
        try:
            if len(encode_delta(delta).encode("utf-8")) > MAX_DELTA_BYTES:
                error(413, "Изменения превышают ограничение 1 МБ.")
        except (ValueError, OverflowError):
            error(422, "Недопустимые данные изменений.")
    mark("validate_ms")
    history = request.app.state.document_deltas
    async with AsyncExitStack() as stack:
        await stack.enter_async_context(history.save_lock(board_id))
        mark("save_lock_ms")
        conn = await stack.enter_async_context(request.app.state.pool.acquire())
        mark("pool_ms")
        async with conn.transaction():
            board, role = await board_access(conn, board_id, user["id"], lock=True)
            if role not in ("owner", "editor") and not user["is_admin"]:
                error(403, "Недостаточно прав для изменения доски.")
            if rollback_grant is not None:
                from ink_legacy_writer_release import permit_legacy_rollback_write
                try:
                    await permit_legacy_rollback_write(conn,board_id,user["id"],rollback_token,rollback_grant,expected_version)
                except (PermissionError,ValueError):
                    error(409,"legacy_rollback_grant_invalid")
                # No automatic rebase across the explicit recovery boundary.
                allow_disjoint_rebase=False
            participant = await board_participant(conn, board_id, user, role)
            if diagnostics is not None:
                diagnostics["role"] = participant
            restricted = participant == "student" and not user["is_admin"]
            metadata_allowed = can_edit_board_metadata(user, participant)
            student_ink_keys = student_ink_delta_keys(delta) if restricted and ink_gesture else None
            student_object_keys = student_object_delta_keys(delta) if restricted and not ink_gesture else None
            student_keys = student_ink_keys or student_object_keys
            mark("access_ms")
            if approval_request_id is not None:
                if not approvals.can_decide(role, participant):
                    error(403, "Решение доступно преподавателю.")
                approval = await approvals.get_request(conn, board_id, approval_request_id)
                if approval["approved"] is not None:
                    error(409, "attachment_already_resolved")
            if delta is not None:
                # An obsolete autosave needs only the current revision, not
                # reconstruction/transfer of a potentially 24 MB board.
                previous = await conn.fetchrow(
                    """SELECT CASE WHEN version=$2 AND NOT ($3 AND item_bytes IS NOT NULL
                                  AND document_metadata IS NOT NULL) THEN lektrus_board_document(d) END AS document,
                              CASE WHEN version=$2 AND $3 AND item_bytes IS NOT NULL THEN document_metadata END AS metadata,
                              CASE WHEN version=$2 AND $3 AND item_bytes IS NOT NULL THEN item_order END AS item_order,
                              version,item_bytes,document_metadata IS NOT NULL AS normalized
                         FROM board_documents d WHERE board_id=$1""", board_id,
                    expected_version if expected_version <= 2**63-1 else -1,
                    version_only and not board["is_pilot"] and (not restricted or student_keys is not None),
                )
            else:
                previous = await conn.fetchrow("SELECT version FROM board_documents WHERE board_id=$1", board_id)
            current_version = previous["version"] if previous else 0
            if diagnostics is not None:
                diagnostics["actual_version"] = current_version
            if current_version != expected_version:
                replacement = None
                if diagnostics is not None:
                    diagnostics["conflict_reason"] = "strict_cas"
                # Prove disjointness under the same board lock as persistence.
                # Old clients, full saves and unknown history retain strict CAS.
                sticky_key = sticky_candidate_key(delta,ink_gesture) if delta is not None else None
                mixed_key = mixed_sticky_key(delta,ink_gesture) if delta is not None else None
                if (allow_disjoint_rebase and version_only and mixed_key is not None
                        and previous and previous["normalized"] and previous["item_bytes"] is not None
                        and not board["is_pilot"] and current_version > expected_version):
                    mixed_chain=history.chain(board_id,expected_version,current_version,True,independent_draw=True)
                    if mixed_chain is not None:
                        prior=await conn.fetchrow(
                            """SELECT NULL::jsonb AS document,document_metadata AS metadata,item_order,
                                      version,item_bytes,TRUE AS normalized FROM board_documents WHERE board_id=$1""",board_id)
                        affected={item["id"] for item in delta["items"]["upsert"]}
                        existing=affected.intersection(prior["item_order"])
                        rows=await conn.fetch("SELECT item_id,item FROM board_document_items WHERE board_id=$1 AND item_id=ANY($2::text[])",board_id,list(existing))
                        canonical={row["item_id"]:decode_document(row["item"]) for row in rows}
                        if canonical.keys()==existing and mixed_key in canonical and prior["metadata"] is not None and decode_document(prior["metadata"]).get("ink",[])==[]:
                            old=canonical[mixed_key]
                            proposed=next(item for item in delta["items"]["upsert"] if item["id"]==mixed_key)
                            tail=last_tail_shape(old,proposed) if old.get("kind")=="sticky" else None
                            tail_proven=False
                            if tail is not None:
                                mark_id=tail[0]["id"]
                                proof=await conn.fetchval(
                                    """SELECT version FROM board_history WHERE board_id=$1 AND saved_by=$2 AND ink_gesture=$3 AND version<=$4 ORDER BY version DESC LIMIT 1""",
                                    board_id,user["id"],str(user["id"])+":"+mark_id,expected_version)
                                if proof is not None:
                                    actor_chain=history.chain(board_id,proof-1,current_version,True,independent_draw=True)
                                    tail_proven=actor_tail_chain_proven(actor_chain,old,mark_id)
                            replacement=mixed_sticky_candidate(delta,ink_gesture,mixed_chain,prior["item_order"],canonical,str(user["id"]),tail_proven)
                            if replacement is not None:
                                previous=prior
                                if diagnostics is not None: diagnostics["rebase_kind"]="disjoint_sticky_pen"
                    if replacement is None and diagnostics is not None:
                        diagnostics["conflict_reason"]="unsupported_ink_delta"
                        diagnostics["sticky_rebase_reason"]="mixed_proof_failed"
                elif (allow_disjoint_rebase and version_only and sticky_key is not None
                        and previous and previous["normalized"] and previous["item_bytes"] is not None
                        and not board["is_pilot"] and current_version > expected_version):
                    sticky_chain = history.chain(board_id,expected_version,current_version,True,independent_draw=True)
                    if sticky_chain is not None:
                        prior = await conn.fetchrow(
                            """SELECT NULL::jsonb AS document,document_metadata AS metadata,item_order,
                                      version,item_bytes,TRUE AS normalized FROM board_documents WHERE board_id=$1""", board_id)
                        raw = await conn.fetchval("SELECT item FROM board_document_items WHERE board_id=$1 AND item_id=$2",board_id,sticky_key)
                        if raw is not None and prior["metadata"] is not None and sticky_key in prior["item_order"]:
                            sticky_base = {**decode_document(prior["metadata"]),"items":[decode_document(raw)]}
                            if sticky_base.get("ink",[]) == []:
                                replacement = disjoint_sticky_candidate(delta,ink_gesture,sticky_chain,sticky_base,diagnostics)
                                if replacement is not None:
                                    previous=prior
                                    if diagnostics is not None: diagnostics["rebase_kind"]="disjoint_sticky"
                    if replacement is None and diagnostics is not None:
                        diagnostics["conflict_reason"]="unsupported_ink_delta"
                        diagnostics.setdefault("sticky_rebase_reason","history_gap" if sticky_chain is None else "canonical_card_unavailable")
                elif (allow_disjoint_rebase and version_only and delta is not None
                        and previous and previous["normalized"] and previous["item_bytes"] is not None
                        and not board["is_pilot"] and current_version > expected_version
                        and independent_ink_keys(delta, ink_gesture, ordered_erase=True)):
                    # Compact point suffixes avoid rejecting a complete recent
                    # chain just because its expanded strokes exceed 1 MiB.
                    # Only pen/marker writes (never erasure or other edits) may
                    # inspect a longer bounded local chain after reconnect.
                    chain = request.app.state.document_deltas.chain(
                        board_id, expected_version, current_version, True,
                        independent_draw=not ink_gesture.startswith("erase:"))
                    if diagnostics is not None:
                        diagnostics["conflict_reason"] = "history_gap" if chain is None else "overlap_or_order"
                    if chain is not None:
                        previous = await conn.fetchrow(
                            """SELECT NULL::jsonb AS document,document_metadata AS metadata,item_order,
                                      version,item_bytes,TRUE AS normalized FROM board_documents WHERE board_id=$1""", board_id)
                        replacement = rebase_disjoint_ink(delta, ink_gesture, chain, previous["item_order"])
                        # Concurrent cuts of the same original stroke are safe
                        # only when both geometries can be proved to be subsets
                        # of its authentic historical polyline. Bound history
                        # replay, bytes and objects; fall back to strict CAS for
                        # large boards, missing history or any other edit.
                        if (replacement is None and ink_gesture.startswith("erase:")
                                and previous["item_bytes"] <= MAX_CUT_BASE_BYTES
                                and len(previous["item_order"]) <= MAX_CUT_BASE_ITEMS
                                and current_version-expected_version <= 4):
                            plan = history.cut_base_plan(board_id,expected_version)
                            historical = await asyncio.to_thread(replay_cut_base,plan) if plan is not None else None
                            if historical is None:
                                historical = await load_small_cut_base(conn,board_id,expected_version,2*MAX_CUT_BASE_BYTES)
                            if historical is not None:
                                # The current row is locked and the complete
                                # committed forward chain was already checked.
                                # Avoid downloading/replaying it again on every
                                # simultaneous erase. Check against the database's
                                # exact order and metadata before trusting replay.
                                def replay_cut_current():
                                    value = historical
                                    for committed in chain:
                                        value = apply_delta(value,committed)
                                    return value
                                authoritative = None
                                try:
                                    replayed = await asyncio.to_thread(replay_cut_current)
                                    if ([item["id"] for item in replayed["items"]] == list(previous["item_order"])
                                            and {k:v for k,v in replayed.items() if k!="items"} == decode_document(previous["metadata"])):
                                        authoritative = replayed
                                except (ValueError,TypeError,KeyError):
                                    pass
                                if authoritative is None:
                                    authoritative = decode_document(await conn.fetchval(
                                        "SELECT lektrus_board_document(d) FROM board_documents d WHERE board_id=$1",board_id))
                                # Cache exact *committed* documents only; this
                                # is independent of whether the attempted erase
                                # is safe, rejected, or subsequently committed.
                                for verified_version,verified_document in ((expected_version,historical),(current_version,authoritative)):
                                    if (board_id,verified_version) not in history.cut_bases:
                                        raw_base = await asyncio.to_thread(encode_cut_base,verified_document)
                                        history.remember_cut_base_raw(board_id,verified_version,raw_base)
                                replacement = await asyncio.to_thread(rebase_overlapping_erase,historical,authoritative,delta,ink_gesture,str(user["id"]),allow_covered_erase_ack,diagnostics)
                                if replacement is not None and "covered_roots" in replacement:
                                    protected_erase_roots=replacement.pop("covered_roots")
                                    if not replacement:
                                        # The user's requested removal is already
                                        # present in the authentic current state.
                                        # Do not generate a revision, history row,
                                        # or broadcast for a change that never occurred.
                                        if diagnostics is not None:
                                            diagnostics.pop("conflict_reason",None)
                                            diagnostics.pop("cut_rebase_reason",None)
                                            diagnostics["rebase_kind"]="covered_erase"
                                        return {"version":current_version,"rebased":True,"covered_roots":protected_erase_roots}
                                if replacement is not None and diagnostics is not None:
                                    diagnostics["rebase_kind"]="overlapping_erase"
                            elif diagnostics is not None:
                                diagnostics["cut_rebase_reason"]="history_unavailable"
                        elif replacement is None and diagnostics is not None:
                            if not ink_gesture.startswith("erase:"):
                                diagnostics["cut_rebase_reason"]="not_erase_gesture"
                            elif current_version-expected_version>4:
                                diagnostics["cut_rebase_reason"]="revision_gap_limit"
                            elif len(previous["item_order"])>MAX_CUT_BASE_ITEMS:
                                diagnostics["cut_rebase_reason"]="document_item_limit"
                            else:
                                diagnostics["cut_rebase_reason"]="document_byte_limit"
                elif diagnostics is not None and allow_disjoint_rebase and ink_gesture:
                    diagnostics["conflict_reason"] = "unsupported_ink_delta"
                if replacement is None:
                    error(409, f"Версия доски изменилась: {current_version}.")
                if diagnostics is not None:
                    diagnostics["conflict_reason"] = "legacy_ink_or_target"
                if previous["metadata"] is None or decode_document(previous["metadata"]).get("ink", []) != []:
                    error(409, f"Версия доски изменилась: {current_version}.")
                # Existing affected objects must really be top-level ink.
                # A forged erase gesture must not opt ordinary shapes into
                # this narrower concurrent-write protocol.
                sticky_touched = sticky_candidate_key(replacement,ink_gesture)
                mixed_touched = mixed_sticky_key(replacement,ink_gesture)
                touched = (student_ink_delta_keys(replacement) if mixed_touched is not None else
                           {sticky_touched} if sticky_touched is not None else independent_ink_keys(replacement, ink_gesture, ordered_erase=True))
                existing = touched.intersection(previous["item_order"])
                if (sticky_touched is not None and existing != touched) or (mixed_touched is not None and mixed_touched not in existing):
                    error(409, f"Версия доски изменилась: {current_version}.")
                if existing:
                    rows = await conn.fetch(
                        "SELECT item_id,item->>'kind' AS kind FROM board_document_items WHERE board_id=$1 AND item_id=ANY($2::text[])",
                        board_id, list(existing))
                    if {row["item_id"] for row in rows} != existing or any(row["kind"] not in (("sticky",) if row["item_id"] in (sticky_touched,mixed_touched) else ("pen","marker")) for row in rows):
                        error(409, f"Версия доски изменилась: {current_version}.")
                delta = replacement
                # Geometric rebase may remove and generate different fragment
                # IDs from the original request. The student permission guard
                # must inspect exactly those authoritative changed objects.
                if restricted:
                    student_ink_keys = student_ink_delta_keys(delta)
                    student_keys = student_ink_keys
                    if not student_keys:
                        error(409, f"Версия доски изменилась: {current_version}.")
                rebased = True
                if diagnostics is not None:
                    diagnostics.pop("conflict_reason", None)
            await ensure_baseline(conn, board_id, current_version)
            fast = False
            student_ink_fast = False
            student_object_fast = False
            base = None
            if delta is not None:
                if previous is None:
                    error(409, "Документ не найден.")
                fast = previous["metadata"] is not None
                if fast:
                    base = {**decode_document(previous["metadata"]),
                            "items": [{"id": key} for key in previous["item_order"]]}
                    if restricted:
                        # Under the board lock, read real affected objects.
                        # Legacy ink and non-ink targets use the full guard.
                        if student_ink_keys and base.get("ink", []) == []:
                            existing = student_ink_keys.intersection(previous["item_order"])
                            rows = await conn.fetch(
                                "SELECT item_id,item FROM board_document_items WHERE board_id=$1 AND item_id=ANY($2::text[])",
                                board_id, list(existing),
                            ) if existing else []
                            actual = {row["item_id"]: decode_document(row["item"]) for row in rows}
                            # Attached ink changes target an existing sticker,
                            # not a new object or an implicit sticker deletion.
                            # Read its full old value and let the same SQL guard
                            # compare all protected fields, including lock state.
                            changes = delta["items"]
                            if "point_edits" in changes:
                                edit = changes["point_edits"][0]
                                sticker_keys = {edit["id"]} if "stroke_id" in edit else set()
                            else:
                                sticker_keys = {item["id"] for item in changes.get("upsert", [])
                                                if item.get("kind") == "sticky"}
                            student_ink_fast = (
                                sticker_keys <= existing and actual.keys() == existing and all(
                                    isinstance(value, dict) and value.get("id") == key and
                                    (value.get("kind") == "sticky" if key in sticker_keys
                                     else value.get("kind") in ("pen", "marker"))
                                    for key, value in actual.items()
                                )
                            )
                            if student_ink_fast:
                                base["items"] = [actual.get(item["id"], item) for item in base["items"]]
                        if student_object_keys and base.get("ink", []) == []:
                            existing = student_object_keys.intersection(previous["item_order"])
                            rows = await conn.fetch(
                                "SELECT item_id,item FROM board_document_items WHERE board_id=$1 AND item_id=ANY($2::text[])",
                                board_id, list(existing),
                            ) if existing else []
                            actual = {row["item_id"]: decode_document(row["item"]) for row in rows}
                            student_object_fast = actual.keys() == existing and all(
                                isinstance(value, dict) and value.get("id") == key
                                for key, value in actual.items()
                            )
                            if student_object_fast:
                                base["items"] = [actual.get(item["id"], item) for item in base["items"]]
                        if not (student_ink_fast or student_object_fast):
                            base = decode_document(await conn.fetchval(
                                "SELECT lektrus_board_document(d) FROM board_documents d WHERE board_id=$1", board_id))
                            fast = False
                else:
                    base = decode_document(previous["document"])
                if isinstance(delta.get("items"), dict) and "point_edits" in delta["items"]:
                    # Load just the affected object on the normalized fast path.
                    # The version lock has already rejected stale checkpoints.
                    try:
                        edits = delta["items"]["point_edits"]
                        if not isinstance(edits, list) or len(edits) != 1 or not isinstance(edits[0], dict):
                            raise ValueError("Invalid point edits")
                        edit = edits[0]
                        key = edit.get("id")
                        if not isinstance(key, str) or not key or ink_gesture != edit.get("stroke_id", key):
                            raise ValueError("Wrong ink gesture")
                        if fast and not student_ink_fast:
                            raw_item = await conn.fetchval(
                                "SELECT item FROM board_document_items WHERE board_id=$1 AND item_id=$2", board_id, key)
                            if raw_item is None:
                                raise ValueError("Missing ink item")
                            base["items"] = [decode_document(raw_item) if item["id"] == key else item for item in base["items"]]
                        wire_delta = delta
                        delta = expand_point_edits(base, delta)
                    except (ValueError, TypeError, OverflowError):
                        error(422, "Некорректное изменение точек штриха.")
                document = patched_document(base, delta)
            elif previous:
                base = decode_document(await conn.fetchval(
                    "SELECT lektrus_board_document(d) FROM board_documents d WHERE board_id=$1", board_id))
            mark("prepare_ms")
            if diagnostics is not None:
                diagnostics["save_path"] = "student_ink" if student_ink_fast else "student_object" if student_object_fast else "normalized" if fast else "delta_full" if delta is not None else "full"
            # Every full save, patch and durable WebSocket commit uses this
            # check. A legacy editor without explicit co-teacher role is not
            # allowed to change shared metadata, even with a teacher account.
            previous_title = (base or {}).get("title", board["title"])
            previous_subject = (base or {}).get("subject", "")
            if base is None:
                previous_subject = await conn.fetchval("SELECT subject FROM board_organization WHERE board_id=$1",board_id) or ""
            if not metadata_allowed and (
                document.get("title", board["title"]) != previous_title or
                ("title" in (base or {}) and "title" not in document) or
                document.get("subject", "") != previous_subject
            ):
                error(403, "Название и предмет доступны владельцу, сопреподавателю и администратору.")
            if restricted:
                # Check the actual complete candidate before any document/asset/history mutation.
                # An empty new board permits student ink and own objects, not teacher metadata.
                student_base = base
                if student_base is None:
                    if document.get("title", board["title"]) != board["title"] or document.get("subject", "") != previous_subject or document.get("backgroundShared", True) is not True or document.get("background", {"mode":"dots","color":"#f7f7f8","opacity":100}) != {"mode":"dots","color":"#f7f7f8","opacity":100}:
                        error(403, "Ученик не может менять настройки новой доски.")
                    student_base = {key: value for key, value in document.items() if key in ("version", "title", "subject", "view", "preview", "background", "backgroundShared")}
                    student_base["items"] = []
                    if "ink" in document:
                        student_base["ink"] = []
                student_candidate = document
                if student_ink_fast or student_object_fast:
                    # apply_delta checked the complete ID index and order.
                    # Never pass untouched placeholder objects to the guard.
                    # Each omitted item is unchanged in both snapshots; the
                    # existing SQL guard checks all affected real objects.
                    student_base = {**base, "items": [item for item in base["items"] if item["id"] in student_keys]}
                    student_candidate = {**document, "items": [item for item in document["items"] if item["id"] in student_keys]}
                denial = await conn.fetchval(
                    "SELECT lektrus_private.student_document_delta_denial($1::jsonb,$2::jsonb,$3)",
                    encode_delta(student_base), encode_delta(student_candidate), user["id"]
                )
                if denial is not None:
                    if diagnostics is not None:
                        diagnostics["guard_code"] = denial
                    mark("permission_ms")
                    error(403, "Роль ученика не разрешает это изменение доски.")
            normalized_delta = False
            if delta is not None and not board["is_pilot"]:
                try:
                    next_items = item_map(document["items"])
                    if any(len(key.encode("utf-8")) > 1024 for key in next_items):
                        raise ValueError("Item ID too large for indexed storage")
                    normalized_delta = True
                except ValueError:
                    # Preserve compatibility with legacy documents whose item
                    # arrays have no stable unique IDs (metadata-only patches).
                    pass
            if fast and not normalized_delta:
                # Some legacy clients use arbitrarily long object IDs. Keep
                # their full-save fallback without writing placeholder items.
                base = decode_document(await conn.fetchval(
                    "SELECT lektrus_board_document(d) FROM board_documents d WHERE board_id=$1", board_id,
                ))
                document = patched_document(base, delta)
                fast = False
            if delta is not None and not fast:
                serialized = serialize_document(document)
            if not board["is_pilot"]:
                approval_events = await approvals.approve_new_media(conn, board_id, user, role, restricted, base, document, delta)
                if approval_request_id is not None and not any(e["request_id"] == approval_request_id for e in approval_events):
                    error(409, "attachment_request_identity_conflict")
            mark("permission_ms")
            history_group = await ink_history_group(conn,board_id,user,base,document,delta,ink_gesture)
            mark("history_group_ms")
            if normalized_delta:
                revision = await persist_normalized_items(
                    conn, board_id, previous, base, document, delta, user["id"], fast,
                )
            elif previous:
                revision = await conn.fetchrow(
                    """UPDATE board_documents
                          SET document=$2::jsonb,document_metadata=NULL,item_order=NULL,item_bytes=NULL,version=version+1,
                              updated_by=$3,updated_at=now()
                        WHERE board_id=$1
                        RETURNING version,updated_at""",
                    board_id, serialized, user["id"],
                )
                await conn.execute("DELETE FROM board_document_items WHERE board_id=$1", board_id)
            else:
                revision = await conn.fetchrow(
                    """INSERT INTO board_documents(board_id,document,version,updated_by)
                       VALUES($1,$2::jsonb,1,$3)
                       RETURNING version,updated_at""",
                    board_id, serialized, user["id"],
                )
            # Project only authorized metadata changes to the board catalogue.
            # The normal ink/object save still performs one board row update.
            new_title = document.get("title")
            if not metadata_allowed or not isinstance(new_title,str) or not new_title.strip() or len(new_title)>300 or (new_title==previous_title and not (delta and "title" in delta.get("set",{}))):
                new_title = None
            await conn.execute(
                "UPDATE boards SET updated_at=now(),title=COALESCE($2,title) WHERE id=$1", board_id,new_title,
            )
            new_subject = document.get("subject",previous_subject if base is None else "")
            if metadata_allowed and isinstance(new_subject,str) and len(new_subject)<=80 and (
                new_subject!=previous_subject or (delta and "subject" in delta.get("set",{}))
            ):
                await conn.execute("""INSERT INTO board_organization(board_id,subject) VALUES($1,$2)
                    ON CONFLICT(board_id) DO UPDATE SET subject=excluded.subject,updated_at=now()""",board_id,new_subject)
            mark("write_ms")
            prune_queue=request.app.state.history_prune_queue
            prune_action=await record_revision(conn,board_id,revision,user,base,document,delta,history_group,complete_document=not fast,wire_delta=wire_delta,timings=timings,item_bytes=previous["item_bytes"] if fast else 0,
                defer_ink_prune=prune_queue.can_defer(board_id,revision["version"]))
            mark("history_ms")
        # Only publish after successful transaction commit, but before pool
        # release (which awaits connection reset) and before the next writer.
        mark("commit_ms")
        committed_at_ms = round(time.time()*1000)
        version = revision["version"]
        if prune_action == "defer":
            prune_queue.enqueue(board_id,version)
        elif prune_action == "pruned":
            prune_queue.completed(board_id,version)
        if delta is not None:
            history.remember(board_id, version, delta, wire_delta)
    # A bounded, already committed patch can travel with the revision notice.
    # Older clients and clients missing its base still use the normal GET.
    event = {"type": "document_changed", "version": version}
    if delta is not None:
        patch = {"base_version": version-1, "delta": wire_delta if wire_delta is not None else delta,
                 "updated_at": revision["updated_at"].isoformat(), "updated_by": str(user["id"]),
                 "committed_at_ms": committed_at_ms}
        if len(json.dumps(patch, ensure_ascii=False).encode("utf-8")) <= 64 * 1024:
            event.update(patch)
            if wire_delta is not None:
                event["_ink_point_delta"] = True
    if ink_cursor is not None:
        event["ink_cursor"] = ink_cursor
    # The transaction has committed. A failed best-effort notification
    # cannot undo the write and must not turn its ACK into a false 500.
    # Peers recover missing revisions via their version watchdog.
    for notice in [event, *approval_events]:
        try:
            await announce_board_event(board_id, notice, request.app.state.pool)
        except Exception:
            logging.getLogger("lektrus.realtime").warning("Committed board notification failed", exc_info=True)
            server_sync_journal(request.app).submit(board_id,user["id"],{
                "event":"commit_notification_failed","version":version,
                "occurred_at_ms":round(time.time()*1000),
                "transport":"socket" if isinstance(request,WebSocket) else "http",
            })
    mark("broadcast_ms")
    if version_only:
        return {"version": version, **({"rebased": True} if rebased else {}),
                **({"covered_roots":protected_erase_roots} if protected_erase_roots else {})}
    return {"board_id": str(board_id), "document": document, "version": version,
            "updated_at": revision["updated_at"].isoformat(), "updated_by": str(user["id"])}


async def persist_document(board_id: UUID, expected_version: int, request: Request | WebSocket,
                           user, version_only: bool, document: dict | None = None,
                           delta: dict | None = None, ink_gesture: str | None = None, ink_cursor: dict | None = None,
                           approval_request_id: str | None = None, allow_disjoint_rebase: bool = False,
                           rollback_grant=None, rollback_token=None, allow_covered_erase_ack: bool = False):
    started = time.monotonic()
    occurred_at = round(time.time()*1000)
    transport = "socket" if isinstance(request, WebSocket) else "http"
    timings = {}
    diagnostics = {}
    writer = server_sync_journal(request.app)
    def log_event(event, **fields):
        writer.submit(board_id, user["id"], {"event":event, "expected_version":expected_version,
            "transport":transport, "occurred_at_ms":occurred_at, "elapsed_ms":round((time.monotonic()-started)*1000),
            "timings_ms":timings, "ink":bool(ink_gesture), "engine":"legacy-rollback" if rollback_grant else "legacy", **diagnostics, **fields})
    try:
        result = await _persist_document(board_id, expected_version, request, user, version_only,
                                        document, delta, ink_gesture, ink_cursor, approval_request_id, timings, diagnostics,
                                        allow_disjoint_rebase,rollback_grant,rollback_token,allow_covered_erase_ack)
    except HTTPException as exc:
        reason = None
        if exc.status_code == 403:
            if exc.detail == "Роль ученика не разрешает это изменение доски.":
                reason = "student_delta_denied"
            elif exc.detail == "Название и предмет доступны владельцу, сопреподавателю и администратору.":
                reason = "metadata_denied"
            else:
                reason = "access_denied"
        if exc.status_code==409 and ink_gesture and diagnostics.get("conflict_reason")=="unsupported_ink_delta":
            # Safe metadata only: no IDs, contents, coordinates, style values,
            # raw gesture, text, URL, token or document payload.
            try:
                diagnostics["ink_delta_shape"]=ink_conflict_shape(delta,ink_gesture)
            except (TypeError,ValueError,KeyError,RecursionError): pass
            diagnostics.setdefault("sticky_rebase_reason","classifier_or_prerequisite")
        log_event("save_error",status=exc.status_code,**({"denial_reason":reason} if reason else {}))
        raise
    except asyncpg.PostgresError as exc:
        if exc.sqlstate=="55000" and exc.message=="legacy_protocol_frozen":
            log_event("save_error",status=409)
            error(409,"legacy_protocol_frozen")
        log_event("save_error",status=500)
        raise
    except Exception:
        log_event("save_error",status=500)
        raise
    if result.get("rebased"):
        log_event("ink_rebased",version=result["version"])
    if not ink_gesture or writer.sample_ink(board_id,user["id"]):
        log_event("ink_save_sample" if ink_gesture else "save_ack",version=result["version"])
    return result


@app.post("/api/v1/boards/{board_id}/sync-journal")
async def post_board_sync_journal(board_id: UUID, data: SyncJournalBatch, request: Request,
                                 user=Depends(current_user)):
    async with request.app.state.pool.acquire() as conn:
        await board_access(conn, board_id, user["id"])
    events, rejected = data.validated_events()
    # Authorized metadata-only diagnostic, not a document write. Keep valid
    # pupil records even if one trace in the batch fails validation.
    if rejected:
        server_sync_journal(request.app).submit(board_id,user["id"],{
            "event":"client_journal_invalid_rows","count":rejected,
            "occurred_at_ms":round(time.time()*1000)})
    if not events:
        error(422, "Нет допустимых записей журнала.")
    accepted = await write_sync_events(request.app.state.pool, board_id, user["id"], "client", events)
    if not accepted:
        error(429, "Журнал занят; повторите отправку.")
    return {"ok": True, **({"rejected":rejected} if rejected else {})}


@app.get("/api/v1/boards/{board_id}/sync-journal")
async def get_board_sync_journal(board_id: UUID, request: Request, user=Depends(current_user)):
    if not user["is_admin"]:
        error(403, "Журнал доступен только администратору.")
    writer = server_sync_journal(request.app)
    writer.flush_trace(board_id)
    writer.flush_vnext(board_id)
    await writer.drain()
    async with request.app.state.pool.acquire() as conn:
        await board_access(conn, board_id, user["id"])
        rows=await read_sync_events(conn,board_id)
        version=await conn.fetchval("SELECT version FROM board_documents WHERE board_id=$1", board_id)
        vnext_state=await read_vnext_export_state(conn,board_id)
    return {"board_id":str(board_id),**export_metadata(rows,version,writer),"vnext_state":vnext_state,"events":rows}


@legacy_route(app.put("/api/v1/boards/{board_id}/document"))
async def save_document(board_id: UUID, data: SaveDocumentInput, request: Request,
                        version_only: bool = False, ink_gesture: str | None = Query(None,max_length=128), user=Depends(current_user)):
    return await persist_document(board_id, data.expected_version, request, user, version_only,
                                  document=data.document,ink_gesture=ink_gesture,
                                  rollback_grant=request.headers.get("X-Lektrus-Rollback-Grant"),
                                  rollback_token=request.headers.get("Authorization","")[7:])


@legacy_route(app.patch("/api/v1/boards/{board_id}/document"))
async def patch_document(board_id: UUID, data: PatchDocumentInput, request: Request,
                         version_only: bool = False, ink_gesture: str | None = Query(None,max_length=128),
                         disjoint_ink_rebase: bool = False, covered_erase_ack: bool = False, user=Depends(current_user)):
    return await persist_document(board_id, data.expected_version, request, user, version_only,
                                  delta=data.delta,ink_gesture=ink_gesture,allow_disjoint_rebase=disjoint_ink_rebase,
                                  allow_covered_erase_ack=covered_erase_ack,
                                  rollback_grant=request.headers.get("X-Lektrus-Rollback-Grant"),
                                  rollback_token=request.headers.get("Authorization","")[7:])

class AttachmentDecisionInput(BaseModel):
    approved: bool = Field(strict=True)
    x: float | None = None
    y: float | None = None


async def native_attachment_mode(conn, board_id, request):
    """The board row is already locked; no legacy writer or second socket."""
    native = await conn.fetchval("""SELECT coalesce((to_jsonb(b)->>'ink_vnext_native')::boolean,false)
        FROM boards b WHERE id=$1""", board_id)
    gateway = getattr(request.app.state, "ink_vnext_gateway", None)
    if not native and getattr(gateway,"persistent_imports",False):
        from admin_migration_admission import persistent_import_on_connection
        native=await persistent_import_on_connection(conn,board_id,editable=True)
    if not native:
        return False
    if (not getattr(gateway, "new_boards", False) or board_id in getattr(gateway,"boards",()) or not await conn.fetchval(
        """SELECT writer_mode='isolated_test' AND requires_pilot_epoch
            FROM ink_vnext_streams WHERE board_id=$1""", board_id)):
        error(409, "Запись на доску приостановлена.")
    return True


@app.post("/api/v1/boards/{board_id}/attachment-requests", status_code=201)
async def register_native_attachment_request(board_id: UUID, data: dict, request: Request,
                                             user=Depends(current_user)):
    from ink_role_policy import ink_participant_capabilities
    async with request.app.state.pool.acquire() as conn, conn.transaction():
        board, role = await board_access(conn, board_id, user["id"], lock=True)
        participant, writable, _ = ink_participant_capabilities(role,await board_participant(conn,board_id,user,role))
        if not await native_attachment_mode(conn, board_id, request):
            error(409, "Этот маршрут доступен только на новой доске.")
        if not writable or participant != "student" or board["is_pilot"] or await conn.fetchval("SELECT billing_readonly($1)",board_id):
            error(403, "Запрос доступен ученику.")
        try:
            event=validate_live_event(data,role=role,user_id=str(user["id"]),name=str(user["display_name"] or "Участник"))
            if event["type"]!="attachment_request":
                raise InvalidLiveEvent("invalid_attachment_request")
        except InvalidLiveEvent as exc:
            error(422,str(exc))
        return await approvals.register_request(conn,board_id,user["id"],event,native=True)


@app.get("/api/v1/boards/{board_id}/attachment-requests")
async def get_attachment_requests(board_id: UUID, request: Request, user=Depends(current_user)):
    async with request.app.state.pool.acquire() as conn:
        board, role = await board_access(conn, board_id, user["id"])
        participant = await board_participant(conn, board_id, user, role)
        native = await conn.fetchval("""SELECT coalesce((to_jsonb(b)->>'ink_vnext_native')::boolean,false)
            FROM boards b WHERE id=$1""",board_id)
        if not native and getattr(getattr(request.app.state,"ink_vnext_gateway",None),"persistent_imports",False):
            from admin_migration_admission import persistent_import_on_connection
            native=await persistent_import_on_connection(conn,board_id,editable=True)
        if native:
            from ink_role_policy import ink_participant_capabilities
            participant, _, _ = ink_participant_capabilities(role,participant)
        return await approvals.list_requests(conn, board_id, user["id"], approvals.can_decide(role, participant))


@app.post("/api/v1/boards/{board_id}/attachment-requests/{request_id}/decision")
async def decide_attachment_request(board_id: UUID, request_id: str, data: AttachmentDecisionInput,
                                    request: Request, user=Depends(current_user)):
    if data.approved and (data.x is None or data.y is None or not (-1e7 < data.x < 1e7 and -1e7 < data.y < 1e7)):
        error(422, "Некорректное расположение вложения.")
    pool = request.app.state.pool
    for _ in range(5):
        async with pool.acquire() as conn:
            async with conn.transaction():
                board, role = await board_access(conn, board_id, user["id"], lock=True)
                participant = await board_participant(conn, board_id, user, role)
                if not approvals.can_decide(role, participant) or board["is_pilot"]:
                    error(403, "Решение доступно преподавателю.")
                if await conn.fetchval("SELECT billing_readonly($1)", board_id):
                    error(403, "Доска доступна только для просмотра.")
                native = await native_attachment_mode(conn, board_id, request)
                if native:
                    from ink_role_policy import ink_participant_capabilities
                    native_role, writable, _ = ink_participant_capabilities(role,participant)
                    if not writable or native_role not in ("owner","co_teacher"):
                        error(403,"Решение доступно преподавателю.")
                row = await approvals.get_request(conn, board_id, request_id)
                if row["approved"] is not None:
                    return {"result": approvals.unpack(row["result_event"])}
                if native:
                    if data.approved:
                        error(409,"Одобрение выполняется через журнал новой доски.")
                    return {"result": await approvals.resolve(conn,row,user,role,False,native=True)}
                if not data.approved:
                    rejected = await approvals.resolve(conn, row, user, role, False)
                else:
                    rejected = None
                    version = await conn.fetchval("SELECT version FROM board_documents WHERE board_id=$1", board_id) or 0
                    payload = approvals.unpack(row["request_event"])
                    item = {
                        "id": "approved-media-" + request_id, "kind": payload["kind"],
                        "x": data.x, "y": data.y, "width": payload["width"], "height": payload["height"],
                        "text": "", "assetId": row["asset_id"], "name": payload["attachment_name"],
                        "mime": payload["mime"], "createdBy": str(user["id"]),
                    }
                    if item["kind"] == "image":
                        item["imageSourceAspect"] = item["width"] / item["height"]
        if rejected:
            await announce_board_event(board_id, rejected, pool)
            return {"result": rejected}
        try:
            if version:
                saved = await persist_document(board_id, version, request, user, True,
                    delta={"items": {"upsert": [item]}}, approval_request_id=request_id)
            else:
                saved = await persist_document(board_id, 0, request, user, True,
                    document={"version": 1, "title": board["title"], "view": {"x": 0, "y": 0, "zoom": 1}, "items": [item]},
                    approval_request_id=request_id)
        except HTTPException as exc:
            if exc.status_code != 409:
                raise
            continue  # either a peer revision or a competing decision won
        async with pool.acquire() as conn:
            row = await approvals.get_request(conn, board_id, request_id)
        return {"result": approvals.unpack(row["result_event"]), "inserted_item": item, "version": saved["version"]}
    error(409, "Доска изменилась. Повторите согласование.")


@legacy_route(app.websocket("/api/v1/boards/{board_id}/events"))
async def board_events(websocket: WebSocket, board_id: UUID):
    origin = websocket.headers.get("origin")
    if not origin or origin.rstrip("/") not in allowed_origins():
        await websocket.close(code=4403)
        return
    await websocket.accept()
    ink_worker = None
    ingress_task = None
    try:
        initial = await asyncio.wait_for(websocket.receive_json(), timeout=5)
        if not isinstance(initial, dict) or initial.get("type") != "auth":
            await websocket.close(code=4401)
            return
        token = initial.get("token", "")
        presence_enabled = initial.get("presence", False)
        presence_visible = initial.get("visible", True)
        compact_ink = initial.get("compact_ink", False)
        document_patches = initial.get("document_patches", False)
        ink_point_deltas = initial.get("ink_point_deltas", False)
        durable_ink_commits = initial.get("durable_ink_commits", False)
        durable_object_commits = initial.get("durable_object_commits", False)
        if type(durable_object_commits) is not bool or (durable_object_commits and not durable_ink_commits):
            await websocket.close(code=4401)
            return
        ink_commit_chain = initial.get("ink_commit_chain", False)
        disjoint_ink_rebase = initial.get("disjoint_ink_rebase") is True and durable_ink_commits is True
        covered_erase_ack = initial.get("covered_erase_ack") is True and disjoint_ink_rebase
        ink_motion = initial.get("ink_motion", False)
        sticker_stroke_motion = initial.get("sticker_stroke_motion", False)
        if type(sticker_stroke_motion) is not bool:
            await websocket.close(code=4401)
            return
        sticker_stroke_motion = sticker_stroke_motion and ink_motion is True and durable_ink_commits is True
        sticker_erase_motion = initial.get("sticker_erase_motion", False)
        if type(sticker_erase_motion) is not bool:
            await websocket.close(code=4401)
            return
        sticker_erase_motion = sticker_erase_motion and sticker_stroke_motion
        sync_trace = initial.get("sync_trace") is True
        socket_diagnostics = initial.get("socket_diagnostics") is True
        buffer_diagnostics = socket_diagnostics and initial.get("buffer_diagnostics") is True
        idle_age = initial.get("idle_age_ms")
        idle_enabled = idle_age is not None
        if idle_enabled and (not presence_enabled or not valid_idle_age(idle_age)):
            await websocket.close(code=4401)
            return
        background_idle = initial.get("background_idle", False)
        if type(background_idle) is not bool or (background_idle and not idle_enabled):
            await websocket.close(code=4401)
            return
        activity_deadline = (background_deadline(initial.get("background"), idle_age)
                             if background_idle else idle_deadline(idle_age) if idle_enabled else None)
        if activity_deadline is not None and activity_deadline <= time.monotonic():
            await websocket.close(code=4410)
            return
        if type(presence_enabled) is not bool or type(presence_visible) is not bool or type(compact_ink) is not bool or type(document_patches) is not bool or type(ink_point_deltas) is not bool or type(durable_ink_commits) is not bool or type(ink_commit_chain) is not bool or type(ink_motion) is not bool:
            await websocket.close(code=4401)
            return
        claims = jwt_claims(token)
        user = await lookup_board_session(websocket.app.state.pool, board_id, token, include_version=True)
        gateway = getattr(websocket.app.state, "ink_vnext_gateway", None)
        # Use the same fresh, schema-compatible authorization row: no second
        # DB read and no assumption that a legacy-only identity has vNext
        # fields. The persisted native marker survives disabling the gateway.
        if user.get("legacy_frozen",False) and (user.get("native_ink",False) or gateway is not None and await gateway.allows_board(board_id)):
            # An enabled frozen board cannot consume another set of seats or
            # open an old editor socket alongside the new journal.
            await websocket.close(code=4403)
            return
        # Invisible presence is a privilege of the authenticated administrator.
        # Old clients may request it, but cannot hide an ordinary account.
        if presence_enabled and not user["is_admin"]:
            presence_visible=True
        current_role = user["role"]
        current_version = user["version"]
        if len(_subscribers[board_id]) >= 100:
            await websocket.close(code=4429)
            return
        # Reserve one seat for the owner; multiple tabs count once.
        if not user["unlimited"] and not billing_seat_available(board_id,user["owner_id"],user["id"]):
            await websocket.send_json({"type": "plan_limit", **limit_detail("participants")})
            await websocket.close(code=4409)
            return
        user_id = str(user["id"])
        # Assign only for visible presence joins; auxiliary sockets must not
        # consume a color. Reconnecting tabs of the same person share one seat.
        active_presence = list(_subscriber_users.get(board_id, {}).values())
        already_present = any(meta.get("user_id") == user_id for meta in active_presence)
        color = participant_color(user_id, active_presence, role=current_role,
                                  sequence=_board_color_slots.get(board_id, 0))
        user_meta = {
            "user_id": user_id,
            "name": str(user["display_name"] or "Участник")[:100],
            "role": current_role,
            "participant_role": user["participant_role"] or ("owner" if current_role == "owner" else "observer" if current_role == "viewer" else "student"),
            "online_at": str(int(time.time() * 1000)),
            "color": color,
        }
        _subscribers[board_id][websocket] = token
        if compact_ink:
            _compact_ink_subscribers.add(websocket)
        if document_patches:
            _document_patch_subscribers.add(websocket)
            if ink_point_deltas:
                _ink_point_delta_subscribers.add(websocket)
        if sticker_stroke_motion:
            _sticker_stroke_subscribers.add(websocket)
        if sticker_erase_motion:
            _sticker_erase_subscribers.add(websocket)
        if presence_enabled:
            _presence_watchers[board_id].add(websocket)
            if presence_visible:
                _subscriber_users[board_id][websocket] = user_meta
                if not already_present and current_role != "owner":
                    _board_color_slots[board_id] = _board_color_slots.get(board_id, 0) + 1
        await websocket.send_json({"type": "ready", "version": current_version,
                                   **({"compact_ink": True} if compact_ink else {}),
                                   **({"durable_ink_commits": True} if durable_ink_commits else {}),
                                   **({"durable_object_commits": True} if durable_object_commits else {}),
                                   **({"ink_commit_chain": True} if durable_ink_commits and ink_commit_chain else {}),
                                   **({"disjoint_ink_rebase": True} if disjoint_ink_rebase else {}),
                                   **({"covered_erase_ack": True} if covered_erase_ack else {}),
                                   **({"ink_motion": True} if ink_motion and durable_ink_commits else {}),
                                   **({"sticker_stroke_motion": True} if sticker_stroke_motion else {}),
                                   **({"sticker_erase_motion": True} if sticker_erase_motion else {}),
                                   **({"idle_lease": True} if idle_enabled else {}),
                                   **({"background_idle": True} if background_idle else {}),
                                   **({"sync_trace": True} if sync_trace else {}),
                                   **({"socket_diagnostics": True} if socket_diagnostics else {}),
                                   **({"buffer_diagnostics": True} if buffer_diagnostics else {})})
        if presence_enabled:
            await websocket.send_json({"type": "presence_state", "users": _unique_presence(board_id)})
            if presence_visible and not already_present:
                await announce_presence(board_id, joins=[user_meta],
                                        pool=websocket.app.state.pool, exclude=websocket)
        transport_closes = getattr(websocket.app.state, "live_transport_closes", None)
        # Version/role are recorded even when the client journal is absent.
        client_build = initial.get("client_build")
        client_platform = initial.get("client_platform")
        server_sync_journal(websocket.app).submit(board_id,user["id"],{
            "event":"socket_session_ready","role":user_meta["participant_role"],"version":current_version,
            "occurred_at_ms":round(time.time()*1000),"transport":"socket",
            **({"build_id":client_build} if isinstance(client_build,str) and 1<=len(client_build)<=96
               and client_build.isascii() and all(ch.isalnum() or ch in "_.-" for ch in client_build) else {}),
            **({"platform":client_platform} if client_platform in ("web","android","ios") else {}),
        })
        limiter = EventRateLimit()
        last_activity_auth = time.monotonic()
        last_ink_commit = None
        trace_window, trace_count = time.monotonic(), 0

        async def commit_one(message, refreshed_user=None):
            nonlocal last_ink_commit
            # Persist through exactly the same version lock, access,
            # history and student permission checks as HTTP PATCH.
            # The motion relay does not write this durable document.
            request_id = message.get("request_id")
            try:
                if refreshed_user is None:
                    refreshed_user = await lookup_board_session(websocket.app.state.pool, board_id, token)
                current_role = refreshed_user["role"]
                if not refreshed_user["unlimited"] and not billing_seat_available(board_id,refreshed_user["owner_id"],refreshed_user["id"]):
                    error(403, "Недостаточно прав для изменения доски.")
                if not durable_ink_commits or refreshed_user["is_pilot"] or current_role not in ("owner", "editor"):
                    error(403, "Недостаточно прав для изменения доски.")
                if not isinstance(request_id, str) or not 1 <= len(request_id) <= 96:
                    error(422, "Некорректный идентификатор запроса.")
                if set(message) - {"type","request_id","expected_version","delta","ink_gesture","cursor","after_request_id","rollback_grant"}:
                    error(422, "Некорректный запрос.")
                rollback_grant=message.get("rollback_grant")
                if "rollback_grant" in message and (not isinstance(rollback_grant,str) or "after_request_id" in message):
                    error(422,"legacy_rollback_grant_invalid")
                version, delta, gesture = message.get("expected_version"), message.get("delta"), message.get("ink_gesture")
                if type(version) is not int or not 1 <= version <= 2**63-1 or not isinstance(delta,dict):
                    error(422, "Некорректные изменения.")
                if gesture is None:
                    if not durable_object_commits or "after_request_id" in message or "cursor" in message:
                        error(422, "Некорректное изменение объекта.")
                elif not isinstance(gesture,str) or not 1 <= len(gesture) <= 128:
                    error(422, "Некорректный идентификатор штриха.")
                base_version = version
                target_keys = independent_ink_keys(delta, gesture) if disjoint_ink_rebase else None
                if "after_request_id" in message:
                    predecessor = message["after_request_id"]
                    if (not ink_commit_chain or not isinstance(predecessor,str) or predecessor == request_id
                            or last_ink_commit is None or last_ink_commit[:2] != (predecessor, version)):
                        error(409, "Предыдущая запись штриха не подтверждена.")
                    if last_ink_commit[2] != version:
                        # Only the very same single stroke can follow a
                        # successfully remapped predecessor. New eraser IDs
                        # require a fresh authoritative baseline.
                        if (not disjoint_ink_rebase or gesture != last_ink_commit[3]
                                or not gesture or gesture.startswith("erase:")
                                or target_keys != {gesture} or last_ink_commit[4] != target_keys):
                            error(409, "Предыдущая запись штриха не подтверждена.")
                        base_version = last_ink_commit[2]
                        delta = rebase_disjoint_ink(delta, gesture, [])
                cursor = None
                if "cursor" in message:
                    raw_cursor = message["cursor"]
                    if not isinstance(raw_cursor,dict):
                        error(422, "Некорректный курсор.")
                    try:
                        cursor = validate_live_event({**raw_cursor,"type":"cursor"}, role=current_role,
                            user_id=str(refreshed_user["id"]), name=str(refreshed_user["display_name"] or "Участник"))
                    except InvalidLiveEvent:
                        error(422, "Некорректный курсор.")
                    # Respect invisible mode on the authenticated socket.
                    if presence_enabled and not presence_visible:
                        cursor = None
                # lookup_board_session has already verified maintenance,
                # guest scope, board membership and token revocation.
                # Reuse its permission fields; no second session query.
                try:
                    saved = await persist_document(board_id, base_version, websocket, refreshed_user, True,
                        delta=delta, ink_gesture=gesture, ink_cursor=cursor,
                        allow_disjoint_rebase=disjoint_ink_rebase,allow_covered_erase_ack=covered_erase_ack,
                        rollback_grant=rollback_grant,rollback_token=token)
                except (HTTPException, *DATABASE_UNAVAILABLE_ERRORS):
                    raise
                except Exception:
                    # Do not terminate the reader/worker for a transient
                    # database failure. The write outcome may be ambiguous:
                    # invalidate the chain, report failure and let the client
                    # reconcile the version before any retry.
                    last_ink_commit = None
                    logging.getLogger("lektrus.realtime").exception("Board checkpoint failed")
                    await websocket.send_json({"type":"ink_commit_ack","request_id":request_id,
                        "status":500,"detail":"Не удалось подтвердить запись. Сверяем версию доски."})
                    return
                # A covered erase is confirmed against an existing revision,
                # not the writer's predicted successor. Never let a chained
                # candidate refer to a fragment it thinks was inserted.
                covered = saved.get("covered_roots")
                last_ink_commit = (request_id, version+1, saved["version"], gesture, target_keys) if gesture is not None and not covered else None
                rebased_ack = saved["version"] != version+1 or bool(covered)
                if rebased_ack and not saved.get("rebased"):
                    server_sync_journal(websocket.app).submit(board_id,user["id"],{
                        "event":"ink_rebased","expected_version":version,"actual_version":base_version,
                        "version":saved["version"],"transport":"socket","occurred_at_ms":round(time.time()*1000)})
                await websocket.send_json({"type":"ink_commit_ack","request_id":request_id,"version":saved["version"],
                    **({"rebased":True} if rebased_ack else {}),**({"covered_roots":covered} if covered else {})})
            except DATABASE_UNAVAILABLE_ERRORS:
                last_ink_commit = None
                await websocket.send_json({"type":"ink_commit_ack","request_id":request_id,
                    "status":503,"detail":DATABASE_UNAVAILABLE_MESSAGE})
            except HTTPException as exc:
                last_ink_commit = None
                detail = exc.detail
                # The dependency failure occurs before persist_document and otherwise has no server journal entry.
                if exc.status_code == 409 and detail == "Предыдущая запись штриха не подтверждена.":
                    server_sync_journal(websocket.app).submit(board_id, user["id"], {"event":"commit_chain_rejected","status":409,
                        "occurred_at_ms":round(time.time()*1000),"expected_version":version,"transport":"socket"})
                await websocket.send_json({"type":"ink_commit_ack","request_id":request_id,
                    "status":exc.status_code,"detail":detail})

        # A negotiated client has one ordered, bounded checkpoint worker.
        # Receiving/relaying geometry never waits for the database write.
        ink_queue = asyncio.Queue(maxsize=4)

        async def write_ink_queue():
            last_sample = -float("inf")
            try:
                while True:
                    message, enqueued_at = await ink_queue.get()
                    try:
                        now = time.monotonic()
                        wait_ms = round((now-enqueued_at)*1000)
                        if wait_ms>=250 or now-last_sample>=5:
                            last_sample = now
                            server_sync_journal(websocket.app).submit(board_id,user["id"],{
                                "event":"commit_queue_wait","elapsed_ms":wait_ms,
                                "count":ink_queue.qsize(),"occurred_at_ms":round(time.time()*1000),
                                "transport":"socket",
                            })
                        await commit_one(message)
                    finally:
                        ink_queue.task_done()
            except asyncio.CancelledError:
                raise
            except Exception:
                logging.getLogger("lektrus.realtime").exception("Ink checkpoint worker failed")
                try:
                    await websocket.close(code=1011)
                except Exception:
                    pass

        if ink_motion and durable_ink_commits:
            ink_worker=asyncio.create_task(write_ink_queue())
        ingress = LiveFrameReader(limiter)
        ingress_task = asyncio.create_task(ingress.read(websocket.receive_text))
        while True:
            remaining = float(claims["exp"]) - time.time()
            idle_remaining = activity_deadline - time.monotonic() if activity_deadline is not None else float("inf")
            if idle_remaining <= 0:
                await websocket.close(code=4410)
                return
            if remaining <= 0:
                await websocket.close(code=4401)
                return
            try:
                frame = await asyncio.wait_for(
                    ingress.receive(), timeout=min(30, remaining, idle_remaining)
                )
                received_at_ms = frame.received_at_ms
                if frame.raw is None:
                    await websocket.close(code=1009)
                    return
                try:
                    message = json.loads(frame.raw)
                except (ValueError, TypeError):
                    await websocket.send_json({"type": "event_error", "reason": "invalid_json"})
                    continue
                if not isinstance(message, dict):
                    await websocket.send_json({"type": "event_error", "reason": "invalid_frame"})
                    continue
                trace = None
                if sync_trace and message.get("type") in TRACE_KINDS and "sync_trace" in message:
                    raw_trace = message.pop("sync_trace")
                    trace_now = time.monotonic()
                    if trace_now-trace_window>=1:
                        trace_window, trace_count = trace_now, 0
                    # Permit normal jitter, but never let untrusted tracing
                    # metadata turn every pointer packet into journal work.
                    if trace_count<8:
                        trace_count += 1
                        try:
                            trace = SyncTraceEnvelope.model_validate(raw_trace).model_dump(exclude_none=True)
                        except ValueError:
                            pass  # Optional telemetry cannot invalidate a valid action.
                if message.get("type") == "activity":
                    fields = {"type","idle_age_ms","background"} if background_idle else {"type","idle_age_ms"}
                    if not idle_enabled or set(message) != fields or not valid_idle_age(message["idle_age_ms"]):
                        await websocket.send_json({"type":"event_error","reason":"invalid_activity"})
                        continue
                    try:
                        deadline = (background_deadline(message["background"], message["idle_age_ms"])
                                    if background_idle else idle_deadline(message["idle_age_ms"]))
                    except ValueError:
                        await websocket.send_json({"type":"event_error","reason":"invalid_activity"})
                        continue
                    # Authenticated socket-local lease, no DB traffic or peer fan-out.
                    if time.monotonic() - last_activity_auth >= 30:
                        await lookup_board_session(websocket.app.state.pool, board_id, token)
                        last_activity_auth = time.monotonic()
                    activity_deadline = deadline
                    continue
                if message.get("type") == "ink_commit" and ink_worker is not None:
                    if ink_worker.done() or ink_queue.full() or not limiter.check("ink_commit"):
                        server_sync_journal(websocket.app).submit(board_id, user["id"], {"event":"commit_queue_rejected","status":429,
                            "occurred_at_ms":round(time.time()*1000),"count":ink_queue.qsize(),"transport":"socket"})
                        await websocket.send_json({"type":"ink_commit_ack","request_id":message.get("request_id"),"status":429,"detail":"Очередь сохранения занята."})
                    else:
                        ink_queue.put_nowait((message,time.monotonic()))
                    continue
                auth_started = time.monotonic() if trace is not None else None
                refreshed_user, checked_peers, checked_rows = await authorize_live_frame(
                    websocket.app.state.pool, board_id, websocket, token, message.get("type")
                )
                auth_ms = round((time.monotonic()-auth_started)*1000) if auth_started is not None else None
                if not refreshed_user["unlimited"] and not billing_seat_available(board_id,refreshed_user["owner_id"],refreshed_user["id"]):
                    await websocket.send_json({"type":"plan_limit", **limit_detail("participants")})
                    await websocket.close(code=4409)
                    return
                current_role = refreshed_user["role"]
                participant_role = refreshed_user["participant_role"] or ("owner" if current_role == "owner" else "observer" if current_role == "viewer" else "student")
                updated_presence = []
                own_presence = [meta for meta in _subscriber_users.get(board_id, {}).values()
                                if meta["user_id"] == str(refreshed_user["id"])]
                role_changed = bool(own_presence and own_presence[0]["role"] != current_role)
                new_color = None
                if role_changed:
                    new_color = participant_color(str(refreshed_user["id"]),
                        [meta for meta in _subscriber_users.get(board_id, {}).values()
                         if meta["user_id"] != str(refreshed_user["id"])],
                        role=current_role, sequence=_board_color_slots.get(board_id, 0))
                    if current_role != "owner":
                        _board_color_slots[board_id] = _board_color_slots.get(board_id, 0) + 1
                for meta in own_presence:
                    if role_changed or meta.get("participant_role") != participant_role:
                        meta.update(role=current_role, participant_role=participant_role)
                        if new_color is not None:
                            meta["color"] = new_color
                        updated_presence.append(meta)
                if updated_presence:
                    await announce_presence(board_id, joins=[updated_presence[0]], pool=websocket.app.state.pool)
                if message.get("type") == "ping":
                    pong = {"type": "pong", "version": refreshed_user["version"]}
                    if message.get("diagnostics") is True:
                        pong["server_time_ms"] = round(time.time()*1000)
                    await websocket.send_json(pong)
                    continue
                if message.get("type") == "ink_commit":
                    if limiter.check("ink_commit"):
                        await commit_one(message,refreshed_user)
                    else:
                        await websocket.send_json({"type":"ink_commit_ack","request_id":message.get("request_id"),"status":429,"detail":"Слишком много изменений."})
                    continue
                if refreshed_user["participant_role"] == "student" and message.get("type") in ("focus_view", "teacher_view", "guided_follow", "attachment_result"):
                    await websocket.send_json({"type": "event_error", "reason": "teacher_participant_required"})
                    continue
                # Frozen/released recovery boards only accept committed
                # document revisions through the explicit grant writer.
                # No old transient geometry/attachment events may reach peers.
                if refreshed_user.get("legacy_frozen") and message.get("type") in (
                    "live_ink","live_erase","ink_motion","ink_motion_ack","object_transform",
                    "object_preview","editor_mutation","work_state","attachment_request","attachment_result"):
                    await websocket.send_json({"type":"event_error","reason":"legacy_protocol_frozen"})
                    continue
                if message.get("type") in ("ink_motion", "ink_motion_ack") and not (ink_motion and durable_ink_commits):
                    await websocket.send_json({"type":"event_error","reason":"ink_motion_not_negotiated"})
                    continue
                try:
                    event = validate_live_event(
                        message, role=current_role,
                        user_id=str(refreshed_user["id"]),
                        name=str(refreshed_user["display_name"] or "Участник"),
                    )
                except InvalidLiveEvent as exc:
                    await websocket.send_json({
                        "type": "event_error", "reason": str(exc)
                    })
                    continue
                scoped_sticker = event["type"] == "ink_motion" and any(
                    isinstance(change["value"],dict) and "stroke_id" in change["value"]
                    for change in event["changes"]
                )
                scoped_erase = scoped_sticker and event["gesture"].startswith("erase:")
                if scoped_erase and not sticker_erase_motion:
                    await websocket.send_json({"type":"event_error","reason":"sticker_erase_motion_not_negotiated"})
                    continue
                if scoped_sticker and not sticker_stroke_motion:
                    await websocket.send_json({"type":"event_error","reason":"sticker_stroke_motion_not_negotiated"})
                    continue
                allowed = frame.cursor_allowed
                if allowed is None:
                    allowed = limiter.check(event["type"])
                if not allowed:
                    await websocket.send_json({
                        "type": "event_error", "reason": "rate_limited"
                    })
                    if limiter.violations >= 30:
                        await websocket.close(code=4429)
                        return
                    continue
                if not refreshed_user["is_pilot"] and event["type"] in ("attachment_request", "attachment_result"):
                    try:
                        async with websocket.app.state.pool.acquire() as conn:
                            async with conn.transaction():
                                _, actual_role = await board_access(conn, board_id, refreshed_user["id"], lock=True)
                                actual_participant = await board_participant(conn, board_id, refreshed_user, actual_role)
                                if actual_role not in ("owner", "editor"):
                                    error(403, "read_only")
                                if event["type"] == "attachment_request":
                                    event = await approvals.register_request(conn, board_id, refreshed_user["id"], event)
                                else:
                                    if not approvals.can_decide(actual_role, actual_participant):
                                        error(403, "teacher_participant_required")
                                    row = await approvals.get_request(conn, board_id, event["request_id"])
                                    if str(row["student_id"]) != event["target_user_id"]:
                                        error(403, "invalid_target")
                                    if row["approved"] is None and event["approved"]:
                                        # Legacy clients commit the media before sending a result.
                                        # Never announce approval merely because a browser claims it.
                                        present = await conn.fetchval("""
                                            SELECT EXISTS(SELECT 1 FROM board_documents d,
                                                LATERAL jsonb_array_elements(lektrus_board_document(d)->'items') item
                                                WHERE d.board_id=$1 AND item->>'assetId'=$2)
                                            """, board_id, row["asset_id"])
                                        if not present:
                                            error(409, "attachment_not_saved")
                                    event = await approvals.resolve(conn, row, refreshed_user, actual_role, event["approved"])
                        await announce_board_event(board_id, event, websocket.app.state.pool)
                    except HTTPException as exc:
                        await websocket.send_json({"type": "event_error", "reason": str(exc.detail)})
                    continue
                if event["type"] in ("focus_view", "attachment_result"):
                    target_id = event.get("target_user_id")
                    try:
                        target_uuid = UUID(str(target_id))
                        async with websocket.app.state.pool.acquire() as conn:
                            await board_access(conn, board_id, target_uuid)
                    except (ValueError, HTTPException):
                        await websocket.send_json({
                            "type": "event_error", "reason": "invalid_target"
                        })
                        continue
                    if target_uuid == refreshed_user["id"]:
                        await websocket.send_json({
                            "type": "event_error", "reason": "invalid_target"
                        })
                        continue
                if event["type"] == "object_preview":
                    if not refreshed_user["is_pilot"]:
                        await websocket.send_json({
                            "type": "event_error", "reason": "pilot_only"
                        })
                        continue
                    # A client may only preview an existing pilot object at
                    # its current committed revision, never a fabricated ID.
                    async with websocket.app.state.pool.acquire() as conn:
                        exists = await conn.fetchval(
                            """SELECT EXISTS(
                                SELECT 1 FROM board_documents d
                                CROSS JOIN LATERAL jsonb_array_elements(
                                  d.document->'items'
                                ) AS obj
                                WHERE d.board_id=$1
                                AND obj->>'id'=$2
                                AND obj->>'kind'='pilot_rect'
                                AND obj->>'revision'=$3
                            )""",
                            board_id, event["object_id"],
                            str(event["object_revision"]),
                        )
                    if not exists:
                        await websocket.send_json({
                            "type": "event_error", "reason": "stale_object"
                        })
                        continue
                if event["type"] in ("ink_motion", "live_ink", "live_erase", "object_transform") or trace is not None:
                    event["server_received_at_ms"] = received_at_ms
                if trace is not None:
                    event["server_relay_at_ms"] = round(time.time()*1000)
                    event["sync_trace"] = trace
                relay_started = time.monotonic() if trace is not None else None
                if checked_peers is not None:
                    if scoped_sticker:
                        # Older clients still need ordinary board erasures
                        # contained in a mixed packet. Strip the unknown
                        # scoped sheet fields, not the whole board update.
                        capable = _sticker_erase_subscribers if scoped_erase else _sticker_stroke_subscribers
                        legacy_peers = {peer: token for peer, token in checked_peers.items() if peer not in capable}
                        legacy_changes = [change for change in event["changes"] if not (
                            isinstance(change["value"],dict) and "stroke_id" in change["value"])]
                        checked_peers = {peer: token for peer, token in checked_peers.items() if peer in capable}
                        if legacy_peers and legacy_changes:
                            # Both fan-outs share the existing access check.
                            await asyncio.gather(
                                broadcast_checked(board_id, event, websocket.app.state.pool, checked_peers,
                                                  authorized=checked_rows, transport_closes=transport_closes),
                                broadcast_checked(board_id, {**event,"changes":legacy_changes}, websocket.app.state.pool,
                                                  legacy_peers, authorized=checked_rows, transport_closes=transport_closes),
                            )
                        else:
                            await broadcast_checked(board_id, event, websocket.app.state.pool, checked_peers,
                                                    authorized=checked_rows, transport_closes=transport_closes)
                    else:
                        await broadcast_checked(board_id, event, websocket.app.state.pool, checked_peers,
                                                authorized=checked_rows, transport_closes=transport_closes)
                else:
                    await relay_live_event(board_id, websocket, event, websocket.app.state.pool)
                if trace is not None:
                    # Derive only categorical surface metadata from validated
                    # geometry. No stroke IDs, paths, text or object contents.
                    surface = None
                    if event["type"] == "ink_motion":
                        sheet = any(isinstance(c["value"],dict) and c["value"].get("kind")=="sticky" for c in event["changes"])
                        ordinary = any(not isinstance(c["value"],dict) or c["value"].get("kind")!="sticky" for c in event["changes"])
                        surface = "mixed" if sheet and ordinary else "sheet" if sheet else "board"
                    server_sync_journal(websocket.app).record_trace(board_id, {**trace,"kind":event["type"],"phase":"relay",
                        "sender_id":str(refreshed_user["id"]),"server_received_at_ms":received_at_ms,
                        "server_relay_at_ms":event["server_relay_at_ms"],
                        "authorization_ms":auth_ms,"fanout_ms":round((time.monotonic()-relay_started)*1000),
                        **({"surface":surface} if surface is not None else {})})
                if event["type"] in ("live_ink", "live_erase"):
                    # An ack confirms delivery to the server's relay, not that
                    # the stroke is saved in the durable board document.
                    await websocket.send_json({
                        "type": "ink_ack", "client_id": event["client_id"],
                        "stroke_id": event["stroke_id"],
                        "offset": event["offset"], "finished": event["finished"],
                    })
            except asyncio.TimeoutError:
                if activity_deadline is not None and activity_deadline <= time.monotonic():
                    await websocket.close(code=4410)
                    return
                # Avoid stale sockets after logout/revocation, even without pings.
                await lookup_board_session(websocket.app.state.pool, board_id, token)
    except DATABASE_UNAVAILABLE_ERRORS:
        # Failed auth/presence reads are not revoked sessions. Fail closed,
        # but use the client's ordinary reconnect path, not token rotation.
        try:
            await websocket.close(code=1013)
        except Exception:
            pass
    except (WebSocketDisconnect, HTTPException, ValueError, TypeError, asyncio.TimeoutError):
        try:
            await websocket.close(code=4401)
        except Exception:
            pass
    finally:
        if ingress_task is not None:
            ingress_task.cancel()
            await asyncio.gather(ingress_task, return_exceptions=True)
        if ink_worker is not None:
            ink_worker.cancel()
            await asyncio.gather(ink_worker,return_exceptions=True)
        leaves = _detach_subscribers(board_id, [websocket])
        if leaves:
            await announce_presence(board_id, leaves=leaves, pool=websocket.app.state.pool)

# Asset endpoints reuse the same server-authoritative session and board access
# checks; nothing under the private upload directory is served by Caddy.
from assets import make_asset_router
app.include_router(make_asset_router(current_user, board_access, board_participant))
from invitations import make_invitation_router
app.include_router(make_invitation_router(current_user, board_access))
from registration import make_registration_router
app.include_router(make_registration_router())
if not UNIFIED_ONLY:
    from pilot_operations import make_pilot_operations_router
    app.include_router(make_pilot_operations_router(current_user, board_access, announce))
    from pilot_objects import make_pilot_objects_router
    app.include_router(make_pilot_objects_router(current_user, board_access, announce))

from education import make_education_router
app.include_router(make_education_router(current_user, board_access))
from admin import make_admin_router
app.include_router(make_admin_router(current_user))
app.include_router(make_billing_router(current_user))
app.include_router(make_finance_router(current_user))
from site_news import make_news_router
app.include_router(make_news_router(current_user))
app.include_router(make_telegram_router(current_user))
from comments import make_comments_router
app.include_router(make_comments_router(current_user, board_access, announce_comments))
from materials import make_material_router
app.include_router(make_material_router(current_user))
from board_templates import make_template_router
app.include_router(make_template_router(current_user, board_access, serialize_document))
from notifications import make_router as make_notifications_router
app.include_router(make_notifications_router(current_user))
from organization import make_router as make_organization_router
app.include_router(make_organization_router(current_user,board_access,board_participant,can_edit_board_metadata,set_shared_board_metadata))
from direct_chats import make_router as make_direct_chats_router
app.include_router(make_direct_chats_router(current_user))

from share_links import make_share_router

app.include_router(make_share_router(current_user, board_access, board_view))
app.include_router(make_history_router(current_user, board_access))
app.include_router(make_visit_router(current_user, board_access))

from profiles import make_profile_router

app.include_router(make_profile_router(current_user))
