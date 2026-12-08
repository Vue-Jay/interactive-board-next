"""Test-only loopback TCP delay relay; not a packet-loss emulator."""
import argparse
import asyncio
from contextlib import asynccontextmanager, suppress
from pathlib import Path
import sys


async def _pump(reader, writer, one_way_ms, jitter_ms):
    # Queue deadlines at ingress, not after each preceding write. Preserve
    # byte order and bound buffered data without imposing delay per chunk.
    queue = asyncio.Queue(maxsize=32)
    loop = asyncio.get_running_loop()

    async def receive():
        index = 0
        while data := await reader.read(65536):
            offset = (-jitter_ms, 0, jitter_ms)[index % 3]
            index += 1
            await queue.put((loop.time() + (one_way_ms + offset) / 1000, data))
        await queue.put(None)

    async def deliver():
        while (item := await queue.get()) is not None:
            deadline, data = item
            await asyncio.sleep(max(0, deadline - loop.time()))
            writer.write(data)
            await writer.drain()
        if writer.can_write_eof():
            writer.write_eof()
            await writer.drain()

    async with asyncio.TaskGroup() as group:
        group.create_task(receive())
        group.create_task(deliver())


async def _serve(target_port, rtt_ms, jitter_ms):
    async def relay(reader, writer):
        upstream = None
        try:
            upstream_reader, upstream = await asyncio.open_connection("127.0.0.1", target_port)
            async with asyncio.TaskGroup() as group:
                group.create_task(_pump(reader, upstream, rtt_ms / 2, jitter_ms))
                group.create_task(_pump(upstream_reader, writer, rtt_ms / 2, jitter_ms))
        except* (ConnectionError, OSError):
            # Socket reset/disconnect is normal in reconnect acceptance.
            pass
        finally:
            for stream in (writer, upstream):
                if stream is not None:
                    stream.close()
                    with suppress(ConnectionError, OSError):
                        await stream.wait_closed()

    server = await asyncio.start_server(relay, "127.0.0.1", 0)
    async with server:
        print(server.sockets[0].getsockname()[1], flush=True)
        await server.serve_forever()


@asynccontextmanager
async def delayed_port(target_port, rtt_ms, jitter_ms):
    if rtt_ms == 0 and jitter_ms == 0:
        yield target_port
        return
    if rtt_ms <= 0 or not 0 <= jitter_ms < rtt_ms / 2:
        raise ValueError("invalid delay profile")
    # A separate process prevents observer serialization on the ASGI loop
    # from directly blocking the delay scheduler. No privileges or tc needed.
    process = await asyncio.create_subprocess_exec(
        sys.executable, str(Path(__file__).resolve()), str(target_port),
        str(rtt_ms), str(jitter_ms), stdout=asyncio.subprocess.PIPE)
    try:
        port = int(await asyncio.wait_for(process.stdout.readline(), 10))
        yield port
        if process.returncode is not None:
            raise RuntimeError(f"delay relay exited: {process.returncode}")
    finally:
        if process.returncode is None:
            with suppress(ProcessLookupError):
                process.terminate()
            try:
                await asyncio.wait_for(process.wait(), 5)
            except TimeoutError:
                process.kill()
                await process.wait()


async def calibrate(rtt_ms, jitter_ms):
    """Measure application echo RTT and verify ordered bytes on two connections."""
    async def echo(reader, writer):
        try:
            while data := await reader.read(65536):
                writer.write(data)
                await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    server = await asyncio.start_server(echo, "127.0.0.1", 0)
    async with server, delayed_port(server.sockets[0].getsockname()[1], rtt_ms, jitter_ms) as port:
        async def sample():
            reader, writer = await asyncio.open_connection("127.0.0.1", port)
            samples = []
            try:
                loop = asyncio.get_running_loop()
                for index in range(6):
                    data = bytes([index]) * 4096
                    start = loop.time()
                    writer.write(data)
                    await writer.drain()
                    assert await asyncio.wait_for(reader.readexactly(len(data)), 5) == data
                    samples.append(round((loop.time() - start) * 1000, 2))
                # Multiple chunks queued at once must retain every byte.
                data = bytes(range(256)) * 1024
                writer.write(data)
                await writer.drain()
                assert await asyncio.wait_for(reader.readexactly(len(data)), 5) == data
                writer.write_eof()
                assert await asyncio.wait_for(reader.read(), 5) == b""
            finally:
                writer.close()
                await writer.wait_closed()
            return samples

        samples = await asyncio.gather(sample(), sample())
        # Only a lower bound is deterministic on a shared CI runner. Upper
        # scheduling delays are reported, not disguised as network RTT.
        assert min(map(min, samples)) >= rtt_ms - 2 * jitter_ms - 5
        return samples


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target_port", type=int)
    parser.add_argument("rtt_ms", type=float)
    parser.add_argument("jitter_ms", type=float)
    args = parser.parse_args()
    asyncio.run(_serve(args.target_port, args.rtt_ms, args.jitter_ms))
