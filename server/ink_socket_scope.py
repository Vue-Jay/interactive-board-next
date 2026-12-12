"""Bind an opted-in hello to the actual route board before authentication."""


def scoped_hello(frame, board_id):
    if "board_id" not in frame:
        return frame, False
    if frame["board_id"] != str(board_id):
        raise PermissionError("pilot_board_mismatch")
    clean = dict(frame)
    del clean["board_id"]
    return clean, True
