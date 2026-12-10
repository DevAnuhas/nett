"""Expose two services from the CI runner's internal Linux bridge to its own loopback."""

import asyncio
import contextlib
import json
import signal
import subprocess
import sys

# A relayed connection closes after this long with no byte in either direction. It is an idle
# limit, not a lifetime: the web server's Postgres pool sets no max_lifetime (postgres.js retires a
# connection after 30 to 60 minutes, and only between queries), so it keeps a busy connection open
# for as long as it is used, and a long journey run must never have one cut from under a query
# (write CONNECTION_CLOSED). Every client here closes its own idle connections well before this
# (the pool after 20 s).
IDLE_SECONDS = 600


async def copy(source, destination, deadline, idle):
    """Copies one direction until EOF, moving the idle deadline on with every chunk."""
    loop = asyncio.get_running_loop()
    while data := await source.read(65536):
        deadline.reschedule(loop.time() + idle)
        destination.write(data)
        await destination.drain()
    destination.write_eof()


async def close(writer):
    writer.close()
    with contextlib.suppress(ConnectionError, TimeoutError):
        await asyncio.wait_for(writer.wait_closed(), timeout=2)


async def relay(client_reader, client_writer, address, port, capacity, idle=IDLE_SECONDS):
    upstream_writer = None
    tasks = ()
    try:
        if capacity.locked():
            return
        async with capacity, asyncio.timeout(idle) as deadline:
            upstream_reader, upstream_writer = await asyncio.open_connection(address, port)
            tasks = (
                asyncio.create_task(copy(client_reader, upstream_writer, deadline, idle)),
                asyncio.create_task(copy(upstream_reader, client_writer, deadline, idle)),
            )
            await asyncio.gather(*tasks)
    except (ConnectionError, OSError, TimeoutError):
        # The stack may accept TCP only after its container has started.
        pass
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if upstream_writer is not None:
            await close(upstream_writer)
        await close(client_writer)


def inspect(name):
    result = subprocess.run(
        ["docker", "container", "inspect", name], capture_output=True, check=False, timeout=5
    )
    if result.returncode == 0:
        return json.loads(result.stdout)[0]
    if b"No such" in result.stderr:
        return None
    raise RuntimeError(f"Docker inspection failed for {name}")


async def expose(project, service, local_port, remote_port, stop):
    name = f"supabase_{service}_{project}"
    while not stop.is_set():
        container = await asyncio.to_thread(inspect, name)
        if container is not None and container["State"]["Running"]:
            networks = container["NetworkSettings"]["Networks"]
            if set(networks) != {project}:
                raise RuntimeError(f"{name} is not on the isolated network")
            address = networks[project]["IPAddress"]
            if not address:
                await asyncio.sleep(0.2)
                continue
            ports = container["NetworkSettings"]["Ports"] or {}
            publications = ports.get(f"{remote_port}/tcp") or []
            if publications:
                if any(p["HostIp"] != "127.0.0.1" or p["HostPort"] != str(local_port) for p in publications):
                    raise RuntimeError(f"{name} has an unexpected published address")
                print(f"Docker published {service} on 127.0.0.1:{local_port}", flush=True)
                return
            capacity = asyncio.Semaphore(32)
            connections = set()

            async def handler(reader, writer):
                task = asyncio.current_task()
                connections.add(task)
                try:
                    await relay(reader, writer, address, remote_port, capacity)
                finally:
                    connections.discard(task)

            server = await asyncio.start_server(handler, "127.0.0.1", local_port)
            try:
                print(f"Relaying {service} on 127.0.0.1:{local_port}", flush=True)
                await stop.wait()
            finally:
                server.close()
                active = list(connections)
                for task in active:
                    task.cancel()
                await asyncio.gather(*active, return_exceptions=True)
                await server.wait_closed()
            return
        await asyncio.sleep(0.2)


async def main(project):
    stop = asyncio.Event()
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, stop.set)
    await asyncio.gather(
        expose(project, "db", 54322, 5432, stop),
        expose(project, "kong", 54321, 8000, stop),
    )
    await stop.wait()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
