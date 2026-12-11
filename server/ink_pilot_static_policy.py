"""Frozen read-only visual compatibility, not permission to edit objects."""


def require_pilot_static_legacy(manifest, *, reason="pilot_unsupported_legacy_object"):
    reserved = set(manifest.reserved_ids)
    # Text and shapes have independent world transforms. Hidden slots retain
    # their identity but do not mount content; groups retain metadata only.
    # Reserved pen/marker are exactly the hidden/grouped strokes, already
    # geometry-validated by backfill. They never enter the editable stream.
    # Plain sticky notes and frames are immutable visuals too. Embedded
    # sticker ink requires its own geometry/point budget before admission.
    # Attachment and interactive bodies remain refused, even when hidden.
    if any(obj.has_nested_ink or (obj.id in reserved
            and (obj.kind not in ("text", "shape", "pen", "marker", "sticky", "frame")
                 or obj.asset_id is not None)) for obj in manifest.objects):
        raise ValueError(reason)
