import asyncio
from contextlib import asynccontextmanager
from uuid import uuid4

import pytest
from ink_object_guards import (GUARD_PAGE_SIZE, InvalidGuardCursor, read_locked_ink_page,
                               valid_guard_cursor)


@pytest.mark.parametrize("revision,after,valid", [
    (None,None,True),(0,None,True),(1,"key",True),
    (None,"key",False),(True,None,False),(-1,None,False),
    (2**53,None,False),(1,"",False),(1,"bad key",False),(1,3,False),
])
def test_guard_cursor(revision,after,valid):
    assert valid_guard_cursor(revision,after) is valid


def test_guard_pages_authorized_bounded_and_revision_consistent():
    board,actor=uuid4(),uuid4()
    class Connection:
        revision=7
        denied=False
        active=False
        reads=0
        auths=0
        ids=[f"ink-{i:04d}" for i in range(GUARD_PAGE_SIZE+1)]
        @asynccontextmanager
        async def transaction(self,*,isolation,readonly):
            assert isolation=="repeatable_read" and readonly and not self.active
            self.active=True
            try:
                yield
            finally:
                self.active=False
        async def fetchrow(self,sql,*args):
            assert self.active and args==(board,) and "guard_revision" in sql
            return {"head":31,"guard_revision":self.revision}
        async def fetch(self,sql,*args):
            assert self.active and "guard_type='locked_ink'" in sql
            assert args[0]==board and args[2]==GUARD_PAGE_SIZE+1
            self.reads+=1
            return [{"object_id":key} for key in self.ids if key>args[1]][:args[2]]
    conn=Connection()
    async def authorize(connection,target,who):
        assert connection is conn and conn.active and (target,who)==(board,actor)
        conn.auths+=1
        if conn.denied:
            raise PermissionError("revoked")
    async def read(revision=None,after=None):
        return await read_locked_ink_page(conn,board,actor,authorize=authorize,revision=revision,after=after)
    async def run():
        first=await read()
        assert first=={"revision":7,"head":31,"status":"page","locked_ids":conn.ids[:-1],"next_after":conn.ids[-2]}
        tail=await read(7,first["next_after"])
        assert tail["locked_ids"]==conn.ids[-1:] and tail["next_after"] is None
        assert (await read(7))["status"]=="unchanged" and conn.reads==2
        conn.revision=8
        conn.ids=conn.ids[1:]+["replacement"] # same count, different state
        assert (await read(7,first["next_after"]))=={"revision":8,"head":31,"status":"restart","locked_ids":[],"next_after":None}
        assert conn.reads==2
        assert (await read(7))["locked_ids"]==conn.ids[:-1]
        with pytest.raises(InvalidGuardCursor,match="future_guard_revision"):
            await read(9)
        conn.denied=True
        with pytest.raises(PermissionError,match="revoked"):
            await read(8)
        with pytest.raises(PermissionError,match="revoked"):
            await read(8,"ink-0001")
        assert conn.auths==8 and conn.reads==3 and not conn.active
    asyncio.run(run())
