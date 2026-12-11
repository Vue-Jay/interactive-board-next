"""Frozen read-only visual compatibility, not permission to edit objects."""


def require_pilot_static_legacy(manifest, *, reason="pilot_unsupported_legacy_object"):
    reserved = set(manifest.reserved_ids)
    # Text and shapes have independent world transforms. Hidden slots retain
    # their identity but do not mount content; groups retain metadata only.
    # Reserved pen/marker are exactly the hidden/grouped strokes, already
    # geometry-validated by backfill. They never enter the editable stream.
    # Attachment and interactive bodies remain refused.
    if any(obj.id in reserved and (obj.kind not in ("text", "shape", "pen", "marker")
            or obj.asset_id is not None) for obj in manifest.objects):
        raise ValueError(reason)
