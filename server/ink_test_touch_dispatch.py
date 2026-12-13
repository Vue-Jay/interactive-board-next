"""Track accepted Chromium CDP contacts for idempotent test cleanup."""


class TouchDispatch:
    def __init__(self, cdp):
        self.cdp = cdp
        self.active = set()

    async def send(self, kind, points):
        ids = {point["id"] for point in points}
        await self.cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})
        # Only update after CDP accepts the command. touchEnd with explicit
        # points releases those contacts; an empty end/cancel releases all.
        if kind == "touchStart":
            self.active.update(ids)
        elif kind == "touchEnd" and ids:
            self.active.difference_update(ids)
        elif kind in ("touchEnd", "touchCancel"):
            self.active.clear()

    async def cancel_active(self):
        if self.active:
            await self.send("touchCancel", [])
