import asyncio
import pytest
from ink_test_durable_rows import wait_for_durable_rows


def test_wait_returns_exact_completed_sample_without_second_read():
    sample = [{"key": 1, "wire": "immutable"}]
    values = iter([[], [], sample])
    calls = []

    async def read():
        calls.append(True)
        await asyncio.sleep(0)
        return next(values)

    assert asyncio.run(wait_for_durable_rows(read, interval=.001)) is sample
    assert len(calls) == 3


def test_wait_never_accepts_surplus_rows():
    async def read():
        return [{"key": 1}, {"key": 2}]
    with pytest.raises(AssertionError, match="unexpected durable row count: 2, expected 1"):
        asyncio.run(wait_for_durable_rows(read))


@pytest.mark.parametrize("stalled", [False, True])
def test_wait_has_deadline_for_empty_and_stalled_reads(stalled):
    async def read():
        if stalled:
            await asyncio.Event().wait()
        return []
    with pytest.raises(AssertionError, match="observed 0, expected 1"):
        asyncio.run(wait_for_durable_rows(read, timeout=.03, interval=.001))


def test_wait_propagates_read_failure():
    async def read():
        raise RuntimeError("IDB transaction failed")
    with pytest.raises(RuntimeError, match="IDB transaction failed"):
        asyncio.run(wait_for_durable_rows(read))


def test_wait_rejects_non_rows():
    async def read():
        return False
    with pytest.raises(AssertionError, match="did not return rows"):
        asyncio.run(wait_for_durable_rows(read))
