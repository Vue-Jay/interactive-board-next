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


from ink_frozen_activation import validate_frozen_request, require_frozen_baseline

@pytest.mark.parametrize('version,digest',[(1,'a'*64),((1<<53)-1,'0'*64)])
def test_frozen_valid_request(version,digest):
    validate_frozen_request(uuid4(),version,digest)

@pytest.mark.parametrize('version,digest',[(True,'a'*64),(0,'a'*64),(1<<53,'a'*64),(1,'A'*64),(1,'a'*63),(1,None)])
def test_frozen_invalid_request(version,digest):
    with pytest.raises(ValueError,match='invalid_frozen_activation_fence'):
        validate_frozen_request(uuid4(),version,digest)

def frozen_baseline():
    return dict(writer_mode='frozen',head=1,membership_head=1,checkpoint_sequence=1,archived_points=0,mixed_order_auto=False)

@pytest.mark.parametrize('key,value',[('writer_mode','isolated_test'),('head',2),('membership_head',0),('checkpoint_sequence',0),('archived_points',1),('mixed_order_auto',True)])
def test_frozen_bad_baseline(key,value):
    stream=frozen_baseline();stream[key]=value
    with pytest.raises(ValueError):
        require_frozen_baseline(stream,True,0)

@pytest.mark.parametrize('frozen,epoch',[(False,0),(True,1),(None,0)])
def test_frozen_bad_flags(frozen,epoch):
    with pytest.raises(ValueError,match='mixed_protocol_not_frozen'):
        require_frozen_baseline(frozen_baseline(),frozen,epoch)

def test_frozen_valid_baseline():
    require_frozen_baseline(frozen_baseline(),True,0)
