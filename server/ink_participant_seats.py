"""Process-local billing seats for exclusively owned ink boards.

All methods run on the registry event loop, with no await between
checking and reserving. Socket limits remain independent of account seats.
"""
from contextlib import contextmanager
from uuid import UUID


class InkParticipantSeats:
    def __init__(self):
        self._boards = {}

    def require(self, board, actor, owner, unlimited):
        if not all(isinstance(value, UUID) for value in (board, actor, owner)) or type(unlimited) is not bool:
            raise PermissionError("invalid_seat_identity")
        if unlimited or actor == owner:
            return
        peers = [uid for uid in self._boards.get(board, {}) if uid != owner]
        if actor in peers[:5] or (actor not in peers and len(peers) < 5):
            return
        raise PermissionError("participant_seat_limit")

    @contextmanager
    def lease(self, board, actor, owner, unlimited):
        self.require(board, actor, owner, unlimited)
        members = self._boards.setdefault(board, {})
        members[actor] = members.get(actor, 0) + 1
        try:
            yield
        finally:
            members[actor] -= 1
            if members[actor] == 0:
                del members[actor]
            if not members:
                del self._boards[board]
