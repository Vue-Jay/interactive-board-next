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


def matches_move(before, after, *, dy=MOVE_DY):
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
        if not all(hypot(a-x, b-y-dy) <= 1 for (x,y),(a,b) in zip(points,actual)):
            return False
    return True


def matches_cut(before, after, *, cut_id=CUT_ID, cut_y=CUT_Y, cut_x=CUT_X, extra_centers=()):
    if cut_id not in before:
        return False
    unaffected = before.keys() - {cut_id}
    if not unaffected <= after.keys() or any(before[k] != after[k] for k in unaffected):
        return False
    style, points = before[cut_id]
    pieces = [after[k] for k in after.keys() - unaffected]
    left, right = [], []
    for actual_style, actual in pieces:
        if actual_style != style or not actual:
            return False
        if any(abs(y-cut_y)>1 or x<points[0][0]-1 or x>points[-1][0]+1 for x,y in actual):
            return False
        if any(not (all(x < center-2 for x,_ in actual) or all(x > center+2 for x,_ in actual))
               for center in extra_centers):
            return False
        # No surviving segment may cross the erased center. Do not demand
        # identical fragment IDs or widths from two different cut algorithms.
        if all(x < cut_x-2 for x,_ in actual):
            left.extend(actual)
        elif all(x > cut_x+2 for x,_ in actual):
            right.extend(actual)
        else:
            return False
    centers=sorted((cut_x,*extra_centers))
    for a,b in zip(centers,centers[1:]):
        midpoint=(a+b)/2
        if not any(min(x for x,_ in pts)<=midpoint<=max(x for x,_ in pts)
                   for _,pts in pieces):
            return False
    return bool(left and right and min(x for x,_ in left)<=points[0][0]+1
                and max(x for x,_ in right)>=points[-1][0]-1)


# Start on empty canvas, far beyond the ink hit-test tolerance. Avoid the
# contextual toolbar that can cover a second closely spaced Shift-click.
MOVE_RECT = ((475, 75), (715, 150))


def require_move_selection(ids):
    assert len(ids) == len(MOVE_IDS) and set(ids) == set(MOVE_IDS), (
        'wrong comparison move selection', ids, MOVE_IDS)


# Hit a real stroke, not a selection handle or an obstructed bounding box.
STROKE_HIT = r"""({mode,id})=>{
    const pilot=mode==='vnext';
    const owner=pilot?'[data-ink-id]':'.board-object.selected[data-object]';
    const selector=pilot?`[data-ink-id="${CSS.escape(id)}"] path`:
        `.board-object.selected[data-object="${CSS.escape(id)}"] svg polyline`;
    const attr=pilot?'data-ink-id':'data-object';
    const path=document.querySelector(selector),attempts=[];
    if(!path||!path.getScreenCTM())return {point:null,attempts,reason:'stroke_geometry_missing'};
    for(const fraction of [.25,.7,.5,.35,.65]){
        const p=path.getPointAtLength(path.getTotalLength()*fraction);
        const q=new DOMPoint(p.x,p.y).matrixTransform(path.getScreenCTM());
        const el=document.elementFromPoint(q.x,q.y);
        const actual=el?.closest(owner)?.getAttribute(attr)??null;
        const blocked=!!el?.closest('button,input,select,textarea,[role="button"],[data-transform-handle],[data-group-transform-handle],.selection-toolbar-screen');
        attempts.push({fraction,point:[q.x,q.y],actual,blocked,tag:el?.tagName,cls:el?.getAttribute('class')});
        if(actual===id&&!blocked)return {point:[q.x,q.y],attempts};
    }
    return {point:null,attempts,reason:'stroke_obstructed'};
}"""


# Two extra targets have the actual cutting participant as their author.
# Retain the original group and cut scenario before mixed edits.
MIXED_CUTS = (("comparison-target-cut-student", 245), ("comparison-target-cut-owner", 420))
MIXED_DRAW_X = (360, 440)
MIXED_DRAW_YS = ((110, 210), (310, 410))


def mixed_cut_items(teacher, student):
    return [{**target_items(author)[-1], "id": key, "y": y-3}
            for (key, y), author in zip(MIXED_CUTS, (student, teacher))]


def matches_with_draw(before, after, edit_match, *, author, y):
    # The independent draw must be exactly one fresh pen stroke, covering
    # the scheduled lane. Do not mask an extra ID, a lost fragment, or an
    # edit that changed existing ink when checking the compound result.
    left, right = MIXED_DRAW_X
    candidates = []
    for key in after.keys() - before.keys():
        style, points = after[key]
        if (style[:2] == (author, "pen") and len(points) >= 2
                and abs(points[0][0]-left) <= 3 and abs(points[-1][0]-right) <= 3
                and all(left-3 <= x <= right+3 and abs(py-y) <= 3 for x, py in points)):
            candidates.append(key)
    if len(candidates) != 1:
        return False
    return edit_match(before, {k: v for k, v in after.items() if k != candidates[0]})


# Extra repeated turns use a separate right-hand column of cut targets;
# their sweep is bounded so neither adjacent ink nor the group can be cut.
REPEAT_CUT_X = 850
REPEAT_CUT_SWEEP = 24
REPEAT_DRAW_YS = ((125, 140), (155, 170), (185, 225), (240, 255),
                  (270, 285), (325, 340), (355, 370), (385, 425))


def mixed_turns():
    first = [(key, CUT_X, y, 24, ys) for (key, y), ys in zip(MIXED_CUTS, MIXED_DRAW_YS)]
    extra = [(f"comparison-target-repeat-{i}", REPEAT_CUT_X, 100+40*i,
              REPEAT_CUT_SWEEP, ys) for i, ys in enumerate(REPEAT_DRAW_YS)]
    return first + extra


def repeated_cut_items(teacher, student):
    return [{**target_items(student if index % 2 == 0 else teacher)[-1],
             "id": key, "x": x-90, "y": y-3}
            for index, (key, x, y, _, _) in enumerate(mixed_turns())]


def group_returns_to_initial(before, after):
    if not all(key in before and key in after for key in MOVE_IDS):
        return False
    return matches_move({k: before[k] for k in MOVE_IDS},
                        {k: after[k] for k in MOVE_IDS}, dy=0)
