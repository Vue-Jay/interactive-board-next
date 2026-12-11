"""Frozen attachment fence for pilot admission and reverse cutover.

Private storage names are compared internally, never returned to a client.
No grant for a file is a substitute for the existing authenticated asset GET.
"""
import json
from uuid import UUID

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
