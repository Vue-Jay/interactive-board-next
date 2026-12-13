import asyncio

import pytest

from ink_wakeup_watermark import CommitWakeupWatermark


def test_covered_commit_wakes_coalesce_for_thirty_subscribers():
    tracker = CommitWakeupWatermark()
    events = [asyncio.Event() for _ in range(30)]
    epoch = tracker.unknown_epoch
    for head in range(1, 101):
        tracker.mark(head)
        for event in events:
            event.set()
        assert sum(tracker.consume_covered(event, head, epoch) for event in events) == 30
        assert not any(event.is_set() for event in events)
    # No event means no skipped poll.
    assert not tracker.consume_covered(events[0], 100, epoch)


def test_later_commit_is_not_lost():
    tracker = CommitWakeupWatermark()
    event = asyncio.Event()
    tracker.mark(2)
    tracker.mark(1)
    event.set()
    assert not tracker.consume_covered(event, 1, tracker.unknown_epoch)
    assert event.is_set()
    assert tracker.consume_covered(event, 2, tracker.unknown_epoch)


@pytest.mark.parametrize("head", [None, 1, 2])
def test_unknown_invalidation_during_read_is_never_consumed(head):
    tracker = CommitWakeupWatermark()
    event = asyncio.Event()
    before = tracker.unknown_epoch
    tracker.mark(1)
    tracker.mark(None)
    tracker.mark(head)
    event.set()
    assert not tracker.consume_covered(event, 100, before)
    assert event.is_set()
    # Once a fresh read starts, it can cover a later known commit.
    event.clear()
    before = tracker.unknown_epoch
    tracker.mark(101)
    event.set()
    assert tracker.consume_covered(event, 101, before)
