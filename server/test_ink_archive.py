"""Lossless archive ownership, retries and denial on disposable PostgreSQL."""
import json
import pytest
import ink_archive
from app import app
from ink_journal import append_batch, compact, audit_index, recover
from ink_operations import InvalidInkOperation, parse_ink_operation, InkReplay
from test_api import client, TEACHER, STUDENT
from test_ink_journal import fixture, authorize
from test_ink_operations import begin, finish, erase, cut_sweep


@pytest.mark.asyncio
async def test_shared_archive_discard_restore_and_collision(client,monkeypatch):
    board=await fixture(client)
    pool=app.state.pool
    async def write(who,*frames):
        return await append_batch(pool,board,who,list(frames),authorize=authorize)
    async def check(count):
        assert await pool.fetchval("SELECT archived_points FROM ink_vnext_streams WHERE board_id=$1",board)==count
        assert await pool.fetchval("""SELECT coalesce(sum(jsonb_array_length(points)),0)
            FROM ink_vnext_chunks JOIN ink_vnext_geometry USING(board_id,stroke_id)
            WHERE board_id=$1 AND erased_by IS NOT NULL""",board)==count
        await audit_index(pool,board)
    for i,k in enumerate("abcd"):
        await write(TEACHER,begin(k,k+"-b",[[0,0],[10,10] if i<3 else [10,11]]),finish(k,k+"-f"))
    await write(TEACHER,erase("a","ea"))
    await write(STUDENT,erase("b","eb"),erase("c","ec"))
    await check(2)
    assert await compact(pool,board)
    await check(2)
    archive=await pool.fetchval("SELECT checkpoint->'archive' FROM ink_vnext_streams WHERE board_id=$1",board)
    assert sum("pointSource" in item["stroke"] for item in json.loads(archive).values())==2
    discard=dict(type="discard_undo",op_id="drop",stroke_id="a",generation=1)
    with pytest.raises(InvalidInkOperation,match="discard_not_allowed"):
        await write(STUDENT,discard)
    await check(2)
    await write(TEACHER,discard)
    assert (await write(TEACHER,discard))[0].duplicate
    await check(2)
    owner=await pool.fetchval("""SELECT stroke_id FROM ink_vnext_geometry
        WHERE board_id=$1 AND style ? 'archiveHash'""",board)
    alias="b" if owner=="c" else "c"
    def restore(k):
        return dict(type="restore",stroke_id=k,generation=2,erased_generation=1,op_id="restore-"+k)
    with pytest.raises(InvalidInkOperation,match="restore_not_allowed"):
        await write(TEACHER,restore(alias))
    await write(STUDENT,restore(alias))
    await check(2)
    await write(STUDENT,restore(owner))
    await check(0)
    await write(TEACHER,erase("b","again")|{"generation":2})
    # Deterministic collision injection verifies that equality is checked.
    address=await pool.fetchval("SELECT style->>'archiveHash' FROM ink_vnext_geometry WHERE board_id=$1 AND stroke_id='b'",board)
    with monkeypatch.context() as m:
        m.setattr(ink_archive,"fingerprint",lambda _:address)
        with pytest.raises(ink_archive.InkGeometryError,match="archive_geometry_mismatch"):
            await write(STUDENT,erase("d","ed"))
    await check(2)
    await write(STUDENT,erase("d","ed"))
    await check(4)
    state=await recover(pool,board)
    assert state._tombstones["a"]==1 and "a" not in state._archive


def test_exact_path_keeps_vertices_and_checks_each_hit():
    def stroke():
        live=InkReplay()
        live.apply_confirmed(1,"a",parse_ink_operation({**begin(points=[[0,0],[100,0]]),"weight":48}))
        live.apply_confirmed(2,"a",parse_ink_operation(finish()))
        return live
    a,b=stroke(),stroke()
    pts=[[i,i%2+17] for i in range(17)]
    def cut(source,child,start,end):
        return {**cut_sweep(source,child+"-op",offset=2,x=start[0],y=start[1],
            end_x=end[0],end_y=end[1],radius=11,children=[child]),"area":True}
    op={**cut("a","group",pts[0],pts[-1]),"via":pts[1:-1]}
    a.apply_confirmed(3,"a",parse_ink_operation(op))
    key="a"
    for i,(start,end) in enumerate(zip(pts,pts[1:])):
        child=f"s{i}"
        b.apply_confirmed(3+i,"a",parse_ink_operation(cut(key,child,start,end)))
        key=child
    assert a.get("group").style==b.get(key).style
    assert a.archived_points==b.archived_points==2
    for via in ([[10,110],[20,110]],pts):
        with pytest.raises(InvalidInkOperation):
            stroke().apply_confirmed(3,"a",parse_ink_operation({**op,"via":via}))


def test_packed_checkpoint_paths_keep_the_old_disjoint_budget():
    from ink_operations import InkStyle, stored_style, unpack_style, style_payload
    rows=[(i, i%2, i+1, 1-i%2, 4) for i in range(608)]
    style=InkStyle("marker","#123456",48,rows)
    packed=stored_style(style)
    assert len(packed["maskPaths"])==38
    assert unpack_style(json.loads(json.dumps(packed)))==style_payload(style)
    with pytest.raises(InvalidInkOperation,match="ink_mask_capacity"):
        InkStyle("marker","#123456",48,rows[::2])


@pytest.mark.asyncio
async def test_order_capacity_fails_before_unsafe_commit(monkeypatch):
    import ink_order_slots
    class Full:
        async def fetchrow(self,*args):
            return dict(revision=1,ink_head=1,membership_head=1,legacy_version=1,
                        object_order=["p"],order_slots=[["p",True]])
    monkeypatch.setattr(ink_order_slots,"MAX_SLOTS",1)
    with pytest.raises(InvalidInkOperation,match="mixed_slots_capacity"):
        await ink_order_slots.advance_order(Full(),"board",old_head=1,old_membership=1,head=2,
                                            membership=2,changes=[("cut","p",["child"])])
