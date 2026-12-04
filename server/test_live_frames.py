"""Strict transient live-event input contract and per-socket traffic budgets."""
import asyncio
import json
import math

import pytest

from realtime_events import (EventRateLimit, InvalidLiveEvent, LIVE_READ_AHEAD, LiveFrameReader,
                             MAX_EVENT_BYTES, validate_live_event)


def cursor():
    return {"type":"cursor","client_id":"client_01","x":12.3,"y":-56.7}


def ink():
    return {
        "type":"live_ink","client_id":"client_01","stroke_id":"pen_001",
        "kind":"pen","color":"#235dd4","weight":2.5,"offset":0,
        "points":[{"x":0,"y":10},{"x":1.5,"y":10.5}],"finished":False,
    }


def object_preview():
    return {
        "type":"object_preview","client_id":"client_01","object_id":"rect_001",
        "gesture_id":"gesture_001","seq":1,"object_revision":2,
        "x":120.5,"y":240.25,
    }


def accept(frame, role="editor"):
    return validate_live_event(
        frame,role=role,user_id="trusted-user",
        name="Учитель базы данных",
    )


def test_cursor_identity_from_server_only():
    result=accept(cursor(),role="viewer")
    assert result["role"]=="viewer"
    assert result["user_id"]=="trusted-user"
    assert result["name"]=="Учитель базы данных"
    for frame in [
        {**cursor(),"role":"owner"},
        {**cursor(),"user_id":"victim"},
        {**cursor(),"x":True},
        {**cursor(),"x":math.inf},
        {**cursor(),"x":math.nan},
        {**cursor(),"x":10_000_001},
        {**cursor(),"client_id":"bad/id"},
    ]:
        with pytest.raises(InvalidLiveEvent):
            accept(frame)


def test_ink_requires_editor_and_validates_bounds():
    good=accept(ink())
    assert good["points"]==ink()["points"]
    assert good["stroke_id"]=="pen_001"
    assert good["user_id"]=="trusted-user"
    assert accept({**ink(),"points":[[0,10],[1.5,10.5]]})["points"]==good["points"]
    with pytest.raises(InvalidLiveEvent,match="read_only"):
        accept(ink(),role="viewer")
    for bad in [
        {**ink(),"user_id":"someone"},
        {**ink(),"kind":"dangerous-tool"},
        {**ink(),"color":"url(javascript:alert(1))"},
        {**ink(),"weight":float("nan")},
        {**ink(),"weight":1000},
        {**ink(),"finished":"true"},
        {**ink(),"offset":-1},
        {**ink(),"offset":1_000_000},
        {**ink(),"points":[]},
        {**ink(),"points":[{"x":1,"y":2}]*201},
        {**ink(),"points":[{"x":True,"y":2}]},
        {**ink(),"points":[{"x":1,"y":2,"admin":True}]},
        {**ink(),"points":[[1,2,3]]},
        {**ink(),"points":[[True,2]]},
        {**ink(),"points":[[float("inf"),2]]},
    ]:
        with pytest.raises(InvalidLiveEvent):
            accept(bad)


def test_object_preview_is_editor_only_and_server_attributed():
    result=accept(object_preview(),role="editor")
    assert result["type"]=="object_preview"
    assert result["user_id"]=="trusted-user"
    assert result["name"]=="Учитель базы данных"
    assert result["object_id"]=="rect_001"
    assert result["object_revision"]==2
    with pytest.raises(InvalidLiveEvent,match="read_only"):
        accept(object_preview(),role="viewer")
    for frame in [
        {**object_preview(),"user_id":"victim"},
        {**object_preview(),"role":"owner"},
        {**object_preview(),"object_id":"../private"},
        {**object_preview(),"gesture_id":"gesture/other"},
        {**object_preview(),"seq":True},
        {**object_preview(),"object_revision":0},
        {**object_preview(),"x":1001},
        {**object_preview(),"y":float("inf")},
    ]:
        with pytest.raises(InvalidLiveEvent):
            accept(frame)


def test_unknown_event_and_rate_limits():
    with pytest.raises(InvalidLiveEvent,match="unsupported_event"):
        accept({"type":"remote_admin"})
    limiter=EventRateLimit()
    assert all(limiter.check("cursor") for _ in range(20))
    assert limiter.check("cursor") is False
    assert all(limiter.check("object_preview") for _ in range(24))
    assert limiter.check("object_preview") is False
    assert all(limiter.check("live_ink") for _ in range(30))
    assert limiter.check("live_ink") is False
    assert limiter.violations==3


@pytest.mark.asyncio
@pytest.mark.parametrize("barrier", [
    {"type": "ping"},
    {"type": "ink_commit", "request_id": "first"},
    {"type": "ink_commit", "request_id": "second", "after_request_id": "first"},
    {"type": "ink_motion", "changes": []},
    ink(),
    {**ink(), "finished": True},
    {**cursor(), "client_id": "another-tab"},
    {**cursor(), "x": True},
    {**cursor(), "x": 10**400},
    {**cursor(), "sync_trace": {"trace_id": "preserve"}},
])
async def test_ingress_replaces_only_adjacent_valid_positions_for_the_same_client(barrier):
    first, newest = ({**cursor(), "x": n} for n in (1, 2))
    next_first, next_newest = ({**cursor(), "x": n} for n in (3, 4))
    payloads = iter(map(json.dumps, [first, newest, barrier, next_first, next_newest]))

    async def receive_text():
        try:
            return next(payloads)
        except StopIteration:
            raise ConnectionError("disconnected") from None

    ingress = LiveFrameReader(EventRateLimit())
    await ingress.read(receive_text)
    actual = [json.loads((await ingress.receive()).raw) for _ in range(3)]
    assert actual == [newest, barrier, next_newest]
    with pytest.raises(ConnectionError, match="disconnected"):
        await ingress.receive()


@pytest.mark.asyncio
async def test_ingress_bounds_read_ahead_and_closes_at_the_oversized_frame():
    ingress = LiveFrameReader(EventRateLimit())
    filled = asyncio.Event()
    calls = 0

    async def receive_text():
        nonlocal calls
        calls += 1
        if calls == LIVE_READ_AHEAD + 1:
            filled.set()
            return "Я" * (MAX_EVENT_BYTES // 2 + 1)
        return json.dumps({"type": "ping", "sequence": calls})

    reader = asyncio.create_task(ingress.read(receive_text))
    try:
        await asyncio.wait_for(filled.wait(), 1)
        assert not reader.done()
        assert calls == LIVE_READ_AHEAD + 1  # bounded queue plus its current receive
        for seq in range(1, LIVE_READ_AHEAD + 1):
            frame = await asyncio.wait_for(ingress.receive(), 1)
            assert json.loads(frame.raw)["sequence"] == seq
        assert (await asyncio.wait_for(ingress.receive(), 1)).raw is None
        await asyncio.wait_for(reader, 1)
        assert calls == LIVE_READ_AHEAD + 1
    finally:
        reader.cancel()
        await asyncio.gather(reader, return_exceptions=True)


@pytest.mark.asyncio
async def test_ingress_coalescing_still_charges_every_cursor_to_rate_budget(monkeypatch):
    # Hold the clock constant: this models one raw burst, not 30 queries that
    # consume a whole second and accidentally make the flood look harmless.
    monkeypatch.setattr("realtime_events.time", type("Clock", (), {
        "monotonic": staticmethod(lambda: 0), "time": staticmethod(lambda: 1)})())
    limiter = EventRateLimit()
    ingress = LiveFrameReader(limiter)
    payloads = iter(map(json.dumps, [{**cursor(), "x": i} for i in range(30)]))

    async def receive_text():
        try:
            return next(payloads)
        except StopIteration:
            raise ConnectionError("disconnected") from None

    reader = asyncio.create_task(ingress.read(receive_text))
    rejected = []
    accepted = []
    try:
        while True:
            try:
                frame = await asyncio.wait_for(ingress.receive(), 1)
            except ConnectionError:
                break
            (accepted if frame.cursor_allowed else rejected).append(json.loads(frame.raw)["x"])
        assert 1 <= len(accepted) < 20 and accepted[-1] == 19
        assert rejected == list(range(20, 30))
        assert limiter.violations == 10
    finally:
        reader.cancel()
        await asyncio.gather(reader, return_exceptions=True)
