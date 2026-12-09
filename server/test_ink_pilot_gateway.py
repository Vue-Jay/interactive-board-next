from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
import ink_pilot_gateway


@pytest.mark.asyncio
@pytest.mark.parametrize('required,flag,allowed', [(False, None, True), (True, True, True),
    (True, False, False), (True, None, False)])
async def test_frozen_legacy_admission(monkeypatch, required, flag, allowed):
    board = uuid4()
    identity = object()
    events = []

    async def fetchval(query, target):
        assert target == board
        assert 'ink_vnext_legacy_frozen' in query and "s.writer_mode='isolated_test'" in query and 's.mixed_order_auto' in query
        events.append('fence')
        return flag

    @asynccontextmanager
    async def acquire():
        yield SimpleNamespace(fetchval=fetchval)

    async def authenticate(target, token):
        assert target == board and token == 'test-token'
        events.append('auth')
        return identity

    async def serve(_ws, **kwargs):
        assert await kwargs['authenticate']('test-token') is identity
        kwargs['on_admitted']()
        events.append('admitted')

    monkeypatch.setattr(ink_pilot_gateway, '_serve_ink_socket', serve)
    registry = SimpleNamespace(pool=SimpleNamespace(acquire=acquire), participant_seats=None, stats=lambda: {})
    gateway = ink_pilot_gateway.InkPilotGateway(registry, boards=frozenset({board}),
        allowed_origins=frozenset({'http://localhost'}), authenticate=authenticate, require_frozen_legacy=required)
    ws = SimpleNamespace(headers={'origin': 'http://localhost'})
    if allowed:
        await gateway.serve(ws, board)
    else:
        with pytest.raises(PermissionError, match='pilot_legacy_not_frozen'):
            await gateway.serve(ws, board)
    assert events == ['auth'] + (['fence'] if required else []) + (['admitted'] if allowed else [])
    assert gateway.stats() == {'handshakes': 0, 'socket_tasks': 0}
