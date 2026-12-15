"""Private, authenticated board-asset endpoints for the self-hosted pilot.

No static file route exposes the asset directory. Large uploads stream into a
private temporary file and only become visible after an authenticated SQL insert.
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import re
import tempfile
from pathlib import Path
from uuid import UUID, uuid4

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse

MAX_ASSET_BYTES = 50 * 1024 * 1024
VALID_ASSET_ID = re.compile(r"^[A-Za-z0-9_-]{1,160}$")
VALID_MIME = frozenset({
    "image/jpeg", "image/png", "image/webp", "image/gif", "image/avif",
    "image/bmp", "image/heic", "image/heif", "image/tiff",
    "image/svg+xml", "application/pdf",
})

def assets_root() -> Path:
    root = os.environ.get("LEKTRUS_ASSETS_DIR", "").strip()
    if not root or not Path(root).is_absolute():
        raise RuntimeError("LEKTRUS_ASSETS_DIR must be an absolute private path")
    path = Path(root)
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path.resolve(strict=True)

def asset_id_or_404(value: str) -> str:
    if not VALID_ASSET_ID.fullmatch(value):
        raise HTTPException(404, "Вложение не найдено.")
    return value

def file_path(root: Path, board_id: UUID, storage_name: UUID) -> Path:
    # The physical name is server-generated, never supplied by the browser.
    return root / str(board_id) / storage_name.hex

def response_headers(asset: asyncpg.Record) -> dict[str, str]:
    return {
        "ETag": '"' + asset["sha256"] + '"',
        "Cache-Control": "private, no-cache",
        "Vary": "Authorization",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Content-Length": str(asset["size_bytes"]),
        "Accept-Ranges": "bytes",
    }

def make_asset_router(current_user, board_access, board_participant) -> APIRouter:
    router = APIRouter()

    async def native_participant(conn, board_id, user, role):
        from ink_role_policy import ink_participant_capabilities
        return ink_participant_capabilities(role, await board_participant(conn, board_id, user, role))

    async def can_read_pending(conn, board_id, user, role):
        participant, _, _ = await native_participant(conn, board_id, user, role)
        return participant in ("owner","co_teacher")

    @router.get("/api/v1/boards/{board_id}/assets")
    async def list_board_assets(
        board_id: UUID, request: Request, user=Depends(current_user)
    ):
        async with request.app.state.pool.acquire() as conn:
            _, role = await board_access(conn, board_id, user["id"])
            teacher = await can_read_pending(conn, board_id, user, role)
            records = await conn.fetch(
                """SELECT asset_id,content_type,size_bytes,sha256,created_at
                     FROM board_assets a WHERE board_id=$1
                     AND (NOT coalesce((to_jsonb(a)->>'native_requires_approval')::boolean,false)
                          OR $2::boolean OR created_by=$3 OR EXISTS (
                            SELECT 1 FROM board_attachment_approvals p
                            WHERE p.board_id=a.board_id AND p.asset_id=a.asset_id AND p.approved))
                    ORDER BY asset_id LIMIT 2000""",
                board_id, teacher, user["id"],
            )
        return [
            {
                "name": str(board_id) + "/" + row["asset_id"],
                "content_type": row["content_type"],
                "size_bytes": row["size_bytes"],
                "sha256": row["sha256"],
                "created_at": row["created_at"].isoformat(),
            }
            for row in records
        ]

    @router.post("/api/v1/boards/{board_id}/assets/{asset_id}", status_code=201)
    async def upload_asset(
        board_id: UUID, asset_id: str, request: Request,
        user=Depends(current_user),
    ):
        asset_id_or_404(asset_id)
        mime = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if mime == "image/jpg":
            mime = "image/jpeg"
        if mime not in VALID_MIME:
            raise HTTPException(415, "Можно загружать только изображения или PDF.")
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                length = int(content_length)
            except ValueError:
                raise HTTPException(400, "Некорректный размер файла.")
            if length < 1 or length > MAX_ASSET_BYTES:
                raise HTTPException(413, "Допускаются файлы размером до 50 МБ.")

        # Reject unauthorized large uploads BEFORE receiving their body.
        gateway = getattr(request.app.state, "ink_vnext_gateway", None)
        async with request.app.state.pool.acquire() as conn:
            _, role = await board_access(conn, board_id, user["id"])
            if role not in ("owner", "editor"):
                raise HTTPException(403, "Недостаточно прав для загрузки файла.")
            native = bool(getattr(gateway, "new_boards", False) and await conn.fetchval(
                "SELECT ink_vnext_native FROM boards WHERE id=$1", board_id))
            editable_import=False
            if not native and getattr(gateway,"persistent_imports",False):
                from admin_migration_admission import persistent_import_on_connection
                editable_import=await persistent_import_on_connection(conn,board_id,editable=True)
                native=editable_import
            if native:
                if board_id in getattr(gateway,"boards",()):
                    raise HTTPException(409, "Запись на доску приостановлена.")
                participant, writable, _ = await native_participant(conn, board_id, user, role)
                if not writable or await conn.fetchval("SELECT billing_readonly($1)",board_id):
                    raise HTTPException(403, "Недостаточно прав для загрузки файла.")
        root = assets_root()
        fd, temporary_name = tempfile.mkstemp(prefix=".incoming-", dir=root)
        temp = Path(temporary_name)
        sha = hashlib.sha256()
        size = 0
        final: Path | None = None
        committed = False
        try:
            with os.fdopen(fd, "wb") as output:
                async for chunk in request.stream():
                    if not chunk:
                        continue
                    size += len(chunk)
                    if size > MAX_ASSET_BYTES:
                        raise HTTPException(413, "Файл превышает 50 МБ.")
                    sha.update(chunk)
                    await asyncio.to_thread(output.write, chunk)
                await asyncio.to_thread(output.flush)
            if size == 0:
                raise HTTPException(422, "Невозможно загрузить пустой файл.")
            if content_length and size != int(content_length):
                raise HTTPException(400, "Передано не всё содержимое файла.")

            pdf_costs = None
            if native:
                from ink_pilot_raster_policy import decode_static_raster
                try:
                    if mime == "application/pdf":
                        from ink_pilot_pdf_preflight import inspect_pdf_bytes, MAX_BYTES
                        if size > MAX_BYTES:
                            raise ValueError("pilot_pdf_bytes")
                        evidence = await asyncio.to_thread(lambda: inspect_pdf_bytes(temp.read_bytes(), {1}, include_all_page_costs=True))
                        pdf_costs = evidence["allPageCosts"]
                        pixels = evidence["pixels"]
                    else:
                        pixels = await asyncio.to_thread(lambda: decode_static_raster(temp.read_bytes(), mime))
                except ValueError as exc:
                    raise HTTPException(422, "Не удалось проверить вложение.") from exc
            storage_name = uuid4()
            final = file_path(root, board_id, storage_name)
            async with request.app.state.pool.acquire() as conn:
                async with conn.transaction():
                    # Serialize concurrent uploads of the same board and re-check
                    # membership after the stream finished (rights may have changed).
                    _, role = await board_access(
                        conn, board_id, user["id"], lock=True
                    )
                    if role not in ("owner", "editor"):
                        raise HTTPException(403, "Права на запись в доску изменились.")
                    requires_approval = False
                    if native:
                        participant, writable, _ = await native_participant(conn, board_id, user, role)
                        if (not writable or request.app.state.ink_vnext_gateway is not gateway
                                or await conn.fetchval("SELECT billing_readonly($1)",board_id)):
                            raise HTTPException(403, "Права на запись в доску изменились.")
                        requires_approval = participant == "student"
                        from ink_frozen_assets import MAX_ASSETS, MAX_AUDIT_BYTES
                        from ink_pilot_raster_policy import MAX_RASTER_SOURCE_PIXELS
                        # The board lock serializes concurrent uploads with each other
                        # and suspension. Reserve enough capacity for recovery audits.
                        if not await conn.fetchval("""SELECT writer_mode='isolated_test' AND requires_pilot_epoch
                                FROM ink_vnext_streams WHERE board_id=$1""", board_id):
                            raise HTTPException(409, "Запись на доску приостановлена.")
                        used = await conn.fetchrow("""SELECT count(*) AS files,coalesce(sum(size_bytes),0) AS bytes,
                            coalesce(sum(native_pixels) FILTER (WHERE content_type<>'application/pdf'),0) AS pixels,
                            count(*) FILTER (WHERE content_type='application/pdf') AS pdf_files,
                            coalesce(sum(size_bytes) FILTER (WHERE content_type='application/pdf'),0) AS pdf_bytes
                            FROM board_assets WHERE board_id=$1""", board_id)
                        # Imported raster bytes remain frozen. Their collective
                        # preflight bound is separate from native upload counters.
                        from ink_pilot_raster_policy import MAX_BOARD_PIXELS
                        prior_pixels=MAX_BOARD_PIXELS if editable_import else 0
                        if (used["files"] >= MAX_ASSETS or used["bytes"] + size > MAX_AUDIT_BYTES
                                or (pdf_costs is None and prior_pixels + used["pixels"] + pixels > MAX_RASTER_SOURCE_PIXELS)):
                            raise HTTPException(413, "Недостаточно места для вложения на доске.")
                        if pdf_costs is not None:
                            from ink_pilot_pdf_preflight import MAX_FILES, MAX_TOTAL_BYTES
                            if used["pdf_files"] >= MAX_FILES or used["pdf_bytes"] + size > MAX_TOTAL_BYTES:
                                raise HTTPException(413, "Превышен допустимый объём PDF на доске.")
                        await conn.execute("SELECT set_config('lektrus.native_asset',$1,true)", f"{board_id}/{asset_id}")
                    columns = ",native_pixels,native_pdf_page_pixels,native_requires_approval" if native else ""
                    values = ",$8,$9,$10" if native else ""
                    inserted = await conn.fetchval(
                        f"""INSERT INTO board_assets
                           (board_id,asset_id,storage_name,content_type,
                            size_bytes,sha256,created_by{columns})
                           VALUES($1,$2,$3,$4,$5,$6,$7{values})
                           ON CONFLICT(board_id,asset_id) DO NOTHING
                           RETURNING asset_id""",
                        board_id, asset_id, storage_name, mime,
                        size, sha.hexdigest(), user["id"], *([pixels,pdf_costs,requires_approval] if native else []),
                    )
                    if inserted is None:
                        raise HTTPException(409, "Вложение с таким ID уже существует.")
                    final.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                    await asyncio.to_thread(os.replace, temp, final)
            committed = True
            return {
                "name": str(board_id) + "/" + asset_id,
                "content_type": mime,
                "size_bytes": size,
                "sha256": sha.hexdigest(),
            }
        finally:
            temp.unlink(missing_ok=True)
            # A SQL rollback after renaming must not leave a publicly discoverable
            # file. A process crash can still orphan a private physical file.
            if final is not None and not committed:
                final.unlink(missing_ok=True)

    async def find_asset(
        board_id: UUID, asset_id: str, request: Request, user
    ):
        asset_id_or_404(asset_id)
        async with request.app.state.pool.acquire() as conn:
            _, role = await board_access(conn, board_id, user["id"])
            row = await conn.fetchrow(
                """SELECT asset_id,storage_name,content_type,size_bytes,sha256,created_by,
                    coalesce((to_jsonb(a)->>'native_requires_approval')::boolean,false) AS requires_approval
                    FROM board_assets a WHERE board_id=$1 AND asset_id=$2""",
                board_id, asset_id,
            )
            if row and row["requires_approval"] and row["created_by"] != user["id"]:
                approved = await conn.fetchval("""SELECT approved FROM board_attachment_approvals
                    WHERE board_id=$1 AND asset_id=$2""", board_id, asset_id)
                if approved is not True and not await can_read_pending(conn, board_id, user, role):
                    raise HTTPException(404, "Вложение не найдено.")
        if row is None:
            raise HTTPException(404, "Вложение не найдено.")
        return row

    @router.get("/api/v1/boards/{board_id}/assets/{asset_id}")
    async def get_asset(
        board_id: UUID, asset_id: str, request: Request, user=Depends(current_user),
        if_none_match: str | None = Header(default=None),
    ):
        row = await find_asset(board_id, asset_id, request, user)
        headers = response_headers(row)
        path = file_path(assets_root(), board_id, row["storage_name"])
        if not path.is_file():
            raise HTTPException(503, "Файл отсутствует в хранилище. Требуется восстановление.")
        if if_none_match and headers["ETag"] in {
            token.strip() for token in if_none_match.split(",")
        }:
            # Authorization is checked before returning 304.
            headers.pop("Content-Length", None)
            headers.pop("Accept-Ranges", None)
            return Response(status_code=304, headers=headers)
        if row["content_type"] == "image/svg+xml":
            headers["Content-Disposition"] = "attachment"
        return FileResponse(path, media_type=row["content_type"], headers=headers)

    @router.head("/api/v1/boards/{board_id}/assets/{asset_id}")
    async def head_asset(
        board_id: UUID, asset_id: str, request: Request, user=Depends(current_user)
    ):
        row = await find_asset(board_id, asset_id, request, user)
        path = file_path(assets_root(), board_id, row["storage_name"])
        if not path.is_file():
            raise HTTPException(503, "Файл отсутствует в хранилище.")
        return Response(status_code=200, headers=response_headers(row))

    @router.delete("/api/v1/boards/{board_id}/assets/{asset_id}", status_code=204)
    async def delete_asset(
        board_id: UUID, asset_id: str, request: Request, user=Depends(current_user)
    ):
        asset_id_or_404(asset_id)
        async with request.app.state.pool.acquire() as conn:
            async with conn.transaction():
                _, role = await board_access(conn, board_id, user["id"], lock=True)
                if role not in ("owner", "editor"):
                    raise HTTPException(403, "Недостаточно прав для удаления файла.")
                deleted = await conn.fetchrow(
                    """DELETE FROM board_assets
                        WHERE board_id=$1 AND asset_id=$2
                        RETURNING storage_name""",
                    board_id, asset_id,
                )
        if deleted is not None:
            # Database deletion is authoritative; if unlink fails, a private
            # orphan can be collected without ever granting public access.
            path = file_path(assets_root(), board_id, deleted["storage_name"])
            try:
                await asyncio.to_thread(path.unlink, missing_ok=True)
            except OSError:
                pass
        return Response(status_code=204)

    return router
