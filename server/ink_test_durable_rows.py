"""Wait for completed asynchronous IDB reads in the browser test harness."""
import asyncio


async def wait_for_durable_rows(read, expected=1, *, timeout=15, interval=.1):
    if type(expected) is not int or expected < 1 or timeout <= 0 or interval <= 0:
        raise ValueError("invalid_durable_wait")
    observed = 0

    async def poll():
        nonlocal observed
        while True:
            # Await the actual read transaction, rather than passing a Promise
            # to a synchronous browser wait predicate. Return that same sample.
            rows = await read()
            if not isinstance(rows, list):
                raise AssertionError("durable read did not return rows")
            observed = len(rows)
            if observed == expected:
                return rows
            if observed > expected:
                raise AssertionError(f"unexpected durable row count: {observed}, expected {expected}")
            await asyncio.sleep(interval)

    try:
        return await asyncio.wait_for(poll(), timeout)
    except TimeoutError as exc:
        raise AssertionError(f"durable rows not ready: observed {observed}, expected {expected}") from exc
