"""Matched BoardApp benchmark profiles and fail-closed routing evidence."""
from urllib.parse import urlsplit

COMPARISON_PROFILES = (
    ("legacy-first-local", ("legacy", "vnext"), 0, 0),
    ("vnext-first-local", ("vnext", "legacy"), 0, 0),
    ("legacy-first-rtt150-jitter15", ("legacy", "vnext"), 150, 15),
    ("vnext-first-rtt150-jitter15", ("vnext", "legacy"), 150, 15),
)


SUSTAINED_PROFILE = ("vnext-sustained-rtt150-jitter15", ("vnext",), 150, 15)


class ComparisonRoutes:
    """Record only origin and counts; never persist query strings or tokens."""
    def __init__(self, mode, api_origin, *, application_board=None, paired_board=None):
        if application_board is not None and paired_board is not None:
            raise ValueError("ambiguous comparison board scope")
        expected = urlsplit(api_origin)
        self.mode = mode
        self.application_board = application_board if paired_board is None else (
            paired_board if mode == "vnext" else None
        )
        self.paired_board = paired_board
        self.application_entries = 0
        self.expected = (expected.hostname, expected.port)
        self.http = 0
        self.websocket = 0
        self.unexpected = set()

    def observe(self, url, *, websocket=False):
        parsed = urlsplit(url)
        if websocket:
            if parsed.path != "/ink" and not parsed.path.startswith("/api/v1/"):
                return  # Vite HMR is not board traffic.
            self.websocket += 1
            if self.application_board is not None:
                right_path = parsed.path == f"/api/v1/boards/{self.application_board}/ink-vnext/events"
            elif self.paired_board is not None:
                right_path = parsed.path == f"/api/v1/boards/{self.paired_board}/events"
            else:
                right_path = (parsed.path == "/ink") if self.mode == "vnext" else (
                    parsed.path.startswith("/api/v1/boards/") and parsed.path.endswith("/events"))
            right_scheme = parsed.scheme == "ws"
        else:
            if not parsed.path.startswith("/api/v1/"):
                return
            self.http += 1
            if self.application_board is not None and parsed.path == f"/api/v1/boards/{self.application_board}/ink-vnext/entry":
                self.application_entries += 1
            board = self.paired_board
            right_path = board is None or not parsed.path.startswith("/api/v1/boards/") or (
                parsed.path == f"/api/v1/boards/{board}"
                or parsed.path.startswith(f"/api/v1/boards/{board}/")
            )
            right_scheme = parsed.scheme == "http"
        if not right_path or not right_scheme or (parsed.hostname, parsed.port) != self.expected:
            self.unexpected.add(f"{parsed.scheme}://{parsed.hostname}:{parsed.port}")

    def verified(self):
        assert not self.unexpected, f"unexpected board transport: {sorted(self.unexpected)}"
        assert self.websocket > 0, "no observed board WebSocket"
        if self.mode == "legacy":
            assert self.http > 0, "no observed legacy HTTP API request"
        result = {"http_requests": self.http, "board_websockets": self.websocket}
        if self.application_board is not None:
            if self.paired_board is not None:
                assert self.application_entries > 0, "no observed native board entry"
            result["application_entries"] = self.application_entries
        return result
