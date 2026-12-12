"""Classification and detached ordered projection of a frozen mixed baseline.

Retained ink is still a legacy object, not a second editable ink stream.
"""
import copy


def legacy_visibility(item):
    hidden, group = item.get("hidden", False), item.get("groupId")
    if type(hidden) is not bool:
        raise ValueError("invalid_mixed_hidden")
    if group is not None and (not isinstance(group, str) or len(group) > 128):
        raise ValueError("invalid_mixed_group")
    return hidden, group or None


def retained_ink(kind, hidden, group):
    return kind in ("pen", "marker") and (hidden or group is not None)


def ordered_baseline_entries(manifest, document, snapshot):
    """Keep full legacy bodies where vNext does not yet own the geometry.

    The caller validates the source digest, checkpoint and manifest first.
    This is a read-only migration projection, never a live merge.
    """
    raw = {item["id"]: item for item in document["items"]}
    raw.update((entry["stroke"]["id"], entry["stroke"]) for entry in document.get("ink", []))
    live = {stroke["id"]: stroke for stroke in snapshot["strokes"]}
    if len(live) != len(snapshot["strokes"]) or set(live) != set(manifest.stream_ink_ids):
        raise ValueError("mixed_projection_ink_mismatch")
    if set(raw) != {obj.id for obj in manifest.objects}:
        raise ValueError("mixed_projection_source_mismatch")
    result = []
    for obj in manifest.objects:
        if obj.id in live:
            result.append({"id": obj.id, "layer": "ink", "hidden": False,
                           "groupId": None, "stroke": copy.deepcopy(live[obj.id])})
        else:
            result.append({"id": obj.id, "layer": "legacy", "hidden": obj.hidden,
                           "groupId": obj.group_id, "item": copy.deepcopy(raw[obj.id])})
    return result
