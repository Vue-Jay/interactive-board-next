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


from uuid import uuid4
from ink_pilot_activation import validate_activation_request, require_inactive_pilot

@pytest.mark.parametrize('head,version,revision',[(0,1,1),(100,7,9),((1<<53)-1,1,1)])
def test_valid_activation_request(head,version,revision):
    validate_activation_request(uuid4(),head,version,revision)

@pytest.mark.parametrize('head,version,revision',[(True,1,1),(-1,1,1),(0,0,1),(0,1,0),(1<<53,1,1),(0,1,False)])
def test_invalid_activation_request(head,version,revision):
    with pytest.raises(ValueError,match='invalid_pilot_activation_fence'):
        validate_activation_request(uuid4(),head,version,revision)

@pytest.mark.parametrize('frozen,epoch,auto',[(True,0,True),(False,1,True),(False,False,True),(False,0,False),(False,0,1)])
def test_invalid_activation_flags(frozen,epoch,auto):
    with pytest.raises(ValueError):
        require_inactive_pilot(frozen,epoch,auto)

def test_inactive_pilot_flags():
    require_inactive_pilot(False,0,True)
