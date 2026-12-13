"""Shared soft admission budget for ink delivery, not a second DB pool."""
import asyncio
from collections import deque
from contextlib import asynccontextmanager


class _ReadSlots:
    """Prefer one shared payload read, then one ordinary waiter if present.

    A payload can unblock many subscribers waiting on the room read lock.
    Preserve the same capacity and FIFO within each kind. No preemption:
    only the next released slot is prioritized, with alternating fairness
    while both kinds are queued. All state changes are event-loop synchronous.
    """
    def __init__(self, limit):
        self._available = limit
        self._ordinary = deque()
        self._payload = deque()
        self._last_payload = False

    def _grant(self):
        while self._available and (self._ordinary or self._payload):
            if self._payload and (not self._ordinary or not self._last_payload):
                queue = self._payload
                payload = True
            else:
                queue = self._ordinary
                payload = False
            waiter = queue.popleft()
            if waiter.done():
                continue
            self._available -= 1
            self._last_payload = payload
            waiter.set_result(True)

    @asynccontextmanager
    async def slot(self, kind):
        queue = self._payload if kind == "payload" else self._ordinary
        waiter = asyncio.get_running_loop().create_future()
        queue.append(waiter)
        self._grant()
        try:
            await waiter
        except BaseException:
            # Cancellation can arrive after a slot was granted but before
            # this task resumed. Return exactly that slot in this case.
            if waiter.done() and not waiter.cancelled():
                self._available += 1
            else:
                try:
                    queue.remove(waiter)
                except ValueError:
                    pass
            self._grant()
            raise
        try:
            yield
        finally:
            self._available += 1
            self._grant()


class InkPoolAdmission:
    def __init__(self, pool):
        size = getattr(pool, 'get_max_size', None)
        size = size() if callable(size) else None
        if size is not None and (type(size) is not int or size < 1):
            raise ValueError('invalid_pool_capacity')
        # Unknown-capacity adapters (including test doubles) keep old behavior.
        self.read_limit = max(1, size - 2) if size is not None else None
        self.delivery_limit = max(1, size - 1) if size is not None else None
        self._reads = _ReadSlots(self.read_limit) if self.read_limit is not None else None
        self._delivery = asyncio.Semaphore(self.delivery_limit) if self.delivery_limit is not None else None

    @asynccontextmanager
    async def slot(self, kind):
        if kind not in ('read', 'payload', 'send'):
            raise ValueError('invalid_delivery_admission_kind')
        if self._delivery is None:
            yield
        elif kind == 'send':
            async with self._delivery:
                yield
        else:
            # Always acquire read capacity first; no cyclic lock ordering.
            async with self._reads.slot(kind), self._delivery:
                yield
