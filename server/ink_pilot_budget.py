"""Immutable frozen-source capacity reservation; no per-packet document scan.

Only the isolated imported pilot uses these counters. The ordinary ink
journal retains its original limits. Byte size remains an independent exact
reverse-projection gate; these counts do not estimate serialized bytes.
"""
from ink_operations import MAX_BOARD_POINTS, MAX_LIVE_STROKES


def frozen_resource_reserve(document, manifest):
    """Call after validating the frozen source and its supported geometry."""
    retained = set(manifest.retained_ink_ids)
    points = 0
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
