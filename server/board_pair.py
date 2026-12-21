"""Short-lived rendezvous for two visible board members on a single worker.

Only signaling is stored, never document data or pointer coordinates.
"""
import time
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class PairRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    client: UUID
    peer: UUID
    target: UUID | None = None
    kind: Literal["offer", "answer"] | None = None
    sdp: str | None = Field(default=None, max_length=16384)
    leave: bool = False


@dataclass
class Seat:
    client: UUID
    peer: UUID
    expires: float
    target: UUID | None = None
    signal: dict | None = None


class PairRegistry:
    def __init__(self):
        self.seats = {}

    def exchange(self, board, actor, members, request, now=None):
        now = time.monotonic() if now is None else now
        for key in list(self.seats):
            if self.seats[key].expires <= now:
                del self.seats[key]
        key = (board, actor)
        own = self.seats.get(key)
        if request.leave:
            if own and own.client == request.client:
                del self.seats[key]
            return {}
        peer = request.peer
        if actor == peer or set(members) != {actor, peer}:
            return {}
        if own is None:
            if len(self.seats) >= 512:
                return {}
            own = self.seats[key] = Seat(request.client, peer, now + 12)
        if own.client != request.client or own.peer != peer:
            return {}  # Another tab holds this lease.
        own.expires = now + 12
        other = self.seats.get((board, peer))
        if other is None or other.peer != actor or other.client == own.client:
            return {}
        if request.kind:
            expected = "offer" if actor < peer else "answer"
            if (request.kind != expected or request.target != other.client
                    or not request.sdp or not request.sdp.startswith("v=0")
                    or "m=application " not in request.sdp
                    or "m=audio " in request.sdp or "m=video " in request.sdp):
                return {}
            own.target = other.client
            own.signal = {"type": expected, "sdp": request.sdp}
        return {"target": str(other.client),
                "signal": other.signal if other.target == own.client else None}
