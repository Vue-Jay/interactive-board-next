"""Presentation metadata for admitted vNext boards; never changes the frozen source."""
import json
import re
from fastapi import HTTPException

DEFAULT_BACKGROUND={"mode":"dots","color":"#f7f7f8","opacity":100}

def decode(value):
    return json.loads(value) if isinstance(value,str) else value

def clean_background(value):
    value=value if isinstance(value,dict) else {}
    mode=value.get("mode")
    color=value.get("color")
    opacity=value.get("opacity")
    return {"mode":mode if mode in ("dots","grid","plain") else "dots",
            "color":color.lower() if isinstance(color,str) and re.fullmatch(r"#[0-9a-fA-F]{6}",color) else "#f7f7f8",
            "opacity":max(0,min(100,round(opacity))) if type(opacity) in (int,float) and -1e9<=opacity<=1e9 else 100}

async def read_metadata(conn,board):
    row=await conn.fetchrow("""SELECT revision,value FROM ink_vnext_board_metadata WHERE board_id=$1""",board)
    if row:
        return {"revision":row["revision"],**decode(row["value"])}
    row=await conn.fetchrow("""SELECT b.title,o.subject,
        COALESCE(d.document_metadata,d.document)->'background' AS background,
        COALESCE(d.document_metadata,d.document)->'backgroundShared' AS shared
        FROM boards b JOIN board_documents d ON d.board_id=b.id
        LEFT JOIN board_organization o ON o.board_id=b.id WHERE b.id=$1""",board)
    if row is None:
        raise HTTPException(409,"Новый режим синхронизации недоступен.")
    return {"revision":0,"title":row["title"],"subject":row["subject"] or "",
            "background":clean_background(decode(row["background"])),
            "backgroundShared":decode(row["shared"]) is not False}

def validate_patch(changes):
    if not isinstance(changes,dict) or not changes or set(changes)-{"title","subject","background","backgroundShared"}:
        raise HTTPException(422,"Недопустимые настройки доски.")
    result=dict(changes)
    for key,limit in (("title",160),("subject",80)):
        if key in result:
            value=result[key]
            if not isinstance(value,str) or len(value)>limit or key=="title" and not value.strip():
                raise HTTPException(422,"Недопустимое название или предмет.")
            result[key]=value.strip()
    if "backgroundShared" in result and type(result["backgroundShared"]) is not bool:
        raise HTTPException(422,"Недопустимый режим фона.")
    if "background" in result:
        value=result["background"]
        if not isinstance(value,dict) or not value or set(value)-set(DEFAULT_BACKGROUND):
            raise HTTPException(422,"Недопустимые настройки фона.")
        if ("mode" in value and value["mode"] not in ("dots","grid","plain") or
            "color" in value and (not isinstance(value["color"],str) or not re.fullmatch(r"#[0-9a-fA-F]{6}",value["color"])) or
            "opacity" in value and (type(value["opacity"]) is not int or not 0<=value["opacity"]<=100)):
            raise HTTPException(422,"Недопустимые настройки фона.")
    return result

async def save_metadata(conn,board,changes,*,can_background):
    # Caller holds the board row lock and has checked current epoch/access.
    changes=validate_patch(changes)
    if not can_background and set(changes)&{"background","backgroundShared"}:
        raise HTTPException(403,"Общий фон доступен владельцу.")
    current=await read_metadata(conn,board)
    revision=current.pop("revision")
    if "background" in changes:
        changes["background"]=clean_background({**current["background"],**changes["background"]})
    value={**current,**changes}
    if value==current:
        return {"revision":revision,**value}
    await conn.execute("""INSERT INTO ink_vnext_board_metadata(board_id,revision,value)
        VALUES($1,$2,$3::jsonb) ON CONFLICT(board_id) DO UPDATE SET revision=excluded.revision,value=excluded.value""",
        board,revision+1,json.dumps(value))
    if "title" in changes:
        await conn.execute("UPDATE boards SET title=$2,updated_at=now() WHERE id=$1",board,value["title"])
    if "subject" in changes:
        await conn.execute("""INSERT INTO board_organization(board_id,subject) VALUES($1,$2)
            ON CONFLICT(board_id) DO UPDATE SET subject=excluded.subject,updated_at=now()""",board,value["subject"])
    return {"revision":revision+1,**value}
