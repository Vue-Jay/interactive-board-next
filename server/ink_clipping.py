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


def _circle_interval(a, unit, length, center, radius):
    ux,uy=unit
    vx,vy=center[0]-a[0],center[1]-a[1]
    along=vx*ux+vy*uy
    perpendicular=vx*uy-vy*ux
    margin=radius*radius-perpendicular*perpendicular
    if margin<=0:
        return None
    span=math.sqrt(margin)
    lo,hi=max(0.0,along-span),min(length,along+span)
    return (lo,hi) if hi>lo else None


def _strip_interval(a,unit,length,start,end,radius):
    # Intersect open rectangle interior with segment, using two slabs in
    # coordinates aligned to the eraser trajectory.
    dx,dy=end[0]-start[0],end[1]-start[1]
    axis_len=math.hypot(dx,dy)
    ex,ey=dx/axis_len,dy/axis_len
    vx,vy=a[0]-start[0],a[1]-start[1]
    ux,uy=unit
    lo,hi=0.0,length
    for value,slope,lower,upper in (
        (vx*ex+vy*ey,ux*ex+uy*ey,0,axis_len),
        (-vx*ey+vy*ex,-ux*ey+uy*ex,-radius,radius),
    ):
        if slope==0:
            # At the two end seams the circular caps cover the interior.
            if not lower<=value<=upper or (lower<0 and value in (lower,upper)):
                return None
            continue
        x,y=(lower-value)/slope,(upper-value)/slope
        lo,hi=max(lo,min(x,y)),min(hi,max(x,y))
        if hi<=lo:
            return None
    return lo,hi


def clip_capsule(points,start,end,radius,max_fragments=32,max_points=500_000):
    """Clip the entire swept disk between consecutive eraser samples.

    A capsule is convex: intersection with each ink segment is a single
    interval, the union of the rectangle and its circular caps. Runtime is
    linear in this stroke's point count, independent of eraser travel distance.
    Zero-distance motion preserves the existing circle algorithm exactly.
    """
    if start==end:
        return clip_circle(points,start,radius,max_fragments,max_points)
    dx,dy=end[0]-start[0],end[1]-start[1]
    length=math.hypot(dx,dy)
    ex,ey=dx/length,dy/length
    def inside(p):
        vx,vy=p[0]-start[0],p[1]-start[1]
        along=max(0,min(length,vx*ex+vy*ey))
        return (vx-along*ex)**2+(vy-along*ey)**2<radius*radius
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
        x,y=b[0]-a[0],b[1]-a[1]
        seg=math.hypot(x,y)
        if seg==0:
            if inside(a):
                changed=True
                flush()
            else:
                add(a)
            continue
        unit=(x/seg,y/seg)
        intervals=[part for part in (
            _circle_interval(a,unit,seg,start,radius),
            _circle_interval(a,unit,seg,end,radius),
            _strip_interval(a,unit,seg,start,end,radius),
        ) if part is not None]
        if not intervals:
            add(a)
            add(b)
            continue
        lo=min(part[0] for part in intervals)
        hi=max(part[1] for part in intervals)
        changed=True
        ux,uy=unit
        if lo>0:
            add(a)
            add((a[0]+ux*lo,a[1]+uy*lo))
        flush()
        if hi<seg:
            add((a[0]+ux*hi,a[1]+uy*hi))
            add(b)
    flush()
    return runs if changed else None


def hits_capsule(points,start,end,radius):
    """Strict swept-disk hit, without fragments or normalized directions.

    Use identical double operations to the TS hit test. In particular a
    tangent endpoint is not a hit due to hypot/sqrt rounding differences.
    """
    start,end=tuple(map(float,start)),tuple(map(float,end))
    radius=float(radius)
    rr=radius*radius
    def near(p,a,b):
        dx,dy=b[0]-a[0],b[1]-a[1]
        vx,vy=p[0]-a[0],p[1]-a[1]
        length=dx*dx+dy*dy
        along=vx*dx+vy*dy
        if along<=0:
            return vx*vx+vy*vy<rr
        if along>=length:
            x,y=p[0]-b[0],p[1]-b[1]
            return x*x+y*y<rr
        cross=vx*dy-vy*dx
        return cross*cross<rr*length
    def side(a,b,p):
        return (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])
    def opposite(a,b):
        return (a<0<b) or (b<0<a)
    if not points:
        return False
    a=tuple(map(float,points[0]))
    if near(a,start,end):
        return True
    for raw in points[1:]:
        b=tuple(map(float,raw))
        if near(b,start,end) or near(start,a,b) or near(end,a,b):
            return True
        if (opposite(side(a,b,start),side(a,b,end))
                and opposite(side(start,end,a),side(start,end,b))):
            return True
        a=b
    return False
