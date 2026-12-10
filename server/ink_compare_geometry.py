"""Pure durable-geometry checks for matched real-UI gesture comparisons."""
from math import hypot

MOVE_IDS = ("comparison-target-move-a", "comparison-target-move-b")
CUT_ID = "comparison-target-cut"
MOVE_DY = 60
CUT_X = 590
CUT_Y = 350


def target_items(author):
    return [{"id": key, "kind": "pen", "createdBy": author,
             "x": 500, "y": y-3, "width": 190, "height": 6,
             "color": "#123456", "weight": 4, "text": "",
             "points": [{"x": 10*i, "y": 3} for i in range(20)]}
            for key, y in zip((*MOVE_IDS, CUT_ID), (100, 125, CUT_Y))]


def matches_move(before, after):
    if before.keys() != after.keys() or not all(key in before for key in MOVE_IDS):
        return False
    for key, (style, points) in before.items():
        if key not in MOVE_IDS:
            if after[key] != before[key]:
                return False
            continue
        actual_style, actual = after[key]
        if actual_style != style or len(actual) != len(points):
            return False
        if not all(hypot(a-x, b-y-MOVE_DY) <= 1 for (x,y),(a,b) in zip(points,actual)):
            return False
    return True


def matches_cut(before, after):
    if CUT_ID not in before:
        return False
    unaffected = before.keys() - {CUT_ID}
    if not unaffected <= after.keys() or any(before[k] != after[k] for k in unaffected):
        return False
    style, points = before[CUT_ID]
    pieces = [after[k] for k in after.keys() - unaffected]
    left, right = [], []
    for actual_style, actual in pieces:
        if actual_style != style or not actual:
            return False
        if any(abs(y-CUT_Y)>1 or x<points[0][0]-1 or x>points[-1][0]+1 for x,y in actual):
            return False
        # No surviving segment may cross the erased center. Do not demand
        # identical fragment IDs or widths from two different cut algorithms.
        if all(x < CUT_X-2 for x,_ in actual):
            left.extend(actual)
        elif all(x > CUT_X+2 for x,_ in actual):
            right.extend(actual)
        else:
            return False
    return bool(left and right and min(x for x,_ in left)<=points[0][0]+1
                and max(x for x,_ in right)>=points[-1][0]-1)


# Start on empty canvas, far beyond the ink hit-test tolerance. Avoid the
# contextual toolbar that can cover a second closely spaced Shift-click.
MOVE_RECT = ((475, 75), (715, 150))


def require_move_selection(ids):
    assert len(ids) == len(MOVE_IDS) and set(ids) == set(MOVE_IDS), (
        'wrong comparison move selection', ids, MOVE_IDS)
