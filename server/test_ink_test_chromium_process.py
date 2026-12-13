"""Harness tests; no actual browser or PostgreSQL required."""
import asyncio
import os
from pathlib import Path
import signal
from types import SimpleNamespace

import pytest
from ink_test_chromium_process import kill_chromium, launch_chromium


class FakeChromium:
    def __init__(self, path, *, fail=False):
        self.executable_path = str(path)
        self.fail = fail
        self.urls = []

    async def connect_over_cdp(self, url, *, timeout):
        self.urls.append(url)
        assert timeout == 10000
        if self.fail:
            raise RuntimeError('connect failure')
        return SimpleNamespace(contexts=['persistent-context'])


def executable(tmp_path, body):
    path = tmp_path / 'fixture-process'
    path.write_text('#!/usr/bin/env python3\n' + body)
    path.chmod(0o700)
    return path


START = '''import os,sys,time
from pathlib import Path
profile=Path(next(a.split('=',1)[1] for a in sys.argv if a.startswith('--user-data-dir=')))
(profile/'test-pid').write_text(str(os.getpid()))
(profile/'DevToolsActivePort').write_text('12345\\n/devtools/browser/test\\n')
while True: time.sleep(1)
'''


def test_fresh_process_and_same_profile(tmp_path):
    async def run():
        profile = tmp_path / 'profile'
        profile.mkdir()
        (profile / 'DevToolsActivePort').write_text('9999\n/stale\n')
        (profile / 'retained').write_text('data')
        chromium = FakeChromium(executable(tmp_path, START))
        async with launch_chromium(chromium, profile, tmp_path / 'first.log') as (first, context):
            assert context == 'persistent-context'
            assert int((profile / 'test-pid').read_text()) == first.pid
            assert os.getpgid(first.pid) == first.pid
            await kill_chromium(first)
            assert first.returncode == -signal.SIGKILL
        async with launch_chromium(chromium, profile, tmp_path / 'second.log') as (second, _):
            assert second.pid != first.pid
            assert (profile / 'retained').read_text() == 'data'
        assert second.returncode == -signal.SIGKILL
        assert chromium.urls == ['http://127.0.0.1:12345'] * 2
    asyncio.run(run())


def test_cleanup_if_connect_fails(tmp_path):
    async def run():
        profile = tmp_path / 'profile'
        chromium = FakeChromium(executable(tmp_path, START), fail=True)
        with pytest.raises(RuntimeError, match='connect failure'):
            async with launch_chromium(chromium, profile, tmp_path / 'fail.log'):
                pytest.fail('must not yield')
        pid = int((profile / 'test-pid').read_text())
        with pytest.raises(ProcessLookupError):
            os.kill(pid, 0)
    asyncio.run(run())


def test_early_exit_does_not_use_stale_endpoint(tmp_path):
    async def run():
        profile = tmp_path / 'profile'
        profile.mkdir()
        (profile / 'DevToolsActivePort').write_text('9999\n/stale\n')
        chromium = FakeChromium(executable(tmp_path, 'raise SystemExit(2)\n'))
        with pytest.raises(RuntimeError, match='Chromium exited'):
            async with launch_chromium(chromium, profile, tmp_path / 'exit.log'):
                pytest.fail('must not yield')
        assert chromium.urls == []
    asyncio.run(run())
