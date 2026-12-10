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


from ink_protocol_fence import require_stream_epoch, require_unversioned_stream

@pytest.mark.asyncio
@pytest.mark.parametrize("required,epoch,current,error,queries",[
    (False,None,None,None,0),(True,None,None,"pilot_epoch_required",0),
    (True,True,1,"invalid_pilot_epoch",0),(True,0,1,"invalid_pilot_epoch",0),
    (True,1,1,None,1),(True,1,2,"pilot_epoch_changed",1),
    (True,1,None,"pilot_legacy_not_frozen",1),(False,2,2,None,1),
])
async def test_mandatory_journal_epoch(required,epoch,current,error,queries):
    board=uuid4()
    class Connection:
        calls=0
        async def fetchval(self,query,target):
            assert target==board and "FOR UPDATE OF b" in query
            self.calls+=1
            return current
    conn=Connection()
    if error:
        with pytest.raises(PermissionError,match=error):
            await require_stream_epoch(conn,board,required,epoch)
    else:
        await require_stream_epoch(conn,board,required,epoch)
    assert conn.calls==queries

@pytest.mark.asyncio
@pytest.mark.parametrize("required",[True,None,False])
async def test_unversioned_gate(required):
    board=uuid4()
    class Connection:
        async def fetchval(self,query,target):
            assert target==board and "requires_pilot_epoch" in query
            return required
    if required is False:
        await require_unversioned_stream(Connection(),board)
    else:
        with pytest.raises(PermissionError,match="pilot_epoch_required"):
            await require_unversioned_stream(Connection(),board)


from ink_pilot_lifecycle import validate_lifecycle_request, require_lifecycle_state

@pytest.mark.parametrize("epoch,head",[(1,None),(3,1),((1<<53)-2,(1<<53)-1)])
def test_valid_lifecycle_fences(epoch,head):
    validate_lifecycle_request(uuid4(),epoch,head)

@pytest.mark.parametrize("epoch,head",[(0,None),(True,1),(1<<53,1),((1<<53)-1,1),(1,0),(1,True),(1,1<<53)])
def test_invalid_lifecycle_fences(epoch,head):
    with pytest.raises(ValueError,match="invalid_pilot_lifecycle_fence"):
        validate_lifecycle_request(uuid4(),epoch,head)

@pytest.mark.parametrize("suspended",[False,True])
def test_valid_lifecycle_state(suspended):
    stream=dict(writer_mode="frozen" if suspended else "isolated_test",requires_pilot_epoch=True,mixed_order_auto=True)
    require_lifecycle_state(stream,dict(frozen=True,epoch=3),3,suspended=suspended)

@pytest.mark.parametrize("key,value",[("writer_mode","legacy"),("requires_pilot_epoch",False),("mixed_order_auto",False)])
def test_invalid_lifecycle_stream(key,value):
    stream=dict(writer_mode="frozen",requires_pilot_epoch=True,mixed_order_auto=True)
    stream[key]=value
    with pytest.raises(ValueError,match="pilot_lifecycle_state"):
        require_lifecycle_state(stream,dict(frozen=True,epoch=3),3,suspended=True)

def test_invalid_lifecycle_board_flag():
    stream=dict(writer_mode="frozen",requires_pilot_epoch=True,mixed_order_auto=True)
    with pytest.raises(ValueError,match="pilot_lifecycle_state"):
        require_lifecycle_state(stream,dict(frozen=False,epoch=3),3,suspended=True)
    with pytest.raises(PermissionError,match="pilot_epoch_changed"):
        require_lifecycle_state(stream,dict(frozen=True,epoch=4),3,suspended=True)


from ink_legacy_rollback import close_points, legacy_stroke_body

@pytest.mark.parametrize("a,b,expected",[
    ([(0,0)],[(0,0)],True), ([(1e7,0)],[(1e7-1e-9,0)],True),
    ([(1e7,0)],[(1e7-1e-6,0)],False), ([(0,0)],[],False),
    ([(0,0)],[(0,1e-7)],False)])
def test_rollback_absolute_geometry_tolerance(a,b,expected):
    assert close_points(a,b) is expected

@pytest.mark.parametrize("points",[
    [[0,0]], [[-3.5,4.125],[10.75,-1.25]], [[-9999999,0],[9999999,0]],
    [[0.000000001,-0.000000002],[0.2,0.3]]])
def test_rollback_body_world_roundtrip(points):
    from ink_operations import InkReplay
    from ink_legacy_geometry import legacy_world_points
    from test_ink_operations import checkpoint_with_points
    snapshot=checkpoint_with_points(points)
    snapshot["strokes"][0]["author"]=None
    room=InkReplay.from_snapshot(snapshot)
    body=legacy_stroke_body(room.get("a"))
    assert body["width"]>0 and body["height"]>0 and "createdBy" not in body
    assert close_points(points,legacy_world_points(body,remaining_points=500000,max_coordinate=10000000))

def test_rollback_unfinished_refused():
    from ink_operations import InkReplay
    from test_ink_operations import begin, apply
    room=InkReplay()
    apply(room,1,str(uuid4()),begin())
    with pytest.raises(ValueError,match="rollback_unfinished_stroke"):
        legacy_stroke_body(room.get("a"))


def test_rollback_keep_original_and_move():
    from ink_legacy_backfill import legacy_checkpoint
    from ink_legacy_geometry import legacy_world_points
    from test_ink_operations import apply, translate
    prior=dict(id="a",kind="pen",x=10,y=20,width=8,height=8,rotation=90,color="#123456",weight=3,text="",
        points=[dict(x=0,y=0),dict(x=8,y=8)])
    _,room,_=legacy_checkpoint({"version":1,"items":[prior]})
    body=legacy_stroke_body(room.get("a"),prior)
    assert body==prior and body is not prior
    apply(room,2,str(uuid4()),translate("a","move",dx=5,dy=-3))
    moved=room.get("a")
    body=legacy_stroke_body(moved,prior)
    assert body["rotation"]==0 and close_points(moved.all_points(),
        legacy_world_points(body,remaining_points=500000,max_coordinate=10000000))


from ink_legacy_rollback_stage import validate_stage_request

@pytest.mark.parametrize("epoch,head,version,digest",[
    (1,1,1,"a"*64), (2,9,(1<<53)-2,"0"*64),
])
def test_valid_rollback_stage_fence(epoch,head,version,digest):
    validate_stage_request(uuid4(),epoch,head,version,digest)

@pytest.mark.parametrize("epoch,head,version,digest",[
    (0,1,1,"a"*64),(1,None,1,"a"*64),(1,True,1,"a"*64),
    (1,1,True,"a"*64),(1,1,(1<<53)-1,"a"*64),(1,1,1,"A"*64),(1,1,1,"a"*63),
])
def test_invalid_rollback_stage_fence(epoch,head,version,digest):
    with pytest.raises(ValueError):
        validate_stage_request(uuid4(),epoch,head,version,digest)

def test_staged_lifecycle_cannot_resume():
    stream=dict(writer_mode="frozen",requires_pilot_epoch=True,mixed_order_auto=True,rollback_staged=True)
    with pytest.raises(ValueError,match="pilot_lifecycle_state"):
        require_lifecycle_state(stream,dict(frozen=True,epoch=6),6,suspended=True)


from ink_legacy_writer_release import digest_secret,validate_release_ack,validate_revision,HISTORY_POLICY,PENDING_POLICY

def test_legacy_grant_digest():
    import hashlib
    assert digest_secret("a"*64)==hashlib.sha256(("a"*64).encode("ascii")).hexdigest()

@pytest.mark.parametrize("secret",[None,True,"a"*63,"A"*64,"g"*64,"a"*65])
def test_bad_legacy_grant(secret):
    with pytest.raises(PermissionError,match="legacy_rollback_grant_invalid"):
        digest_secret(secret)

@pytest.mark.parametrize("history,pending",[(None,PENDING_POLICY),(HISTORY_POLICY,None),("convert",PENDING_POLICY),(HISTORY_POLICY,"replay")])
def test_bad_legacy_release_policy(history,pending):
    with pytest.raises(ValueError,match="legacy_rollback_policy_required"):
        validate_release_ack(history,pending)

def test_legacy_release_policy():
    validate_release_ack(HISTORY_POLICY,PENDING_POLICY)

@pytest.mark.parametrize("revision",[0,True,None,1<<53,-1])
def test_bad_legacy_revision(revision):
    with pytest.raises(ValueError,match="legacy_rollback_invalid_revision"):
        validate_revision(revision)
