"""Lossless compact fragment geometry for the public ink journal.

When a cut preserves thousands of already-confirmed samples, name their
contiguous ranges instead of duplicating them in every public effect.
Only unrotated sources can use references: floating-point rotation is
deliberately never recomputed by peers.
"""
from bisect import bisect_left


def compact_fragments(source, fragments):
    """Return each fragment as [start,end] spans or literal point pairs.

    A span is a mapping with an exclusive end; a literal is simply a point
    pair. Matching is monotonic across all child runs. A repeated point may
    select another equal source occurrence, but the decoded result is exact.
    """
    if len(fragments)==1:
        key, run=fragments[0]
        if len(run)==len(source) and all(tuple(p)==tuple(q) for p,q in zip(run,source)):
            return {key:[{"start":0,"end":len(source)}]}
    positions = {}
    for index, point in enumerate(source):
        positions.setdefault(tuple(point), []).append(index)
    next_index = 0
    packed = {}
    for key, run in fragments:
        parts = []
        for point in run:
            indices = positions.get(tuple(point), ())
            at = bisect_left(indices, next_index)
            if at == len(indices):
                parts.append(list(point))
                continue
            index = indices[at]
            next_index = index + 1
            if parts and isinstance(parts[-1], dict) and parts[-1]["end"] == index:
                parts[-1]["end"] = index + 1
            else:
                parts.append({"start": index, "end": index + 1})
        packed[key] = parts
    return packed
