import json
import pytest
from ink_test_guard_browser import GuardWireMetrics, guard_window


class Events:
    def __init__(self):
        self.handlers = {}

    def on(self, name, cb):
        self.handlers[name] = cb

    def emit(self, name, *args):
        self.handlers[name](*args)


def frame(request):
    return json.dumps({"type": "guard_page", "request_id": request}, separators=(",", ":"))


def exchange(ws, request):
    ws.emit("framesent", frame(request))
    ws.emit("framereceived", frame(request))


def test_guard_metrics_ignore_ink_and_account_for_exact_wire_bytes():
    stats, page, ws = GuardWireMetrics(), Events(), Events()
    stats.attach(page)
    page.emit("websocket", ws)
    for _ in range(1000):
        ws.emit("framesent", '{"type":"submit","operations":[]}')
        ws.emit("framereceived", '{"type":"operations","batches":[]}')
    before = stats.snapshot()
    for i in range(15):
        exchange(ws, str(i))
    after = stats.snapshot()
    result = guard_window([before], [after], 30)
    assert result["requests_per_context"] == [15]
    assert result["total"]["sent"] == result["total"]["received"] == 15
    assert result["total"]["request_bytes"] == sum(len(frame(str(i))) for i in range(15))
    assert result["max_in_flight_per_socket"] == 1
    assert stats.abandoned == stats.invalid == 0


@pytest.mark.parametrize("violation", ["parallel", "unsolicited", "abandoned", "busy_poll", "silent"])
def test_guard_window_rejects_bad_refresh(violation):
    stats, ws = GuardWireMetrics(), Events()
    stats.socket(ws)
    before = stats.snapshot()
    if violation == "parallel":
        ws.emit("framesent", frame("a"))
        ws.emit("framesent", frame("b"))
        ws.emit("framereceived", frame("a"))
        ws.emit("framereceived", frame("b"))
    elif violation == "unsolicited":
        ws.emit("framereceived", frame("a"))
        exchange(ws, "b")
    elif violation == "abandoned":
        ws.emit("framesent", frame("a"))
        ws.emit("close")
        exchange(ws, "b")
    elif violation == "busy_poll":
        for i in range(30):
            exchange(ws, str(i))
    with pytest.raises(AssertionError):
        guard_window([before], [stats.snapshot()], 10)
