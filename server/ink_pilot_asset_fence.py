"""Frozen attachment fence for pilot admission and reverse cutover.

Private storage names are compared internally, never returned to a client.
No grant for a file is a substitute for the existing authenticated asset GET.
"""
import json
from uuid import UUID
import math
import re

RASTER_MIMES = frozenset({"image/png", "image/jpeg", "image/webp"})


def require_exact_inventory(stored, actual):
    try:
        if isinstance(stored, str):
            stored = json.loads(stored)
        # JSON encoding distinguishes booleans/floats from integer byte sizes.
        canonical = lambda value: json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
        if not isinstance(stored, list) or canonical(stored) != canonical(actual):
            raise ValueError("mixed_asset_inventory_changed")
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("mixed_asset_inventory_changed") from exc


def public_raster_inventory(actual):
    """Project only a freshly validated inventory, never raw document fields."""
    if any(entry["mime"] not in RASTER_MIMES for entry in actual):
        raise ValueError("pilot_raster_unsupported_mime")
    return [{key: entry[key] for key in ("id", "mime", "size", "sha256")} for entry in actual]


async def require_imported_asset_inventory(conn, board, manifest, stored, *, verify_files, validate_rasters=False):
    if not isinstance(board, UUID):
        raise ValueError("invalid_mixed_fence")
    from ink_frozen_assets import audit_frozen_assets
    actual = await audit_frozen_assets(conn, board, manifest, verify_files=verify_files, validate_rasters=validate_rasters)
    require_exact_inventory(stored, actual)
    return actual


def require_raster_source(document, inventory, *, reason="pilot_raster_source_mismatch"):
    """Match original image bodies to an independently audited public inventory.

    Does not authenticate bytes by itself; callers must audit the private
    inventory before invoking this check. Reverse projection gets that
    inventory only from the audited suspended recovery bundle.
    """
    from ink_pilot_raster_policy import validate_raster_geometry
    required = {}
    for item in document["items"]:
        if item.get("kind") != "image":
            continue
        key, mime = item.get("assetId"), item.get("mime")
        if (not isinstance(key,str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,160}",key)
                or not isinstance(mime,str) or mime not in RASTER_MIMES or not isinstance(item.get("name"),str)
                or not isinstance(item.get("text"),str) or item.get("points") is not None):
            raise ValueError(reason)
        aspect = item.get("imageSourceAspect")
        if aspect is not None and (type(aspect) not in (int,float) or not 0 < aspect < 1e9 or not math.isfinite(aspect)):
            raise ValueError(reason)
        if required.setdefault(key,mime) != mime:
            raise ValueError(reason)
    if not isinstance(inventory,list) or len(inventory)>2000:
        raise ValueError(reason)
    actual,total={},0
    for entry in inventory:
        if (not isinstance(entry,dict) or set(entry)!={"id","mime","size","sha256"}
                or not isinstance(entry["id"],str) or entry["id"] in actual
                or not isinstance(entry["mime"],str) or entry["mime"] != required.get(entry["id"]) or entry["mime"] not in RASTER_MIMES
                or type(entry["size"]) is not int or not 1<=entry["size"]<=50*1024*1024
                or not isinstance(entry["sha256"],str) or not re.fullmatch(r"[0-9a-f]{64}",entry["sha256"])):
            raise ValueError(reason)
        actual[entry["id"]]=entry["mime"]
        total+=entry["size"]
        if total>256*1024*1024:
            raise ValueError(reason)
    if actual!=required:
        raise ValueError(reason)
    validate_raster_geometry(document)


async def audit_imported_pdf_preflight(conn, board, manifest, document, stored, *, with_inventory=False):
    """Offline candidate check only; caller holds source/frozen locks and
    has verified original document digest and manifest. No writer grant.
    Compare the stored private inventory before any decoder is invoked.
    """
    import asyncio
    from assets import assets_root
    from ink_frozen_assets import verify_asset_files
    from ink_pilot_pdf_preflight import plan_pdf_source, require_pdf_inventory
    if not isinstance(board, UUID):
        raise ValueError("invalid_mixed_fence")
    plan=plan_pdf_source(document)
    actual=await require_imported_asset_inventory(conn,board,manifest,stored,verify_files=False)
    require_pdf_inventory(plan,actual)
    rasters=[entry for entry in actual if entry["mime"]!="application/pdf"]
    require_raster_source(document,public_raster_inventory(rasters))
    evidence={}
    if actual:
        evidence=await asyncio.to_thread(verify_asset_files,assets_root(),board,actual,
            validate_rasters=True,pdf_plan=plan)
    if with_inventory:
        # Exactly the audited metadata, with no private physical names.
        public=[{key:entry[key] for key in ("id","mime","size","sha256")} for entry in actual]
        return public,evidence
    return evidence


def require_native_attachment_source(document, inventory, *, reason="rollback_native_assets"):
    """Match the live native PDF and raster references, including hidden slots."""
    from ink_pilot_pdf_preflight import plan_pdf_source, require_pdf_inventory
    if not isinstance(inventory, list):
        raise ValueError(reason)
    plan = plan_pdf_source(document)
    require_pdf_inventory(plan, inventory)
    require_raster_source(document, [e for e in inventory if e["mime"] != "application/pdf"], reason=reason)
    return plan


async def audit_native_attachment_source(conn, board, document, manifest):
    """Reuse the existing private-byte audits; no imported PDF pilot grant."""
    import asyncio
    from assets import assets_root
    from ink_frozen_assets import audit_frozen_assets, verify_asset_files
    actual = await audit_frozen_assets(conn, board, manifest, verify_files=False)
    public = [{k:e[k] for k in ("id","mime","size","sha256")} for e in actual]
    plan = await asyncio.to_thread(require_native_attachment_source, document, public)
    rasters = [e for e in actual if e["mime"] != "application/pdf"]
    pdfs = [e for e in actual if e["mime"] == "application/pdf"]
    def verify():
        if rasters:
            verify_asset_files(assets_root(), board, rasters, validate_rasters=True, expanded_raster_source=True)
        if pdfs:
            verify_asset_files(assets_root(), board, pdfs, validate_rasters=True, pdf_plan=plan)
    await asyncio.to_thread(verify)
    return public
