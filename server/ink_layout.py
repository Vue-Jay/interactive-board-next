"""Presentation of existing identities. The journal remains the only writer."""
from dataclasses import dataclass
import json
import re

_ID = re.compile(r"[a-zA-Z0-9_-]{1,128}")
_MAX = (1 << 53) - 1


def valid_id(key):
    return isinstance(key,str) and _ID.fullmatch(key) is not None


def validate_layout(value):
    if not isinstance(value,dict) or set(value)!={"order","groups","hidden"}:
        raise ValueError("invalid_layout")
    keys = set()
    for field in ("order","hidden","groups"):
        items = value[field]
        if not isinstance(items,list) or len(items)>10000:
            raise ValueError("invalid_layout")
        if field=="groups":
            if any(not isinstance(pair,list) or len(pair)!=2 or not valid_id(pair[1]) for pair in items):
                raise ValueError("invalid_layout_group")
            items = [pair[0] for pair in items]
        if not all(map(valid_id,items)) or len(set(items))!=len(items):
            raise ValueError("invalid_layout_identity")
        keys.update(items)
    if len(keys)>10000 or len(json.dumps(value,separators=(",",":")))>480*1024:
        raise ValueError("layout_capacity")
    return keys


@dataclass(frozen=True)
class LayoutEdit:
    op_id: str
    revision: int
    layout: dict
    kind: str = "layout"


def parse_layout(frame):
    if (set(frame)!={"type","op_id","revision","layout"} or frame["type"]!="layout"
            or not valid_id(frame["op_id"]) or type(frame["revision"]) is not int
            or not 0<=frame["revision"]<_MAX):
        raise ValueError("invalid_layout")
    validate_layout(frame["layout"])
    return LayoutEdit(frame["op_id"],frame["revision"],frame["layout"])


async def layout_revision(conn,board):
    # The stream lock covers both the compacted prefix and the newest tail.
    # Drawing and moving don't invalidate an unrelated layer decision.
    return await conn.fetchval("""SELECT COALESCE(
        (SELECT sequence FROM ink_vnext_operations WHERE board_id=$1
            AND payload->>'type'='layout' ORDER BY sequence DESC LIMIT 1),
        (SELECT (checkpoint->'layout'->>'revision')::bigint FROM ink_vnext_streams WHERE board_id=$1),0)""",board)


async def check_layout(conn,board,op):
    if op.revision!=await layout_revision(conn,board):
        raise ValueError("stale_layout")
    keys = validate_layout(op.layout)
    if keys:
        known = await conn.fetchval("""SELECT count(*) FROM (
            SELECT stroke_id FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id=ANY($2::text[])
            UNION SELECT object_id FROM ink_vnext_object_poses WHERE board_id=$1 AND object_id=ANY($2::text[])
        ) AS ids""",board,list(keys))
        if known!=len(keys):
            raise ValueError("unknown_layout_identity")


def copy_layout(layout,ids):
    if layout is None:
        return {}
    data = layout["data"]
    return {"layout":{"revision":1,"data":{
        "order":[key for key in data["order"] if key in ids],
        "hidden":[key for key in data["hidden"] if key in ids],
        "groups":[pair for pair in data["groups"] if pair[0] in ids]}}}
