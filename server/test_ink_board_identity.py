"""Isolated adapter regressions; no database required."""
import asyncio

import pytest
import ink_board_identity as policy


def setup_policy(monkeypatch, *, object_error=False, object_callback=None):
    actor,board,conn,pool=object(),object(),object(),object()
    row={"id":actor,"role":"editor","participant_role":"student"}
    events=[]
    locked_role=["editor"]

    async def admission(p,target,token):
        assert (p,target,token)==(pool,board,"token")
        events.append("admission")
        return dict(row)

    async def lock(c,target,uid,*,lock):
        assert (c,target,uid,lock)==(conn,board,actor,True)
        events.append("lock")
        return {},locked_role[0]

    async def fresh(c,target,token):
        assert (c,target,token)==(conn,board,"token")
        events.append("fresh")
        return dict(row)

    async def object_policy(c,target,identity,op,current,duplicate):
        assert (c,target)==(conn,board)
        expected=dict(row)
        if expected["participant_role"] is None:
            expected["participant_role"]="owner" if expected["role"]=="owner" else "student"
        assert identity==expected
        events.append(("object",op,current,duplicate))
        if object_error:
            raise PermissionError("object_denied")

    monkeypatch.setattr(policy,"lookup_board_session",admission)
    monkeypatch.setattr(policy,"board_access",lock)
    monkeypatch.setattr(policy,"lookup_board_session_on_connection",fresh)
    return policy.create_ink_authenticator(pool,authorize_object=object_callback or object_policy),board,actor,conn,row,locked_role,events


def test_scope_and_order(monkeypatch):
    async def run():
        factory,board,actor,conn,row,locked_role,events=setup_policy(monkeypatch)
        identity=await factory(board,"token")
        assert identity.actor is actor
        with pytest.raises(PermissionError,match="session_mismatch"):
            await identity.read(conn,board,object())
        with pytest.raises(PermissionError,match="session_mismatch"):
            await identity.write(conn,object(),actor,"op","current",False)
        assert events==["admission"]
        await identity.read(conn,board,actor)
        await identity.write(conn,board,actor,"op","current",True)
        assert events==["admission","fresh","lock","fresh",("object","op","current",True)]
    asyncio.run(run())


@pytest.mark.parametrize("role_source",["session","locked"])
def test_downgrade_denies_new_and_duplicate_writes(monkeypatch,role_source):
    async def run():
        factory,board,actor,conn,row,locked_role,events=setup_policy(monkeypatch)
        identity=await factory(board,"token")
        if role_source=="session":
            row["role"]="viewer"
        else:
            locked_role[0]="viewer"
        await identity.read(conn,board,actor)
        for duplicate in (False,True):
            with pytest.raises(PermissionError,match="read_only"):
                await identity.write(conn,board,actor,"op",None,duplicate)
        assert events==["admission","fresh","lock","fresh","lock","fresh"]
    asyncio.run(run())


def test_fresh_mismatched_identity(monkeypatch):
    async def run():
        factory,board,actor,conn,row,locked_role,events=setup_policy(monkeypatch)
        identity=await factory(board,"token")
        row["id"]=object()
        with pytest.raises(PermissionError,match="session_mismatch"):
            await identity.read(conn,board,actor)
        with pytest.raises(PermissionError,match="session_mismatch"):
            await identity.write(conn,board,actor,"op",None,False)
        assert events==["admission","fresh","lock","fresh"]
    asyncio.run(run())


def test_object_policy_required_and_enforced(monkeypatch):
    async def run():
        with pytest.raises(ValueError,match="object_policy_required"):
            policy.create_ink_authenticator(object(),authorize_object=None)
        factory,board,actor,conn,row,locked_role,events=setup_policy(monkeypatch,object_error=True)
        identity=await factory(board,"token")
        with pytest.raises(PermissionError,match="object_denied"):
            await identity.write(conn,board,actor,"op",None,True)
        assert events[-1]==("object","op",None,True)
    asyncio.run(run())


@pytest.mark.parametrize("role,participant,allowed",[
    ("editor",None,True),("owner",None,True),("editor","student",True),
    ("editor","co_teacher",True),("editor","observer",False),
    ("editor","unexpected",False),("viewer",None,False),
    ("viewer","student",False)])
def test_legacy_participant_role_fallback(monkeypatch,role,participant,allowed):
    from ink_test_role_policy import allow_unlocked_test_ink
    async def run():
        observed=[]
        async def object_policy(c,target,identity,op,current,duplicate):
            await allow_unlocked_test_ink(c,target,identity,op,current,duplicate)
            observed.append((identity["participant_role"],duplicate))
        factory,board,actor,conn,row,locked_role,events=setup_policy(monkeypatch,object_callback=object_policy)
        row.update(role=role,participant_role=participant)
        locked_role[0]=role
        identity=await factory(board,"token")
        for duplicate in (False,True):
            if allowed:
                await identity.write(conn,board,actor,"op",None,duplicate)
            else:
                with pytest.raises(PermissionError,match="read_only"):
                    await identity.write(conn,board,actor,"op",None,duplicate)
        expected=participant if participant is not None else ("owner" if role=="owner" else "student")
        assert observed==([(expected,False),(expected,True)] if allowed else [])
        assert row["participant_role"]==participant
    asyncio.run(run())


def test_bound_socket_checks_fresh_seats_for_reads_and_writes(monkeypatch):
    from contextlib import ExitStack
    from uuid import uuid4
    from ink_participant_seats import InkParticipantSeats

    async def run():
        pool,conn=object(),object()
        board,owner,actor=uuid4(),uuid4(),uuid4()
        row={"id":actor,"owner_id":owner,"unlimited":True,"role":"editor","participant_role":"student"}
        calls=[]
        async def admission(p,b,token):
            assert (p,b,token)==(pool,board,"token")
            return dict(row)
        async def fresh(c,b,token):
            assert (c,b,token)==(conn,board,"token")
            calls.append("fresh")
            return dict(row)
        async def lock(c,b,uid,*,lock):
            assert (c,b,uid,lock)==(conn,board,actor,True)
            return {}, "editor"
        async def object_policy(*args):
            calls.append("object")
        monkeypatch.setattr(policy,"lookup_board_session",admission)
        monkeypatch.setattr(policy,"lookup_board_session_on_connection",fresh)
        monkeypatch.setattr(policy,"board_access",lock)
        identity=await policy.create_ink_authenticator(pool,authorize_object=object_policy)(board,"token")
        seats=InkParticipantSeats()
        with ExitStack() as stack:
            for _ in range(5):
                stack.enter_context(seats.lease(board,uuid4(),owner,False))
            async with identity.seat_lease(conn,seats):
                assert calls==["fresh"]
                await identity.read(conn,board,actor)
                await identity.write(conn,board,actor,"op",None,False)
                assert calls==["fresh","fresh","fresh","object"]
                row["unlimited"]=False
                with pytest.raises(PermissionError,match="participant_seat_limit"):
                    await identity.read(conn,board,actor)
                for duplicate in (False,True):
                    with pytest.raises(PermissionError,match="participant_seat_limit"):
                        await identity.write(conn,board,actor,"op",None,duplicate)
                assert calls==["fresh","fresh","fresh","object","fresh","fresh","fresh"]
            assert actor not in seats._boards[board]
            with pytest.raises(PermissionError,match="participant_seat_limit"):
                async with identity.seat_lease(conn,seats):
                    pytest.fail("over-limit socket admitted")
        assert seats._boards=={}
        async with identity.seat_lease(conn,seats):
            await identity.read(conn,board,actor)
        assert seats._boards=={}
    asyncio.run(run())


@pytest.mark.parametrize("role,participant,expected",[
    ("owner",None,("owner",True,False)),
    ("editor",None,("student",True,False)),
    ("viewer",None,("observer",False,True)),
    ("editor","student",("student",True,False)),
    ("editor","co_teacher",("co_teacher",True,False)),
    ("editor","observer",("observer",False,True)),
    ("viewer","observer",("observer",False,True)),
    ("viewer","student",("student",False,False)),
    ("owner","observer",("observer",False,False)),
    ("editor","unknown",("unknown",False,False)),
    ("unknown",None,(None,False,False)),
])
def test_shared_participant_capabilities(role,participant,expected):
    from ink_role_policy import ink_participant_capabilities
    assert ink_participant_capabilities(role,participant)==expected


@pytest.mark.parametrize("participant",["observer","unexpected"])
def test_adapter_denies_nonwriters_before_even_permissive_object_policy(monkeypatch,participant):
    async def run():
        called=[]
        async def allow(*args):
            called.append(args)
        factory,board,actor,conn,row,locked_role,events=setup_policy(monkeypatch,object_callback=allow)
        identity=await factory(board,"token")
        row["participant_role"]=participant
        await identity.read(conn,board,actor)
        for duplicate in (False,True):
            with pytest.raises(PermissionError,match="read_only"):
                await identity.write(conn,board,actor,"op",None,duplicate)
        assert called==[]
    asyncio.run(run())


@pytest.mark.parametrize("before,after",[
    (("editor","student"),("viewer","observer")),
    (("viewer","observer"),("editor","student")),
    (("editor","co_teacher"),("editor","observer")),
])
def test_application_socket_capability_change_requires_new_admission(monkeypatch,before,after):
    async def run():
        called=[]
        async def allow(*args):
            called.append(args)
        _,board,actor,conn,row,locked_role,events=setup_policy(monkeypatch,object_callback=allow)
        factory=policy.create_ink_authenticator(None,authorize_object=allow,require_eligible_read=True)
        # Reuse the fixture's actual pool identity, not a second fake pool.
        # The admission stub checks that identity. Substitute just its lookup.
        async def admission(pool,target,token):
            assert target==board and token=="token"
            return dict(row)
        monkeypatch.setattr(policy,"lookup_board_session",admission)
        row.update(role=before[0],participant_role=before[1])
        locked_role[0]=before[0]
        identity=await factory(board,"token")
        await identity.read(conn,board,actor)
        row.update(role=after[0],participant_role=after[1])
        locked_role[0]=after[0]
        with pytest.raises(PermissionError,match="ink_participant_capability_changed"):
            await identity.read(conn,board,actor)
        for duplicate in (False,True):
            with pytest.raises(PermissionError,match="ink_participant_capability_changed"):
                await identity.write(conn,board,actor,"op",None,duplicate)
        assert not called
        new_identity=await factory(board,"token")
        await new_identity.read(conn,board,actor)
        if after[1]=="student":
            await new_identity.write(conn,board,actor,"op",None,False)
            assert len(called)==1
        else:
            with pytest.raises(PermissionError,match="read_only"):
                await new_identity.write(conn,board,actor,"op",None,False)
    asyncio.run(run())
