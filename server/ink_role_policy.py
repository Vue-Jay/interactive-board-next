"""Coarse participant capabilities shared by pilot admission and writes.

Object, seat, epoch and current board authorization remain separate gates.
"""
def ink_participant_capabilities(role, participant):
    if participant is None:
        participant = {"owner": "owner", "editor": "student", "viewer": "observer"}.get(role)
    can_write = role in ("owner", "editor") and participant in ("owner", "co_teacher", "student")
    can_observe = role in ("viewer", "editor") and participant == "observer"
    return participant, can_write, can_observe
