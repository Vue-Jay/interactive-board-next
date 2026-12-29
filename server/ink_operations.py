"""Deterministic replay core for the proposed durable ink operation stream.

NOT a socket handler or authorization layer. Only already authorized and
persisted operations may enter apply_confirmed. The future durable store must
assign contiguous board sequences and deduplicate op_id transactionally.
The existing board document protocol remains the sole production writer.
"""
from __future__ import annotations

from dataclasses import dataclass, replace
import re
from typing import Any
from ink_clipping import clip_circle, clip_capsule, hits_capsule
import math

MAX_PACKET_POINTS = 200
MAX_RESHAPE_POINTS = 6200
MAX_BOARD_POINTS = 500_000
MAX_LIVE_STROKES = 10_000
MAX_ARCHIVED_POINTS = 500_000
MAX_FRAGMENTS = 32
MAX_INK_MASKS = 256
# One path is a connected, constant-radius strip of up to 16 exact capsules.
# Isolated cuts still cost one mask each, including after a transform.
MASK_PATH_SEGMENTS = 16


def mask_paths(masks):
    paths = []
    for x,y,u,v,r in masks:
        if (paths and len(paths[-1])<MASK_PATH_SEGMENTS+2 and paths[-1][0]==r
                and paths[-1][-1]==(x,y)):
            paths[-1].append((u,v))
        else:
            paths.append([r,(x,y),(u,v)])
    return paths

# A gesture shares the client's retained-identity budget across its roots.
# This bound applies to each validated closure, independently of packet size.
MAX_UNDO_TREE_NODES = 2048
MAX_COORDINATE = 10_000_000
MAX_SEQUENCE = (1 << 53) - 1
_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
_COLOR = re.compile(r"#[a-fA-F0-9]{6}")

Point = tuple[int | float, int | float]
Bounds = tuple[int | float, int | float, int | float, int | float]


class InvalidInkOperation(ValueError):
    """Invalid structural or replay precondition; state has not changed."""


def _identifier(value: Any) -> bool:
    return isinstance(value, str) and _ID.fullmatch(value) is not None


def _integer(value: Any, minimum: int, maximum: int) -> bool:
    return type(value) is int and minimum <= value <= maximum


def _number(value: Any, lower: float, upper: float) -> bool:
    # Exclude bool, NaN and infinity; range check avoids converting huge ints.
    return type(value) in (int, float) and lower <= value <= upper


def _points(value: Any) -> tuple[Point, ...]:
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_PACKET_POINTS:
        raise InvalidInkOperation("invalid_points")
    result = []
    for point in value:
        if (not isinstance(point, list) or len(point) != 2 or
                not all(_number(v, -MAX_COORDINATE, MAX_COORDINATE) for v in point)):
            raise InvalidInkOperation("invalid_point")
        result.append((point[0], point[1]))
    return tuple(result)


@dataclass(frozen=True, slots=True)
class InkStyle:
    kind: str
    color: str
    weight: int | float
    # Capsule masks use the stroke's raw coordinate system and never include
    # the stroke width: they subtract exactly the visible eraser footprint.
    masks: tuple[tuple[float, float, float, float, float], ...] = ()

    def __post_init__(self):
        raw=self.masks
        if not isinstance(raw,(list,tuple)) or len(raw)>MAX_INK_MASKS*MASK_PATH_SEGMENTS:
            raise InvalidInkOperation("ink_mask_capacity")
        masks=[]
        for entry in raw:
            if (not isinstance(entry,(tuple,list)) or len(entry)!=5
                    or not all(_number(v,-3*MAX_COORDINATE,3*MAX_COORDINATE) for v in entry[:4])
                    or not _number(entry[4],0,10000) or entry[4]==0):
                raise InvalidInkOperation("invalid_ink_mask")
            masks.append(tuple(entry))
        if len(masks)>MAX_INK_MASKS and len(mask_paths(masks))>MAX_INK_MASKS:
            raise InvalidInkOperation("ink_mask_capacity")
        object.__setattr__(self,"masks",tuple(masks))


def style_payload(style: InkStyle) -> dict:
    return {"kind":style.kind,"color":style.color,"weight":style.weight,
            **({"masks":[list(m) for m in style.masks]} if style.masks else {})}


def stored_style(style: InkStyle) -> dict:
    """Pack shared endpoints once. The public style remains a flat list."""
    if len(style.masks)<2:
        return style_payload(style)
    paths=mask_paths(style.masks)
    if len(paths)==len(style.masks):
        return style_payload(style)
    return {"kind":style.kind,"color":style.color,"weight":style.weight,"maskPaths":paths}


def unpack_style(data):
    if "maskPaths" not in data:
        return data
    data=dict(data)
    paths=data.pop("maskPaths")
    if "masks" in data or not isinstance(paths,list) or not 1<=len(paths)<=MAX_INK_MASKS:
        raise InvalidInkOperation("invalid_mask_paths")
    masks=[]
    for path in paths:
        if (not isinstance(path,list) or not 3<=len(path)<=MASK_PATH_SEGMENTS+2 or
                any(not isinstance(p,(tuple,list)) or len(p)!=2 for p in path[1:])):
            raise InvalidInkOperation("invalid_mask_path")
        masks.extend([*a,*b,path[0]] for a,b in zip(path[1:],path[2:]))
    return {**data,"masks":masks}


def _ink_style(kind, color, weight, masks=()) -> InkStyle:
    # One style contract for wire operations and persisted checkpoints.
    if (kind not in ("pen", "marker") or not isinstance(color,str)
            or not _COLOR.fullmatch(color) or not _number(weight,0,100) or weight==0):
        raise InvalidInkOperation("invalid_style")
    return InkStyle(kind,color,weight,masks)


@dataclass(frozen=True, slots=True)
class InkOperation:
    op_id: str
    stroke_id: str
    generation: int
    kind: str
    offset: int | None = None
    points: tuple[Point, ...] = ()
    style: InkStyle | None = None
    fragments: tuple[tuple[str, int, int], ...] = ()
    shift: Point | None = None
    radius: float | None = None
    child_ids: tuple[str, ...] = ()
    sweep_end: Point | None = None
    angle: int | None = None
    descendants: tuple[str, ...] = ()
    area: bool = False
    via: tuple[Point,...] = ()


def parse_ink_operation(frame: Any) -> InkOperation:
    """Parse untrusted geometry, never actor/role/author/sequence.

    The next transport layer must authenticate and authorize the operation
    before its durable append. A caller cannot declare its own server version.
    """
    if not isinstance(frame, dict):
        raise InvalidInkOperation("invalid_frame")
    kind = frame.get("type")
    if not isinstance(kind, str):
        raise InvalidInkOperation("invalid_type")
    common = {"type", "op_id", "stroke_id", "generation"}
    extra = {
        "begin": {"kind", "color", "weight", "points"},
        "append": {"offset", "points"},
        "finish": {"offset"},
        "erase": set(),
        "split": {"offset", "fragments"},
        "translate": {"dx", "dy"},
        "reshape": {"points", "translation", "rotation", "kind", "color", "weight"},
        "restore": {"erased_generation"},
        "cut_circle": {"offset", "x", "y", "radius", "children"},
        "cut_sweep": {"offset", "x", "y", "end_x", "end_y", "radius", "children"},
        "cut_whole": {"offset", "x", "y", "end_x", "end_y", "radius", "children"},
        "rotate": {"x", "y", "millidegrees"},
        "undo_cut": {"erased_generation"},
        "undo_cut_tree": {"erased_generation", "descendants"},
        "discard_undo": set(),
    }.get(kind)
    optional = ({"area"} if kind=="cut_sweep" and "area" in frame else
                {"masks"} if kind in ("begin","reshape") and "masks" in frame else set())
    via=()
    if "area" in optional and "via" in frame:
        optional.add("via")
        via=_points(frame["via"])
        if len(via)>=MASK_PATH_SEGMENTS:
            raise InvalidInkOperation("invalid_area_path")
    if extra is None or set(frame) != common | extra | optional:
        raise InvalidInkOperation("invalid_fields")
    if "area" in optional and frame["area"] is not True:
        raise InvalidInkOperation("invalid_area_eraser")
    if not _identifier(frame["op_id"]) or not _identifier(frame["stroke_id"]):
        raise InvalidInkOperation("invalid_id")
    if not _integer(frame["generation"], 1, MAX_SEQUENCE):
        raise InvalidInkOperation("invalid_generation")
    offset = frame.get("offset")
    if kind in ("append", "finish", "split", "cut_circle", "cut_sweep", "cut_whole") and not _integer(offset, 1, MAX_BOARD_POINTS):
        raise InvalidInkOperation("invalid_offset")
    style = None
    if kind == "begin":
        style = _ink_style(frame["kind"],frame["color"],frame["weight"],frame.get("masks",()))
    points = _points(frame["points"]) if kind in ("begin", "append") else ()
    fragments = ()
    shift = None
    radius = None
    child_ids = ()
    sweep_end = None
    angle = None
    descendants = ()
    if kind == "split":
        raw = frame["fragments"]
        if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_FRAGMENTS:
            raise InvalidInkOperation("invalid_fragments")
        ids = {frame["stroke_id"]}
        previous_end = -1
        parsed = []
        for fragment in raw:
            if (not isinstance(fragment, dict) or set(fragment) != {"id", "start", "end"}
                    or not _identifier(fragment["id"]) or fragment["id"] in ids
                    or not _integer(fragment["start"], 0, offset - 1)
                    or not _integer(fragment["end"], fragment["start"] + 1, offset)
                    or fragment["start"] <= previous_end):
                raise InvalidInkOperation("invalid_fragments")
            ids.add(fragment["id"])
            previous_end = fragment["end"]
            parsed.append((fragment["id"], fragment["start"], fragment["end"]))
        # At least one sample must be removed. Adjacent ranges are rejected;
        # they would create an artificial break in an untouched stroke.
        if sum(end-start for _,start,end in parsed) >= offset:
            raise InvalidInkOperation("empty_cut")
        fragments = tuple(parsed)
    elif kind == "reshape":
        raw = frame["points"]
        if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_RESHAPE_POINTS:
            raise InvalidInkOperation("invalid_points")
        points = tuple(p for start in range(0,len(raw),MAX_PACKET_POINTS)
                       for p in _points(raw[start:start+MAX_PACKET_POINTS]))
        style = _ink_style(frame["kind"],frame["color"],frame["weight"],frame.get("masks",()))
        delta = frame["translation"]
        angle = frame["rotation"]
        if (not isinstance(delta,list) or len(delta)!=2
                or not all(_number(v,-3*MAX_COORDINATE,3*MAX_COORDINATE) for v in delta)
                or not _integer(angle,0,359999)):
            raise InvalidInkOperation("invalid_transform")
        shift = tuple(delta)
        check_transform(_bounds(points),shift,angle)
    elif kind == "translate":
        if not all(_number(frame[k], -MAX_COORDINATE, MAX_COORDINATE) for k in ("dx", "dy")):
            raise InvalidInkOperation("invalid_translation")
        if frame["dx"] == 0 and frame["dy"] == 0:
            raise InvalidInkOperation("empty_translation")
        shift = (frame["dx"], frame["dy"])
    elif kind in ("cut_circle","cut_sweep","cut_whole"):
        if (not all(_number(frame[k],-MAX_COORDINATE,MAX_COORDINATE) for k in ("x","y"))
                or not _number(frame["radius"],0,10000) or frame["radius"]==0):
            raise InvalidInkOperation("invalid_cut_circle")
        children=frame["children"]
        if (not isinstance(children,list) or len(children)>MAX_FRAGMENTS
                or any(not _identifier(key) or key==frame["stroke_id"] for key in children)
                or len(set(children))!=len(children)):
            raise InvalidInkOperation("invalid_fragments")
        shift=(frame["x"],frame["y"])
        radius=frame["radius"]
        child_ids=tuple(children)
        if kind=="cut_whole" and children:
            raise InvalidInkOperation("invalid_whole_children")
        if kind in ("cut_sweep","cut_whole"):
            if not all(_number(frame[k],-MAX_COORDINATE,MAX_COORDINATE) for k in ("end_x","end_y")):
                raise InvalidInkOperation("invalid_cut_sweep")
            sweep_end=(frame["end_x"],frame["end_y"])
    elif kind=="rotate":
        if (not all(_number(frame[k],-MAX_COORDINATE,MAX_COORDINATE) for k in ("x","y"))
                or not _integer(frame["millidegrees"],-359999,359999) or frame["millidegrees"]==0):
            raise InvalidInkOperation("invalid_rotation")
        shift=(frame["x"],frame["y"])
        angle=frame["millidegrees"]
    elif kind in ("restore","undo_cut","undo_cut_tree"):
        if (not _integer(frame["erased_generation"], 1, MAX_SEQUENCE-1)
                or frame["generation"] != frame["erased_generation"] + 1):
            raise InvalidInkOperation("invalid_restore_generation")
        if kind=="undo_cut_tree":
            raw=frame["descendants"]
            if (not isinstance(raw,list) or not 1<=len(raw)<MAX_UNDO_TREE_NODES
                    or any(not _identifier(key) or key==frame["stroke_id"] for key in raw)
                    or len(set(raw))!=len(raw)):
                raise InvalidInkOperation("invalid_undo_tree")
            descendants=tuple(raw)
    return InkOperation(frame["op_id"], frame["stroke_id"], frame["generation"],
                        kind, offset, points, style, fragments, shift, radius, child_ids, sweep_end, angle, descendants, frame.get("area",False), via)


@dataclass(frozen=True, slots=True)
class PointChunk:
    # Immutable prefix chain: appending does not copy or revisit old points.
    previous: PointChunk | None
    points: tuple[Point, ...]


def _bounds(points: tuple[Point, ...]) -> Bounds:
    return (min(p[0] for p in points), min(p[1] for p in points),
            max(p[0] for p in points), max(p[1] for p in points))


@dataclass(frozen=True, slots=True)
class InkStroke:
    stroke_id: str
    generation: int
    author: str | None
    style: InkStyle
    tail: PointChunk
    count: int
    bounds: Bounds
    finished: bool = False
    translation: Point = (0, 0)
    rotation: int = 0

    def raw_points(self) -> list[Point]:
        # Materialize only at a snapshot/export boundary, not on append.
        chunks = []
        chunk = self.tail
        while chunk is not None:
            chunks.append(chunk.points)
            chunk = chunk.previous
        return [point for points in reversed(chunks) for point in points]

    def all_points(self) -> list[Point]:
        return world_points(self.raw_points(),self.translation,self.rotation)


def point_chain(points: list[Point]) -> PointChunk:
    tail = None
    for start in range(0,len(points),MAX_PACKET_POINTS):
        tail = PointChunk(tail,tuple(points[start:start+MAX_PACKET_POINTS]))
    assert tail is not None
    return tail


def _snapshot_geometry(points: list[Any]) -> tuple[PointChunk,Bounds]:
    """Validate once and construct immutable chunks plus exact raw bounds.

    Checkpoint points may be lists or tuples (in-memory snapshots); the
    untrusted wire parser deliberately keeps its list-only contract.
    Strict comparisons preserve the first extremum's numeric representation,
    including signed zero and int/float ties, just like min/max before.
    """
    tail=None
    pending=[]
    first=True
    left=top=right=bottom=0
    for point in points:
        if not isinstance(point,(list,tuple)) or len(point)!=2:
            raise InvalidInkOperation("invalid_point")
        x,y=point
        if not _number(x,-MAX_COORDINATE,MAX_COORDINATE) or not _number(y,-MAX_COORDINATE,MAX_COORDINATE):
            raise InvalidInkOperation("invalid_point")
        if first:
            left=right=x
            top=bottom=y
            first=False
        else:
            if x<left: left=x
            if x>right: right=x
            if y<top: top=y
            if y>bottom: bottom=y
        pending.append((x,y))
        if len(pending)==MAX_PACKET_POINTS:
            tail=PointChunk(tail,tuple(pending))
            pending=[]
    if pending:
        tail=PointChunk(tail,tuple(pending))
    assert tail is not None
    return tail,(left,top,right,bottom)


def translated_bounds(raw: Bounds, shift: Point) -> Bounds:
    dx,dy = shift
    result = (raw[0]+dx,raw[1]+dy,raw[2]+dx,raw[3]+dy)
    if not all(_number(v,-MAX_COORDINATE,MAX_COORDINATE) for v in result):
        raise InvalidInkOperation("translation_out_of_bounds")
    return result


def next_translation(bounds: Bounds, current: Point, delta: Point) -> Point:
    shift = (current[0]+delta[0],current[1]+delta[1])
    translated_bounds(bounds,shift)
    return shift


def rotation_components(angle):
    # Exact quarter-turns prevent drift on the common 90-degree operations.
    if angle%90000==0:
        return ((1,0),(0,1),(-1,0),(0,-1))[(angle//90000)%4]
    radians=math.radians(angle/1000)
    return math.cos(radians),math.sin(radians)


def world_points(points,shift,angle):
    dx,dy=shift
    if not angle:
        return [(x+dx,y+dy) for x,y in points] if dx or dy else points
    c,s=rotation_components(angle)
    return [(c*x-s*y+dx,s*x+c*y+dy) for x,y in points]


def check_transform(bounds,shift,angle):
    # Conservative bounding rectangle; constant cost, never loads point rows.
    a,b,c,d=bounds
    corners=world_points([(a,b),(a,d),(c,b),(c,d)],shift,angle)
    if not all(_number(v,-MAX_COORDINATE,MAX_COORDINATE) for point in corners for v in point):
        raise InvalidInkOperation("translation_out_of_bounds")


def next_transform(bounds,shift,angle,op):
    assert op.shift is not None
    if op.kind=="translate":
        updated=(shift[0]+op.shift[0],shift[1]+op.shift[1])
    else:
        assert op.angle is not None
        px,py=op.shift
        c,s=rotation_components(op.angle)
        dx,dy=shift[0]-px,shift[1]-py
        updated=(c*dx-s*dy+px,s*dx+c*dy+py)
        angle=(angle+op.angle)%360000
    check_transform(bounds,updated,angle)
    return updated,angle


def transform_masks(style,shift,angle):
    if not style.masks or (not angle and not any(shift)):
        return style.masks
    transformed=[]
    for x1,y1,x2,y2,r in style.masks:
        a,b=world_points([(x1,y1),(x2,y2)],shift,angle)
        transformed.append((*a,*b,r))
    return tuple(transformed)


def cut_style(style,translation,rotation,op,run):
    masks=transform_masks(style,translation,rotation)
    if op.area:
        a=op.shift
        for b in (*op.via,op.sweep_end):
            mask=(*a,*b,op.radius)
            a=b
            if mask in masks:
                continue
            last=masks[-1] if masks else None
            x,y,u,v,r=mask
            if last and last[4]==r and last[2:4]==(x,y):
                dx,dy,ex,ey=x-last[0],y-last[1],u-x,v-y
                if dx*ey==dy*ex and dx*ex+dy*ey>=0:
                    masks=(*masks[:-1],(last[0],last[1],u,v,r))
                else:
                    masks=(*masks,mask)
            else:
                masks=(*masks,mask)
    # A moving cut must not copy every old, distant cut onto each remaining
    # child. Drop only capsules whose bounding box cannot touch its brush.
    if masks:
        left,top,right,bottom=_bounds(tuple(run))
        pad=style.weight/2+1e-7
        masks=tuple(m for m in masks if
            max(m[0],m[2])+m[4]>=left-pad and min(m[0],m[2])-m[4]<=right+pad and
            max(m[1],m[3])+m[4]>=top-pad and min(m[1],m[3])-m[4]<=bottom+pad)
    return replace(style,masks=masks)


def circle_children(world,style,op):
    assert op.shift is not None and op.radius is not None
    if op.area:
        assert op.sweep_end is not None
        if op.via and (op.radius>style.weight/2 or len(world)>MAX_BOARD_POINTS//(1+len(op.via))):
            raise InvalidInkOperation("invalid_area_path")
        a=op.shift
        for b in (*op.via,op.sweep_end):
            if not hits_capsule(world,a,b,op.radius+style.weight/2):
                raise InvalidInkOperation("empty_cut")
            a=b
        # Only remove centreline intervals when the whole cross-section is
        # covered. Remaining fragments receive the exact capsule mask, including
        # asymmetric notches and round caps. Old journal records keep old rules.
        inner=op.radius-style.weight/2
        runs=clip_capsule(world,op.shift,op.sweep_end,inner,MAX_FRAGMENTS,MAX_BOARD_POINTS) if inner>0 else None
        if runs is None:
            runs=[world]
        if len(runs)!=len(op.child_ids):
            raise InvalidInkOperation("cut_child_count")
        return list(zip(op.child_ids,runs))
    if op.kind=="cut_whole":
        assert op.sweep_end is not None
        if not hits_capsule(world,op.shift,op.sweep_end,op.radius+style.weight/2):
            raise InvalidInkOperation("empty_cut")
        return []
    try:
        radius=op.radius+style.weight/2
        runs=(clip_capsule(world,op.shift,op.sweep_end,radius,MAX_FRAGMENTS,MAX_BOARD_POINTS)
              if op.sweep_end is not None else clip_circle(world,op.shift,radius,MAX_FRAGMENTS,MAX_BOARD_POINTS))
    except ValueError as exc:
        raise InvalidInkOperation(str(exc)) from exc
    if runs is None:
        raise InvalidInkOperation("empty_cut")
    if len(runs)!=len(op.child_ids):
        raise InvalidInkOperation("cut_child_count")
    return list(zip(op.child_ids,runs))


class InkReplay:
    """Per-board, single-writer replay of confirmed ink operations.

    Whole-erase and geometric-cut undo are restricted to the erasing
    actor. New generations invalidate delayed commands. Explicit discard
    releases archived geometry but retains the identity tombstone.
    Stickers, generic objects and production authorization remain external.
    """

    def __init__(self) -> None:
        self.layout = None
        self.sequence = 0
        self.point_count = 0
        self._strokes: dict[str, InkStroke] = {}
        self._tombstones: dict[str, int] = {}
        self._archive: dict[str, tuple[str, InkStroke]] = {}
        self.archived_points = 0
        self._shared_points = {}
        self._cut_children: dict[str, tuple[str,...]] = {}

    def _retain(self,actor,stroke):
        raw=tuple(stroke.raw_points())
        entry=self._shared_points.get(raw)
        if entry is None:
            if self.archived_points+stroke.count>MAX_ARCHIVED_POINTS:
                raise InvalidInkOperation("archive_capacity")
            self.archived_points+=stroke.count
            entry=self._shared_points[raw]=[stroke.tail,0]
        entry[1]+=1
        self._archive[stroke.stroke_id]=(actor,replace(stroke,tail=entry[0]))

    def _release(self,key):
        _,stroke=self._archive.pop(key)
        raw=tuple(stroke.raw_points())
        entry=self._shared_points[raw]
        entry[1]-=1
        if entry[1]==0:
            del self._shared_points[raw]
            self.archived_points-=stroke.count

    def get(self, stroke_id: str) -> InkStroke | None:
        return self._strokes.get(stroke_id)

    def apply_confirmed(self, sequence: int, actor: str, op: InkOperation) -> None:
        """Replay a validated durable record; no authorization is implied."""
        if not _integer(sequence, 1, MAX_SEQUENCE) or sequence != self.sequence + 1:
            raise InvalidInkOperation("sequence_gap_or_duplicate")
        if not _identifier(actor):
            raise InvalidInkOperation("invalid_trusted_actor")
        current = self._strokes.get(op.stroke_id)
        if op.kind == "begin":
            if current is not None or op.stroke_id in self._tombstones or op.generation != 1:
                raise InvalidInkOperation("stroke_identity_conflict")
            if len(self._strokes) >= MAX_LIVE_STROKES or self.point_count + len(op.points) > MAX_BOARD_POINTS:
                raise InvalidInkOperation("ink_capacity")
            if op.style is None or not op.points:
                raise InvalidInkOperation("invalid_begin")
            self._strokes[op.stroke_id] = InkStroke(
                op.stroke_id, op.generation, actor, op.style, PointChunk(None, op.points),
                len(op.points), _bounds(op.points))
            self.point_count += len(op.points)
        elif op.kind == "discard_undo":
            archived=self._archive.get(op.stroke_id)
            if (current is not None or archived is None or archived[0]!=actor
                    or self._tombstones.get(op.stroke_id)!=op.generation):
                raise InvalidInkOperation("discard_not_allowed")
            self._release(op.stroke_id)
            self._cut_children.pop(op.stroke_id,None)
        elif op.kind in ("restore","undo_cut","undo_cut_tree"):
            archived = self._archive.get(op.stroke_id)
            if (current is not None or archived is None or archived[0] != actor
                    or self._tombstones.get(op.stroke_id) != op.generation-1):
                raise InvalidInkOperation("restore_not_allowed")
            old = archived[1]
            lineage=self._cut_children.get(op.stroke_id)
            if (op.kind!="restore")!=(lineage is not None):
                raise InvalidInkOperation("restore_not_allowed")
            children=[]
            consumed=[]
            requested=set(op.descendants)
            seen={op.stroke_id}
            todo=list(reversed(lineage or ()))
            # Exactly the archived cut descendants named by this gesture
            # may be consumed. No automatic traversal of a later cut, even
            # when it was performed by the same actor.
            while todo:
                key=todo.pop()
                if key in seen or len(seen)>=MAX_UNDO_TREE_NODES:
                    raise InvalidInkOperation("undo_tree_capacity_or_cycle")
                seen.add(key)
                child=self._strokes.get(key)
                if key not in requested:
                    if child is None or child.generation!=1 or not child.finished or child.author!=old.author:
                        raise InvalidInkOperation("cut_descendant_changed")
                    children.append(child)
                    continue
                entry=self._archive.get(key)
                branch=self._cut_children.get(key)
                if (child is not None or entry is None or entry[0]!=actor or branch is None
                        or self._tombstones.get(key)!=1 or entry[1].generation!=1
                        or not entry[1].finished or entry[1].author!=old.author):
                    raise InvalidInkOperation("cut_descendant_changed")
                consumed.append(key)
                todo.extend(reversed(branch))
            if set(consumed)!=requested:
                raise InvalidInkOperation("invalid_undo_tree")
            removed=sum(child.count for child in children)
            if len(self._strokes)-len(children)+1>MAX_LIVE_STROKES or self.point_count-removed+old.count>MAX_BOARD_POINTS:
                raise InvalidInkOperation("ink_capacity")
            for child in children:
                del self._strokes[child.stroke_id]
                self._tombstones[child.stroke_id]=child.generation
            self.point_count-=removed
            for key in consumed:
                self._release(key)
                del self._cut_children[key]
                # Tombstone remains permanently: no old append/cut or
                # duplicate begin can resurrect a consumed descendant.
            self._cut_children.pop(op.stroke_id,None)
            self._strokes[op.stroke_id] = replace(old,generation=op.generation,finished=True)
            self._release(op.stroke_id)
            del self._tombstones[op.stroke_id]
            self.point_count += old.count
        else:
            if current is None or current.generation != op.generation:
                raise InvalidInkOperation("missing_or_stale_stroke")
            if op.kind in ("append", "finish"):
                if current.author != actor:
                    raise InvalidInkOperation("wrong_stroke_author")
                if current.finished or op.offset != current.count:
                    raise InvalidInkOperation("stroke_offset_or_finished")
                if op.kind == "append":
                    if not op.points:
                        raise InvalidInkOperation("invalid_append")
                    if self.point_count + len(op.points) > MAX_BOARD_POINTS:
                        raise InvalidInkOperation("ink_capacity")
                    a, b, c, d = current.bounds
                    x, y, z, w = _bounds(op.points)
                    self._strokes[op.stroke_id] = InkStroke(
                        current.stroke_id, current.generation, current.author, current.style,
                        PointChunk(current.tail, op.points), current.count + len(op.points),
                        (min(a, x), min(b, y), max(c, z), max(d, w)))
                    self.point_count += len(op.points)
                else:
                    self._strokes[op.stroke_id] = InkStroke(
                        current.stroke_id, current.generation, current.author, current.style,
                        current.tail, current.count, current.bounds, True)
            elif op.kind == "reshape":
                if (not current.finished or current.generation >= MAX_SEQUENCE or current.count != len(op.points)
                        or current.style.kind != op.style.kind
                        or bool(current.style.masks)!=bool(op.style.masks)):
                    raise InvalidInkOperation("reshape_not_allowed")
                self._strokes[op.stroke_id] = replace(current, generation=current.generation+1,
                    style=op.style,tail=point_chain(op.points),bounds=_bounds(op.points),
                    translation=op.shift,rotation=op.angle)
            elif op.kind in ("translate","rotate"):
                if not current.finished or current.generation >= MAX_SEQUENCE or op.shift is None:
                    raise InvalidInkOperation("translation_not_allowed")
                shift,angle=next_transform(current.bounds,current.translation,current.rotation,op)
                self._strokes[op.stroke_id] = replace(current,generation=current.generation+1,translation=shift,rotation=angle)
            elif op.kind in ("cut_circle","cut_sweep","cut_whole"):
                if op.offset!=current.count or (op.kind=="cut_whole" and not current.finished):
                    raise InvalidInkOperation("stroke_offset_or_finished")
                if any(key in self._strokes or key in self._tombstones for key in op.child_ids):
                    raise InvalidInkOperation("stroke_identity_conflict")
                fragments=circle_children(current.all_points(),current.style,op)
                if (len(self._strokes)-1+len(fragments)>MAX_LIVE_STROKES
                        or self.point_count-current.count+sum(len(points) for _,points in fragments)>MAX_BOARD_POINTS):
                    raise InvalidInkOperation("ink_capacity")
                children=[InkStroke(key,1,current.author,cut_style(current.style,current.translation,current.rotation,op,points),point_chain(points),
                                    len(points),_bounds(tuple(points)),True) for key,points in fragments]
                self._retain(actor,current)
                del self._strokes[op.stroke_id]
                self._tombstones[op.stroke_id]=current.generation
                self._cut_children[op.stroke_id]=op.child_ids
                self.point_count-=current.count
                for child in children:
                    self._strokes[child.stroke_id]=child
                    self.point_count+=child.count
            elif op.kind == "split":
                if op.offset != current.count:
                    raise InvalidInkOperation("stroke_offset_or_finished")
                if any(key in self._strokes or key in self._tombstones for key,_,_ in op.fragments):
                    raise InvalidInkOperation("stroke_identity_conflict")
                if len(self._strokes)-1+len(op.fragments) > MAX_LIVE_STROKES:
                    raise InvalidInkOperation("ink_capacity")
                world = current.all_points()
                children = []
                for key,start,end in op.fragments:
                    points = world[start:end]
                    children.append(InkStroke(key,1,current.author,replace(current.style,masks=transform_masks(current.style,current.translation,current.rotation)),point_chain(points),
                                              len(points),_bounds(tuple(points)),True))
                del self._strokes[op.stroke_id]
                self._tombstones[op.stroke_id] = current.generation
                self.point_count -= current.count
                for child in children:
                    self._strokes[child.stroke_id] = child
                    self.point_count += child.count
            elif op.kind == "erase":
                # Cross-author erasure is possible only after the external
                # admission layer checks existing board roles and object locks.
                self._retain(actor,current)
                del self._strokes[op.stroke_id]
                self._tombstones[op.stroke_id] = current.generation
                self.point_count -= current.count
            else:
                raise InvalidInkOperation("unsupported_operation")
        self.sequence = sequence

    @classmethod
    def from_snapshot(cls, snapshot: Any) -> InkReplay:
        """Restore a bounded persisted checkpoint, rejecting inconsistent data."""
        if (not isinstance(snapshot, dict) or set(snapshot)-{"layout"} not in (
                {"sequence", "strokes", "tombstones"}, {"sequence", "strokes", "tombstones", "archive"},
                {"sequence", "strokes", "tombstones", "archive", "cut_children"})
                or not _integer(snapshot["sequence"], 0, MAX_SEQUENCE)
                or not isinstance(snapshot["strokes"], list)
                or len(snapshot["strokes"]) > MAX_LIVE_STROKES
                or not isinstance(snapshot["tombstones"], dict)):
            raise InvalidInkOperation("invalid_snapshot")
        room = cls()
        room.sequence = snapshot["sequence"]
        if "layout" in snapshot:
            from ink_layout import validate_layout
            layout = snapshot["layout"]
            if (not isinstance(layout,dict) or set(layout)!={"revision","data"}
                    or not _integer(layout["revision"],1,room.sequence)):
                raise InvalidInkOperation("invalid_layout")
            validate_layout(layout["data"])
            room.layout = layout
        for key, generation in snapshot["tombstones"].items():
            if not _identifier(key) or not _integer(generation, 1, MAX_SEQUENCE):
                raise InvalidInkOperation("invalid_tombstone")
            room._tombstones[key] = generation
        for item in snapshot["strokes"]:
            if (not isinstance(item, dict) or set(item)-{"masks"} not in (
                    {"id", "generation", "author", "kind", "color", "weight", "points", "bounds", "finished"},
                    {"id", "generation", "author", "kind", "color", "weight", "points", "bounds", "finished", "translation"},
                    {"id", "generation", "author", "kind", "color", "weight", "points", "bounds", "finished", "translation","rotation"})
                    or not _identifier(item["id"])
                    or not (_identifier(item["author"]) or item["author"] is None and item["finished"] is True)
                    or not _integer(item["generation"], 1, MAX_SEQUENCE)
                    or item["id"] in room._strokes or item["id"] in room._tombstones
                    or type(item["finished"]) is not bool
                    or not isinstance(item["points"], list)
                    or not 1 <= len(item["points"]) <= MAX_BOARD_POINTS - room.point_count):
                raise InvalidInkOperation("invalid_snapshot_stroke")
            style = _ink_style(item["kind"],item["color"],item["weight"],item.get("masks",()))
            points = item["points"]
            tail,bounds = _snapshot_geometry(points)
            if (not isinstance(item["bounds"], (list, tuple)) or len(item["bounds"]) != 4
                    or any(not _number(v, -MAX_COORDINATE, MAX_COORDINATE) for v in item["bounds"])
                    or tuple(item["bounds"]) != bounds):
                raise InvalidInkOperation("invalid_snapshot_bounds")
            assert tail is not None and bounds is not None
            translation = item.get("translation",(0,0))
            if (not isinstance(translation,(list,tuple)) or len(translation)!=2
                    or not all(_number(v,-3*MAX_COORDINATE,3*MAX_COORDINATE) for v in translation)
                    or (any(translation) and not item["finished"])):
                raise InvalidInkOperation("invalid_snapshot_translation")
            rotation=item.get("rotation",0)
            if not _integer(rotation,0,359999) or (rotation and not item["finished"]):
                raise InvalidInkOperation("invalid_snapshot_rotation")
            check_transform(bounds,tuple(translation),rotation)
            room._strokes[item["id"]] = InkStroke(
                item["id"], item["generation"], item["author"], style, tail,
                len(points), bounds, item["finished"],tuple(translation),rotation)
            room.point_count += len(points)
        archive = snapshot.get("archive",{})
        if not isinstance(archive,dict):
            raise InvalidInkOperation("invalid_archive")
        for key,entry in archive.items():
            if (key not in room._tombstones or not isinstance(entry,dict)
                    or set(entry)!={"actor","stroke"} or not _identifier(entry["actor"])
                    or not isinstance(entry["stroke"],dict) or entry["stroke"].get("id")!=key
                    or entry["stroke"].get("generation")!=room._tombstones[key]):
                raise InvalidInkOperation("invalid_archive")
            item=unpack_style(entry["stroke"])
            if "pointSource" in item:
                source=item["pointSource"]
                if (not _identifier(source) or "points" in item or source not in archive
                        or not isinstance(archive[source],dict) or not isinstance(archive[source].get("stroke"),dict)
                        or "points" not in archive[source]["stroke"]):
                    raise InvalidInkOperation("invalid_archive_reference")
                item=dict(item)
                del item["pointSource"]
                item["points"]=archive[source]["stroke"]["points"]
            saved = cls.from_snapshot({"sequence":room.sequence,"strokes":[item],"tombstones":{}})
            stroke = saved.get(key)
            assert stroke is not None
            room._retain(entry["actor"],stroke)
        lineage=snapshot.get("cut_children",{})
        if not isinstance(lineage,dict):
            raise InvalidInkOperation("invalid_cut_lineage")
        for key,children in lineage.items():
            if (key not in room._archive or not isinstance(children,list) or len(children)>MAX_FRAGMENTS
                    or any(not _identifier(child) or child==key or
                           (child not in room._strokes and child not in room._tombstones) for child in children)
                    or len(set(children))!=len(children)):
                raise InvalidInkOperation("invalid_cut_lineage")
            room._cut_children[key]=tuple(children)
        if room.sequence == 0 and (room._strokes or room._tombstones):
            raise InvalidInkOperation("invalid_empty_snapshot")
        return room

    @staticmethod
    def _snapshot_stroke(s: InkStroke,*,archived=False) -> dict[str, Any]:
        return {"id":s.stroke_id,"generation":s.generation,"author":s.author,
                **(stored_style(s.style) if archived else style_payload(s.style)),
                "points":s.raw_points(),"bounds":s.bounds,"finished":s.finished,
                "translation":s.translation,"rotation":s.rotation}

    def snapshot(self) -> dict[str, Any]:
        archive, owners = {}, {}
        for key,(actor,stroke) in self._archive.items():
            item=self._snapshot_stroke(stroke,archived=True)
            owner=owners.setdefault(id(stroke.tail),key)
            if owner!=key:
                del item["points"]
                item["pointSource"]=owner
            archive[key]={"actor":actor,"stroke":item}
        return {
            **({"layout":self.layout} if self.layout else {}),
            "sequence":self.sequence,
            "strokes":[self._snapshot_stroke(s) for s in self._strokes.values()],
            "tombstones":dict(self._tombstones),
            "archive":archive,
            "cut_children":{key:list(children) for key,children in self._cut_children.items()},
        }

