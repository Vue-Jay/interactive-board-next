from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
import ink_pilot_gateway


@pytest.mark.asyncio
@pytest.mark.parametrize('required,epoch,allowed', [(False,None,True),(True,1,True),
    (True,0,False),(True,None,False),(True,False,False)])
async def test_frozen_legacy_admission(monkeypatch, required, epoch, allowed):
    board,actor=uuid4(),uuid4()
    events=[]
    current=epoch

    async def fetchval(query,target):
        assert target==board
        assert 'ink_vnext_legacy_frozen' in query and "s.writer_mode='isolated_test'" in query and 's.mixed_order_auto' in query
        events.append('write_fence' if 'FOR UPDATE OF b' in query else 'fence')
        return current

    conn=SimpleNamespace(fetchval=fetchval)
    @asynccontextmanager
    async def acquire():
        yield conn

    async def read(connection,target,uid):
        assert connection is conn and target==board and uid==actor
        events.append('read_auth')

    async def write(*args):
        events.append('write_auth')

    identity=ink_pilot_gateway.SocketIdentity(actor,read,write)

    async def authenticate(target,token):
        assert target==board and token=='test-token'
        events.append('auth')
        return identity

    async def serve(_ws,**kwargs):
        nonlocal current
        bound=await kwargs['authenticate']('test-token')
        kwargs['on_admitted']()
        events.append('admitted')
        if not required:
            assert bound is identity
            return
        assert bound.actor==actor and bound.write is identity.write and bound.pilot_epoch==1
        await bound.read(conn,board,actor)
        await bound.authorize_batch(conn,board,actor)
        current=2
        with pytest.raises(PermissionError,match='pilot_epoch_changed'):
            await bound.read(conn,board,actor)
        with pytest.raises(PermissionError,match='pilot_epoch_changed'):
            await bound.authorize_batch(conn,board,actor)
        with pytest.raises(PermissionError,match='pilot_scope_mismatch'):
            await bound.authorize_batch(conn,board,uuid4())

    monkeypatch.setattr(ink_pilot_gateway,'_serve_ink_socket',serve)
    registry=SimpleNamespace(pool=SimpleNamespace(acquire=acquire),participant_seats=None,stats=lambda:{})
    gateway=ink_pilot_gateway.InkPilotGateway(registry,boards=frozenset({board}),
        allowed_origins=frozenset({'http://localhost'}),authenticate=authenticate,require_frozen_legacy=required)
    ws=SimpleNamespace(headers={'origin':'http://localhost'})
    if allowed:
        await gateway.serve(ws,board)
    else:
        with pytest.raises(PermissionError,match='pilot_legacy_not_frozen'):
            await gateway.serve(ws,board)
    expected=['auth']+(['fence'] if required else [])+(['admitted'] if allowed else [])
    if required and allowed:
        expected+=['read_auth','fence','write_fence','read_auth','fence','write_fence']
    assert events==expected
    assert gateway.stats()=={'handshakes':0,'socket_tasks':0}


@pytest.mark.parametrize("value",[None,False,0,-1,1.5,"1",9007199254740992])
def test_invalid_negotiated_epoch_rejected(value):
    from ink_socket import negotiated_hello, BadFrame
    frame={"type":"hello","protocol":"lektrus-ink-v1","token":"token","after":None,"pilot_epoch":value}
    with pytest.raises(BadFrame,match="invalid_pilot_epoch"):
        negotiated_hello(frame)


def test_negotiated_hello_preserves_strict_ordinary_protocol():
    from ink_socket import negotiated_hello, BadFrame
    frame={"type":"hello","protocol":"lektrus-ink-v1","token":"token","after":None}
    assert negotiated_hello(frame)==("token",None,None)
    assert negotiated_hello({**frame,"pilot_epoch":7})==("token",None,7)
    assert "pilot_epoch" not in frame
    with pytest.raises(BadFrame):
        negotiated_hello({**frame,"pilot_epoch":7,"extra":True})
