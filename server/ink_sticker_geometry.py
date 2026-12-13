"""Read-only pilot validation of normalized sticker-local geometry.

IDs are scoped to their containing sticker, never standalone journal IDs.
Coordinates outside the paper are valid: resizing preserves those strokes.
"""
import math
import re

IDENT = re.compile(r"[A-Za-z0-9_-]{1,128}\Z")
COLOR = re.compile(r"#[a-fA-F0-9]{6}\Z")
MAX_POINTS = 500_000
MAX_WORLD = 10_000_000


def finite(value):
    return type(value) in (int,float) and -1e9 < value < 1e9


def sticker_point_count(item):
    nested=item.get("stickerInk")
    if nested is None:
        return 0
    if item.get("kind")!="sticky" or not isinstance(nested,list):
        raise ValueError("pilot_invalid_sticker_ink")
    if not nested:
        return 0
    x,y,w,h=(item.get(k) for k in ("x","y","width","height"))
    angle=item.get("rotation",0)
    if angle is None:
        angle=0
    if (not all(finite(v) for v in (x,y,w,h,angle)) or min(w,h)<=0 or abs(angle)>36000):
        raise ValueError("pilot_invalid_sticker_ink")
    c,s=math.cos(angle*math.pi/180),math.sin(angle*math.pi/180)
    cx,cy=x+w/2,y+h/2
    count=0
    seen=set()
    for ink in nested:
        if not isinstance(ink,dict):
            raise ValueError("pilot_invalid_sticker_ink")
        key,kind,color,weight,points=(ink.get(k) for k in ("id","kind","color","weight","points"))
        if (not isinstance(key,str) or not IDENT.fullmatch(key) or key in seen
                or kind not in ("pen","marker") or not isinstance(color,str) or not COLOR.fullmatch(color)
                or not finite(weight) or weight<=0 or not isinstance(points,list) or not points
                or count+len(points)>MAX_POINTS):
            raise ValueError("pilot_invalid_sticker_ink")
        seen.add(key)
        radius=weight*min(w,h)/2
        if not 0<radius<=MAX_WORLD:
            raise ValueError("pilot_invalid_sticker_ink")
        for p in points:
            if not isinstance(p,dict) or not all(finite(p.get(k)) for k in ("x","y")):
                raise ValueError("pilot_invalid_sticker_ink")
            dx,dy=p["x"]*w-w/2,p["y"]*h-h/2
            wx,wy=cx+dx*c-dy*s,cy+dx*s+dy*c
            if max(abs(wx),abs(wy))+radius>MAX_WORLD:
                raise ValueError("pilot_invalid_sticker_ink")
        count+=len(points)
    return count
