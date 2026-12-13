"""Disposable persistent Chromium process for crash/reopen acceptance."""
import asyncio
from contextlib import asynccontextmanager
import os
import signal
from pathlib import Path


async def kill_chromium(process):
    if process.returncode is None:
        # Only the dedicated process group created by launch_chromium.
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        await asyncio.wait_for(process.wait(), 10)


@asynccontextmanager
async def launch_chromium(chromium, profile, log_path):
    profile = Path(profile)
    profile.mkdir(parents=True, exist_ok=True)
    endpoint = profile / 'DevToolsActivePort'
    # Never attach to a stale debug endpoint from a previous run. Retain all
    # persistent browser storage and let Chromium handle its own profile lock.
    endpoint.unlink(missing_ok=True)
    with Path(log_path).open('wb') as log:
        process = await asyncio.create_subprocess_exec(
            chromium.executable_path, '--headless=new', '--no-sandbox',
            '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
            '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows', '--remote-debugging-address=127.0.0.1',
            '--remote-debugging-port=0', f'--user-data-dir={profile}', 'about:blank',
            stdout=log, stderr=asyncio.subprocess.STDOUT, start_new_session=True)
        try:
            async with asyncio.timeout(20):
                while True:
                    if process.returncode is not None:
                        raise RuntimeError(f'Chromium exited: {Path(log_path).read_text()}')
                    if endpoint.exists():
                        lines = endpoint.read_text().splitlines()
                        if len(lines) >= 2 and lines[0].isdigit() and 0 < int(lines[0]) < 65536:
                            break
                    await asyncio.sleep(.05)
                browser = await chromium.connect_over_cdp(f'http://127.0.0.1:{lines[0]}', timeout=10000)
            if process.returncode is not None or not browser.contexts:
                raise RuntimeError('persistent Chromium unavailable')
            yield process, browser.contexts[0]
        finally:
            await kill_chromium(process)
