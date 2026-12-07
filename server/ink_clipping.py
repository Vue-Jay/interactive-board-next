"""Deterministic circular clipping of a polyline, preserving boundary intersections."""
from __future__ import annotations

import math


def clip_circle(points, center, radius, max_fragments=32, max_points=500_000):
    """Return surviving ordered polylines, or None for a no-op.

    Circle is in world coordinates and includes half the stroke width.
    Segment intervals are calculated using a unit direction and perpendicular
    distance rather than a poorly conditioned quadratic discriminant.
    Tangency without positive-length overlap is a no-op on nonzero segments.
    """
    cx,cy=center
    rr=radius*radius
    def inside(p):
        return (p[0]-cx)**2+(p[1]-cy)**2 < rr
    if len(points)==1:
        return [] if inside(points[0]) else None
    runs=[]
    run=[]
    changed=False
    count=0
    def add(p):
        nonlocal count
        if not run or run[-1]!=p:
            run.append(p)
            count+=1
            if count>max_points:
                raise ValueError("cut_point_capacity")
    def flush():
        nonlocal run
        if run:
            runs.append(run)
            if len(runs)>max_fragments:
                raise ValueError("cut_fragment_capacity")
            run=[]
    for a,b in zip(points,points[1:]):
        dx,dy=b[0]-a[0],b[1]-a[1]
        length=math.hypot(dx,dy)
        if length==0:
            if inside(a):
                changed=True
                flush()
            else:
                add(a)
            continue
        ux,uy=dx/length,dy/length
        vx,vy=cx-a[0],cy-a[1]
        along=vx*ux+vy*uy
        perpendicular=vx*uy-vy*ux
        margin=rr-perpendicular*perpendicular
        if margin<=0:
            add(a)
            add(b)
            continue
        span=math.sqrt(margin)
        lo=max(0.0,along-span)
        hi=min(length,along+span)
        if hi<=lo:
            add(a)
            add(b)
            continue
        changed=True
        if lo>0:
            add(a)
            add((a[0]+ux*lo,a[1]+uy*lo))
        flush()
        if hi<length:
            add((a[0]+ux*hi,a[1]+uy*hi))
            add(b)
    flush()
    return runs if changed else None
