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
