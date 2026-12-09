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
