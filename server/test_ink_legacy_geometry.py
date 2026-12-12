import pytest
from ink_legacy_geometry import legacy_world_points


def points(**fields):
    item={"x":10,"y":20,"width":20,"height":10,
          "points":[{"x":0,"y":0},{"x":20,"y":10}],**fields}
    return legacy_world_points(item,remaining_points=2,max_coordinate=10_000_000)


@pytest.mark.parametrize("angle,expected",[
    (0,[(10,20),(30,30)]),(90,[(25,15),(15,35)]),
    (-90,[(15,35),(25,15)]),(180,[(30,30),(10,20)]),
    (360,[(10,20),(30,30)]),
])
def test_box_center_rotation(angle,expected):
    for result,wanted in zip(points(rotation=angle),expected):
        assert result==pytest.approx(wanted,abs=1e-10)


@pytest.mark.parametrize("fields,reason",[
    ({"width":0},"invalid_legacy_ink_box"),
    ({"rotation":True},"invalid_legacy_ink_rotation"),
    ({"points":[]},"legacy_ink_point_capacity"),
    ({"points":[{"x":0,"y":0}]*3},"legacy_ink_point_capacity"),
    ({"points":[{"x":float("nan"),"y":0}]},"invalid_legacy_ink_point"),
    ({"x":10000001},"legacy_ink_world_bounds"),
])
def test_bad_points_and_boxes_fail_closed(fields,reason):
    with pytest.raises(ValueError,match=reason):
        points(**fields)


def test_fractional_coordinates_no_rounding_and_dot():
    assert points(x=0.125,y=-0.25,points=[{"x":0.000125,"y":0.00025}])==[[0.125125,-0.24975]]
