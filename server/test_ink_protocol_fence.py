import pytest
from ink_protocol_fence import freeze_transition, require_experimental_writer


@pytest.mark.parametrize('mode,flag,freeze,changed', [
    ('legacy', False, True, True), ('legacy', False, False, False),
    ('frozen', True, True, False), ('frozen', True, False, True),
])
def test_exact_idempotent_freeze_transition(mode, flag, freeze, changed):
    assert freeze_transition(mode, flag, freeze) is changed


@pytest.mark.parametrize('mode,flag,freeze,reason', [
    ('legacy', True, True, 'inconsistent_protocol_fence'),
    ('frozen', False, False, 'inconsistent_protocol_fence'),
    ('isolated_test', False, True, 'protocol_mode_not_migratable'),
    ('vnext', True, False, 'protocol_mode_not_migratable'),
    ('legacy', 0, True, 'invalid_protocol_fence'),
    ('legacy', False, 1, 'invalid_protocol_fence'),
    ('legacy', None, True, 'invalid_protocol_fence'),
])
def test_unrecognized_or_inconsistent_fence_refused(mode, flag, freeze, reason):
    with pytest.raises(ValueError, match=reason):
        freeze_transition(mode, flag, freeze)


@pytest.mark.parametrize('mode', ['legacy', 'frozen', 'vnext', None, 'unknown'])
def test_new_writer_closed_until_explicit_isolated_test_mode(mode):
    with pytest.raises(ValueError, match='ink_protocol_write_disabled'):
        require_experimental_writer(mode)


def test_explicit_test_stream_remains_writable():
    require_experimental_writer('isolated_test')
