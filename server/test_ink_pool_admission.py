import asyncio
from types import SimpleNamespace

import pytest
from ink_pool_admission import InkPoolAdmission


@pytest.mark.parametrize('size,reads,delivery', [(1, 1, 1), (2, 1, 1), (3, 1, 2), (5, 3, 4), (20, 18, 19)])
def test_pool_limits(size, reads, delivery):
    budget = InkPoolAdmission(SimpleNamespace(get_max_size=lambda: size))
    assert (budget.read_limit, budget.delivery_limit) == (reads, delivery)


def test_read_flood_leaves_send_capacity_and_cancellation_releases_slots():
    async def run():
        budget = InkPoolAdmission(SimpleNamespace(get_max_size=lambda: 5))
        release = asyncio.Event()
        three = asyncio.Event()
        active = 0
        peak = 0

        async def read(kind):
            nonlocal active, peak
            async with budget.slot(kind):
                active += 1
                peak = max(peak, active)
                if active == 3:
                    three.set()
                try:
                    await release.wait()
                finally:
                    active -= 1

        tasks = [asyncio.create_task(read('payload' if i % 2 else 'read')) for i in range(30)]
        try:
            await asyncio.wait_for(three.wait(), 1)
            assert active == 3
            # Send can enter even while 27 other reads are queued.
            async with asyncio.timeout(1):
                async with budget.slot('send'):
                    assert active == 3
                    # Combined capacity exhausted; cancellation must not leak.
                    with pytest.raises(TimeoutError):
                        async with asyncio.timeout(.01):
                            async with budget.slot('send'):
                                pytest.fail('over capacity')
            for task in tasks[3:15]:
                task.cancel()
            await asyncio.gather(*tasks[3:15], return_exceptions=True)
            tasks[0].cancel()
            await asyncio.gather(tasks[0], return_exceptions=True)
            release.set()
            await asyncio.wait_for(asyncio.gather(*tasks, return_exceptions=True), 1)
            assert peak == 3 and active == 0
            # Both levels reusable after cancellation in wait and body.
            async with asyncio.timeout(1):
                async with budget.slot('read'), budget.slot('payload'), budget.slot('read'), budget.slot('send'):
                    pass
        finally:
            release.set()
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    asyncio.run(run())


def test_small_and_unknown_pools_and_failed_body():
    async def run():
        for pool in (None, SimpleNamespace(get_max_size=lambda: 1)):
            budget = InkPoolAdmission(pool)
            with pytest.raises(PermissionError):
                async with budget.slot('read'):
                    raise PermissionError('revoked')
            async with asyncio.timeout(1):
                async with budget.slot('send'):
                    pass
            with pytest.raises(ValueError):
                async with budget.slot('invalid'):
                    pass
    asyncio.run(run())


def test_payload_bypasses_read_convoy_without_starving_ordinary_reads():
    async def run():
        budget = InkPoolAdmission(SimpleNamespace(get_max_size=lambda: 3))
        order = []
        tasks = []
        async def take(kind, label):
            async with budget.slot(kind):
                order.append(label)
        async with budget.slot('read'):
            for kind, label in [('read','r1'),('read','r2'),('read','r3'),
                                ('payload','p1'),('payload','p2'),('payload','p3')]:
                tasks.append(asyncio.create_task(take(kind,label)))
                await asyncio.sleep(0)
            assert order == []
        await asyncio.wait_for(asyncio.gather(*tasks), 1)
        assert order == ['p1','r1','p2','r2','p3','r3']
    asyncio.run(run())


def test_read_slot_cancel_after_grant_before_resume_does_not_leak():
    async def run():
        budget = InkPoolAdmission(SimpleNamespace(get_max_size=lambda: 3))
        entered = []
        async def take(kind):
            async with budget.slot(kind):
                entered.append(kind)
        async with budget.slot('read'):
            ordinary = asyncio.create_task(take('read'))
            payload = asyncio.create_task(take('payload'))
            await asyncio.sleep(0)
        # No await since release: payload's future is granted, its body has
        # not resumed. Cancel it and ensure the ordinary waiter takes over.
        payload.cancel()
        results = await asyncio.wait_for(asyncio.gather(payload,ordinary,return_exceptions=True),1)
        assert isinstance(results[0],asyncio.CancelledError)
        assert entered == ['read']
        async with asyncio.timeout(1):
            async with budget.slot('payload'), budget.slot('send'):
                pass
    asyncio.run(run())


def test_cancel_payload_while_queued_preserves_fifo_and_capacity():
    async def run():
        budget = InkPoolAdmission(SimpleNamespace(get_max_size=lambda: 3))
        order = []
        async def take(kind, label):
            async with budget.slot(kind):
                order.append(label)
        async with budget.slot('read'):
            tasks = [asyncio.create_task(take(kind,label))
                     for kind,label in [('read','r1'),('payload','p1'),
                                        ('payload','p2'),('read','r2')]]
            await asyncio.sleep(0)
            tasks[1].cancel()
            await asyncio.gather(tasks[1],return_exceptions=True)
        await asyncio.wait_for(asyncio.gather(tasks[0],tasks[2],tasks[3]),1)
        assert order == ['p2','r1','r2']
    asyncio.run(run())
