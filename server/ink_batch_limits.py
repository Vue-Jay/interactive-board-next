"""Bounded homogeneous extended cut/undo transactions; ordinary limit unchanged."""
MAX_BATCH = 32
MAX_CUT_HISTORY_BATCH = 128


def valid_batch_shape(frames):
    if not isinstance(frames, list) or not 1 <= len(frames) <= MAX_CUT_HISTORY_BATCH:
        return False
    if len(frames) <= MAX_BATCH:
        return True
    if not all(isinstance(frame, dict) for frame in frames):
        return False
    kinds = [frame.get("type") for frame in frames]
    return (all(kind in ("cut_sweep", "cut_whole") for kind in kinds)
            or all(kind in ("undo_cut", "undo_cut_tree") for kind in kinds))
