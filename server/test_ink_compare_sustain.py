import pytest
from ink_compare_sustain import HOLD_SECONDS, EXTRA_CUT_OFFSETS, pass_path, needs_pass


@pytest.mark.parametrize('number', range(1,7))
def test_alternating_move_and_draw(number):
    first,last=[550,100],[550,160]
    a,b=pass_path(first,last,number)
    assert (a,b)==((first,last) if number%2 else (last,first))
    assert first==[550,100] and last==[550,160]


def test_extra_cut_centers_and_safe_approach():
    first,last=[850,76],[850,124]
    rows=[pass_path(first,last,n,erase=True) for n in range(1,6)]
    assert [a[0]-850 for a,b in rows]==[0,*EXTRA_CUT_OFFSETS,0,0]
    assert all(a[0]==b[0] for a,b in rows)
    assert all(a[1]==previous[1] for (_,previous),(a,_) in zip(rows,rows[1:]))
    assert rows[-1][-1]==last


@pytest.mark.parametrize('elapsed,passes,expected', [(0,1,True),(15,1,True),(15,2,True),
    (15,3,False),(14.99,3,True),(25,4,True),(25,5,False)])
def test_duration_requires_odd_final_pass(elapsed,passes,expected):
    assert needs_pass(elapsed,passes)==expected


def test_duration_budget_and_invalid_pass():
    assert HOLD_SECONDS*20==300
    with pytest.raises(ValueError): pass_path([0,0],[1,1],0)
