import asyncio
import json
from threading import get_ident

import pytest

import ink_write_diagnostics as timing
from ink_write_diagnostics import InkWriteDiagnostics,write_context,write_phase
from ink_cut_compute import compute_cut,INLINE_CUT_POINTS


@pytest.mark.asyncio
async def test_context_isolated_and_transaction_exit_preserved(monkeypatch):
    stamp=[10.0]
    monkeypatch.setattr(timing,"perf_counter",lambda:stamp[0])
    trace=InkWriteDiagnostics()
    entered=asyncio.Event()
    release=asyncio.Event()
    class Context:
        async def __aenter__(self):
            stamp[0]+=.01
            return "connection"
        async def __aexit__(self,*exc):
            stamp[0]+=.02
            assert exc[0] is ValueError
            return False
    async def first():
        with pytest.raises(ValueError):
            with trace.batch([{"type":"cut_sweep","stroke_id":"private-stroke"}]):
                async with write_context(Context(),"pool_acquire","pool_release") as value:
                    assert value=="connection"
                    entered.set()
                    await release.wait()
                    with write_phase("cut_compute"):
                        stamp[0]+=.3
                    raise ValueError("private-error")
    async def second():
        await entered.wait()
        with trace.batch([{"type":"append","op_id":"private-operation"}]):
            with write_phase("room_lock_wait"):
                stamp[0]+=.2
        release.set()
    await asyncio.gather(first(),second())
    evidence=trace.metrics()
    assert evidence["count"]==2 and evidence["slow_count"]==2
    append,cut=evidence["slow"]
    assert append["counts"]=={"append":1} and set(append["phases"])=={"room_lock_wait"}
    assert not append["failed"] and cut["failed"]
    assert cut["counts"]=={"cut_sweep":1}
    assert set(cut["phases"])=={"pool_acquire","pool_release","cut_compute"}
    assert cut["phases"]["cut_compute"]["total_ms"]==pytest.approx(300)
    assert cut["phases"]["pool_release"]["total_ms"]==pytest.approx(20)
    assert "private" not in json.dumps(evidence)
    assert timing._active.get() is None


def test_slow_evidence_is_bounded_and_no_unknown_labels(monkeypatch):
    stamp=[0.0]
    monkeypatch.setattr(timing,"perf_counter",lambda:stamp[0])
    trace=InkWriteDiagnostics()
    for _ in range(40):
        with trace.batch([{"type":"private-unknown"},{"type":[]}],kind="ack"):
            with write_phase("ack_send"):
                stamp[0]+=.2
    result=trace.metrics()
    assert result["count"]==40 and result["slow_count"]==40 and len(result["slow"])==32
    assert result["slow"][-1]["counts"]=={"other":2}
    assert "private" not in json.dumps(result)
    result["slow"][-1]["phases"]["ack_send"]["count"]=99
    assert trace.metrics()["slow"][-1]["phases"]["ack_send"]["count"]==1


@pytest.mark.asyncio
async def test_small_cut_does_not_wait_for_executor_and_large_cut_does(monkeypatch):
    owner=get_ident()
    calls=[]
    real=asyncio.to_thread
    async def threaded(fn,*args):
        calls.append(len(args[0]))
        return await real(fn,*args)
    monkeypatch.setattr(asyncio,"to_thread",threaded)
    def calculate(raw,delta):
        return get_ident(),[(x+delta,y) for x,y in raw]
    small=[(i,i) for i in range(INLINE_CUT_POINTS)]
    large=small+[(0,1)]
    tid,result=await compute_cut(small,calculate,2)
    assert tid==owner and result==calculate(small,2)[1] and not calls
    tid,result=await compute_cut(large,calculate,2)
    assert tid!=owner and result==calculate(large,2)[1] and calls==[len(large)]
    def invalid(*args):
        raise ValueError("cut")
    for raw in (small,large):
        with pytest.raises(ValueError,match="cut"):
            await compute_cut(raw,invalid)


@pytest.mark.asyncio
async def test_cancelled_context_releases_lock_and_resets_trace():
    trace=InkWriteDiagnostics()
    lock=asyncio.Lock()
    ready=asyncio.Event()
    async def work():
        with trace.batch([{"type":"append"}]):
            async with write_context(lock,"room_lock_wait","room_lock_release"):
                ready.set()
                await asyncio.Future()
    task=asyncio.create_task(work())
    await ready.wait()
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert not lock.locked()
    assert trace.metrics()["slow"][0]["failed"]
    assert "room_lock_release" in trace.metrics()["slow"][0]["phases"]
    assert timing._active.get() is None


def test_small_cut_finishes_while_default_executor_is_occupied():
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    async def scenario():
        loop=asyncio.get_running_loop()
        loop.set_default_executor(ThreadPoolExecutor(max_workers=1))
        started,release=Event(),Event()
        def occupy():
            started.set()
            assert release.wait(5)
        blocker=loop.run_in_executor(None,occupy)
        pending=None
        try:
            for _ in range(1000):
                if started.is_set():
                    break
                await asyncio.sleep(.001)
            assert started.is_set()
            small=[(0,0)]*INLINE_CUT_POINTS
            large=small+[(1,0)]
            pending=asyncio.create_task(compute_cut(large,len))
            await asyncio.sleep(0)
            assert not pending.done()
            assert await asyncio.wait_for(compute_cut(small,len),timeout=.5)==len(small)
            assert not pending.done()
        finally:
            release.set()
            await blocker
            if pending is not None:
                assert await pending==len(large)
    asyncio.run(scenario())
