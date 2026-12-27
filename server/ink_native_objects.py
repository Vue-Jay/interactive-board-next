"""Small, typed BoardApp bodies on the same generation clock as movement."""
import json
import re
from dataclasses import replace
from uuid import UUID

from ink_object_motion import parse_object_translation, seed_object_pose
from ink_operations import _integer, _number, MAX_SEQUENCE

# Keep ordinary object bodies small. Large sticky drawings are one
# generation-checked edit with room for framing in the 512 KiB batch.
MAX_STICKER_BYTES = 384 * 1024


def nested_point_count(pose):
    if not pose or pose.kind != "sticky" or not pose.body:
        return 0
    return sum(len(ink["points"]) for ink in json.loads(pose.body).get("stickerInk", ()))


_COMMON = {"kind", "createdBy", "width", "height", "rotation", "text", "hidden", "locked"}
_ENUMS = {
    "fontWeight": ("normal", "bold"), "fontStyle": ("normal", "italic"),
    "textAlign": ("left", "center", "right"), "textDecoration": ("none", "underline", "line-through"),
    "textList": ("none", "bullet", "number"),
}
_SHAPES = "rectangle square rounded ellipse circle diamond triangle rightTriangle parallelogram trapezoid pentagon hexagon star arrow".split()


def parse_set(frame):
    if (frame.get("type") != "object_set" or not isinstance(frame.get("body"), dict)
            or not _integer(frame.get("generation"), 0, MAX_SEQUENCE-1)):
        raise ValueError("invalid_native_set")
    fields = dict(frame)
    fields.pop("body")
    fields.update(type="object_translate", generation=max(1, frame["generation"]))
    return replace(parse_object_translation(fields), generation=frame["generation"])


def native_pose(key, x, y, body, generation, *, legacy_author=False):
    # Pre-attribution Legacy objects remain unowned. Never assign them
    # to the operator, and never permit an anonymous new object.
    if (not isinstance(body, dict) or not isinstance(body.get("text"), str)
            or (not (legacy_author and "createdBy" not in body) and
                (not isinstance(body.get("createdBy"), str) or str(UUID(body["createdBy"])) != body["createdBy"]))
            or type(body.get("hidden", False)) is not bool
            or type(body.get("locked", False)) is not bool):
        raise ValueError("invalid_native_body")
    extra = body.keys() - _COMMON
    if body.get("kind") == "image":
        crop = body.get("imageCrop", {})
        if (extra - {"assetId", "name", "mime", "imageSourceAspect", "imageCrop"}
                or not isinstance(crop, dict) or crop.keys()-{"x","y","width","height"}
                or not _number(body.get("imageSourceAspect", 1), 1/8192, 8192)):
            raise ValueError("invalid_native_raster")
    elif body.get("kind") == "pdf":
        if extra - {"assetId", "name", "mime", "pdfPage"}:
            raise ValueError("invalid_native_pdf")
        from ink_pilot_pdf_preflight import plan_pdf_source
        plan_pdf_source({"items": [dict(body,id=key,x=x,y=y)]})
    elif body.get("kind") == "instrument":
        if (extra - {"instrumentType","instrumentScale"}
                or body.get("instrumentType") not in ("ruler","triangle","protractor")
                or not _number(body.get("instrumentScale"),0.1,5)):
            raise ValueError("invalid_native_instrument")
    elif body.get("kind") == "comment":
        target = body.get("commentTargetId")
        if (extra - {"color","resolved","commentTargetId"}
                or type(body.get("resolved",False)) is not bool
                or ("commentTargetId" in body and (not isinstance(target,str)
                    or not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}",target)))
                or not isinstance(body.get("color",""),str)
                or not re.fullmatch("#[0-9a-fA-F]{6}",body.get("color","#fff8d6"))):
            raise ValueError("invalid_native_comment")
    elif body.get("kind") == "linkmedia":
        from urllib.parse import urlsplit
        url, title = body.get("mediaUrl"), body.get("mediaTitle","")
        if (extra - {"mediaTitle","mediaUrl"} or not isinstance(title,str)
                or len(title.encode("utf-16-le"))>1000 or not isinstance(url,str)
                or len(url.encode("utf-16-le"))>10000 or not re.fullmatch(r"https?://[^\s\x00-\x1f]+",url)
                or not urlsplit(url).hostname):
            raise ValueError("invalid_native_media")
    elif body.get("kind") == "connector":
        # Bindings describe stable target identities, never a second write
        # to their geometry. The stored endpoints remain durable fallbacks.
        if (extra - {"color","weight","connectorStart","connectorEnd","connectorStyle","connectorRouting","arrowHeadStyle","arrowHeadSize","connectorStartBinding","connectorEndBinding"}
                or not isinstance(body.get("color"),str) or not re.fullmatch("#[0-9a-fA-F]{6}",body["color"])
                or not _number(body.get("weight"),0,32) or body["weight"] <= 0
                or body.get("connectorStyle") not in ("line","arrow","double")
                or body.get("connectorRouting") not in ("straight","elbow")
                or body.get("arrowHeadStyle") not in ("triangle","open","stealth","diamond","oval")
                or not _number(body.get("arrowHeadSize"),4,24)
                or not _number(body.get("width"),1,10000000) or not _number(body.get("height"),1,10000000)):
            raise ValueError("invalid_native_connector")
        for field in ("connectorStart","connectorEnd"):
            point=body.get(field)
            if (not isinstance(point,dict) or set(point)!={"x","y"}
                    or not _number(point["x"],0,body["width"]) or not _number(point["y"],0,body["height"])):
                raise ValueError("invalid_native_connector_endpoint")
        for field in ("connectorStartBinding","connectorEndBinding"):
            if field not in body:
                continue
            binding = body[field]
            if (not isinstance(binding,dict) or set(binding)!={"itemId","nx","ny"}
                    or not isinstance(binding["itemId"],str)
                    or not re.fullmatch("[A-Za-z0-9_-]{1,128}",binding["itemId"])
                    or binding["itemId"]==key
                    or not _number(binding["nx"],0,1) or not _number(binding["ny"],0,1)):
                raise ValueError("invalid_native_connector_binding")
    elif body.get("kind") in ("graph","fraction"):
        from ink_native_math import validate_math
        validate_math(body,extra)
    elif body.get("kind") == "quiz":
        options=body.get("quizOptions")
        if (extra - {"color","fontSize","quizOptions","quizCorrect","quizSelected","quizRevealed","quizExplanation"}
                or not isinstance(options,list) or not 2<=len(options)<=8
                or any(not isinstance(v,str) or len(v)>2000 for v in options)
                or not _integer(body.get("quizCorrect"),0,len(options)-1)
                or ("quizSelected" in body and not _integer(body["quizSelected"],0,len(options)-1))
                or type(body.get("quizRevealed",False)) is not bool
                or not isinstance(body.get("quizExplanation",""),str) or len(body.get("quizExplanation",""))>5000
                or len(body["text"])>2000
                or not isinstance(body.get("color"),str) or not re.fullmatch("#[0-9a-fA-F]{6}",body["color"])
                or not _number(body.get("fontSize",15),10,32)):
            raise ValueError("invalid_native_quiz")
    elif body.get("kind") == "flashcard":
        if (extra - {"color","fontSize","flashcardBack","flashcardFlipped","flashcardMastery"}
                or not isinstance(body.get("flashcardBack"),str) or len(body["flashcardBack"])>5000
                or len(body["text"])>5000
                or type(body.get("flashcardFlipped",False)) is not bool
                or ("flashcardMastery" in body and body["flashcardMastery"] not in ("again","known"))
                or not isinstance(body.get("color"),str) or not re.fullmatch("#[0-9a-fA-F]{6}",body["color"])
                or not _number(body.get("fontSize",18),10,48)):
            raise ValueError("invalid_native_flashcard")
    elif body.get("kind") == "checklist":
        entries, done = body.get("checklistItems"), body.get("checklistDone")
        if (extra - {"color","fontSize","checklistItems","checklistDone"}
                or not isinstance(entries,list) or not 1<=len(entries)<=40
                or any(not isinstance(entry,str) or len(entry)>2000 for entry in entries)
                or not isinstance(done,list) or len(done)!=len(entries)
                or any(type(value) is not bool for value in done)
                or len(body["text"])>200
                or not isinstance(body.get("color"),str) or not re.fullmatch("#[0-9a-fA-F]{6}",body["color"])
                or not _number(body.get("fontSize",15),10,32)):
            raise ValueError("invalid_native_checklist")
    elif body.get("kind") == "cover":
        if (extra - {"color","fontSize","coverOpen","coverOpacity"}
                or not isinstance(body.get("color"),str) or not re.fullmatch("#[0-9a-fA-F]{6}",body["color"])
                or type(body.get("coverOpen",False)) is not bool
                or not _number(body.get("coverOpacity",1),0,1)
                or not _number(body.get("fontSize",17),10,48)):
            raise ValueError("invalid_native_cover")
    elif body.get("kind") == "frame":
        if (extra - {"color","presentationOrder","notes"}
                or not isinstance(body.get("color"), str) or not re.fullmatch("#[0-9a-fA-F]{6}",body["color"])
                or len(body["text"]) > 120
                or not _integer(body.get("presentationOrder",0),0,MAX_SEQUENCE-1)
                or ("notes" in body and (not isinstance(body["notes"],str) or len(body["notes"])>20000))):
            raise ValueError("invalid_native_frame")
    elif body.get("kind") == "table":
        rows, cols, cells = (body.get(k) for k in ("tableRows", "tableCols", "tableCells"))
        if (extra - {"name","color","tableRows","tableCols","tableCells","tableHeader","tableAlign","tableStripe","tableCompact","fontSize"}
                or not isinstance(body.get("name",""),str) or len(body.get("name",""))>500
                or ("color" in body and (not isinstance(body["color"],str) or not re.fullmatch("#[0-9a-fA-F]{6}",body["color"])))
                or not _integer(rows, 1, 20) or not _integer(cols, 1, 12)
                or not isinstance(cells, list) or len(cells) != rows * cols
                or any(not isinstance(cell, str) or len(cell) > 2000 for cell in cells)
                or any(k in body and type(body[k]) is not bool for k in ("tableHeader","tableStripe","tableCompact"))
                or body.get("tableAlign","left") not in ("left","center","right")
                or not _number(body.get("fontSize",13),9,32)):
            raise ValueError("invalid_native_table")
    elif body.get("kind") in ("text", "shape", "formula", "sticky"):
        if body["kind"] == "sticky" and "stickerInk" in extra:
            from ink_sticker_geometry import sticker_point_count
            if not isinstance(body["stickerInk"],list):
                raise ValueError("pilot_invalid_sticker_ink")
            sticker_point_count(dict(body,x=x,y=y))
            if any(set(ink)!={"id","kind","color","weight","points"} or
                   any(set(p)!={"x","y"} for p in ink["points"]) for ink in body["stickerInk"]):
                raise ValueError("pilot_invalid_sticker_ink")
            extra = extra - {"stickerInk"}
        if (extra - {"color", "shapeType", "fontSize", "lineHeight"} - _ENUMS.keys()
                or any(k in body and body[k] not in choices for k, choices in _ENUMS.items())
                or not _number(body.get("fontSize", 20), 1, 512)
                or not _number(body.get("lineHeight", 1), 0.1, 10)
                or not isinstance(body.get("color"), str) or not re.fullmatch("#[0-9a-fA-F]{6}", body["color"])
                or (body.get("shapeType") not in _SHAPES if body["kind"] == "shape" else "shapeType" in body)):
            raise ValueError("invalid_native_style")
    else:
        raise ValueError("invalid_native_kind")
    encoded = json.dumps(body, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    metadata = body
    metadata_size = len(encoded.encode())
    if "stickerInk" in body:
        if metadata_size > MAX_STICKER_BYTES:
            raise ValueError("migration_sticker_capacity")
        metadata = {k:v for k,v in body.items() if k != "stickerInk"}
        metadata_size = len(json.dumps(metadata, ensure_ascii=False, separators=(",",":")).encode())
    limit = MAX_STICKER_BYTES if body["kind"]=="graph" else 8192
    if metadata_size > limit or "\\u0000" in encoded:
        raise ValueError("invalid_native_size")
    pose = seed_object_pose(dict(metadata, id=key, x=x, y=y, hidden=False), native=True)
    return replace(pose, body=encoded, generation=generation)


def prepare_set(old, frame, actor):
    op = parse_set(frame)
    body = frame["body"]
    new = native_pose(op.object_id, op.x, op.y, body, op.generation+1,
                      legacy_author=old is not None and old.author is None)
    if old is None:
        if op.generation or body.get("hidden") or new.locked or new.author != str(actor):
            raise ValueError("invalid_native_creation")
    else:
        if old.generation != op.generation or not old.body:
            raise ValueError("stale_native_generation")
        previous = json.loads(old.body)
        if old.locked != new.locked:
            # Lock transitions must be pure; a single command cannot unlock
            # and modify, hide, or move an object. Replay uses the same rule.
            if (previous.get("hidden") or body.get("hidden")
                    or dict(previous, locked=False) != dict(body, locked=False)
                    or (old.x,old.y) != (new.x,new.y)):
                raise ValueError("invalid_native_lock_change")
            return new
        if old.locked:
            raise ValueError("protected_object")
        if any(previous.get(k) != body.get(k) for k in ("kind","createdBy","assetId","mime")):
            raise ValueError("immutable_native_identity")
        if previous.get("hidden") or body.get("hidden"):
            if (previous.get("hidden", False) == body.get("hidden", False)
                    or dict(previous, hidden=False) != dict(body, hidden=False) or (old.x,old.y) != (new.x,new.y)):
                raise ValueError("invalid_visibility_change")
    return new


def projected_bodies(poses):
    if any(not p.body for p in poses.values()):
        raise ValueError("native_body_required")
    return {key:dict(json.loads(p.body), id=key, x=p.x, y=p.y) for key,p in poses.items()}


def reserve_bytes(pose):
    return len(pose.body.encode()) + 256


async def write_set(conn, board, actor, old, frame, *, role, participant, editable_import=False):
    new = prepare_set(old, frame, actor)
    pending = None
    if new.kind == "connector":
        # The stream lock serializes target admission with journal writes.
        # A Legacy magnet may target a finished pen stroke. Its identity
        # survives erasure for undo, like a hidden object. Never anchor to
        # a partial drawing, an unknown ID or a connector chain.
        body = frame["body"]
        targets = {body[k]["itemId"] for k in ("connectorStartBinding","connectorEndBinding") if k in body}
        if targets:
            rows = await conn.fetch("""SELECT object_id,kind,body FROM ink_vnext_object_poses
                WHERE board_id=$1 AND object_id=ANY($2::text[])""",board,sorted(targets))
            missing = targets - {r["object_id"] for r in rows}
            if missing and editable_import:
                strokes = await conn.fetch("""SELECT stroke_id FROM ink_vnext_strokes
                    WHERE board_id=$1 AND finished AND stroke_id=ANY($2::text[])""",board,sorted(missing))
                missing.difference_update(r["stroke_id"] for r in strokes)
            if (missing or any(not r["body"] or
                    r["kind"] not in ("text","shape","image","pdf","formula","sticky","table") for r in rows)):
                raise ValueError("invalid_native_connector_target")
    if new.kind in ("image","pdf"):
        import attachment_approvals as approvals
        from ink_role_policy import ink_participant_capabilities
        participant, writable, _ = ink_participant_capabilities(role,participant)
        if not writable or not approvals.can_decide(role,participant):
            raise PermissionError("protected_object")
        body = frame["body"]
        asset_row = await conn.fetchrow("""SELECT created_by,native_pixels,native_pdf_page_pixels,native_requires_approval
            FROM board_assets WHERE board_id=$1 AND asset_id=$2 AND content_type=$3""",
            board, body["assetId"],body["mime"])
        # A migrated image can only keep its original, independently
        # backed-up attachment. prepare_set already checked immutable identity.
        frozen = (editable_import and old is not None and new.kind=="image"
                  and asset_row and asset_row["native_pixels"] is None
                  and await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM board_migration_preparation_assets p
                      JOIN board_assets a USING(board_id,asset_id)
                      WHERE p.board_id=$1 AND p.asset_id=$2 AND p.sha256=a.sha256
                          AND p.storage_name=a.storage_name AND p.content_type=a.content_type)""",board,body["assetId"]))
        if not asset_row or (asset_row["native_pixels"] is None and not frozen):
            raise ValueError("missing_native_pdf_page" if new.kind=="pdf" else "missing_native_asset")
        if asset_row["native_requires_approval"]:
            approval = await conn.fetchrow("""SELECT * FROM board_attachment_approvals
                WHERE board_id=$1 AND asset_id=$2""",board,body["assetId"])
            if not approval or approval["approved"] is False:
                raise ValueError("attachment_requires_approval")
            identity = "approved-media-" + approval["request_id"]
            if new.object_id.startswith("approved-media-") and new.object_id != identity:
                raise ValueError("attachment_request_identity_conflict")
            if approval["approved"] is None:
                request = approvals.unpack(approval["request_event"])
                if (old is not None or new.object_id != identity
                        or any(body[k] != request[k] for k in ("kind","width","height","mime"))
                        or body["name"] != request["attachment_name"] or body["text"] != ""
                        or body.get("pdfPage",1) not in (None,1)):
                    raise ValueError("attachment_request_identity_conflict")
                pending = approval
        elif not frozen and (not new.author or asset_row["created_by"] != UUID(new.author) or new.object_id.startswith("approved-media-")):
            raise ValueError("missing_native_pdf_page" if new.kind=="pdf" else "missing_native_asset")
    if new.kind == "pdf":
        # The file was checked before its native upload committed. Enforce the
        # exact referenced-page budget, including hidden redo/rollback slots,
        # under the journal stream lock. No parser or file I/O in this path.
        from ink_pilot_pdf_preflight import MAX_PREVIEWS, MAX_PIXELS
        body = frame["body"]
        asset = body["assetId"]
        page = body.get("pdfPage") or 1
        costs = asset_row["native_pdf_page_pixels"]
        if not costs or not 1 <= page <= len(costs):
            raise ValueError("missing_native_pdf_page")
        refs = await conn.fetch("""SELECT DISTINCT p.body::jsonb->>'assetId' AS asset,
                coalesce((p.body::jsonb->>'pdfPage')::integer,1) AS page,
                a.native_pdf_page_pixels[coalesce((p.body::jsonb->>'pdfPage')::integer,1)] AS pixels
            FROM ink_vnext_object_poses p LEFT JOIN board_assets a
                ON a.board_id=p.board_id AND a.asset_id=p.body::jsonb->>'assetId'
            WHERE p.board_id=$1 AND p.kind='pdf' AND p.object_id<>$2""",
            board, new.object_id)
        pages = {(r["asset"], r["page"]): r["pixels"] for r in refs}
        pages[(asset,page)] = costs[page-1]
        if (len(pages)>MAX_PREVIEWS or any(p is None or p<=0 for p in pages.values())
                or sum(pages.values())>MAX_PIXELS):
            raise ValueError("native_pdf_capacity")
    if old is None:
        if await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id=$2)", board, new.object_id):
            raise ValueError("native_identity_conflict")
        await conn.execute("""INSERT INTO ink_vnext_object_guards(board_id,object_id,guard_type)
            VALUES($1,$2,'nonink')""", board, new.object_id)
        await conn.execute("""INSERT INTO ink_vnext_object_poses
            (board_id,object_id,kind,author,locked,generation,x,y,width,height,rotation,body)
            VALUES($1,$2,$3,$4,false,1,$5,$6,$7,$8,$9,$10)""",
            board,new.object_id,new.kind,new.author,new.x,new.y,new.width,new.height,new.rotation,new.body)
    else:
        if not await conn.fetchval("""UPDATE ink_vnext_object_poses SET generation=generation+1,
                x=$4,y=$5,width=$6,height=$7,rotation=$8,body=$9,locked=$10
                WHERE board_id=$1 AND object_id=$2 AND generation=$3 AND locked=$11 RETURNING generation""",
                board,new.object_id,old.generation,new.x,new.y,new.width,new.height,new.rotation,new.body,new.locked,old.locked):
            raise ValueError("native_pose_conflict")
    if pending is not None:
        # Approval and placement either both commit or both roll back,
        # including a later journal budget or receipt failure.
        teacher = await conn.fetchrow("SELECT id,display_name FROM account_users WHERE id=$1",actor)
        await approvals.resolve(conn,pending,teacher,role,True,native=True)
    # Keep hidden identities in the same slot for late retries and redo.
    delta = reserve_bytes(new) - (reserve_bytes(old) if old else 0)
    # The stream is locked. The journal also checks pending freehand
    # points in mixed batches before publishing the new counters.
    delta_points = nested_point_count(new) - nested_point_count(old)
    if delta_points:
        from ink_operations import MAX_BOARD_POINTS
        reserved = await conn.fetchval("""UPDATE ink_vnext_streams
            SET pilot_reserved_points=pilot_reserved_points+$2
            WHERE board_id=$1 AND pilot_reserved_points+$2 BETWEEN 0 AND $3-point_count
            RETURNING pilot_reserved_points""", board, delta_points, MAX_BOARD_POINTS)
        if reserved is None:
            raise ValueError("pilot_resource_capacity")
    return await conn.fetchval("""UPDATE ink_vnext_streams SET guard_revision=guard_revision+$2::integer,
        guard_count=guard_count+$2,pilot_reserved_objects=pilot_reserved_objects+$2,
        pilot_reserved_bytes=pilot_reserved_bytes+$3 WHERE board_id=$1 RETURNING pilot_reserved_bytes""",
        board, int(old is None), delta)
