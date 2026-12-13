"""Coalesce only notifications proved covered by a delivered journal prefix."""
from __future__ import annotations

import asyncio


class CommitWakeupWatermark:
    """Process-local commit hints, never authorization or a DB watermark.

    Call mark and consume on the room's event loop without intervening
    awaits. Unknown invalidations (compaction, close) cannot be consumed.
    External commits still rely on the unchanged authorized polling loop.
    """

    def __init__(self):
        self.head = 0
        self.unknown_epoch = 0

    def mark(self, head: int | None):
        if head is None:
            self.unknown_epoch += 1
        else:
            self.head = max(self.head, head)

    def consume_covered(self, wake: asyncio.Event, after: int, unknown_before: int) -> bool:
        if (wake.is_set() and self.unknown_epoch == unknown_before
                and self.head <= after):
            wake.clear()
            return True
        return False
