"""Wait for full gateway lease and handshake settlement in acceptance tests."""
import asyncio


async def wait_connections(gateway, count, timeout=15):
    async def poll():
        while True:
            stats = gateway.stats()
            if stats["connections"] == count and stats["socket_tasks"] == count and stats["handshakes"] == 0:
                return
            await asyncio.sleep(.05)
    try:
        await asyncio.wait_for(poll(), timeout)
    except TimeoutError as exc:
        raise AssertionError(f"gateway did not settle to {count} connections: {gateway.stats()}") from exc
