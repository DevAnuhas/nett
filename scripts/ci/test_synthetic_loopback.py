"""The CI loopback relay closes a connection only once it has been idle, never one that is in use.

Run: python3 scripts/ci/test_synthetic_loopback.py (the synthetic-journeys job runs it first).
"""

import asyncio
import importlib.util
import pathlib
import unittest

_SPEC = importlib.util.spec_from_file_location(
    "synthetic_loopback", pathlib.Path(__file__).with_name("synthetic-loopback.py")
)
loopback = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(loopback)

# The idle limit these tests give the relay, and how long each one runs: several limits.
IDLE = 0.5
SPAN = 1.6
TICK = 0.1


async def echo(reader, writer):
    """An upstream that sends back whatever it is sent."""
    while data := await reader.read(65536):
        writer.write(data)
        await writer.drain()
    writer.close()


async def ticker(reader, writer):
    """An upstream that sends a byte every tick and reads nothing: traffic in one direction only."""
    try:
        while True:
            writer.write(b".")
            await writer.drain()
            await asyncio.sleep(TICK)
    except ConnectionError:
        pass
    finally:
        writer.close()


class Relay:
    """An upstream server, and the relay in front of it with a short idle limit."""

    def __init__(self, upstream):
        self.upstream = upstream

    async def __aenter__(self):
        self.upstream_server = await asyncio.start_server(self.upstream, "127.0.0.1", 0)
        port = self.upstream_server.sockets[0].getsockname()[1]
        capacity = asyncio.Semaphore(4)

        async def handler(reader, writer):
            await loopback.relay(reader, writer, "127.0.0.1", port, capacity, idle=IDLE)

        self.relay_server = await asyncio.start_server(handler, "127.0.0.1", 0)
        self.port = self.relay_server.sockets[0].getsockname()[1]
        return self

    async def __aexit__(self, *_):
        for server in (self.relay_server, self.upstream_server):
            server.close()


class IdleLimitTest(unittest.IsolatedAsyncioTestCase):
    async def test_keeps_a_connection_busy_both_ways_for_several_idle_limits(self):
        async with Relay(echo) as relay:
            reader, writer = await asyncio.open_connection("127.0.0.1", relay.port)
            sent = received = 0
            loop = asyncio.get_running_loop()
            end = loop.time() + SPAN
            while loop.time() < end:
                writer.write(b"x")
                await writer.drain()
                sent += 1
                received += len(await asyncio.wait_for(reader.read(1), timeout=IDLE))
                await asyncio.sleep(TICK)
            writer.close()
            self.assertEqual(received, sent)
            self.assertGreater(sent, SPAN / IDLE)

    async def test_keeps_a_connection_with_traffic_in_one_direction_only(self):
        async with Relay(ticker) as relay:
            reader, writer = await asyncio.open_connection("127.0.0.1", relay.port)
            loop = asyncio.get_running_loop()
            end = loop.time() + SPAN
            ticks = 0
            while loop.time() < end:
                ticks += len(await asyncio.wait_for(reader.read(1), timeout=IDLE))
            writer.close()
            self.assertGreater(ticks, SPAN / IDLE)

    async def test_closes_a_connection_once_it_has_been_idle_for_the_limit(self):
        async with Relay(echo) as relay:
            reader, writer = await asyncio.open_connection("127.0.0.1", relay.port)
            writer.write(b"x")
            await writer.drain()
            self.assertEqual(await asyncio.wait_for(reader.read(1), timeout=IDLE), b"x")
            # Nothing either way: the relay ends it once the limit passes (EOF to the client).
            self.assertEqual(await asyncio.wait_for(reader.read(1), timeout=IDLE * 4), b"")
            writer.close()


if __name__ == "__main__":
    unittest.main()
