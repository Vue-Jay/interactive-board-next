"""Frozen read-only visual compatibility, not permission to edit objects."""


def require_pilot_static_legacy(manifest, *, reason="pilot_unsupported_legacy_object"):
    reserved = set(manifest.reserved_ids)
    # Text and shapes have independent world transforms. Hidden slots retain
    # their identity but do not mount content; groups retain metadata only.
    # Retained pen/marker, attachment and interactive bodies are still refused.
    if any(obj.id in reserved and (obj.kind not in ("text", "shape")
            or obj.asset_id is not None) for obj in manifest.objects):
        raise ValueError(reason)
