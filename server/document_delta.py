"""Version-bound document deltas for native boards; the database stays authoritative."""
import asyncio
from collections import OrderedDict
from weakref import WeakValueDictionary
import json
import math
from typing import Any

MAX_DELTA_BYTES = 1024 * 1024
MAX_HISTORY_BYTES = 8 * 1024 * 1024
MAX_HISTORY_ENTRIES = 256
MAX_CHAIN = 8
# Fetching patches to the browser stays at eight revisions. A recent offline
# pen/marker may safely prove its independence over twice that span locally,
# with the same 1 MiB aggregate byte limit and no additional cache retention.
MAX_INDEPENDENT_DRAW_CHAIN = 2 * MAX_CHAIN
# Whole committed snapshot envelope; geometry proof has its own smaller budget.
MAX_CUT_BASE_BYTES = 2 * 1024 * 1024
MAX_CUT_BASE_ITEMS = 4000


def encode(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def encoded_bytes(value: Any) -> int:
    return len(encode(value).encode("utf-8"))


def document_bytes_from_parts(metadata: dict, item_bytes: int, count: int) -> int:
    """Exact compact JSON size without serializing unchanged item bodies."""
    if "items" in metadata or item_bytes < 0 or count < 0:
        raise ValueError("Invalid document size summary")
    # Replacing the closing brace with ,\"items\":[...]}; an empty
    # metadata object has no preceding comma.
    return encoded_bytes(metadata) + len('"items":[]') + bool(metadata) + item_bytes + max(0, count - 1)


def item_map(items):
    if not isinstance(items, list) or any(
        not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]
        for item in items
    ):
        raise ValueError("Invalid document items")
    result = {item["id"]: item for item in items}
    if len(result) != len(items):
        raise ValueError("Duplicate document item ID")
    return result


def student_ink_delta_keys(delta):
    """Classify ink-only patches; the canonical SQL guard still authorizes them."""
    if not isinstance(delta, dict) or set(delta) - {"set", "remove", "items"}:
        return None
    fields = delta.get("set", {})
    if not isinstance(fields, dict) or set(fields) - {"view", "preview"} or delta.get("remove", []) != []:
        return None
    changes = delta.get("items")
    if not isinstance(changes, dict):
        return None
    if "point_edits" in changes:
        edits = changes["point_edits"]
        if set(changes) != {"point_edits"} or not isinstance(edits, list) or len(edits) != 1:
            return None
        edit = edits[0]
        if not isinstance(edit, dict):
            return None
        if "stroke_id" in edit and (
            not isinstance(edit["stroke_id"], str) or not edit["stroke_id"] or
            len(edit["stroke_id"]) > 1024 or "geometry" in edit
        ):
            return None
        keys = [edit.get("id")]
    else:
        if set(changes) - {"upsert", "remove", "order"}:
            return None
        try:
            upserts = item_map(changes.get("upsert", []))
        except ValueError:
            return None
        if any(item.get("kind") not in ("pen", "marker") and
               not (item.get("kind") == "sticky" and isinstance(item.get("stickerInk"), list))
               for item in upserts.values()):
            return None
        removes = changes.get("remove", [])
        if not isinstance(removes, list):
            return None
        keys = [*upserts, *removes]
    if not keys or any(not isinstance(key, str) or not key or len(key) > 1024 for key in keys):
        return None
    return set(keys)


def student_object_delta_keys(delta):
    """Affected IDs for ordinary item-only patches on normalized boards.

    No legacy ink, metadata edits, point suffixes or order-only optimization.
    The existing complete ID-index validation and canonical SQL guard remain
    authoritative; this function is not an authorization decision.
    """
    if not isinstance(delta, dict) or set(delta) - {"set", "remove", "items"}:
        return None
    fields = delta.get("set", {})
    if not isinstance(fields, dict) or set(fields) - {"view", "preview"} or delta.get("remove", []) != []:
        return None
    changes = delta.get("items")
    if not isinstance(changes, dict) or set(changes) - {"upsert", "remove", "order"}:
        return None
    try:
        upserts = item_map(changes.get("upsert", []))
    except ValueError:
        return None
    removes = changes.get("remove", [])
    if not isinstance(removes, list):
        return None
    keys = [*upserts, *removes]
    if not keys or any(not isinstance(key, str) or not key or len(key.encode("utf-8", errors="surrogatepass")) > 1024 for key in keys):
        return None
    return set(keys)


def independent_ink_keys(delta, gesture, *, ordered_erase=False):
    """Classify explicit permanent ink changes, not whole documents or ordering."""
    if not isinstance(gesture, str) or not gesture:
        return None
    keys = student_ink_delta_keys(delta)
    if not keys:
        return None
    changes = delta["items"]
    if "order" in changes and not ordered_erase:
        return None
    if "point_edits" in changes:
        edit = changes["point_edits"][0]
        if gesture.startswith("erase:") or "stroke_id" in edit or edit.get("id") != gesture:
            return None
    else:
        if any(item.get("kind") not in ("pen", "marker") for item in changes.get("upsert", [])):
            return None
        # A burst of short pen strokes can accumulate several independent
        # upserts before the writer catches up. The full affected-ID history
        # proof below protects all of them; remapped chain successors still
        # require exactly one identical gesture in commit_one.
        if not gesture.startswith("erase:") and (gesture not in keys or changes.get("remove")):
            return None
    return keys


def rebase_disjoint_ink(delta, gesture, history, current_order=None):
    """Require a complete committed chain proving every target unchanged.

    Missing history/full saves and changes of a target fail closed. Never
    resurrect a deleted stroke or overwrite stale metadata/ordering.
    """
    keys = independent_ink_keys(delta, gesture, ordered_erase=current_order is not None)
    if not keys or history is None:
        return None
    # Different random fragment IDs can still be descendants of one original
    # ink stroke. An ordered partial erase must not be approved as a disjoint
    # stale write if an intervening operation touched the same lineage.
    def lineage_keys(changes):
        roots = set(changes.get("remove", []))
        roots.update(edit["id"] for edit in changes.get("point_edits", []))
        for item in changes.get("upsert", []):
            root = item.get("inkRoot")
            roots.add(root if isinstance(root, str) and root else item["id"])
        return roots
    local_lineage = lineage_keys(delta["items"])
    peer_touched, peer_removed = set(), set()
    for intervening in history:
        if not isinstance(intervening, dict) or set(intervening) - {"set", "remove", "items"}:
            return None
        if set(intervening.get("set", {})) - {"view", "preview"} or intervening.get("remove"):
            return None
        changes = intervening.get("items", {})
        if set(changes) - {"upsert", "remove", "order", "point_edits"}:
            return None
        touched = {item["id"] for item in changes.get("upsert", [])}
        touched.update(changes.get("remove", []))
        touched.update(edit["id"] for edit in changes.get("point_edits", []))
        if keys & touched or local_lineage & lineage_keys(changes):
            return None
        peer_touched.update(touched)
        peer_removed.update(changes.get("remove", []))
    changes = delta["items"]
    if "order" not in changes:
        return {"items": changes}
    # Partial erasure inserts fragments in the original stroke's layer.
    # Preserve both the eraser's insertion slots and ALL surviving server
    # ordering. Do not treat a stale whole-board order as authoritative.
    order = changes["order"]
    if not isinstance(order, list) or any(not isinstance(key, str) for key in order):
        return None
    requested = set(order)
    if len(requested) != len(order):
        return None
    current = set(current_order)
    removed = set(changes.get("remove", []))
    upserts = {item["id"] for item in changes.get("upsert", [])}
    if not removed <= current or removed & (requested | upserts) or not upserts <= requested:
        return None
    new_ids = upserts - current
    survivors = [key for key in current_order if key not in removed]
    survivor_set = set(survivors)
    # Any difference in untouched membership needs proof from the intervening
    # revisions. Unknown IDs and deliberate reordering fail closed.
    if not requested - survivor_set - new_ids <= peer_removed or not survivor_set - requested <= peer_touched:
        return None
    shared = survivor_set & requested
    if [key for key in survivors if key in shared] != [key for key in order if key in shared]:
        return None
    # Insert new fragments before their next surviving anchor. Peer-only
    # insertions retain their relative order; absent peer IDs never return.
    pending, before = [], {}
    for key in order:
        if key in new_ids:
            pending.append(key)
        elif key in shared and pending:
            before[key] = pending
            pending = []
    merged_order = []
    for key in survivors:
        merged_order.extend(before.get(key, []))
        merged_order.append(key)
    merged_order.extend(pending)
    return {"items": {**changes, "order": merged_order}}


def _number(value):
    try:
        return type(value) in (int, float) and math.isfinite(value)
    except OverflowError:
        return False


def _point(value):
    return isinstance(value, dict) and set(value) == {"x", "y"} and all(_number(v) for v in value.values())


def _cents(value):
    if not _number(value) or abs(value) > (2**53 - 1) / 100:
        raise ValueError("Invalid ink coordinate")
    scaled = value * 100
    result = round(scaled)
    if abs(scaled - result) > 0.00001:
        raise ValueError("Invalid ink precision")
    return result


def expand_point_edits(document, delta):
    """Translate compact, version-bound ink suffixes into ordinary upserts.

    Only a pre-existing permanent item/sticker stroke can be edited. All
    permission checks, normalized storage and revision history still run on
    the complete reconstructed object. A missing/erased stroke cannot revive.
    """
    changes = delta.get("items")
    if not isinstance(changes, dict) or "point_edits" not in changes:
        return delta
    edits = changes["point_edits"]
    if set(changes) != {"point_edits"} or not isinstance(edits, list) or len(edits) != 1:
        raise ValueError("Ambiguous point edit")
    edit = edits[0]
    if not isinstance(edit, dict) or set(edit) - {"id", "stroke_id", "count", "keep", "points", "geometry"}:
        raise ValueError("Invalid point edit")
    key, count, keep, tail = (edit.get(k) for k in ("id", "count", "keep", "points"))
    if not isinstance(key, str) or type(count) is not int or type(keep) is not int or not 1 <= keep <= count:
        raise ValueError("Invalid point offset")
    if not isinstance(tail, list) or not all(map(_point, tail)):
        raise ValueError("Invalid points")
    old = item_map(document.get("items")).get(key)
    if old is None:
        raise ValueError("Missing ink item")
    attached = None
    if "stroke_id" in edit:
        stroke_id = edit["stroke_id"]
        if not isinstance(stroke_id, str) or old.get("kind") != "sticky" or "geometry" in edit:
            raise ValueError("Invalid sticker edit")
        attached = item_map(old.get("stickerInk"))
        stroke = attached.get(stroke_id)
        if stroke is None:
            raise ValueError("Missing sticker ink")
        geometry = {}
    else:
        stroke = old
        geometry = edit.get("geometry")
        if not isinstance(geometry, dict) or set(geometry) != {"x", "y", "width", "height"} or not all(map(_number, geometry.values())):
            raise ValueError("Invalid ink geometry")
        if geometry["width"] <= 0 or geometry["height"] <= 0:
            raise ValueError("Invalid ink dimensions")
    points = stroke.get("points")
    if stroke.get("kind") not in ("pen", "marker") or not isinstance(points, list) or len(points) != count or not all(map(_point, points)):
        raise ValueError("Missing or changed ink base")
    prefix = points[:keep]
    if geometry:
        dx = _cents(stroke.get("x")) - _cents(geometry["x"])
        dy = _cents(stroke.get("y")) - _cents(geometry["y"])
        if dx or dy:
            shifted = [(_cents(p["x"]) + dx, _cents(p["y"]) + dy) for p in prefix]
            if any(abs(x) > 2**53 - 1 or abs(y) > 2**53 - 1 for x, y in shifted):
                raise ValueError("Invalid ink shift")
            prefix = [{"x": x / 100, "y": y / 100} for x, y in shifted]
    updated = {**stroke, **geometry, "points": prefix + tail}
    if attached is not None:
        attached[edit["stroke_id"]] = updated
        updated = {**old, "stickerInk": list(attached.values())}
    return {**delta, "items": {"upsert": [updated]}}


def apply_delta(document: dict, delta: dict) -> dict:
    delta = expand_point_edits(document, delta)
    if document.get("version") != 1 or document.get("pilot_schema") is not None:
        raise ValueError("Not a native document")
    if set(delta) - {"set", "remove", "items"}:
        raise ValueError("Unknown delta field")
    fields, removed = delta.get("set", {}), delta.get("remove", [])
    if not isinstance(fields, dict) or not isinstance(removed, list) or any(
        not isinstance(key, str) for key in removed
    ):
        raise ValueError("Invalid document fields")
    if ({"items", "__proto__", "constructor", "prototype", "pilot_schema", "version"}
            & (set(fields) | set(removed))) or set(fields) & set(removed):
        raise ValueError("Reserved or ambiguous delta field")
    result = {key: value for key, value in document.items() if key not in removed}
    result.update(fields)
    if "items" not in delta:
        return result
    changes = delta["items"]
    if not isinstance(changes, dict) or set(changes) - {"upsert", "remove", "order"}:
        raise ValueError("Invalid item delta")
    existing = item_map(document.get("items"))
    upserts = item_map(changes.get("upsert", []))
    deletes = changes.get("remove", [])
    if not isinstance(deletes, list) or any(not isinstance(key, str) for key in deletes):
        raise ValueError("Invalid item removals")
    if len(set(deletes)) != len(deletes) or set(deletes) & set(upserts) or not set(deletes) <= existing.keys():
        raise ValueError("Ambiguous item removals")
    for key in deletes:
        del existing[key]
    existing.update(upserts)
    order = changes.get("order", list(existing))
    if not isinstance(order, list) or any(not isinstance(key, str) for key in order) or (
        len(order) != len(existing) or set(order) != existing.keys()
    ):
        raise ValueError("Invalid item order")
    result["items"] = [existing[key] for key in order]
    return result


def encode_cut_base(document):
    if not isinstance(document,dict) or not isinstance(document.get("items"),list) or len(document["items"])>MAX_CUT_BASE_ITEMS:
        return None
    raw = encode(document).encode("utf-8")
    return raw if len(raw)<=MAX_CUT_BASE_BYTES else None


def replay_cut_base(plan):
    if plan is None:
        return None
    raw, chain = plan
    try:
        document = json.loads(raw)
        for delta in chain:
            document = apply_delta(document, delta)
        return document if encode_cut_base(document) is not None else None
    except (ValueError,TypeError):
        return None


class DeltaHistory:
    """Small, optional in-memory cache. A miss always falls back to PostgreSQL."""
    def __init__(self):
        self.entries = OrderedDict()
        self.size = 0
        # Separate, tightly bounded cache of confirmed small documents for
        # overlapping erasures. It cannot authorize a missing revision chain.
        self.cut_bases = OrderedDict()
        self.cut_base_bytes = 0
        self.save_locks = WeakValueDictionary()

    def save_lock(self, board_id):
        # Single-worker optimization: wait outside the DB pool and publish
        # committed deltas before another local writer can inspect history.
        # Weak references avoid retaining locks for inactive boards.
        lock = self.save_locks.get(board_id)
        if lock is None:
            lock = self.save_locks[board_id] = asyncio.Lock()
        return lock

    def remember(self, board_id, version: int, delta: dict, wire_delta: dict | None = None):
        encoded = encode(delta).encode("utf-8")
        compact = encode(wire_delta).encode("utf-8") if wire_delta is not None else None
        if len(encoded) > MAX_DELTA_BYTES:
            encoded = None
        if compact is not None and len(compact) > MAX_DELTA_BYTES:
            compact = None
        if encoded is None and compact is None:
            return
        size = len(encoded or b"") + len(compact or b"")
        key = (board_id, version)
        old = self.entries.pop(key, None)
        if old:
            self.size -= old[2]
        self.entries[key] = (encoded, compact, size)
        self.size += size
        while self.size > MAX_HISTORY_BYTES or len(self.entries) > MAX_HISTORY_ENTRIES:
            _, (_, _, size) = self.entries.popitem(last=False)
            self.size -= size

    def remember_cut_base(self, board_id, version, document):
        key = (board_id, version)
        if key in self.cut_bases:
            self.cut_bases.move_to_end(key)
            return
        self.remember_cut_base_raw(board_id, version, encode_cut_base(document))

    def remember_cut_base_raw(self, board_id, version, raw):
        if raw is None or len(raw)>MAX_CUT_BASE_BYTES:
            return
        key = (board_id, version)
        old = self.cut_bases.pop(key, None)
        self.cut_base_bytes -= len(old or b"")
        self.cut_bases[key] = raw
        self.cut_base_bytes += len(raw)
        # Keep the original aggregate memory limit, including dense snapshots.
        while self.cut_base_bytes > 4 * 1024 * 1024 or len(self.cut_bases) > 24:
            _, dropped = self.cut_bases.popitem(last=False)
            self.cut_base_bytes -= len(dropped)

    def cut_base_plan(self, board_id, version):
        # Obtain immutable input on the event loop; expensive JSON decoding
        # and validated replay can execute outside it without mutating cache.
        candidates = [key for key in self.cut_bases if key[0] == board_id and key[1] <= version]
        if not candidates:
            return None
        key = max(candidates, key=lambda x:x[1])
        chain = self.chain(board_id, key[1], version, True)
        if chain is None:
            return None
        self.cut_bases.move_to_end(key)
        return self.cut_bases[key], chain

    def cut_base(self, board_id, version):
        return replay_cut_base(self.cut_base_plan(board_id, version))

    def chain(self, board_id, base: int, version: int, point_deltas: bool = False, *, independent_draw: bool = False):
        if base == version:
            return []
        if not 0 < version - base <= (MAX_INDEPENDENT_DRAW_CHAIN if independent_draw else MAX_CHAIN):
            return None
        result, size = [], 0
        for revision in range(base + 1, version + 1):
            entry = self.entries.get((board_id, revision))
            if entry is None:
                return None
            legacy, compact, _ = entry
            encoded = compact if point_deltas and compact is not None else legacy
            if encoded is None:
                return None
            size += len(encoded)
            if size > MAX_DELTA_BYTES:
                return None
            result.append(json.loads(encoded))
        return result
