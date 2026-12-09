"""Shared soft admission budget for ink delivery, not a second DB pool."""
import asyncio
from contextlib import asynccontextmanager


class InkPoolAdmission:
    def __init__(self, pool):
        size = getattr(pool, 'get_max_size', None)
        size = size() if callable(size) else None
        if size is not None and (type(size) is not int or size < 1):
            raise ValueError('invalid_pool_capacity')
        # Unknown-capacity adapters (including test doubles) keep old behavior.
        self.read_limit = max(1, size - 2) if size is not None else None
        self.delivery_limit = max(1, size - 1) if size is not None else None
        self._reads = asyncio.Semaphore(self.read_limit) if self.read_limit is not None else None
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
            async with self._reads, self._delivery:
                yield
