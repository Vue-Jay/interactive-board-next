"""Offline mixed-board identity preflight; never a live document writer.

Managed boards must be frozen; isolated disposable streams may opt in to
reservation independently. This module does not migrate ink geometry.
"""
from dataclasses import dataclass
import json
import re
from uuid import UUID
from ink_legacy_partition import legacy_visibility, retained_ink
from ink_sticker_geometry import sticker_point_count

MAX_ITEMS = 10000
MAX_DOCUMENT_BYTES = 24 * 1024 * 1024
MAX_SEQUENCE = (1 << 53) - 1
IDENT = re.compile(r"[A-Za-z0-9_-]{1,128}\Z")
ASSET = re.compile(r"[A-Za-z0-9_-]{1,160}\Z")
INK_KINDS = frozenset({"pen", "marker"})
NONINK_KINDS = frozenset({"sticky", "text", "shape", "image", "pdf", "frame",
    "connector", "comment", "table", "formula", "graph", "fraction", "checklist",
    "quiz", "flashcard", "cover", "linkmedia", "instrument"})


@dataclass(frozen=True, slots=True)
class ObjectIdentity:
    id: str
    kind: str
    author: str | None
    locked: bool
    asset_id: str | None
    hidden: bool = False
    group_id: str | None = None
    has_nested_ink: bool = False
    nested_points: int = 0


@dataclass(frozen=True, slots=True)
class MixedManifest:
    objects: tuple[ObjectIdentity, ...]

    @property
    def nonink_ids(self):
        return tuple(obj.id for obj in self.objects if obj.kind in NONINK_KINDS)

    @property
    def ink_ids(self):
        return tuple(obj.id for obj in self.objects if obj.kind in INK_KINDS)

    @property
    def retained_ink_ids(self):
        return tuple(obj.id for obj in self.objects if retained_ink(obj.kind,obj.hidden,obj.group_id))

    @property
    def stream_ink_ids(self):
        return tuple(obj.id for obj in self.objects if obj.kind in INK_KINDS
                     and not retained_ink(obj.kind,obj.hidden,obj.group_id))

    @property
    def reserved_ids(self):
        # The nonink guard means outside the ink writer's ownership, not
        # necessarily a different visual kind. Retained ink stays legacy.
        return tuple(obj.id for obj in self.objects if obj.kind in NONINK_KINDS
                     or retained_ink(obj.kind,obj.hidden,obj.group_id))

    @property
    def asset_ids(self):
        return tuple(dict.fromkeys(obj.asset_id for obj in self.objects if obj.asset_id is not None))


def mixed_manifest(document, *, normalized_order=None):
    """Strict identity-only projection of an existing document, not a geometry validator."""
    if isinstance(document, str):
        if len(document.encode("utf-8")) > MAX_DOCUMENT_BYTES:
            raise ValueError("mixed_document_capacity")
        document = json.loads(document)
    if not isinstance(document, dict) or type(document.get("version")) is not int or document["version"] != 1:
        raise ValueError("invalid_mixed_document")
    items, ink = document.get("items"), document.get("ink", [])
    if not isinstance(items, list) or not isinstance(ink, list) or len(items) + len(ink) > MAX_ITEMS:
        raise ValueError("invalid_mixed_items")
    if normalized_order is not None and [item.get("id") if isinstance(item, dict) else None for item in items] != list(normalized_order):
        raise ValueError("inconsistent_normalized_order")
    # Historical documents interleave a separate ink collection by insertion slot.
    ordered = []
    cursor = 0
    previous = -1
    for entry in ink:
        if (not isinstance(entry, dict) or type(entry.get("after")) is not int
                or not previous <= entry["after"] <= len(items) or entry["after"] < 0
                or not isinstance(entry.get("stroke"), dict)
                or entry["stroke"].get("kind") not in ("pen", "marker")):
            raise ValueError("invalid_mixed_ink_order")
        slot = entry["after"]
        ordered.extend(items[cursor:slot])
        ordered.append(entry["stroke"])
        cursor = previous = slot
    ordered.extend(items[cursor:])
    seen, result = set(), []
    for item in ordered:
        if not isinstance(item, dict):
            raise ValueError("invalid_mixed_item")
        key, kind = item.get("id"), item.get("kind")
        if not isinstance(key, str) or not IDENT.fullmatch(key) or not isinstance(kind, str) or kind not in INK_KINDS | NONINK_KINDS:
            raise ValueError("unsupported_mixed_identity")
        if key in seen:
            raise ValueError("duplicate_mixed_identity")
        seen.add(key)
        author, locked, asset = item.get("createdBy"), item.get("locked", False), item.get("assetId")
        if author is not None and (not isinstance(author, str) or not 1 <= len(author) <= 128):
            raise ValueError("invalid_mixed_author")
        if type(locked) is not bool:
            raise ValueError("invalid_mixed_lock")
        if asset is not None and (not isinstance(asset, str) or not ASSET.fullmatch(asset)):
            raise ValueError("invalid_mixed_asset")
        if kind in ("image", "pdf") and asset is None:
            raise ValueError("missing_mixed_asset")
        # Legacy pen/marker locks are not part of product authorization.
        hidden, group_id = legacy_visibility(item)
        # Preserve identity-only offline inspection even for malformed
        # nested payloads, but mark them as ineligible for pilot admission.
        nested = item.get("stickerInk")
        has_nested_ink = nested is not None and (kind != "sticky" or nested != [])
        try:
            nested_points=sticker_point_count(item)
        except ValueError:
            nested_points=-1
        result.append(ObjectIdentity(key, kind, author, locked and kind in NONINK_KINDS,
                                     asset, hidden, group_id, has_nested_ink,nested_points))
    return MixedManifest(tuple(result))


async def reserve_legacy_nonink(pool, board, token, *, expected_version, expected_head):
    """Atomic, idempotent reservation for an explicitly quiesced board.

    Reads the real normalized/legacy document, not client-supplied IDs. The
    version and head are fences, not a substitute for stopping legacy writers.
    No legacy data, attachment bytes, ink receipts or geometry are changed.
    """
    if (not isinstance(board, UUID) or type(expected_version) is not int or not 1 <= expected_version <= MAX_SEQUENCE
            or type(expected_head) is not int or not 0 <= expected_head <= MAX_SEQUENCE):
        raise ValueError("invalid_mixed_fence")
    from app import board_access, lookup_board_session_on_connection

    async with pool.acquire() as conn, conn.transaction():
        stream = await conn.fetchrow("SELECT head,guard_count,writer_mode FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE", board)
        if stream is None or stream["head"] != expected_head:
            raise ValueError("mixed_head_changed")
        initial = await lookup_board_session_on_connection(conn, board, token)
        _, role = await board_access(conn, board, initial["id"], lock=True)
        fresh = await lookup_board_session_on_connection(conn, board, token)
        if (fresh["id"] != initial["id"] or not (role == fresh["role"] == "owner"
                and fresh["participant_role"] == "owner")):
            raise PermissionError("mixed_owner_required")
        if stream["writer_mode"] not in ("frozen", "isolated_test"):
            raise ValueError("mixed_protocol_not_frozen")
        if stream["writer_mode"] == "frozen" and not await conn.fetchval(
                "SELECT ink_vnext_legacy_frozen FROM boards WHERE id=$1", board):
            raise ValueError("inconsistent_protocol_fence")
        source = await conn.fetchrow("""SELECT version,item_order,lektrus_board_document(d) AS document
            FROM board_documents d WHERE board_id=$1 FOR UPDATE""", board)
        if source is None or source["version"] != expected_version:
            raise ValueError("mixed_document_changed")
        manifest = mixed_manifest(source["document"], normalized_order=source["item_order"])
        ids, inks, assets = list(manifest.reserved_ids), list(manifest.stream_ink_ids), list(manifest.asset_ids)
        if assets:
            found = await conn.fetch("SELECT asset_id FROM board_assets WHERE board_id=$1 AND asset_id=ANY($2::text[])", board, assets)
            if {row["asset_id"] for row in found} != set(assets):
                raise ValueError("mixed_asset_missing")
        if ids and await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id=ANY($2::text[]))", board, ids):
            raise PermissionError("ink_identity_reserved")
        guards = await conn.fetch("SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1", board)
        existing = {row["object_id"]: row["guard_type"] for row in guards}
        if len(existing) != stream["guard_count"]:
            raise ValueError("mixed_guard_count_mismatch")
        if any(existing.get(key) == "nonink" for key in inks) or any(existing.get(key) not in (None, "nonink") for key in ids):
            raise PermissionError("mixed_identity_collision")
        new = [key for key in ids if key not in existing]
        if len(existing) + len(new) > MAX_ITEMS:
            raise ValueError("object_guard_capacity")
        if new:
            await conn.execute("""INSERT INTO ink_vnext_object_guards(board_id,object_id,guard_type)
                SELECT $1,id,'nonink' FROM unnest($2::text[]) AS ids(id)""", board, new)
            await conn.execute("""UPDATE ink_vnext_streams SET guard_count=guard_count+$2,
                guard_revision=guard_revision+1 WHERE board_id=$1""", board, len(new))
        return manifest, len(new)
