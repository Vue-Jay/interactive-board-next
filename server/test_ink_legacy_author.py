from uuid import UUID
import pytest
from ink_legacy_author import legacy_ink_author, indexed_author

AUTHOR = "12345678-9abc-4def-8123-456789abcdef"


def test_absent_author_is_not_restamped():
    assert legacy_ink_author(None) is None
    assert indexed_author(None) is None
    assert legacy_ink_author(AUTHOR) == AUTHOR
    assert indexed_author(UUID(AUTHOR)) == AUTHOR


@pytest.mark.parametrize("value", ["unknown", "", AUTHOR.upper(), AUTHOR.replace("-", ""),
                                    "{" + AUTHOR + "}", False, 1, [], UUID(AUTHOR)])
def test_unresolved_noncanonical_identity_refused(value):
    with pytest.raises(ValueError, match="legacy_ink_author_unresolved"):
        legacy_ink_author(value)
