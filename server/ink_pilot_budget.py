"""Immutable frozen-source capacity reservation; no per-packet document scan.

Only the isolated imported pilot uses these counters. The ordinary ink
journal retains its original limits. A conservative encoded-byte bound
also reserves rollback space without serializing live geometry on writes.
"""
from ink_operations import MAX_BOARD_POINTS, MAX_LIVE_STROKES


def frozen_resource_reserve(document, manifest):
    """Call after validating the frozen source and its supported geometry."""
    retained = set(manifest.retained_ink_ids)
    if any(obj.nested_points<0 for obj in manifest.objects):
        raise ValueError("pilot_invalid_sticker_ink")
    points = sum(obj.nested_points for obj in manifest.objects)
    for item in document["items"]:
        if item["id"] in retained:
            points += len(item["points"])
    for entry in document.get("ink", []):
        item = entry["stroke"]
        if item["id"] in retained:
            points += len(item["points"])
    return len(manifest.reserved_ids), points


def pilot_live_limits(reserved_objects, reserved_points, *, max_objects=MAX_LIVE_STROKES,
                      max_points=MAX_BOARD_POINTS):
    if (type(reserved_objects) is not int or not 0 <= reserved_objects <= max_objects
            or type(reserved_points) is not int or not 0 <= reserved_points <= max_points):
        raise ValueError("pilot_resource_reserve_invalid")
    return max_objects-reserved_objects, max_points-reserved_points


# Binary64 finite repr is at most 24 ASCII bytes. A canonical rollback
# point {"x":number,"y":number} plus separator fits in 64 bytes.
# A generated body has a <=128 ASCII ID, nullable canonical UUID author,
# bounded color/kind and five numeric box/style fields, plus fixed keys.
# 512 bytes includes delimiters, empty point array and item separator.
ROLLBACK_POINT_BYTES = 64
ROLLBACK_STROKE_BYTES = 512


def frozen_encoded_reserve(document, manifest):
    """Bound immutable bytes and every imported stroke's retained metadata.

    Reverse projection can copy an original body exactly or overlay a
    generated body on it. Unknown keys and unusually verbose old point
    dictionaries must not be lost just to satisfy the budget. Reserve
    original non-point fields and any excess original point-list bytes,
    even if the corresponding stroke later disappears. This is deliberately
    conservative, independent of z-order and undo history.
    """
    from ink_legacy_backfill import encode
    def size(value):
        return len(encode(value).encode("utf-8"))
    shell = {k:v for k,v in document.items() if k not in ("items","ink")}
    shell["items"] = []
    reserve = size(shell)
    imported = set(manifest.stream_ink_ids)
    def body_reserve(item):
        if item["id"] not in imported:
            return size(item)+1
        points = item["points"]
        metadata = {k:v for k,v in item.items() if k!="points"}
        metadata["points"] = []
        return (size(metadata)+1+
                max(0,size(points)-ROLLBACK_POINT_BYTES*len(points)))
    for item in document["items"]:
        reserve += body_reserve(item)
    for entry in document.get("ink",[]):
        reserve += body_reserve(entry["stroke"])
    return reserve


def frozen_pilot_reserves(document, manifest):
    import json
    if isinstance(document,str):
        document=json.loads(document)
    return (*frozen_resource_reserve(document,manifest),
            frozen_encoded_reserve(document,manifest))


def pilot_encoded_upper_bound(reserve, live_objects, live_points):
    if any(type(n) is not int or n<0 for n in (reserve,live_objects,live_points)):
        raise ValueError("pilot_encoded_reserve_invalid")
    return reserve+live_objects*ROLLBACK_STROKE_BYTES+live_points*ROLLBACK_POINT_BYTES
