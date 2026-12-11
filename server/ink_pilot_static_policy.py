"""Frozen read-only visual compatibility, not permission to edit objects."""


def require_pilot_static_legacy(manifest, *, reason="pilot_unsupported_legacy_object"):
    reserved = set(manifest.reserved_ids)
    # Text and shapes have independent world transforms. Hidden slots retain
    # their identity but do not mount content; groups retain metadata only.
    # Reserved pen/marker are exactly the hidden/grouped strokes, already
    # geometry-validated by backfill. They never enter the editable stream.
    # Sticker-local paths are validated and counted in the frozen reserve.
    # Invalid nested data and interactive/attachment bodies remain refused.
    if any(obj.nested_points<0 or (obj.id in reserved
            and (obj.kind not in ("text", "shape", "pen", "marker", "sticky", "frame")
                 or obj.asset_id is not None)) for obj in manifest.objects):
        raise ValueError(reason)
