import asyncio
from types import SimpleNamespace

import pytest
from ink_snapshot_cache import InkSnapshotCache, SnapshotBundle, finish_started, pack_snapshot


def test_thirty_waiters_share_build_but_not_authorization():
    async def run():
        cache = InkSnapshotCache()
        reads = []
        builds = []
        async def caller(actor):
            async def head():
                reads.append(actor)
                await asyncio.sleep(0)
                return 7
            async def build():
                builds.append(actor)
                await asyncio.sleep(.01)
                return SnapshotBundle(7, ("public",), None)
            return await cache.get(head, build)
        try:
            results = await asyncio.gather(*(caller(i) for i in range(30)))
            assert len(reads) == 30 and set(reads) == set(range(30))
            assert len(builds) == 1 and all(r is results[0] for r in results)
            async def denied():
                raise PermissionError("revoked")
            async def never():
                pytest.fail("must not build for revoked caller")
            with pytest.raises(PermissionError, match="revoked"):
                await cache.get(denied, never)
        finally:
            cache.close()
    asyncio.run(run())


def test_new_watermark_rebuilds_and_expiry_releases_entry():
    async def run():
        cache = InkSnapshotCache(ttl=.02)
        head = 1
        async def watermark():
            return head
        async def build():
            return SnapshotBundle(head, (str(head),), None)
        try:
            first = await cache.get(watermark, build)
            assert await cache.get(watermark, build) is first
            head = 2
            second = await cache.get(watermark, build)
            assert second.sequence == 2 and second is not first
            await asyncio.sleep(.05)
            assert cache._entry is None
            assert await cache.get(watermark, build) is not second
        finally:
            cache.close()
        assert cache._entry is None and cache._expiry is None
        with pytest.raises(RuntimeError, match="snapshot_cache_closed"):
            await cache.get(watermark, build)
    asyncio.run(run())


def test_failed_or_regressed_build_not_cached():
    async def run():
        cache = InkSnapshotCache()
        async def head():
            return 3
        async def fail():
            raise ValueError("corrupt")
        async def stale():
            return SnapshotBundle(2, (), None)
        async def fresh():
            return SnapshotBundle(4, ("new",), None)
        try:
            with pytest.raises(ValueError, match="corrupt"):
                await cache.get(head, fail)
            with pytest.raises(RuntimeError, match="regressed"):
                await cache.get(head, stale)
            assert cache._entry is None
            assert (await cache.get(head, fresh)).sequence == 4
        finally:
            cache.close()
    asyncio.run(run())


def test_bounded_utf8_frames_and_live_only_fallback():
    source = SimpleNamespace(sequence=5, _strokes={"s": object()}, _archive={"secret": object()})
    def packets(view):
        assert not hasattr(view, "_archive")
        yield "abc"
        yield "я"
    small = pack_snapshot(source, packets, max_bytes=5)
    assert small.frames == ("abc", "я") and small.view is None
    large = pack_snapshot(source, packets, max_bytes=4)
    assert large.frames is None and large.view.sequence == 5
    assert list(large.view._strokes) == ["s"] and not hasattr(large.view, "_archive")
    source._strokes.clear()
    assert list(large.view._strokes) == ["s"]
    with pytest.raises(TypeError):
        large.view._strokes["other"] = object()


def test_repeated_cancellation_drains_before_budget_release():
    async def run():
        slot = asyncio.Semaphore(1)
        entered, release = asyncio.Event(), asyncio.Event()
        async def work():
            entered.set()
            await release.wait()
            return 1
        async def build():
            async with slot:
                return await finish_started(work())
        task = asyncio.create_task(build())
        await entered.wait()
        task.cancel()
        await asyncio.sleep(0)
        task.cancel()
        await asyncio.sleep(0)
        assert slot.locked() and not task.done()
        release.set()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert not slot.locked()
    asyncio.run(run())


def test_pose_snapshot_preserves_bounded_public_frames_in_cached_and_streamed_paths():
    import json
    from ink_socket import snapshot_packets, MAX_SNAPSHOT_FRAME
    from ink_object_motion import seed_object_pose
    from dataclasses import replace
    poses={}
    for i in range(300):
        key="object-"+str(i)
        pose=seed_object_pose({"id":key,"kind":"text","x":10,"y":20,"width":100,"height":40,
                               "text":"private body","createdBy":"private author"})
        poses[key]=replace(pose,generation=2,x=i+0.125)
    state=SimpleNamespace(sequence=400,_strokes={},object_poses=poses,_archive={"private":1})
    with pytest.raises(ValueError,match="object_motion_delivery_not_enabled"):
        pack_snapshot(state,snapshot_packets)
    def packets(view):
        return snapshot_packets(view,object_motion=True)
    small=pack_snapshot(state,packets,include_object_poses=True)
    large=pack_snapshot(state,packets,include_object_poses=True,max_bytes=1)
    assert large.view is not None and not hasattr(large.view,"_archive")
    poses.clear()
    streamed=tuple(packets(large.view))
    assert small.frames==streamed
    assert all(len(p.encode("utf-8"))<=MAX_SNAPSHOT_FRAME for p in streamed)
    assert all("private" not in p for p in streamed)
    frames=[json.loads(p) for p in streamed]
    assert frames[0]=={"type":"snapshot_begin","sequence":400,"stroke_count":0,"object_count":300}
    assert frames[-1]=={"type":"snapshot_end","sequence":400}
    assert [len(f["records"]) for f in frames[1:-1]]==[128,128,44]
    assert all(f["type"]=="object_pose_part" and f["sequence"]==400 for f in frames[1:-1])
    rows=[p for f in frames[1:-1] for p in f["records"]]
    assert len({p["id"] for p in rows})==300
    assert rows[-1]=={"id":"object-299","generation":2,"x":299.125,"y":20}
    assert all(set(p)=={"id","generation","x","y"} for p in rows)


def test_typed_pose_snapshots_pack_utf8_without_exceeding_either_limit():
    import json
    from ink_socket import snapshot_packets, MAX_SNAPSHOT_FRAME
    from ink_native_objects import native_pose
    poses = {}
    for i in range(300):
        key = f"note-{i}"
        body = {"kind": "text", "text": "Я" * (3900 if i >= 250 else 5),
                "createdBy": "00000000-0000-0000-0000-000000000001",
                "width": 200, "height": 100, "color": "#112233"}
        poses[key] = native_pose(key, 10, 20, body, 1)
    room = SimpleNamespace(sequence=1, _strokes={}, object_poses=poses)
    packets = list(snapshot_packets(room, object_motion=True))
    assert all(len(packet.encode("utf-8")) <= MAX_SNAPSHOT_FRAME for packet in packets)
    parts = [json.loads(packet)["records"] for packet in packets[1:-1]]
    assert len(parts[0]) == 128 and len(parts) < 12
    assert all(1 <= len(part) <= 128 for part in parts)
    assert [(r["id"], r["body"]) for part in parts for r in part] == [
        (key, json.loads(pose.body)) for key, pose in poses.items()]
