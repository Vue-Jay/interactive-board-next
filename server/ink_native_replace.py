"""Owner import through the existing journal. No second writer or epoch reset."""
import asyncio
import json
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import HTTPException

from ink_application_gateway import authorize_application_ink
from ink_batch_limits import MAX_BATCH
from ink_board_metadata import read_metadata, save_metadata, validate_patch
from ink_editable_import import _DEFAULTS
from ink_journal import MAX_BATCH_BYTES, MAX_TAIL, append_batch
from ink_legacy_backfill import encode, legacy_checkpoint
from ink_mixed_manifest import MAX_DOCUMENT_BYTES
from ink_native_objects import prepare_set
from ink_native_snapshot import create_snapshot
from ink_operations import MAX_PACKET_POINTS


def prepare_document(raw, actor):
    document = json.loads(raw)
    if not isinstance(document, dict) or not isinstance(document.get("items"), list):
        raise ValueError("invalid_document")
    changes = validate_patch({k:document[k] for k in ("title","subject","background","backgroundShared")
                              if k in document})
    # Treat a file as an insertion by the owner. Never accept foreign author
    # claims, journal identities, approval IDs or references into the old board.
    items = list(document["items"]) + [entry["stroke"] for entry in document.get("ink", [])]
    from ink_layout import valid_id
    groups, hidden = {}, []
    for item in items:
        item["createdBy"] = str(actor)
        if "groupId" in item:
            group = item.pop("groupId")
            if not valid_id(group):
                raise ValueError("invalid_group")
            groups[item["id"]] = group
        if "hidden" in item:
            if type(item["hidden"]) is not bool:
                raise ValueError("invalid_visibility")
            if item.pop("hidden"):
                hidden.append(item["id"])
    manifest, replay, _ = legacy_checkpoint(document)
    ids = {obj.id:uuid4().hex for obj in manifest.objects}
    by_id = {i["id"]:i for i in items}
    frames, bindings, locks = [], [], []
    for obj in manifest.objects:
        item = by_id[obj.id]
        if obj.hidden or obj.group_id or (obj.kind in ("marker","pen") and item.get("locked")):
            raise ValueError("unsupported_import_visibility")
        key = ids[obj.id]
        if obj.id in replay._strokes:
            stroke = replay._snapshot_stroke(replay._strokes[obj.id])
            points = [list(p) for p in stroke["points"]]
            for offset in range(0,len(points),MAX_PACKET_POINTS):
                frame = dict(stroke_id=key, generation=1, points=points[offset:offset+MAX_PACKET_POINTS])
                if offset:
                    frame.update(type="append", offset=offset)
                else:
                    frame.update(type="begin", kind=stroke["kind"], color=stroke["color"], weight=stroke["weight"])
                frames.append(frame)
            frames.append(dict(type="finish", stroke_id=key, generation=1, offset=len(points)))
            continue
        body = {k:v for k,v in item.items() if k not in ("id","x","y")}
        for name,value in _DEFAULTS.get(obj.kind, {}).items():
            body.setdefault(name,value)
        if body.get("kind")=="sticky" and body.get("stickerInk")==[]:
            del body["stickerInk"]
        for field in ("connectorStartBinding","connectorEndBinding"):
            if field in body:
                binding = body[field]
                binding["itemId"] = ids[binding["itemId"]]
        if "commentTargetId" in body:
            body["commentTargetId"] = ids[body["commentTargetId"]]
        locked = body.pop("locked", False)
        frame = dict(type="object_set", object_id=key, generation=0, x=item["x"], y=item["y"], body=body)
        prepare_set(None,dict(frame,op_id=uuid4().hex),actor)
        # Create in display order. A connector may precede either target.
        # Apply its bindings once both exist, then make any lock change alone.
        generation = 1
        fields = ("connectorStartBinding","connectorEndBinding")
        if obj.kind=="connector" and any(k in body for k in fields):
            frames.append(dict(frame,body={k:v for k,v in body.items() if k not in fields}))
            bindings.append(dict(frame,generation=generation))
            generation += 1
        else:
            frames.append(frame)
        if locked:
            locks.append(dict(frame,generation=generation,body=dict(body,locked=True)))
    group_ids = {group:uuid4().hex for group in set(groups.values())}
    layout = dict(order=[],hidden=[ids[key] for key in hidden],
                  groups=[[ids[key],group_ids[group]] for key,group in groups.items()])
    return changes, frames, bindings, locks, layout


class _ImportTransaction:
    """append_batch opens a savepoint. Only the outer transaction commits."""
    def __init__(self, conn):
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        if not self.conn.is_in_transaction():
            raise RuntimeError("import_transaction_required")
        yield self.conn


def packets(frames):
    batch, size = [], 0
    for frame in frames:
        op = dict(frame,op_id=uuid4().hex)
        length = len(encode(op).encode())
        if batch and (len(batch)==MAX_BATCH or size+length>MAX_BATCH_BYTES):
            yield batch
            batch, size = [], 0
        batch.append(op)
        size += length
    if batch:
        yield batch


async def replace_document(conn, board, actor, epoch, head, revision, raw, files, board_access, *, initial, admin):
    if not await conn.fetchval("SELECT pg_try_advisory_xact_lock(hashtext('lektrus.native.snapshot'))"):
        raise HTTPException(409,"Уже создаётся копия. Повторите через минуту.")
    metadata, additions, bindings, locks, layout = await asyncio.to_thread(prepare_document,raw,actor)
    del raw
    # Same lock order as socket writes. Recheck ownership, visible content
    # and shared metadata after upload, before touching any journal state.
    await conn.execute("SET LOCAL lock_timeout = '5s'")
    stream = await conn.fetchrow("""SELECT head,checkpoint_sequence FROM ink_vnext_streams
                                    WHERE board_id=$1 FOR UPDATE""",board)
    row, role = await board_access(conn,board,actor,lock=True,entry_protocol=True)
    if (role!="owner" or not row["native_ink"] or not stream or stream["head"]!=head
            or (await read_metadata(conn,board))["revision"]!=revision):
        raise HTTPException(409,"Доска изменилась. Проверьте изменения и повторите импорт.")
    if not admin and await conn.fetchval("SELECT billing_readonly($1)",board):
        raise HTTPException(403,"Доска доступна только для просмотра.")
    if initial:
        # A dashboard import may seed only a fresh, empty native board.
        # A snapshot copy also starts at 1 but may already contain data.
        from ink_writer_admission import read_admission_on_connection
        if ((epoch,head,revision)!=(1,1,0) or
                await read_admission_on_connection(conn,board)!={"state":"pilot","epoch":1,"version":1} or
                await conn.fetchval("""SELECT EXISTS(SELECT FROM ink_vnext_object_poses WHERE board_id=$1)
                    OR EXISTS(SELECT FROM ink_vnext_strokes WHERE board_id=$1)""",board)):
            raise HTTPException(409,"Новая доска уже содержит данные.")
        backup = None
    else:
        backup = await create_snapshot(conn,board,actor,epoch,None,files)
    removal = []
    for pose in await conn.fetch("SELECT object_id,generation,x,y,body FROM ink_vnext_object_poses WHERE board_id=$1",board):
        body = json.loads(pose["body"])
        if body.get("hidden"):
            continue
        if body.get("locked"):
            raise HTTPException(409,"Сначала разблокируйте защищённые объекты.")
        removal.append(dict(type="object_set",object_id=pose["object_id"],generation=pose["generation"],
                            x=pose["x"],y=pose["y"],body=dict(body,hidden=True)))
    for stroke in await conn.fetch("SELECT stroke_id,generation FROM ink_vnext_strokes WHERE board_id=$1 AND NOT erased",board):
        removal.append(dict(type="erase",**stroke))
    from ink_layout import layout_revision
    revision_before = await layout_revision(conn,board)
    layers = [dict(type="layout",revision=revision_before,layout=layout)] if revision_before or any(layout.values()) else []
    count = len(removal)+len(additions)+len(bindings)+len(locks)+len(layers)
    if head-stream["checkpoint_sequence"]+count>MAX_TAIL:
        raise HTTPException(409,"Недостаточно места в журнале. Повторите после уплотнения или импортируйте меньшую доску.")

    async def objects(connection,target,writer):
        if connection is not conn or (target,writer)!=(board,actor):
            raise PermissionError("wrong_import_scope")
        return role,"owner"

    async def ink(connection,target,writer,op,current,duplicate):
        await objects(connection,target,writer)
        await authorize_application_ink(conn,board,dict(role=role,participant_role="owner",id=actor),op,current,duplicate)

    transaction = _ImportTransaction(conn)
    for group in (removal,additions,bindings,locks,layers):
        for batch in packets(group):
            await append_batch(transaction,board,actor,batch,authorize=ink,authorize_object_motion=objects,pilot_epoch=epoch)
    updated = await save_metadata(conn,board,metadata,can_background=True)
    if count:
        event = dict(event="vnext_commit_batch",engine="vnext",epoch=epoch,count=count,
                     first_ink_sequence=head+1,last_ink_sequence=head+count)
        await conn.execute("""INSERT INTO board_sync_journal(board_id,actor_id,source,event)
                              VALUES($1,$2,'server',$3::jsonb)""",board,actor,encode(event))
    return {"backup":backup,"metadata":updated,"sequence":head+count}
