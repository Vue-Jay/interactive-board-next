"""Frozen read-only visual compatibility, not permission to edit objects."""

_STATIC_KINDS=frozenset(("text","shape","pen","marker","sticky","frame","image"))


def _require_static(manifest,allowed,attachment_kinds,reason):
    reserved=set(manifest.reserved_ids)
    if any(obj.nested_points<0 or (obj.id in reserved
            and (obj.kind not in allowed
                 or (obj.kind in attachment_kinds)!=(obj.asset_id is not None)))
           for obj in manifest.objects):
        raise ValueError(reason)


def require_pilot_static_legacy(manifest, *, reason="pilot_unsupported_legacy_object"):
    # Runtime activation/recovery/release continue to reject PDF and all
    # interactive types, including hidden slots. No writer gate changed.
    _require_static(manifest,_STATIC_KINDS,{"image"},reason)


def require_pdf_preview_static_legacy(manifest, *, reason="pilot_unsupported_legacy_object"):
    # ONLY for the owner-only preactivation audit. PDF objects are immutable
    # reserved identities; source/asset/page validation is separately required.
    _require_static(manifest,_STATIC_KINDS|{"pdf"},{"image","pdf"},reason)
