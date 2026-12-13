"""Offline inspection of owner-supplied .orboard copies. No import or activation.

Run python server/ink_copy_inventory.py export1.orboard [export2.orboard ...].
Output uses argument positions, never filenames, titles, IDs or attachment data.
A static policy check cannot establish editor parity or actual lesson workflows.
"""
import base64
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

from ink_frozen_assets import attachment_requirements, IMAGE_MIMES, MAX_ASSET_BYTES
from ink_legacy_backfill import legacy_checkpoint
from ink_pilot_asset_fence import require_raster_source
from ink_pilot_raster_policy import MAX_BOARD_PIXELS, MAX_RASTER_SOURCE_PIXELS, decode_static_raster
from ink_object_pose_index import initial_object_poses
from ink_pilot_static_policy import require_pdf_preview_static_legacy

MIB = 1024 * 1024


def _attachment_bytes(assets, required):
    # Legacy exports estimate size from the entire data URL. Count decoded bytes.
    if not isinstance(assets, list) or len(assets) > 500:
        raise ValueError("invalid_copy_assets")
    seen = set()
    inventory = []
    total = encoded = pixels = stale = 0
    for asset in assets:
        if not isinstance(asset, dict):
            raise ValueError("invalid_copy_asset")
        key, mime, data = (asset.get(k) for k in ("id", "mime", "data"))
        if (not isinstance(key, str) or key in seen or key not in required
                or not isinstance(asset.get("name"), str) or len(asset["name"]) > 500
                or not isinstance(data, str) or len(data) > 75 * MIB
                or not isinstance(mime, str)
                or mime not in (IMAGE_MIMES if required[key] == "image" else {"application/pdf"})):
            raise ValueError("invalid_copy_asset")
        encoded += len(data)
        header, _, payload = data.partition(",")
        actual = header.lower().removeprefix("data:").removesuffix(";base64")
        if (encoded > 160 * MIB or header.lower() != f"data:{actual};base64"
                or not payload or len(payload) > 4 * ((MAX_ASSET_BYTES + 2) // 3)):
            raise ValueError("invalid_copy_encoding")
        raw = base64.b64decode(payload, validate=True)
        size = len(raw)
        if not 0 < size <= MAX_ASSET_BYTES:
            raise ValueError("invalid_copy_size")
        if required[key] == "image":
            # Audit one image at a time to measure the full requirement.
            # The actual pilot gate must still enforce the cumulative cap.
            pixels += decode_static_raster(raw, actual)
            stale += int(mime != actual)
            inventory.append({"id":key,"mime":actual,"size":size,"sha256":hashlib.sha256(raw).hexdigest()})
        elif actual != "application/pdf":
            raise ValueError("invalid_copy_pdf")
        del raw
        total += size
        seen.add(key)
    if seen != set(required):
        raise ValueError("missing_copy_attachment")
    return total, pixels, stale, inventory


def inventory(bundle):
    if (not isinstance(bundle, dict) or bundle.get("format") != "onlinerepetitor-board"
            or bundle.get("version") != 2 or not isinstance(bundle.get("document"), dict)):
        raise ValueError("invalid_copy")
    document = bundle["document"]
    manifest, replay, _ = legacy_checkpoint(document)
    poses = initial_object_poses(document, manifest.reserved_ids)
    required = attachment_requirements(manifest)
    issues = []
    try:
        size, pixels, stale, entries = _attachment_bytes(bundle.get("assets"), required)
        try:
            require_raster_source(document, entries)
        except ValueError:
            issues.append("pilot_raster_source_mismatch")
        if pixels > (MAX_BOARD_PIXELS if "pdf" in required.values() else MAX_RASTER_SOURCE_PIXELS):
            issues.append("pilot_raster_pixel_capacity")
        if "pdf" in required.values():
            issues.append("pdf_preflight_required")
    except ValueError:
        size = pixels = stale = None
        issues.append("attachment_inventory")
    try:
        require_pdf_preview_static_legacy(manifest)
    except ValueError:
        issues.append("static_preview_policy")
    return {
        "kinds": dict(Counter(o.kind for o in manifest.objects)),
        "hidden": sum(o.hidden for o in manifest.objects),
        "locked_nonink": sum(o.locked for o in manifest.objects),
        "grouped": sum(o.group_id is not None for o in manifest.objects),
        "nested_ink": sum(o.has_nested_ink for o in manifest.objects),
        "stream_ink": len(manifest.stream_ink_ids),
        "stream_points": replay.point_count,
        "retained_ink": len(manifest.retained_ink_ids),
        "unlocked_pose_candidates": dict(Counter(p.kind for p in poses.values() if not p.locked)),
        "required_attachments": dict(Counter(required.values())),
        "attachment_bytes": size,
        "decoded_pixels": pixels,
        "stale_mime": stale,
        "issues": issues,
    }


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate_copy_key")
    return result


def main(paths):
    if not paths:
        return 2
    failed = False
    for number, path in enumerate(paths, 1):
        try:
            file = Path(path)
            if not file.is_file() or file.stat().st_size > 120 * MIB:
                raise ValueError("invalid_copy_file")
            with file.open("rb") as stream:
                raw = stream.read(120 * MIB + 1)
            if len(raw) > 120 * MIB:
                raise ValueError("invalid_copy_size")
            result = inventory(json.loads(raw.decode("utf-8"), object_pairs_hook=_unique))
        except (OSError, ValueError, TypeError, RecursionError, OverflowError):
            result = {"issues": ["unreadable_or_incompatible_copy"]}
        print(json.dumps({"copy": number, **result}, sort_keys=True))
        failed |= bool(result["issues"])
    return int(failed)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
