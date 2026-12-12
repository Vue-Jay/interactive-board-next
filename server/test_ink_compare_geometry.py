import pytest
from ink_compare_geometry import CUT_ID, CUT_X, CUT_Y, MOVE_DY, MOVE_IDS, matches_cut, matches_move, target_items


def scene():
    return {i['id']: ((i['createdBy'],i['kind'],i['color'],i['weight']),
            tuple((i['x']+p['x'],i['y']+p['y']) for p in i['points'])) for i in target_items('teacher')}


def moved(before):
    return {k: (style, tuple((x,y+MOVE_DY) for x,y in pts)) if k in MOVE_IDS else (style,pts)
            for k,(style,pts) in before.items()}


def cut(before):
    style, pts = before[CUT_ID]
    return {**{k:v for k,v in before.items() if k!=CUT_ID},
            'left': (style, tuple(p for p in pts if p[0]<CUT_X-10)),
            'right': (style, tuple(p for p in pts if p[0]>CUT_X+10))}


def test_scene_geometry_and_valid_results():
    before = scene()
    assert len(before)==3 and all(len(row[1])==20 for row in before.values())
    assert matches_move(before,moved(before))
    assert matches_cut(before,cut(before))


@pytest.mark.parametrize('bad', ['one_only','duplicate','wrong_author','changed_unrelated'])
def test_move_rejects_bad_geometry(bad):
    before=scene(); after=moved(before)
    if bad=='one_only': after[MOVE_IDS[1]]=before[MOVE_IDS[1]]
    elif bad=='duplicate': after['extra']=after[MOVE_IDS[0]]
    elif bad=='wrong_author': after[MOVE_IDS[0]]=(('student','pen','#123456',4),after[MOVE_IDS[0]][1])
    else: after[CUT_ID]=(before[CUT_ID][0],((1,1),))
    assert not matches_move(before,after)


@pytest.mark.parametrize('bad', ['bridge','lost_side','lost_endpoint','changed_unrelated','wrong_author'])
def test_cut_rejects_bad_geometry(bad):
    before=scene(); after=cut(before)
    if bad=='bridge': after['bridge']=(before[CUT_ID][0],((CUT_X-20,CUT_Y),(CUT_X+20,CUT_Y)))
    elif bad=='lost_side': del after['right']
    elif bad=='lost_endpoint': after['left']=(after['left'][0],after['left'][1][1:])
    elif bad=='changed_unrelated': del after[MOVE_IDS[0]]
    else: after['right']=(('student','pen','#123456',4),after['right'][1])
    assert not matches_cut(before,after)


def test_move_marquee_encloses_only_reserved_move_targets():
    from ink_compare_geometry import MOVE_RECT
    (left, top), (right, bottom) = MOVE_RECT
    for item in target_items('teacher'):
        inside = (left < item['x'] and item['x']+item['width'] < right
                  and top < item['y'] and item['y']+item['height'] < bottom)
        assert inside == (item['id'] in MOVE_IDS)
        if inside:
            assert item['x']-left > 10 and item['y']-top > 10
    # All paired drawing paths end at x=340; background begins at y=460.
    assert left > 340+10 and bottom < 460-10


@pytest.mark.parametrize('ids', [list(reversed(MOVE_IDS)), list(MOVE_IDS)])
def test_move_selection_accepts_exact_ids(ids):
    from ink_compare_geometry import require_move_selection
    require_move_selection(ids)


@pytest.mark.parametrize('ids', [[], [MOVE_IDS[0]], [MOVE_IDS[0], MOVE_IDS[0]],
                                 [MOVE_IDS[0], CUT_ID], [*MOVE_IDS, CUT_ID]])
def test_move_selection_rejects_missing_extra_duplicate_or_wrong_ids(ids):
    from ink_compare_geometry import require_move_selection
    with pytest.raises(AssertionError, match='wrong comparison move selection'):
        require_move_selection(ids)



def test_mixed_seed_keeps_distinct_authors_and_safe_lanes():
    from ink_compare_geometry import mixed_cut_items, MIXED_CUTS, MIXED_DRAW_X, MIXED_DRAW_YS
    items=mixed_cut_items('teacher','student')
    assert [(i['id'],i['createdBy'],i['y']+3) for i in items] == [
        (MIXED_CUTS[0][0],'student',245),(MIXED_CUTS[1][0],'teacher',420)]
    assert all(len(i['points'])==20 for i in items)
    assert 340 < MIXED_DRAW_X[0] < MIXED_DRAW_X[1] < 475-10
    assert len({y for pair in MIXED_DRAW_YS for y in pair})==4
    assert all(abs(y-CUT_Y)>30+11 for _,y in MIXED_CUTS)
    assert max(y for _,y in MIXED_CUTS)+30+8<460


def test_reverse_move_and_parameterized_cut():
    from ink_compare_geometry import mixed_cut_items, MIXED_CUTS
    before=scene(); after=moved(before)
    assert matches_move(after,before,dy=-MOVE_DY)
    assert not matches_move(after,before)
    item=mixed_cut_items('teacher','student')[0]
    key,y=MIXED_CUTS[0]
    style=('student','pen','#123456',4)
    pts=tuple((item['x']+p['x'],item['y']+p['y']) for p in item['points'])
    before[key]=(style,pts)
    after={k:v for k,v in before.items() if k!=key}
    after['l']=(style,tuple(p for p in pts if p[0]<CUT_X-8))
    after['r']=(style,tuple(p for p in pts if p[0]>CUT_X+8))
    assert matches_cut(before,after,cut_id=key,cut_y=y)
    assert not matches_cut(before,after)


@pytest.mark.parametrize('bad',[None,'missing','wrong_author','wrong_kind','short','off_lane','duplicate','extra','lost_edit','changed_background'])
def test_compound_edit_requires_exact_independent_draw(bad):
    from ink_compare_geometry import matches_with_draw
    before=scene(); after=moved(before)
    row=(('student','pen','#000000',3),((360,110),(400,110),(440,110)))
    after['draw']=row
    if bad=='missing': del after['draw']
    elif bad=='wrong_author': after['draw']=(('teacher',*row[0][1:]),row[1])
    elif bad=='wrong_kind': after['draw']=(('student','marker',*row[0][2:]),row[1])
    elif bad=='short': after['draw']=(row[0],row[1][:-1])
    elif bad=='off_lane': after['draw']=(row[0],((360,110),(400,120),(440,110)))
    elif bad=='duplicate': after['draw2']=row
    elif bad=='extra': after['extra']=(row[0],((1,1),(2,2)))
    elif bad=='lost_edit': after[MOVE_IDS[0]]=before[MOVE_IDS[0]]
    elif bad=='changed_background': del after[CUT_ID]
    assert matches_with_draw(before,after,matches_move,author='student',y=110)==(bad is None)



def test_repeated_turns_keep_all_reserved_lanes_and_owners():
    from ink_compare_geometry import mixed_turns, repeated_cut_items, MOVE_RECT, MIXED_DRAW_X
    turns=mixed_turns(); items=repeated_cut_items('teacher','student')
    assert len(turns)==len(items)==10 and len({t[0] for t in turns})==10
    assert len(turns)%2==0
    assert [i['createdBy'] for i in items]==['student','teacher']*5
    lanes=sorted(y for *_,ys in turns for y in ys)
    assert len(lanes)==20 and min(b-a for a,b in zip(lanes,lanes[1:]))>=15
    assert min(lanes)>=100 and max(lanes)<460-15
    assert MIXED_DRAW_X[1]<MOVE_RECT[0][0]-10
    all_targets=target_items('teacher')+items
    for (key,x,y,sweep,_),item in zip(turns,items):
        assert item['id']==key and item['x']<x<item['x']+item['width']
        assert len(item['points'])==20 and item['y']+3==y
        assert y+sweep+10<460
        for other in all_targets:
            if other['id']==key: continue
            if other['id'] in MOVE_IDS:
                rows=(other['y']+3,other['y']+3+MOVE_DY)
            else: rows=(other['y']+3,)
            if other['x']-10<=x<=other['x']+other['width']+10:
                assert all(abs(row-y)>sweep+10 for row in rows)
        if x!=CUT_X:
            assert item['x']>MOVE_RECT[1][0]+10


def test_shifted_cut_center_and_group_drift():
    from ink_compare_geometry import repeated_cut_items, mixed_turns, group_returns_to_initial
    before=scene(); original=moved(before)
    assert group_returns_to_initial(original,original)
    assert not group_returns_to_initial(original,before)
    broken=original.copy(); del broken[MOVE_IDS[0]]
    assert not group_returns_to_initial(original,broken)
    key,x,y,_,_=mixed_turns()[2]; item=repeated_cut_items('teacher','student')[2]
    style=('student','pen','#123456',4)
    pts=tuple((item['x']+p['x'],item['y']+p['y']) for p in item['points'])
    before[key]=(style,pts)
    after={k:v for k,v in before.items() if k!=key}
    after['left']=(style,tuple(p for p in pts if p[0]<x-8))
    after['right']=(style,tuple(p for p in pts if p[0]>x+8))
    assert matches_cut(before,after,cut_id=key,cut_y=y,cut_x=x)
    assert not matches_cut(before,after,cut_id=key,cut_y=y)
    after['bridge']=(style,((x-20,y),(x+20,y)))
    assert not matches_cut(before,after,cut_id=key,cut_y=y,cut_x=x)



@pytest.mark.parametrize('bad',[None,'bridge','lost_middle','changed_background'])
def test_three_cut_centers_preserve_intervening_ink(bad):
    before=scene()
    style,pts=before[CUT_ID]
    centers=(CUT_X-30,CUT_X,CUT_X+30)
    intervals=((pts[0][0],centers[0]-10),(centers[0]+10,centers[1]-10),
               (centers[1]+10,centers[2]-10),(centers[2]+10,pts[-1][0]))
    after={k:v for k,v in before.items() if k!=CUT_ID}
    for i,(a,b) in enumerate(intervals):
        after[f'part-{i}']=(style,((a,CUT_Y),(b,CUT_Y)))
    if bad=='bridge': after['part-1']=(style,((centers[0]-10,CUT_Y),(centers[1]-10,CUT_Y)))
    elif bad=='lost_middle': del after['part-2']
    elif bad=='changed_background': del after[MOVE_IDS[0]]
    assert matches_cut(before,after,extra_centers=(CUT_X-30,CUT_X+30))==(bad is None)


def test_observer_cut_reserved_lane_excludes_original_translated_peer():
    from ink_test_observer_geometry import (OBSERVER_LINE_X, OBSERVER_LINE_Y, OBSERVER_CUT_X,
        OBSERVER_CUT_SWEEP, OBSERVER_ERASER_RADIUS, OBSERVER_PROBE_XS, observer_cut_candidates)
    # Exact original paired student samples and subsequent +30,+30 move
    # from test_two_real_ink_browser_sessions.
    raw=[(50,240),(80,240)]+[(80+i*20,240) for i in range(1,9)]+[(260+i,240+i%2) for i in range(64)]
    peer=[(x+30,y+30) for x,y in raw]
    old_target=[(260+10*i,300) for i in range(15)]
    assert observer_cut_candidates({"peer":(peer,4),"target":(old_target,4)},
        (330,280),(330,320),8)=={"peer":5,"target":2}
    left,right=OBSERVER_LINE_X
    target=[(x,OBSERVER_LINE_Y) for x in range(left,right+1,10)]
    scene={"peer":(peer,4),"target":(target,4),
        "other":([(400,400),(420,420),(440,440)],4),
        "background":([(520,460),(525,461)],4)}
    start=(OBSERVER_CUT_X,OBSERVER_LINE_Y-OBSERVER_CUT_SWEEP)
    end=(OBSERVER_CUT_X,OBSERVER_LINE_Y+OBSERVER_CUT_SWEEP)
    assert observer_cut_candidates(scene,start,end,OBSERVER_ERASER_RADIUS)=={"target":2}
    assert observer_cut_candidates(scene,start,end,OBSERVER_ERASER_RADIUS,margin=1)=={"target":2}
    assert left<OBSERVER_PROBE_XS[0]<OBSERVER_CUT_X-10
    assert OBSERVER_PROBE_XS[1]==OBSERVER_CUT_X
    assert OBSERVER_CUT_X+10<OBSERVER_PROBE_XS[2]<right
