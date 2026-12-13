import asyncio
import pytest
from ink_test_connection_wait import wait_connections


class Gateway:
    def __init__(self, states):
        self.states = list(states)
        self.reads = 0

    def stats(self):
        self.reads += 1
        if len(self.states) > 1:
            return self.states.pop(0)
        return self.states[0]


def state(connections, tasks, handshakes):
    return dict(connections=connections, socket_tasks=tasks, handshakes=handshakes)


def test_wait_requires_all_three_counters():
    gateway = Gateway([state(7, 8, 0), state(7, 7, 1), state(8, 7, 0), state(7, 7, 0)])
    asyncio.run(wait_connections(gateway, 7, timeout=1))
    assert gateway.reads == 4


@pytest.mark.parametrize("stalled", [state(6, 7, 0), state(6, 6, 1), state(7, 6, 0)])
def test_wait_fails_closed_on_unsettled_gateway(stalled):
    gateway = Gateway([stalled])
    with pytest.raises(AssertionError, match="gateway did not settle to 6 connections"):
        asyncio.run(wait_connections(gateway, 6, timeout=.03))


def test_immediate_settlement():
    gateway = Gateway([state(0, 0, 0)])
    asyncio.run(wait_connections(gateway, 0))
    assert gateway.reads == 1
