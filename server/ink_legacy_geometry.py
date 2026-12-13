"""Coordinate conversion for legacy item-local ink (ViewerInkLayer pivot)."""
import math


def bounded_number(value, lower, upper):
    return type(value) in (int, float) and lower <= value <= upper


def legacy_world_points(item, *, remaining_points, max_coordinate):
    x, y, width, height = (item.get(k) for k in ("x", "y", "width", "height"))
    if (not all(bounded_number(v, -1e9, 1e9) for v in (x,y,width,height))
            or width <= 0 or height <= 0):
        raise ValueError("invalid_legacy_ink_box")
    angle = item.get("rotation", 0)
    if not bounded_number(angle, -36000, 36000):
        raise ValueError("invalid_legacy_ink_rotation")
    raw = item.get("points")
    if not isinstance(raw, list) or not raw or len(raw) > remaining_points:
        raise ValueError("legacy_ink_point_capacity")
    cx, cy = x + width/2, y + height/2
    if angle:
        radians = angle * math.pi / 180
        c, s = math.cos(radians), math.sin(radians)
    points = []
    for point in raw:
        if not isinstance(point, dict) or not all(bounded_number(point.get(k), -1e9, 1e9) for k in ("x","y")):
            raise ValueError("invalid_legacy_ink_point")
        px, py = x + point["x"], y + point["y"]
        if angle:
            dx, dy = px-cx, py-cy
            px, py = cx+dx*c-dy*s, cy+dx*s+dy*c
        if not all(bounded_number(v, -max_coordinate, max_coordinate) for v in (px,py)):
            raise ValueError("legacy_ink_world_bounds")
        points.append([px,py])
    return points
