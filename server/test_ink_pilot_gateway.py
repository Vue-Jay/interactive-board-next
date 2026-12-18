from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
import ink_pilot_gateway


@pytest.mark.asyncio
@pytest.mark.parametrize('required,epoch,imported,allowed', [(False,None,False,True),(False,1,True,False),
    (True,1,True,True),(True,0,True,False),(True,None,True,False),(True,False,True,False)])
@pytest.mark.parametrize("record_sweeps",[True,False])
async def test_frozen_legacy_admission(monkeypatch, required, epoch, imported, allowed, record_sweeps):
    board,actor=uuid4(),uuid4()
    events=[]
    current=epoch

    async def fetchval(query,target):
        assert target==board
        if 'requires_pilot_epoch' in query:
            events.append('unversioned_fence')
            return imported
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
        nonlocal current, imported
        assert kwargs["record_terminal_sweeps"] is record_sweeps
        bound=await kwargs['authenticate']('test-token')
        kwargs['on_admitted']()
        events.append('admitted')
        if not required:
            assert bound.pilot_epoch is None and bound.write is identity.write
            await bound.read(conn,board,actor)
            imported=True
            with pytest.raises(PermissionError,match='pilot_epoch_required'):
                await bound.read(conn,board,actor)
            return
        assert bound.actor==actor and bound.write is identity.write and bound.pilot_epoch==1
        await bound.read(conn,board,actor)
        await bound.authorize_batch(conn,board,actor)
        current=2
        with pytest.raises(PermissionError,match='pilot_epoch_changed'):
            await bound.read(conn,board,actor)
        # The epoch check on batch writes is now mandatory in append_batch.
        with pytest.raises(PermissionError,match='pilot_scope_mismatch'):
            await bound.authorize_batch(conn,board,uuid4())

    monkeypatch.setattr(ink_pilot_gateway,'_serve_ink_socket',serve)
    registry=SimpleNamespace(pool=SimpleNamespace(acquire=acquire),participant_seats=None,stats=lambda:{})
    gateway=ink_pilot_gateway.InkPilotGateway(registry,boards=frozenset({board}),
        allowed_origins=frozenset({'http://localhost'}),authenticate=authenticate,require_frozen_legacy=required,
        record_terminal_sweeps=record_sweeps)
    ws=SimpleNamespace(headers={'origin':'http://localhost'})
    if allowed:
        await gateway.serve(ws,board)
    else:
        with pytest.raises(PermissionError,match='pilot_legacy_not_frozen' if required else 'pilot_epoch_required'):
            await gateway.serve(ws,board)
    expected=['auth']+(['fence'] if required else ['unversioned_fence'])+(['admitted'] if allowed else [])
    if required and allowed:
        expected+=['read_auth','fence','read_auth','fence']
    elif allowed:
        expected+=['read_auth','unversioned_fence','read_auth','unversioned_fence']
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


def test_scoped_hello_is_detached_and_ordinary_unchanged():
    from uuid import UUID
    from ink_socket_scope import scoped_hello
    a=UUID(int=1)
    frame={"type":"hello","after":7,"pilot_epoch":3}
    assert scoped_hello(frame,a)==(frame,False)
    bound={**frame,"board_id":str(a)}
    assert scoped_hello(bound,a)==(frame,True)
    assert bound["board_id"]==str(a)


@pytest.mark.parametrize("value",["00000000-0000-0000-0000-000000000002",None,False,1,{},[],"bad"])
def test_wrong_board_is_refused(value):
    from uuid import UUID
    from ink_socket_scope import scoped_hello
    with pytest.raises(PermissionError,match="pilot_board_mismatch"):
        scoped_hello({"type":"hello","board_id":value},UUID(int=1))


@pytest.mark.parametrize("raw",["*","all","bad",",","00000000-0000-0000-0000-000000000000",
    "00000000-0000-0000-0000-000000000001,00000000-0000-0000-0000-000000000001"])
def test_application_allowlist_rejects_wildcards_and_invalid_ids(raw):
    from ink_application_gateway import parse_application_boards
    with pytest.raises(ValueError,match="invalid_application_ink_boards"):
        parse_application_boards(raw)


def test_application_gateway_is_default_off():
    from ink_application_gateway import parse_application_boards, create_application_gateway
    assert parse_application_boards("")==frozenset()
    assert create_application_gateway(None,frozenset(),[],legacy_busy=lambda _:False) is None
    a,b=uuid4(),uuid4()
    assert parse_application_boards(f"{a}, {b}")==frozenset({a,b})


@pytest.mark.asyncio
@pytest.mark.parametrize("role,participant,kind,own,duplicate,allowed",[
    ("owner","owner","begin",True,False,True),
    ("editor","student","append",True,False,True),
    ("editor","student","append",False,False,False),
    ("editor","student","finish",False,True,False),
    ("editor","student","begin",False,True,False),
    ("editor","student","cut_sweep",False,False,True),
    ("editor","student","translate",False,False,True),
    ("editor","student","undo_cut_tree",False,False,True),
    ("editor","co_teacher","erase",False,False,True),
    ("viewer","observer","erase",True,False,False),
    ("editor","observer","begin",True,False,False),
    ("editor","student","set_lock",True,False,False),
    ("owner","owner","metadata",True,False,False),
])
async def test_application_ink_subset(role,participant,kind,own,duplicate,allowed):
    from ink_application_gateway import authorize_application_ink
    actor,board=uuid4(),uuid4()
    identity=dict(id=actor,role=role,participant_role=participant)
    op=SimpleNamespace(kind=kind)
    current=dict(author=actor if own else uuid4())
    if allowed:
        await authorize_application_ink(None,board,identity,op,current,duplicate)
    else:
        with pytest.raises(PermissionError):
            await authorize_application_ink(None,board,identity,op,current,duplicate)


@pytest.mark.parametrize("value",[False,None,1,0,"true",[],{}])
def test_invalid_motion_hello_capability(value):
    from ink_socket import motion_hello,BadFrame
    with pytest.raises(BadFrame,match="invalid_object_motion_capability"):
        motion_hello({"object_motion":value})


def test_motion_hello_does_not_change_original_negotiation():
    from ink_socket import motion_hello,negotiated_hello
    frame={"type":"hello","protocol":"lektrus-ink-v1","token":"token","after":None,"pilot_epoch":1}
    assert motion_hello(frame)==(frame,False)
    extended={**frame,"object_motion":True}
    clean,enabled=motion_hello(extended)
    assert enabled is True and clean==frame and extended["object_motion"] is True
    assert negotiated_hello(clean)==("token",None,1)

@pytest.mark.asyncio
@pytest.mark.parametrize("managed",[False,True])
async def test_gateway_combined_authorized_watermark_preserves_fence(monkeypatch,managed):
    board,actor=uuid4(),uuid4()
    calls=[]
    epoch=7
    imported=managed
    denied=False
    frozen=True

    async def fetchval(query,target):
        assert target==board
        calls.append("fence")
        return imported if "requires_pilot_epoch" in query else epoch

    async def fetchrow(query,target):
        assert target==board and "head" in query and "checkpoint_sequence" in query
        calls.append("watermark")
        if managed:
            assert "ink_vnext_legacy_frozen" in query and "s.writer_mode='isolated_test'" in query and "s.mixed_order_auto" in query
            return dict(ink_vnext_pilot_epoch=epoch,head=11,checkpoint_sequence=3) if frozen else None
        assert "requires_pilot_epoch" in query
        return dict(requires_pilot_epoch=imported,head=11,checkpoint_sequence=3)

    conn=SimpleNamespace(fetchval=fetchval,fetchrow=fetchrow)
    @asynccontextmanager
    async def acquire():
        yield conn

    async def read(connection,target,uid):
        assert connection is conn and target==board and uid==actor
        calls.append("actor")
        if denied:
            raise PermissionError("revoked")

    async def authenticate(target,token):
        return ink_pilot_gateway.SocketIdentity(actor,read,lambda *args:None)

    async def serve(_ws,**kwargs):
        nonlocal denied,epoch,imported,frozen
        bound=await kwargs["authenticate"]("token")
        kwargs["on_admitted"]()
        calls.clear()
        result=await bound.read_watermark(conn,board,actor)
        assert (result["head"],result["checkpoint_sequence"])==(11,3)
        assert calls==["actor","watermark"]
        calls.clear()
        # Pre-send authorization still performs the separate fresh fence.
        await bound.read(conn,board,actor)
        assert calls==["actor","fence"]
        calls.clear()
        denied=True
        with pytest.raises(PermissionError,match="revoked"):
            await bound.read_watermark(conn,board,actor)
        assert calls==["actor"]
        denied=False
        if managed:
            epoch=8
            with pytest.raises(PermissionError,match="pilot_epoch_changed"):
                await bound.read_watermark(conn,board,actor)
            frozen=False
            with pytest.raises(PermissionError,match="pilot_legacy_not_frozen"):
                await bound.read_watermark(conn,board,actor)
        else:
            imported=True
            with pytest.raises(PermissionError,match="pilot_epoch_required"):
                await bound.read_watermark(conn,board,actor)

    monkeypatch.setattr(ink_pilot_gateway,"_serve_ink_socket",serve)
    registry=SimpleNamespace(pool=SimpleNamespace(acquire=acquire),participant_seats=None)
    gateway=ink_pilot_gateway.InkPilotGateway(registry,boards=frozenset({board}),
        allowed_origins=frozenset({"http://localhost"}),authenticate=authenticate,require_frozen_legacy=managed)
    await gateway.serve(SimpleNamespace(headers={"origin":"http://localhost"}),board)

@pytest.mark.asyncio
@pytest.mark.parametrize("managed",[False,True])
async def test_gateway_uses_bound_single_statement_without_changing_send_policy(monkeypatch,managed):
    board,actor=uuid4(),uuid4()
    calls=[]
    async def fetchval(query,target):
        assert target==board
        calls.append("fence")
        return 7 if managed else False
    conn=SimpleNamespace(fetchval=fetchval)
    @asynccontextmanager
    async def acquire():
        yield conn
    async def read(c,b,a):
        assert (c,b,a)==(conn,board,actor)
        calls.append("ordinary")
    async def combined(c,b,a,epoch):
        assert (c,b,a,epoch)==(conn,board,actor,7 if managed else None)
        calls.append("combined")
        return {"head":8,"checkpoint_sequence":3}
    async def authenticate(*args):
        return ink_pilot_gateway.SocketIdentity(actor,read,lambda *args:None,read_fenced=combined)
    async def serve(_ws,**kwargs):
        identity=await kwargs["authenticate"]("token")
        kwargs["on_admitted"]()
        calls.clear()
        assert await identity.read_watermark(conn,board,actor)=={"head":8,"checkpoint_sequence":3}
        assert calls==["combined"]
        await identity.read(conn,board,actor)
        assert calls==["combined","ordinary","fence"]
    monkeypatch.setattr(ink_pilot_gateway,"_serve_ink_socket",serve)
    registry=SimpleNamespace(pool=SimpleNamespace(acquire=acquire),participant_seats=None)
    gateway=ink_pilot_gateway.InkPilotGateway(registry,boards=frozenset({board}),
        allowed_origins=frozenset({"http://localhost"}),authenticate=authenticate,require_frozen_legacy=managed)
    await gateway.serve(SimpleNamespace(headers={"origin":"http://localhost"}),board)


@pytest.mark.asyncio
async def test_gateway_presence_lifetime_and_visibility(monkeypatch):
    board,actor=uuid4(),uuid4()
    meta={"user_id":str(actor),"name":"Admin","role":"viewer","participant_role":"observer","is_admin":True}
    async def fetchval(query,target):return False
    @asynccontextmanager
    async def acquire():yield SimpleNamespace(fetchval=fetchval)
    async def authenticate(target,token):
        return ink_pilot_gateway.SocketIdentity(actor,None,None,presence_meta=meta)
    async def serve(_ws,**kwargs):
        bound=await kwargs["authenticate"]("token")
        kwargs["on_admitted"]()
        kwargs["on_presence"](bound.presence_meta,False)
        assert gateway.presence_snapshot()=={}
        kwargs["on_presence"](bound.presence_meta,True)
        assert gateway.presence_snapshot()[board]==[{key:value for key,value in meta.items() if key!="is_admin"}]
        kwargs["on_presence"](bound.presence_meta,False)
        assert gateway.presence_snapshot()=={}
        kwargs["on_presence"](bound.presence_meta,True)
    monkeypatch.setattr(ink_pilot_gateway,"_serve_ink_socket",serve)
    registry=SimpleNamespace(pool=SimpleNamespace(acquire=acquire),participant_seats=None)
    gateway=ink_pilot_gateway.InkPilotGateway(registry,boards=frozenset({board}),allowed_origins=frozenset({"http://localhost"}),authenticate=authenticate)
    await gateway.serve(SimpleNamespace(headers={"origin":"http://localhost"}),board)
    assert gateway.presence_snapshot()=={}


@pytest.mark.asyncio
async def test_mixed_translation_acceptance_scope_excludes_imports_and_other_native_boards(monkeypatch):
    admitted,unlisted,imported=uuid4(),uuid4(),uuid4()
    async def native(key):return key in (admitted,unlisted)
    async def access_import(key):return key==imported
    async def authenticate(*_):raise AssertionError("this test only captures adapter flags")
    seen={}
    async def socket(_ws,**kwargs):seen[kwargs["board_id"]]=kwargs["allow_mixed_translation"]
    monkeypatch.setattr(ink_pilot_gateway,"_serve_ink_socket",socket)
    registry=SimpleNamespace(pool=None,participant_seats=None)
    origin="http://localhost"
    base=dict(boards=frozenset(),allowed_origins=frozenset({origin}),authenticate=authenticate,require_frozen_legacy=True)
    with pytest.raises(ValueError,match="invalid_mixed_translation_test_scope"):
        ink_pilot_gateway.InkPilotGateway(registry,**base,native_board_admission=native,mixed_translation_test_scope=True)
    gateway=ink_pilot_gateway.InkPilotGateway(registry,**base,native_board_admission=native,
        imported_board_admission=access_import,mixed_translation_test_scope=lambda key:key!=unlisted)
    ws=SimpleNamespace(headers={"origin":origin})
    for key in (admitted,unlisted,imported):await gateway.serve(ws,key)
    assert seen=={admitted:True,unlisted:False,imported:False}
    gateway=ink_pilot_gateway.InkPilotGateway(registry,**base,native_board_admission=native)
    await gateway.serve(ws,admitted)
    assert seen[admitted] is False
