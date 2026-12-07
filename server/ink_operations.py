"""Deterministic replay core for the proposed durable ink operation stream.

NOT a socket handler or authorization layer. Only already authorized and
persisted operations may enter apply_confirmed. The future durable store must
assign contiguous board sequences and deduplicate op_id transactionally.
The existing board document protocol remains the sole production writer.
"""
from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any

MAX_PACKET_POINTS = 200
MAX_BOARD_POINTS = 500_000
MAX_LIVE_STROKES = 10_000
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


@dataclass(frozen=True, slots=True)
class InkOperation:
    op_id: str
    stroke_id: str
    generation: int
    kind: str
    offset: int | None = None
    points: tuple[Point, ...] = ()
    style: InkStyle | None = None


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
    }.get(kind)
    if extra is None or set(frame) != common | extra:
        raise InvalidInkOperation("invalid_fields")
    if not _identifier(frame["op_id"]) or not _identifier(frame["stroke_id"]):
        raise InvalidInkOperation("invalid_id")
    if not _integer(frame["generation"], 1, MAX_SEQUENCE):
        raise InvalidInkOperation("invalid_generation")
    offset = frame.get("offset")
    if kind in ("append", "finish") and not _integer(offset, 1, MAX_BOARD_POINTS):
        raise InvalidInkOperation("invalid_offset")
    style = None
    if kind == "begin":
        if (frame["kind"] not in ("pen", "marker") or
                not isinstance(frame["color"], str) or not _COLOR.fullmatch(frame["color"]) or
                not _number(frame["weight"], 0, 100) or frame["weight"] == 0):
            raise InvalidInkOperation("invalid_style")
        style = InkStyle(frame["kind"], frame["color"], frame["weight"])
    points = _points(frame["points"]) if kind in ("begin", "append") else ()
    return InkOperation(frame["op_id"], frame["stroke_id"], frame["generation"],
                        kind, offset, points, style)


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
    author: str
    style: InkStyle
    tail: PointChunk
    count: int
    bounds: Bounds
    finished: bool = False

    def all_points(self) -> list[Point]:
        # Materialize only at a snapshot/export boundary, not on append.
        chunks = []
        chunk = self.tail
        while chunk is not None:
            chunks.append(chunk.points)
            chunk = chunk.previous
        return [point for points in reversed(chunks) for point in points]


class InkReplay:
    """Per-board, single-writer replay of confirmed ink operations.

    This subset deliberately has no restore, partial erase, transforms, or
    sticker operations yet. Unsupported operations fail closed; an erased ID
    cannot be started again. Tombstone retention/snapshot watermarks and
    persistent deduplication are prerequisites to enabling a live protocol.
    """

    def __init__(self) -> None:
        self.sequence = 0
        self.point_count = 0
        self._strokes: dict[str, InkStroke] = {}
        self._tombstones: dict[str, int] = {}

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
            elif op.kind == "erase":
                # Cross-author erasure is possible only after the external
                # admission layer checks existing board roles and object locks.
                del self._strokes[op.stroke_id]
                self._tombstones[op.stroke_id] = current.generation
                self.point_count -= current.count
            else:
                raise InvalidInkOperation("unsupported_operation")
        self.sequence = sequence

    @classmethod
    def from_snapshot(cls, snapshot: Any) -> InkReplay:
        """Restore a bounded persisted checkpoint, rejecting inconsistent data."""
        if (not isinstance(snapshot, dict) or set(snapshot) != {"sequence", "strokes", "tombstones"}
                or not _integer(snapshot["sequence"], 0, MAX_SEQUENCE)
                or not isinstance(snapshot["strokes"], list)
                or len(snapshot["strokes"]) > MAX_LIVE_STROKES
                or not isinstance(snapshot["tombstones"], dict)):
            raise InvalidInkOperation("invalid_snapshot")
        room = cls()
        room.sequence = snapshot["sequence"]
        for key, generation in snapshot["tombstones"].items():
            if not _identifier(key) or not _integer(generation, 1, MAX_SEQUENCE):
                raise InvalidInkOperation("invalid_tombstone")
            room._tombstones[key] = generation
        for item in snapshot["strokes"]:
            if (not isinstance(item, dict) or set(item) != {
                    "id", "generation", "author", "kind", "color", "weight", "points", "bounds", "finished"}
                    or not _identifier(item["id"]) or not _identifier(item["author"])
                    or not _integer(item["generation"], 1, MAX_SEQUENCE)
                    or item["id"] in room._strokes or item["id"] in room._tombstones
                    or type(item["finished"]) is not bool
                    or not isinstance(item["points"], list)
                    or not 1 <= len(item["points"]) <= MAX_BOARD_POINTS - room.point_count):
                raise InvalidInkOperation("invalid_snapshot_stroke")
            # Validate style with the same parser as the wire contract.
            first = parse_ink_operation({
                "type": "begin", "op_id": "checkpoint", "stroke_id": item["id"],
                "generation": item["generation"], "kind": item["kind"], "color": item["color"],
                "weight": item["weight"], "points": [list(p) if isinstance(p, tuple) else p
                                                      for p in item["points"][:MAX_PACKET_POINTS]],
            })
            assert first.style is not None
            tail = None
            bounds = None
            points = item["points"]
            for start in range(0, len(points), MAX_PACKET_POINTS):
                chunk = _points([list(p) if isinstance(p, tuple) else p
                                 for p in points[start:start+MAX_PACKET_POINTS]])
                x, y, z, w = _bounds(chunk)
                if bounds is None:
                    bounds = (x, y, z, w)
                else:
                    a, b, c, d = bounds
                    bounds = (min(a, x), min(b, y), max(c, z), max(d, w))
                tail = PointChunk(tail, chunk)
            if (not isinstance(item["bounds"], (list, tuple)) or len(item["bounds"]) != 4
                    or any(not _number(v, -MAX_COORDINATE, MAX_COORDINATE) for v in item["bounds"])
                    or tuple(item["bounds"]) != bounds):
                raise InvalidInkOperation("invalid_snapshot_bounds")
            assert tail is not None and bounds is not None
            room._strokes[item["id"]] = InkStroke(
                item["id"], item["generation"], item["author"], first.style, tail,
                len(points), bounds, item["finished"])
            room.point_count += len(points)
        if room.sequence == 0 and (room._strokes or room._tombstones):
            raise InvalidInkOperation("invalid_empty_snapshot")
        return room

    def snapshot(self) -> dict[str, Any]:
        return {
            "sequence": self.sequence,
            "strokes": [
                {"id": s.stroke_id, "generation": s.generation, "author": s.author,
                 "kind": s.style.kind, "color": s.style.color, "weight": s.style.weight,
                 "points": s.all_points(), "bounds": s.bounds, "finished": s.finished}
                for s in self._strokes.values()
            ],
            "tombstones": dict(self._tombstones),
        }
