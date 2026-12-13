"""Preserve legacy provenance without assigning an invented owner."""
from uuid import UUID


def legacy_ink_author(value):
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("legacy_ink_author_unresolved")
    try:
        parsed = UUID(value)
    except ValueError as exc:
        raise ValueError("legacy_ink_author_unresolved") from exc
    if str(parsed) != value:
        raise ValueError("legacy_ink_author_unresolved")
    return value


def indexed_author(value):
    """Convert a nullable SQL UUID to the exact public provenance value."""
    return None if value is None else str(value)
