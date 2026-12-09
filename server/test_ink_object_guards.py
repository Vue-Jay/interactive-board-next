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
