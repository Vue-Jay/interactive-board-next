import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest

from ink_object_guards import affected_ink_ids, require_unprotected


@pytest.mark.parametrize("children,fragments,descendants,expected",[
    ((),(),(),["source"]),
    (("left","right"),(),(),["source","left","right"]),
    ((),(("left",0,2),("right",3,5)),(),["source","left","right"]),
    ((),(),("branch","source"),["source","branch"]),
])
def test_affected_ids_include_all_explicit_targets(children,fragments,descendants,expected):
    op=SimpleNamespace(stroke_id="source",child_ids=children,fragments=fragments,descendants=descendants)
    assert affected_ink_ids(op)==expected


@pytest.mark.parametrize("protected",[False,True])
def test_guard_query_fails_closed(protected):
    board=uuid4()
    ids=["source","child"]
    class Connection:
        async def fetchval(self,sql,*args):
            assert "ink_vnext_object_guards" in sql and "ANY($2::text[])" in sql
            assert args==(board,ids)
            return protected
    if protected:
        with pytest.raises(PermissionError,match="protected_object"):
            asyncio.run(require_unprotected(Connection(),board,ids))
    else:
        asyncio.run(require_unprotected(Connection(),board,ids))


def test_guard_query_error_is_not_treated_as_permission():
    class Connection:
        async def fetchval(self,*args):
            raise RuntimeError("database unavailable")
    with pytest.raises(RuntimeError,match="database unavailable"):
        asyncio.run(require_unprotected(Connection(),uuid4(),["source"]))


@pytest.mark.parametrize("role,participant,allowed",[
    ("owner","owner",True),("editor","co_teacher",True),
    ("editor","student",False),("editor",None,False),
    ("viewer","observer",False),("viewer","owner",False)])
def test_guard_manager_requires_current_teacher_role(monkeypatch,role,participant,allowed):
    import sys
    from contextlib import asynccontextmanager
    from ink_object_guards import set_object_guard

    board,actor=uuid4(),uuid4()
    class Database:
        count=0
        guards={}
        locked=False
        calls=[]
        @asynccontextmanager
        async def acquire(self):
            yield self
        @asynccontextmanager
        async def transaction(self):
            try:
                yield
            finally:
                self.locked=False
        async def fetchval(self,sql,*args):
            assert self.locked
            return self.guards.get(args[1])
        async def fetchrow(self,sql,*args):
            if "FOR UPDATE" in sql:
                assert args==(board,)
                assert "requires_pilot_epoch" in sql
                self.locked=True
                self.calls.append("stream")
                return {"guard_count":self.count,"requires_pilot_epoch":False}
            assert self.locked and args==(board,"ink")
            return {"erased":False}
        async def execute(self,sql,*args):
            assert self.locked
            if sql.startswith("INSERT"):
                self.guards[args[1]]=args[2]
            elif sql.startswith("DELETE"):
                del self.guards[args[1]]
            else:
                assert "guard_count=guard_count+$2" in sql
                self.count+=args[1]

    db=Database()
    async def lookup(conn,b,token):
        assert conn is db and b==board and token=="token" and db.locked
        db.calls.append("fresh")
        return {"id":actor,"role":role,"participant_role":participant}
    async def access(conn,b,uid,*,lock):
        assert conn is db and (b,uid,lock)==(board,actor,True) and db.locked
        db.calls.append("board")
        return {},role
    monkeypatch.setitem(sys.modules,"app",SimpleNamespace(
        board_access=access,lookup_board_session_on_connection=lookup))

    async def run():
        if allowed:
            assert await set_object_guard(db,board,"token","ink","lock_ink")
            assert db.count==1 and db.guards=={"ink":"locked_ink"}
            assert not await set_object_guard(db,board,"token","ink","lock_ink")
            assert db.count==1
            assert await set_object_guard(db,board,"token","ink","unlock_ink")
            assert not await set_object_guard(db,board,"token","ink","unlock_ink")
        else:
            with pytest.raises(PermissionError,match="teacher_guard_required"):
                await set_object_guard(db,board,"token","ink","lock_ink")
        assert db.count==0 and db.guards=={}
        assert db.calls[:4]==["stream","fresh","board","fresh"]
    asyncio.run(run())
