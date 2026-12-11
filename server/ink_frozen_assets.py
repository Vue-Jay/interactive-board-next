"""Offline integrity audit for frozen board attachments.

No attachment admission, serving or new public route. Optional offline raster
preflight decodes only integrity-checked bytes. The caller
holds the frozen board fence and has already authenticated its owner.
Only board-scoped server-generated physical names are read. Integrity-only
checks stream chunks; raster preflight buffers one bounded file at a time.
No file bytes enter the realtime journal.
"""
import asyncio
import hashlib
import os
import re
import stat
from uuid import UUID

MAX_ASSETS = 2000
MAX_ASSET_BYTES = 50 * 1024 * 1024
MAX_AUDIT_BYTES = 256 * 1024 * 1024
CHUNK_BYTES = 256 * 1024
SHA = re.compile(r"[0-9a-f]{64}\Z")
IMAGE_MIMES = frozenset({
    "image/jpeg","image/png","image/webp","image/gif","image/avif",
    "image/bmp","image/heic","image/heif","image/tiff","image/svg+xml",
})


def attachment_requirements(manifest):
    """Deduplicate references; hidden and visible objects have equal weight."""
    required={}
    for obj in manifest.objects:
        if obj.asset_id is None:
            continue
        if obj.kind not in ("image","pdf"):
            raise ValueError("mixed_asset_kind")
        previous=required.setdefault(obj.asset_id,obj.kind)
        if previous!=obj.kind:
            raise ValueError("mixed_asset_kind")
    if len(required)>MAX_ASSETS:
        raise ValueError("mixed_asset_capacity")
    return required


def checked_asset_inventory(required, rows, *, max_total=None):
    """Validate metadata first, before opening any file."""
    if max_total is None:
        max_total=MAX_AUDIT_BYTES
    by_id={r["asset_id"]:r for r in rows}
    if len(by_id)!=len(rows) or set(by_id)!=set(required):
        raise ValueError("mixed_asset_missing")
    result=[]
    total=0
    for key in sorted(required):
        row=by_id[key]
        mime,size,digest,storage=(row[k] for k in ("content_type","size_bytes","sha256","storage_name"))
        if ((required[key]=="image" and mime not in IMAGE_MIMES)
                or (required[key]=="pdf" and mime!="application/pdf")):
            raise ValueError("mixed_asset_mime")
        if (type(size) is not int or not 1<=size<=MAX_ASSET_BYTES
                or not isinstance(digest,str) or not SHA.fullmatch(digest)
                or not isinstance(storage,UUID)):
            raise ValueError("mixed_asset_metadata")
        total+=size
        if total>max_total:
            raise ValueError("mixed_asset_capacity")
        result.append({"id":key,"mime":mime,"size":size,"sha256":digest,"storage":str(storage)})
    return result


def verify_asset_files(root, board, inventory, *, validate_rasters=False):
    """Audit actual private file bytes, bounded even if a file grows."""
    if not isinstance(board,UUID):
        raise ValueError("invalid_mixed_fence")
    root=root.resolve(strict=True)
    from ink_pilot_raster_policy import RASTER_FORMATS, MAX_BOARD_PIXELS, decode_static_raster
    remaining_pixels=MAX_BOARD_PIXELS
    for entry in inventory:
        path=root/str(board)/UUID(entry["storage"]).hex
        try:
            # Reject symlinks, including a redirected board directory.
            # Normal API uploads only create regular files under this root.
            if path.resolve(strict=True)!=path:
                raise ValueError("mixed_asset_path")
            flags=os.O_RDONLY|getattr(os,"O_NOFOLLOW",0)|getattr(os,"O_NONBLOCK",0)
            fd=os.open(path,flags)
            try:
                info=os.fstat(fd)
                if not stat.S_ISREG(info.st_mode):
                    raise ValueError("mixed_asset_path")
                if info.st_size!=entry["size"]:
                    raise ValueError("mixed_asset_size")
                digest=hashlib.sha256()
                # Unsupported formats remain blocked by the separate static
                # policy. Only supported raster bytes are buffered, one at a time.
                raster=bytearray() if validate_rasters and entry["mime"] in RASTER_FORMATS else None
                remaining=entry["size"]
                while remaining:
                    data=os.read(fd,min(CHUNK_BYTES,remaining))
                    if not data:
                        raise ValueError("mixed_asset_size")
                    digest.update(data)
                    if raster is not None:
                        raster.extend(data)
                    remaining-=len(data)
                if os.read(fd,1):
                    raise ValueError("mixed_asset_size")
                if digest.hexdigest()!=entry["sha256"]:
                    raise ValueError("mixed_asset_digest")
                if raster is not None:
                    remaining_pixels-=decode_static_raster(raster,entry["mime"],remaining=remaining_pixels)
            finally:
                os.close(fd)
        except FileNotFoundError as exc:
            raise ValueError("mixed_asset_file_missing") from exc
        except OSError as exc:
            raise ValueError("mixed_asset_file_unavailable") from exc


async def audit_frozen_assets(conn, board, manifest, *, verify_files=True, validate_rasters=False):
    if validate_rasters and not verify_files:
        raise ValueError("pilot_raster_decoder_policy")
    required=attachment_requirements(manifest)
    if not required:
        return []
    rows=await conn.fetch("""SELECT asset_id,content_type,size_bytes,sha256,storage_name
        FROM board_assets WHERE board_id=$1 AND asset_id=ANY($2::text[])""",
        board,list(required))
    inventory=checked_asset_inventory(required,rows)
    if verify_files:
        from assets import assets_root
        def verify():
            verify_asset_files(assets_root(),board,inventory,validate_rasters=validate_rasters)
        await asyncio.to_thread(verify)
    return inventory
