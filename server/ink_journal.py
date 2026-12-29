"""Isolated durable journal for ink vNext; not registered with the HTTP/WS API.

The caller supplies a trusted authenticated actor and transactional admission
callback. Never call this from the legacy writer or enable a second writer.
The experimental schema is installed explicitly by disposable integration tests.
"""
from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
import hashlib
import json
from typing import Any
from uuid import UUID

from ink_operations import (InkOperation, InkReplay, InkStyle, InvalidInkOperation,
                            MAX_BOARD_POINTS, MAX_LIVE_STROKES, MAX_SEQUENCE, unpack_style,
                            MAX_UNDO_TREE_NODES,
                            parse_ink_operation, circle_children, world_points, cut_style, transform_masks, style_payload)
import ink_geometry as geometry
from ink_archive import Archive
from ink_fragment_wire import compact_fragments
from ink_layout import parse_layout, check_layout
from ink_object_guards import affected_ink_ids, require_unprotected
from ink_protocol_fence import require_experimental_writer, require_stream_epoch
from ink_legacy_author import indexed_author
from ink_membership_fence import membership_head_after
from ink_order_slots import advance_order
from ink_pilot_budget import pilot_live_limits, pilot_encoded_upper_bound
from ink_mixed_manifest import MAX_DOCUMENT_BYTES

from ink_batch_limits import MAX_BATCH, MAX_CUT_HISTORY_BATCH, valid_batch_shape
from ink_write_diagnostics import write_context,write_phase
from ink_cut_compute import compute_cut
from ink_object_motion_replay import decode_poses, encode_poses, replay_translation
from ink_object_pose_index import audit_initial_pose_index, read_object_poses, apply_indexed_translation
from ink_native_objects import parse_set, prepare_set, write_set
from ink_object_motion import parse_object_translation, prepare_object_translations
from ink_role_policy import ink_participant_capabilities
from ink_draw_receipts import (resolve_draw, pack_draws, has_draws_awaiting_checkpoint,
                               pack_observed_fork_draws)
from ink_queue_prefix import (record_processed_batch, read_processed_prefix, observe_retirement,
                              prune_observed_fork_suffix)

MAX_TAIL = 8192
MAX_BATCH_BYTES = 512 * 1024
MAX_PAGE_RECORDS = 128
MAX_PAGE_BYTES = 1024 * 1024
MAX_PUBLIC_EFFECT_BYTES = 12 * 1024
# Mandatory authorization callback, called inside the same transaction on
# every operation (including a retry). It must reject revoked membership,
# forbidden object edits and any other applicable board policy.
Authorize = Callable[[Any, UUID, UUID, InkOperation, Any, bool], Awaitable[None]]


@dataclass(frozen=True, slots=True)
class EpochLockedWriter:
    """Only append_batch can select the policy that relies on its board lock."""
    ordinary: Authorize
    locked: Authorize

    def __call__(self, *args, **kwargs):
        return self.ordinary(*args, **kwargs)


class InkJournalError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class InkReceipt:
    op_id: str
    sequence: int
    duplicate: bool


def _encode(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False)


def _decode(value: Any) -> Any:
    return json.loads(value) if isinstance(value, str) else value


def _fragment_effect(source,author,style,fragments,child_styles=None,source_world=None,*,identity=False):
    # The browser must not recompute floating-point intersections. A compact
    # child reuses exact confirmed samples and carries literal new boundaries.
    # Preserve the old bounded snapshot fallback for pathological effects and
    # arbitrary rotations until a lossless reference representation exists.
    # For long mask-only cuts, copy only a verified prefix of the confirmed
    # style. No trigonometry, rounding or clipping is delegated to the peer.
    if identity and source_world is not None and child_styles and len(fragments)==1:
        key,run=fragments[0]
        masks=child_styles[key].masks
        if len(masks)>8 and style.masks and run==source_world():
            common=0
            for old,new in zip(style.masks,masks):
                if old!=new:
                    break
                common+=1
            if common:
                delta=_encode({"type":"replace_fragments","stroke_id":source,
                    "children":[{"id":key,"generation":1,"author":indexed_author(author),
                        "samePoints":True,"maskPrefix":common,"maskTail":masks[common:],
                        "finished":True}]})
                if len(delta.encode("utf-8"))<=MAX_PUBLIC_EFFECT_BYTES-128:
                    return delta
    def effect_for(representation=None):
        effect={"type":"replace_fragments","stroke_id":source,
            "children":[{"id":key,"generation":1,"author":indexed_author(author),
                         **style_payload(child_styles[key] if child_styles is not None else style),
                         **({"pointRuns":representation[key]} if representation is not None else {"points":run}),
                         "finished":True} for key,run in fragments]}
        return _encode(effect)
    # Reserve room for the committed stacking-order fence attached below.
    limit=MAX_PUBLIC_EFFECT_BYTES-128
    if sum(len(run) for _,run in fragments)<=400:
        encoded=effect_for()
        if len(encoded.encode("utf-8"))<=limit:
            return encoded
    if source_world is not None:
        encoded=effect_for(compact_fragments(source_world() if callable(source_world) else source_world,fragments))
        if len(encoded.encode("utf-8"))<=limit:
            return encoded
    return _encode({"type":"resnapshot"})


async def _restore_effect(conn,board_id,op,current,children):
    # Only publish geometry that has just become live. No deleted geometry,
    # undo-owner information, or other private archive data travels on wire.
    # Large restores retain the bounded snapshot fallback.
    if current["point_count"]>400 or len(children)>32:
        return _encode({"type":"resnapshot"})
    row=await geometry.geometry_row(conn,board_id,op.stroke_id)
    raw=await geometry.load_raw_points(conn,board_id,op.stroke_id,current["point_count"],row)
    restored={"id":op.stroke_id,"generation":op.generation,"author":indexed_author(current["author"]),
              **unpack_style(geometry.decode(row["style"])),"points":raw,"finished":True,
              "translation":geometry.decode(row["translation"]),"rotation":row["rotation"]}
    effect=_encode({"type":"restore_stroke","stroke_id":op.stroke_id,
                    "removed":[key for key,_ in children],"stroke":restored})
    return effect if len(effect.encode("utf-8"))<=MAX_PUBLIC_EFFECT_BYTES else _encode({"type":"resnapshot"})


def _calculate_cut(raw,translation,rotation,style,op):
    return circle_children(world_points(raw,translation,rotation),style,op)


async def _draw_state(conn, board, actor, op, guarded):
    """Read the three indexed keys under the existing stream lock.

    Look up each operation at its turn so an append sees a begin from
    the very same batch. Only simple pen operations touch exactly one ID.
    No authorization or receipt is cached across participants or writes.
    """
    row = await conn.fetchrow("""
        SELECT s.generation, s.author, s.point_count, s.finished, s.erased,
               r.sequence, r.digest,
               ($5::boolean AND EXISTS (
                   SELECT 1 FROM ink_vnext_object_guards
                   WHERE board_id=$1 AND object_id=$2
               )) AS protected
        FROM (VALUES (1)) AS anchor(n)
        LEFT JOIN ink_vnext_strokes s ON s.board_id=$1 AND s.stroke_id=$2
        LEFT JOIN ink_vnext_receipts r ON r.board_id=$1 AND r.actor=$3 AND r.op_id=$4
    """, board, op.stroke_id, actor, op.op_id, guarded)
    stroke = None if row["generation"] is None else {
        k: row[k] for k in ("generation", "author", "point_count", "finished", "erased")
    }
    receipt = None if row["sequence"] is None else {"sequence":row["sequence"], "digest":row["digest"]}
    return stroke, receipt, row["protected"]


async def append_batch(pool, board_id: UUID, actor: UUID, frames: list[dict],
                       *, authorize: Authorize, authorize_batch=None, pilot_epoch=None,
                       authorize_object_motion=None, request_id=None,
                       _draw_pages: list[JournalPage] | None = None) -> list[InkReceipt]:
    """Commit a bounded batch atomically; return receipts only after COMMIT.

    No operation replays a board or scans its other strokes. Translation
    and restore touch only metadata; split reads only its source geometry.
    Operation IDs are scoped by board + authenticated actor. A digest
    binds each ID to the canonical JSON payload (same ID/different body fails).
    Unknown commit outcome is retried using the exact same operation IDs.
    """
    if not isinstance(board_id, UUID) or not isinstance(actor, UUID) or not callable(authorize):
        raise InkJournalError("missing_trusted_context")
    if not valid_batch_shape(frames):
        raise InkJournalError("invalid_batch")
    # Mixed selections share the stream lock, receipt range and commit.
    # Admit only the combinations generated by the editor. Each operation
    # still goes through its own parser and transactional authorization.
    object_indexes = {i for i,f in enumerate(frames)
                      if isinstance(f,dict) and f.get("type") in ("object_set","object_translate")}
    layout_index = len(frames)-1 if isinstance(frames[-1],dict) and frames[-1].get("type")=="layout" else -1
    if layout_index>=0 and not callable(authorize_object_motion):
        raise InkJournalError("object_motion_not_enabled")
    has_objects = bool(object_indexes)
    if layout_index>0 and any(not isinstance(f,dict) or f.get("type") not in
            ("begin","append","finish","object_set") for f in frames[:-1]):
        raise InkJournalError("invalid_mixed_batch")
    mixed = layout_index>0 or has_objects and len(object_indexes) != len(frames)
    if has_objects:
        if not callable(authorize_object_motion) or len(frames)>MAX_BATCH:
            raise InkJournalError("object_motion_not_enabled")
        object_kind = frames[min(object_indexes)]["type"]
        ink_types = ("translate","reshape") if object_kind=="object_translate" else ("begin","append","finish","erase","restore","reshape")
        if any(not isinstance(f,dict) or (f.get("type")!=object_kind and f.get("type") not in ink_types)
               for f in (frames[:-1] if layout_index>=0 else frames)):
            raise InkJournalError("invalid_mixed_batch")
    prepared = []
    total_bytes = 0
    for i,frame in enumerate(frames):
        if i==layout_index:
            try:
                op = parse_layout(frame)
            except ValueError as exc:
                raise InkJournalError(str(exc)) from exc
        elif i in object_indexes:
            try:
                op=parse_set(frame) if object_kind=="object_set" else parse_object_translation(frame)
            except ValueError as exc:
                raise InkJournalError(str(exc)) from exc
        else:
            op=parse_ink_operation(frame)
        encoded = _encode(frame)
        raw = encoded.encode("utf-8")
        total_bytes += len(raw)
        if total_bytes > MAX_BATCH_BYTES:
            raise InkJournalError("batch_too_large")
        prepared.append((op, encoded, hashlib.sha256(raw).hexdigest()))
    if has_objects or layout_index>=0:
        ids = [op.object_id for i,(op,_,_) in enumerate(prepared) if i in object_indexes]
        if (len({op.op_id for op,_,_ in prepared})!=len(prepared) or len(set(ids))!=len(ids)
                or any(op.stroke_id in ids for i,(op,_,_) in enumerate(prepared) if i not in object_indexes and i!=layout_index)):
            raise InkJournalError("duplicate_object_motion_target")
    receipts = []
    committed = []
    async with (write_context(pool.acquire(),"pool_acquire","pool_release") as conn,
                write_context(conn.transaction(),"transaction_start","transaction_end")):
        with write_phase("stream_lock"):
            stream = await conn.fetchrow(
                """SELECT head,membership_head,mixed_order_auto,checkpoint_sequence,point_count,stroke_count,archived_points,guard_count,writer_mode,requires_pilot_epoch,
                          pilot_reserved_objects,pilot_reserved_points,pilot_reserved_bytes
                   FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""", board_id)
        if stream is None:
            raise InkJournalError("stream_not_initialized")
        try:
            require_experimental_writer(stream["writer_mode"])
        except ValueError as exc:
            raise InkJournalError(str(exc)) from exc
        with write_phase("epoch"):
            await require_stream_epoch(conn,board_id,stream["requires_pilot_epoch"],pilot_epoch)
        # A positive epoch acquired FOR UPDATE OF boards above. Never
        # substitute the locked policy for unversioned or direct calls.
        if pilot_epoch is not None and isinstance(authorize, EpochLockedWriter):
            authorize = authorize.locked
        if authorize_batch is not None:
            with write_phase("authorize_batch"):
                await authorize_batch(conn,board_id,actor)
        head = stream["head"]
        membership_head = stream["membership_head"]
        points, strokes = stream["point_count"], stream["stroke_count"]
        stroke_limit,point_limit=MAX_LIVE_STROKES,MAX_BOARD_POINTS
        managed_pilot=stream["requires_pilot_epoch"]
        if managed_pilot:
            try:
                stroke_limit,point_limit=pilot_live_limits(
                    stream["pilot_reserved_objects"],stream["pilot_reserved_points"],
                    max_objects=MAX_LIVE_STROKES,max_points=MAX_BOARD_POINTS)
                reserved_bytes=stream["pilot_reserved_bytes"]
                encoded_bound=pilot_encoded_upper_bound(reserved_bytes,strokes,points)
            except ValueError as exc:
                raise InkJournalError(str(exc)) from exc
            if strokes>stroke_limit or points>point_limit:
                raise InkJournalError("pilot_resource_capacity")
            if encoded_bound>MAX_DOCUMENT_BYTES:
                raise InkJournalError("pilot_encoded_capacity")
        archive = Archive(conn,board_id,stream["archived_points"])
        guarded = stream["guard_count"] > 0
        automatic_order = stream["mixed_order_auto"]
        order_changes = []
        begin_sequences = set()
        if has_objects:
            if not managed_pilot or not automatic_order or not await conn.fetchval(
                    """SELECT i.object_pose_index_ready AND s.object_pose_checkpoint IS NOT NULL
                       FROM ink_vnext_imports i JOIN ink_vnext_streams s USING(board_id)
                       WHERE i.board_id=$1""", board_id):
                raise InkJournalError("object_pose_checkpoint_required")
            poses=await read_object_poses(conn,board_id,ids)
            if object_kind=="object_set":
                from admin_migration_admission import persistent_import_on_connection
                native_board=await conn.fetchval("SELECT ink_vnext_native FROM boards WHERE id=$1",board_id)
                editable_import=not native_board and await persistent_import_on_connection(conn,board_id,editable=True)
            reserved=await conn.fetch("""SELECT object_id FROM ink_vnext_object_guards
                WHERE board_id=$1 AND guard_type='nonink' AND object_id=ANY($2::text[])""",board_id,ids)
            reserved_ids={row["object_id"] for row in reserved}
        scope_error = None
        try:
            bound, packed_start = await resolve_draw(conn,board_id,actor,pilot_epoch,request_id,prepared)
        except ValueError as exc:
            # Reject only after fresh authorization, including digest mismatches.
            bound, packed_start, scope_error = False, None, exc
        # Unnegotiated clients may still use the pre-D2 schema.
        insert_receipt=(
            """INSERT INTO ink_vnext_receipts(board_id,actor,op_id,sequence,digest,queue_bound)
               VALUES($1,$2,$3,$4,$5,true)""" if bound else
            """INSERT INTO ink_vnext_receipts(board_id,actor,op_id,sequence,digest)
               VALUES($1,$2,$3,$4,$5)""")
        # Distinct IDs cannot depend on an earlier receipt in this packet.
        # Mixed writes and repeated IDs retain sequential lookup semantics.
        native_ink = managed_pilot and not has_objects and layout_index < 0
        drawing = native_ink and all(op.kind in ("begin","append","finish") for op,_,_ in prepared)
        cutting = native_ink and all(op.kind in ("cut_sweep","cut_whole") for op,_,_ in prepared)
        unique = len({op.op_id for op,_,_ in prepared}) == len(prepared)
        deferred = {} if (drawing or cutting) and len(prepared)>1 and unique else None
        cut_batch = None
        if cutting and unique and packed_start is None:
            with write_phase("receipt_lookup"):
                existing = {r["op_id"]:r for r in await conn.fetch("""
                    SELECT op_id,sequence,digest FROM ink_vnext_receipts
                    WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[])
                """,board_id,actor,[op.op_id for op,_,_ in prepared])}
            with write_phase("stroke_lookup"):
                cut_batch = await geometry.CutBatch.load(conn,board_id,(op for op,_,_ in prepared))
        for index, (op, encoded, digest) in enumerate(prepared):
            layout = index==layout_index
            object_motion = index in object_indexes
            native_set = object_motion and object_kind=="object_set"
            simple_draw = (managed_pilot and packed_start is None and not object_motion
                           and not layout and op.kind in ("begin", "append", "finish"))
            if cut_batch is not None:
                current = cut_batch.strokes.get(op.stroke_id)
                receipt = existing.get(op.op_id)
            elif simple_draw:
                with write_phase("stroke_lookup"):
                    current, receipt, protected = await _draw_state(conn,board_id,actor,op,guarded)
            else:
                with write_phase("receipt_lookup"):
                    # Packed receipts still traverse all fresh per-object checks.
                    receipt = ({"sequence":packed_start+len(receipts),"digest":digest}
                               if packed_start is not None else await conn.fetchrow(
                        """SELECT sequence,digest FROM ink_vnext_receipts
                           WHERE board_id=$1 AND actor=$2 AND op_id=$3""",
                        board_id, actor, op.op_id))
            if layout:
                if not managed_pilot or not automatic_order:
                    raise InkJournalError("object_pose_checkpoint_required")
                role,participant = await authorize_object_motion(conn,board_id,actor)
                seat,writable,_ = ink_participant_capabilities(role,participant)
                if not writable or seat not in ("owner","co_teacher"):
                    raise PermissionError("protected_object")
                from admin_migration_admission import persistent_import_on_connection
                if (not await conn.fetchval("SELECT ink_vnext_native FROM boards WHERE id=$1",board_id)
                        and not await persistent_import_on_connection(conn,board_id,editable=True)):
                    raise PermissionError("native_board_required")
            elif object_motion:
                # The embedding callback must authenticate the session and
                # seat under the board lock, including for duplicate receipts.
                with write_phase("authorize"):
                    role,participant=await authorize_object_motion(conn,board_id,actor)
                if not ink_participant_capabilities(role,participant)[1]:
                    raise PermissionError("read_only")
                current=poses.get(op.object_id)
                if native_set:
                    if not native_board and not editable_import:
                        raise PermissionError("native_board_required")
                    if ink_participant_capabilities(role,participant)[0] == "student":
                        incoming=frames[index]["body"]
                        study_fields={"checklist":{"checklistDone"},"quiz":{"quizSelected","quizRevealed"},
                                      "flashcard":{"flashcardFlipped","flashcardMastery"}}
                        from ink_native_math import STUDENT_GRAPH_FIELDS, MOTION_IDS
                        from ink_native_science import SCIENCE_IDS, MOVABLE_PARTS, student_movement
                        if incoming.get("kind")=="graph" and current and current.body:
                            previous=_decode(current.body)
                            from ink_native_subject import SUBJECT_FIGURES,student_response
                            target=previous.get("graphFigureId")
                            if target in MOVABLE_PARTS:
                                if receipt is None and not student_movement(previous,incoming):
                                    raise PermissionError("protected_object")
                                study_fields["graph"]={MOVABLE_PARTS[target][0]}
                            elif target=="chem-periodic":
                                study_fields["graph"]={"sciencePeriodicHighlights","sciencePeriodicLayout"}
                            elif target=="chem-experiment-free":
                                study_fields["graph"]={"scienceLabBench"}
                            elif target in SUBJECT_FIGURES:
                                if receipt is None and not student_response(previous,incoming):
                                    raise PermissionError("protected_object")
                                study_fields["graph"]={"subjectBoardEntries","schoolDiagram"}
                            elif previous.get("graphFigureId") not in ["lektrus-chart",*SCIENCE_IDS,*MOTION_IDS]:
                                study_fields["graph"]=STUDENT_GRAPH_FIELDS
                        fields=study_fields.get(incoming.get("kind"))
                        if fields is not None:
                            if not current or current.kind!=incoming.get("kind") or not current.body or current.locked:
                                raise PermissionError("protected_object")
                            previous=_decode(current.body)
                            if previous.get("hidden") or incoming.get("hidden") or incoming.get("locked"):
                                raise PermissionError("protected_object")
                            if receipt is None and (
                                    {k:v for k,v in previous.items() if k not in fields} !=
                                    {k:v for k,v in incoming.items() if k not in fields}
                                    or (op.x,op.y)!=(current.x,current.y)):
                                raise PermissionError("protected_object")
                        elif (incoming.get("kind") in ("image","pdf","formula","table","frame","cover","graph","fraction","linkmedia","comment")
                                or current and (current.kind in study_fields or current.author!=str(actor))
                                or current and (current.locked or incoming.get("locked",False) is True)):
                            raise PermissionError("protected_object")
                if (current is None and (not native_set or op.object_id in reserved_ids)
                        or current is not None and op.object_id not in reserved_ids):
                    raise InkJournalError("unsupported_object_motion_target")
                if current and current.locked and not native_set:
                    raise PermissionError("protected_object")
            else:
                if not simple_draw and cut_batch is None:
                    with write_phase("stroke_lookup"):
                        current = await conn.fetchrow(
                            """SELECT generation,author,point_count,finished,erased
                               FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id=$2""",
                            board_id, op.stroke_id)
                # Authorization is not bypassed by idempotence; an old receipt
                # must not reveal a board to a revoked participant.
                with write_phase("authorize"):
                    await authorize(conn, board_id, actor, op, current, receipt is not None)
                if simple_draw:
                    if protected:
                        raise PermissionError("protected_object")
                elif guarded:
                    with write_phase("guards"):
                        await require_unprotected(conn,board_id,affected_ink_ids(op))
            if scope_error is not None:
                raise InkJournalError(str(scope_error)) from scope_error
            if receipt is not None:
                if receipt["digest"] != digest:
                    raise InkJournalError("operation_id_conflict")
                receipts.append(InkReceipt(op.op_id, receipt["sequence"], True))
                continue
            if head >= MAX_SEQUENCE or head - stream["checkpoint_sequence"] >= MAX_TAIL:
                raise InkJournalError("checkpoint_required")
            public_effect=None
            creating=native_set and current is None
            if layout:
                try:
                    await check_layout(conn,board_id,op)
                except ValueError as exc:
                    raise InkJournalError(str(exc)) from exc
            elif native_set:
                if creating and strokes>=stroke_limit:
                    raise InkJournalError("pilot_resource_capacity")
                try:
                    reserved_bytes=await write_set(conn,board_id,actor,current,_decode(encoded),role=role,participant=participant,editable_import=editable_import)
                except ValueError as exc:
                    raise InkJournalError(str(exc)) from exc
                if mixed:
                    # Nested strokes share the point budget with free ink.
                    # write_set updates the reservation before this batch's
                    # standalone point counter has reached the stream row.
                    reserved_points = await conn.fetchval(
                        "SELECT pilot_reserved_points FROM ink_vnext_streams WHERE board_id=$1", board_id)
                    point_limit = MAX_BOARD_POINTS - reserved_points
                    if points > point_limit:
                        raise InkJournalError("pilot_resource_capacity")
                if creating:
                    stroke_limit-=1
                    order_changes.append(("begin",op.object_id,[]))
            elif object_motion:
                try:
                    updated=prepare_object_translations(poses,[_decode(encoded)],
                        role=role,participant=participant)[op.object_id]
                except ValueError as exc:
                    raise InkJournalError(str(exc)) from exc
                await apply_indexed_translation(conn,board_id,current,updated)
            elif op.kind == "begin":
                if current is not None or op.generation != 1:
                    raise InvalidInkOperation("stroke_identity_conflict")
                if strokes >= stroke_limit or points + len(op.points) > point_limit:
                    raise InvalidInkOperation("ink_capacity")
                await geometry.begin_stroke(conn, board_id, actor, op)
                points += len(op.points)
                strokes += 1
            elif op.kind == "discard_undo":
                if current is None or not current["erased"] or current["generation"]!=op.generation:
                    raise InvalidInkOperation("discard_not_allowed")
                # Only the actor who owns this undo entry may release it.
                # Never remove the identity row or the idempotence receipt.
                await archive.release({op.stroke_id})
                deleted=await conn.fetchval(
                    """DELETE FROM ink_vnext_geometry WHERE board_id=$1 AND stroke_id=$2
                       AND erased_by=$3 RETURNING stroke_id""",board_id,op.stroke_id,actor)
                if deleted is None:
                    raise InvalidInkOperation("discard_not_allowed")
            elif op.kind in ("restore","undo_cut","undo_cut_tree"):
                if current is None or not current["erased"] or current["generation"] != op.generation-1:
                    raise InvalidInkOperation("restore_not_allowed")
                is_cut=op.kind!="restore"
                children=[]
                consumed=[]
                if is_cut:
                    row=await geometry.geometry_row(conn,board_id,op.stroke_id)
                    lineage=geometry.decode(row["cut_children"])
                    if row["erased_by"]!=actor or lineage is None:
                        raise InvalidInkOperation("restore_not_allowed")
                    requested=set(op.descendants)
                    archives={}
                    if requested:
                        archives={r["stroke_id"]:r for r in await conn.fetch(
                            """SELECT s.stroke_id,s.generation,s.author,s.point_count,s.finished,s.erased,
                                      g.erased_by,g.cut_children
                               FROM ink_vnext_strokes s JOIN ink_vnext_geometry g USING(board_id,stroke_id)
                               WHERE s.board_id=$1 AND s.stroke_id=ANY($2::text[])""",board_id,list(requested))}
                    seen={op.stroke_id}
                    todo=list(reversed(lineage))
                    live_ids=[]
                    while todo:
                        key=todo.pop()
                        if key in seen or len(seen)>=MAX_UNDO_TREE_NODES:
                            raise InvalidInkOperation("undo_tree_capacity_or_cycle")
                        seen.add(key)
                        if key not in requested:
                            live_ids.append(key)
                            continue
                        child=archives.get(key)
                        if (child is None or child["generation"]!=1 or not child["finished"] or not child["erased"]
                                or child["author"]!=current["author"] or child["erased_by"]!=actor
                                or child["cut_children"] is None):
                            raise InvalidInkOperation("cut_descendant_changed")
                        # Every consumed archive and every live leaf must be
                        # admitted by the same transactional board policy.
                        await authorize(conn,board_id,actor,InkOperation(op.op_id,key,1,"discard_undo"),child,False)
                        consumed.append((key,child["point_count"]))
                        todo.extend(reversed(geometry.decode(child["cut_children"])))
                    if {key for key,_ in consumed}!=requested:
                        raise InvalidInkOperation("invalid_undo_tree")
                    if live_ids:
                        live={r["stroke_id"]:r for r in await conn.fetch(
                            """SELECT stroke_id,generation,author,point_count,finished,erased
                               FROM ink_vnext_strokes WHERE board_id=$1 AND stroke_id=ANY($2::text[])""",board_id,live_ids)}
                        if guarded:
                            await require_unprotected(conn,board_id,live_ids)
                        for key in live_ids:
                            child=live.get(key)
                            if (child is None or child["generation"]!=1 or not child["finished"] or child["erased"]
                                    or child["author"]!=current["author"]):
                                raise InvalidInkOperation("cut_descendant_changed")
                            await authorize(conn,board_id,actor,InkOperation(op.op_id,key,1,"erase"),child,False)
                            children.append((key,child["point_count"]))
                removed=sum(count for _,count in children)
                if strokes-len(children)+1>stroke_limit or points-removed+current["point_count"]>point_limit:
                    raise InvalidInkOperation("ink_capacity")
                await archive.release({op.stroke_id,*(key for key,_ in consumed)},op.stroke_id)
                await geometry.restore_geometry(conn,board_id,op.stroke_id,actor,cut=is_cut)
                public_effect=await _restore_effect(conn,board_id,op,current,children)
                if children or consumed:
                    await conn.execute("DELETE FROM ink_vnext_geometry WHERE board_id=$1 AND stroke_id=ANY($2::text[])",
                                       board_id,[key for key,_ in children+consumed])
                if children:
                    await conn.execute("UPDATE ink_vnext_strokes SET erased=true WHERE board_id=$1 AND stroke_id=ANY($2::text[])",
                                       board_id,[key for key,_ in children])
                points-=removed
                strokes-=len(children)
                await conn.execute(
                    """UPDATE ink_vnext_strokes SET generation=$3,finished=true,erased=false
                       WHERE board_id=$1 AND stroke_id=$2""",board_id,op.stroke_id,op.generation)
                points += current["point_count"]
                strokes += 1
            else:
                if current is None or current["erased"] or current["generation"] != op.generation:
                    raise InvalidInkOperation("missing_or_stale_stroke")
                if op.kind in ("append", "finish"):
                    if current["author"] != actor:
                        raise InvalidInkOperation("wrong_stroke_author")
                    if current["finished"] or op.offset != current["point_count"]:
                        raise InvalidInkOperation("stroke_offset_or_finished")
                    if op.kind == "append":
                        if points + len(op.points) > point_limit:
                            raise InvalidInkOperation("ink_capacity")
                        with write_phase("append_geometry"):
                            await geometry.append_geometry(conn,board_id,op.stroke_id,op.offset,op.points)
                        points += len(op.points)
                    else:
                        await geometry.finish_stroke(conn, board_id, op.stroke_id, op.offset)
                elif op.kind == "reshape":
                    if (not current["finished"] or current["generation"] >= MAX_SEQUENCE
                            or len(op.points)!=current["point_count"]):
                        raise InvalidInkOperation("reshape_not_allowed")
                    await geometry.reshape_geometry(conn,board_id,op)
                    await conn.execute("""UPDATE ink_vnext_strokes SET generation=generation+1
                        WHERE board_id=$1 AND stroke_id=$2""",board_id,op.stroke_id)
                elif op.kind in ("translate","rotate"):
                    if not current["finished"] or current["generation"] >= MAX_SEQUENCE or op.shift is None:
                        raise InvalidInkOperation("translation_not_allowed")
                    shift,angle=await geometry.transform_geometry(conn,board_id,op.stroke_id,op)
                    public_effect=_encode({"type":"transform_stroke","stroke_id":op.stroke_id,
                                           "generation":op.generation,"translation":shift,"rotation":angle})
                    await conn.execute(
                        """UPDATE ink_vnext_strokes SET generation=generation+1
                           WHERE board_id=$1 AND stroke_id=$2""",board_id,op.stroke_id)
                elif op.kind in ("cut_circle","cut_sweep","cut_whole"):
                    if op.offset!=current["point_count"] or (op.kind=="cut_whole" and not current["finished"]):
                        raise InvalidInkOperation("stroke_offset_or_finished")
                    collision = (any(key in cut_batch.strokes for key in op.child_ids)
                                 if cut_batch is not None else await conn.fetchval(
                        """SELECT EXISTS(SELECT 1 FROM ink_vnext_strokes
                           WHERE board_id=$1 AND stroke_id=ANY($2::text[]))""",board_id,list(op.child_ids)))
                    if collision:
                        raise InvalidInkOperation("stroke_identity_conflict")
                    with write_phase("cut_load"):
                        if cut_batch is not None and op.stroke_id in cut_batch.created:
                            raw,style = cut_batch.created[op.stroke_id]
                            translation,rotation = (0,0),0
                        else:
                            row=await geometry.geometry_row(conn,board_id,op.stroke_id)
                            raw=await geometry.load_raw_points(conn,board_id,op.stroke_id,current["point_count"],row)
                            style=InkStyle(**unpack_style(geometry.decode(row["style"])))
                            translation=tuple(geometry.decode(row["translation"]))
                            rotation=row["rotation"]
                    with write_phase("cut_compute"):
                        fragments=await compute_cut(raw,_calculate_cut,translation,rotation,style,op)
                        child_styles={key:cut_style(style,translation,rotation,op,run) for key,run in fragments}
                    with write_phase("cut_effect"):
                        public_effect=_fragment_effect(op.stroke_id,current["author"],style,fragments,child_styles,
                                (lambda:world_points(raw,translation,0)) if not rotation else None,
                                identity=not rotation and not any(translation))
                    if (strokes-1+len(fragments)>stroke_limit
                            or points-current["point_count"]+sum(len(run) for _,run in fragments)>point_limit):
                        raise InvalidInkOperation("ink_capacity")
                    await archive.add(op.stroke_id,raw,indexed=cut_batch is not None and op.stroke_id not in cut_batch.created)
                    if cut_batch is not None:
                        cut_batch.replace(op,fragments,child_styles)
                    else:
                        with write_phase("cut_persist"):
                            await geometry.mark_erased(conn,board_id,op.stroke_id,actor)
                            await conn.execute("UPDATE ink_vnext_geometry SET cut_children=$3::jsonb WHERE board_id=$1 AND stroke_id=$2",
                                               board_id,op.stroke_id,geometry.encode(op.child_ids))
                            await conn.execute("UPDATE ink_vnext_strokes SET erased=true WHERE board_id=$1 AND stroke_id=$2",
                                               board_id,op.stroke_id)
                            for key,run in fragments:
                                await conn.execute(
                                    """INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count,finished)
                                       VALUES($1,$2,1,$3,$4,true)""",board_id,key,current["author"],len(run))
                                await geometry.create_geometry(conn,board_id,key,child_styles[key],run)
                    points+=sum(len(run) for _,run in fragments)-current["point_count"]
                    strokes+=len(fragments)-1
                elif op.kind == "split":
                    if op.offset != current["point_count"]:
                        raise InvalidInkOperation("stroke_offset_or_finished")
                    if strokes-1+len(op.fragments)>stroke_limit:
                        raise InvalidInkOperation("ink_capacity")
                    keys=[key for key,_,_ in op.fragments]
                    if await conn.fetchval(
                        """SELECT EXISTS(SELECT 1 FROM ink_vnext_strokes
                           WHERE board_id=$1 AND stroke_id=ANY($2::text[]))""",board_id,keys):
                        raise InvalidInkOperation("stroke_identity_conflict")
                    row=await geometry.geometry_row(conn,board_id,op.stroke_id)
                    raw=await geometry.load_raw_points(conn,board_id,op.stroke_id,current["point_count"],row)
                    world=world_points(raw,tuple(geometry.decode(row["translation"])),row["rotation"])
                    style=InkStyle(**unpack_style(geometry.decode(row["style"])))
                    style=InkStyle(style.kind,style.color,style.weight,transform_masks(style,tuple(geometry.decode(row["translation"])),row["rotation"]))
                    public_effect=_fragment_effect(op.stroke_id,current["author"],style,
                                                   [(key,world[start:end]) for key,start,end in op.fragments],
                                                   source_world=world if not row["rotation"] else None)
                    # Split tombstones retain their ID/generation but no longer
                    # need geometry. The replay journal remains independent.
                    await conn.execute("DELETE FROM ink_vnext_geometry WHERE board_id=$1 AND stroke_id=$2",
                                       board_id,op.stroke_id)
                    await conn.execute("UPDATE ink_vnext_strokes SET erased=true WHERE board_id=$1 AND stroke_id=$2",
                                       board_id,op.stroke_id)
                    points-=current["point_count"]
                    strokes-=1
                    for key,start,end in op.fragments:
                        await conn.execute(
                            """INSERT INTO ink_vnext_strokes(board_id,stroke_id,generation,author,point_count,finished)
                               VALUES($1,$2,1,$3,$4,true)""",board_id,key,current["author"],end-start)
                        await geometry.create_geometry(conn,board_id,key,style,world[start:end])
                        points+=end-start
                        strokes+=1
                elif op.kind == "erase":
                    row=await geometry.geometry_row(conn,board_id,op.stroke_id)
                    await archive.add(op.stroke_id,await geometry.load_raw_points(conn,board_id,op.stroke_id,current["point_count"],row))
                    await geometry.mark_erased(conn,board_id,op.stroke_id,actor)
                    await conn.execute(
                        """UPDATE ink_vnext_strokes SET erased=true
                           WHERE board_id=$1 AND stroke_id=$2""", board_id, op.stroke_id)
                    points -= current["point_count"]
                    strokes -= 1
                else:
                    raise InvalidInkOperation("unsupported_operation")
            # Same transaction as geometry and receipts: even a late
            # over-budget operation rolls back the complete batch.
            if managed_pilot and pilot_encoded_upper_bound(reserved_bytes,strokes,points)>MAX_DOCUMENT_BYTES:
                raise InvalidInkOperation("pilot_encoded_capacity")
            if automatic_order and not object_motion:
                if op.kind in ("begin", "erase"):
                    order_changes.append((op.kind, op.stroke_id, []))
                elif op.kind == "discard_undo":
                    order_changes.append(("discard", op.stroke_id, []))
                elif op.kind in ("cut_circle", "cut_sweep", "cut_whole"):
                    order_changes.append(("cut", op.stroke_id, [key for key, _ in fragments]))
                elif op.kind == "split":
                    order_changes.append(("split", op.stroke_id, keys))
                elif op.kind in ("restore", "undo_cut", "undo_cut_tree"):
                    order_changes.append(("restore", op.stroke_id, [key for key, _ in children + consumed]))
            head += 1
            membership_head = membership_head_after(membership_head, head, "begin" if creating else "object_translate" if object_motion else op.kind)
            if len(prepared)==1 and not object_motion and op.kind=="append":
                # Single append cannot change membership, ordering or archive
                # counters. Record all three writes in one round trip. The
                # queue witness and transaction commit still precede the ACK.
                with write_phase("append_record"):
                    saved=await conn.fetchval(
                        "WITH receipt AS ("+insert_receipt+"""
                               RETURNING board_id,actor,sequence
                           ), logged AS (
                               INSERT INTO ink_vnext_operations(board_id,sequence,actor,payload,batch_start,batch_end)
                               SELECT board_id,sequence,actor,$6::jsonb,sequence,sequence FROM receipt
                               RETURNING board_id,sequence
                           )
                           UPDATE ink_vnext_streams s SET head=l.sequence,point_count=$7 FROM logged l
                           WHERE s.board_id=l.board_id AND s.head=l.sequence-1 RETURNING s.head""",
                        board_id,actor,op.op_id,head,digest,encoded,points)
                    if saved!=head:
                        raise InkJournalError("append_sequence_conflict")
            else:
                if not object_motion and op.kind == "begin":
                    begin_sequences.add(head)
                committed.append((head,encoded,public_effect))
                if deferred is not None:
                    deferred[head]=(op.op_id,digest)
                else:
                    with write_phase("receipt_insert"):
                        await conn.execute(insert_receipt,board_id,actor,op.op_id,head,digest)
            receipts.append(InkReceipt(op.op_id, head, False))
        if mixed and committed and len(committed)!=len(prepared):
            raise InkJournalError("partial_mixed_retry")
        if committed:
            if cut_batch is not None:
                with write_phase("cut_persist"):
                    await cut_batch.persist(conn,board_id,actor,archive)
            await archive.flush()
            if order_changes:
                with write_phase("order_update"):
                    order_fence = await advance_order(conn, board_id, old_head=stream["head"],
                                                      old_membership=stream["membership_head"], head=head,
                                                      membership=membership_head, changes=order_changes)
                # A draw-only batch extends the ordered tail exactly once.
                # Persist the resulting fence in this same transaction. A
                # stale order or object edit still requires a full pull.
                if order_fence and drawing:
                    revision, version = order_fence
                    proof = _encode({"type":"ink_tail","revision":revision,"legacyVersion":version})
                    committed = [(seq, payload, proof if seq in begin_sequences else effect)
                                 for seq, payload, effect in committed]
                elif (order_fence and managed_pilot and not has_objects
                      and all(op.kind in ("cut_sweep","cut_whole") for op,_,_ in prepared)):
                    # The slots transaction replaced each cut in place.
                    # If evidence won't fit, keep the old full-order path.
                    def fenced_cut(encoded):
                        effect = _decode(encoded)
                        if effect["type"] != "replace_fragments":
                            return encoded
                        effect["orderReplace"] = list(order_fence)
                        tagged = _encode(effect)
                        return tagged if len(tagged.encode("utf-8")) <= MAX_PUBLIC_EFFECT_BYTES else encoded
                    committed = [(seq, payload, fenced_cut(effect)) for seq, payload, effect in committed]
            first=committed[0][0]
            with write_phase("operations_insert"):
                if deferred is not None:
                    await conn.executemany(
                        "WITH receipt AS ("+insert_receipt+"""
                           RETURNING board_id,sequence,actor)
                           INSERT INTO ink_vnext_operations(board_id,sequence,actor,payload,batch_start,batch_end,public_effect)
                           SELECT board_id,sequence,actor,$6::jsonb,$7,$8,$9::jsonb FROM receipt""",
                        [(board_id,actor,deferred[seq][0],seq,deferred[seq][1],payload,first,head,effect)
                         for seq,payload,effect in committed])
                else:
                    await conn.executemany(
                        """INSERT INTO ink_vnext_operations(board_id,sequence,actor,payload,batch_start,batch_end,public_effect)
                           VALUES($1,$2,$3,$4::jsonb,$5,$6,$7::jsonb)""",
                        [(board_id,sequence,actor,encoded,first,head,effect) for sequence,encoded,effect in committed])
            with write_phase("stream_update"):
                await conn.execute(
                    """UPDATE ink_vnext_streams SET head=$2,point_count=$3,stroke_count=$4,archived_points=$5,membership_head=$6
                       WHERE board_id=$1""", board_id, head, points, strokes, archive.count, membership_head)
        # The evidence and the exact operation receipts have the same commit
        # outcome. Old opaque request IDs do not acquire a numbered history.
        if request_id is not None:
            with write_phase("queue_prefix"):
                await record_processed_batch(conn,board_id,actor,pilot_epoch,request_id,prepared,receipts,bound=bound)
    # Only hand immutable data to the local delivery cache AFTER commit and
    # pool release. Never expose a failed transaction, duplicate or partial
    # replay. Include the same server-generated order proof as the SQL row.
    # Bounded 32-op cuts can use the same immutable post-commit page.
    # Extended history packets must still pass the reader's aggregate limit.
    cache_cut = cutting and len(committed)<=MAX_BATCH and sum(
        160+len(payload.encode("utf-8"))+len(effect.encode("utf-8"))
        for _,payload,effect in committed) <= MAX_PAGE_BYTES
    if _draw_pages is not None and (drawing or cache_cut) and not any(r.duplicate for r in receipts):
        if committed:
            batch=tuple(CommittedRecord(seq,actor,payload,effect) for seq,payload,effect in committed)
        else:
            # The single-append CTE writes its own operation and stream head.
            batch=(CommittedRecord(head,actor,prepared[0][1]),)
        _draw_pages.append(JournalPage(head,head,(batch,)))
    return receipts


async def confirm_queue_prefix(conn,board_id,actor,request_id,claimed,*,authorize,pilot_epoch=None,observe=False,authorize_writer=None,report_packing=False):
    """Observe a verified claim. Only exact D2 batch witnesses may replace receipts."""
    async with conn.transaction():
        stream=await conn.fetchrow("""SELECT writer_mode,requires_pilot_epoch,checkpoint_sequence
            FROM ink_vnext_streams WHERE board_id=$1 FOR UPDATE""",board_id)
        if stream is None:
            raise InkJournalError("stream_not_initialized")
        try:
            require_experimental_writer(stream["writer_mode"])
        except ValueError as exc:
            raise InkJournalError(str(exc)) from exc
        await require_stream_epoch(conn,board_id,stream["requires_pilot_epoch"],pilot_epoch)
        await authorize(conn,board_id,actor)
        watermark=await read_processed_prefix(conn,board_id,actor,pilot_epoch,request_id,claimed)
        more = waiting = False
        if observe and watermark is not None:
            await observe_retirement(conn,board_id,actor,pilot_epoch,request_id)
            if authorize_writer is not None:
                checkpoint = stream["checkpoint_sequence"]
                if checkpoint:
                    more = await pack_draws(conn,board_id,actor,pilot_epoch,request_id,
                                            checkpoint,authorize_writer)
                if report_packing and not more:
                    waiting = await has_draws_awaiting_checkpoint(conn,board_id,actor,pilot_epoch,
                                                                 request_id,checkpoint)
        # A confirmed prefix can have further work now, or only after a
        # future checkpoint. Older direct callers retain the watermark.
        return (watermark, more, waiting) if report_packing else watermark


def _replay(checkpoint, head, rows, points, strokes,checkpoint_sequence, pose_checkpoint=None):
    room = replay_prefix(checkpoint, checkpoint_sequence, pose_checkpoint, rows, head)
    if room.point_count != points or len(room._strokes) != strokes:
        raise InkJournalError("inconsistent_journal")
    return room


def replay_prefix(checkpoint, checkpoint_sequence, pose_checkpoint, rows, head):
    """Replay a retained prefix. Current stream counters only describe the full tail."""
    if not 0 <= head - checkpoint_sequence <= MAX_TAIL:
        raise InkJournalError("inconsistent_journal")
    snapshot=_decode(checkpoint)
    if snapshot.get("sequence")!=checkpoint_sequence:
        raise InkJournalError("inconsistent_checkpoint_watermark")
    room = InkReplay.from_snapshot(snapshot)
    room.object_poses=decode_poses(_decode(pose_checkpoint),checkpoint_sequence)
    for row in rows:
        payload=_decode(row["payload"])
        if isinstance(payload,dict) and payload.get("type")=="layout":
            change = parse_layout(payload)
            if (row["sequence"]!=room.sequence+1 or room.object_poses is None
                    or change.revision!=(room.layout["revision"] if room.layout else 0)):
                raise InkJournalError("inconsistent_layout")
            room.sequence=row["sequence"]
            room.layout={"revision":room.sequence,"data":change.layout}
        elif isinstance(payload,dict) and payload.get("type") in ("object_translate","object_set"):
            if row["sequence"]!=room.sequence+1 or row["sequence"]>MAX_SEQUENCE:
                raise InkJournalError("inconsistent_journal")
            if payload["type"]=="object_set":
                key=parse_set(payload).object_id
                if room.object_poses is None or key in room._strokes:
                    raise InkJournalError("native_identity_conflict")
                room.object_poses[key]=prepare_set(room.object_poses.get(key),payload,row["actor"])
            else:
                replay_translation(room.object_poses,payload)
            room.sequence=row["sequence"]
        else:
            room.apply_confirmed(row["sequence"],str(row["actor"]),parse_ink_operation(payload))
    if room.sequence != head:
        raise InkJournalError("inconsistent_journal")
    return room


async def _check_archive(conn,board,room,stored):
    if room.archived_points==stored:
        return
    # A previous build counted each copy separately. Accept that count
    # only on an entirely unpacked board, never after the first pool write.
    if sum(s.count for _,s in room._archive.values())!=stored or await conn.fetchval("""
        SELECT EXISTS(SELECT 1 FROM ink_vnext_geometry WHERE board_id=$1 AND
        (style ? 'archiveHash' OR style ? 'archiveSource'))
    """,board):
        raise InkJournalError("inconsistent_archive")


async def recover(pool, board_id: UUID, *, actor: UUID | None = None, authorize=None) -> InkReplay:
    """Read one consistent checkpoint + tail, then replay off the event loop.

    Internal storage API, not an authenticated read endpoint. Refuse missing
    or corrupt sequence chains rather than silently treating them as empty.
    """
    if (actor is None)!=(authorize is None) or (authorize is not None and not callable(authorize)):
        raise InkJournalError("invalid_snapshot_authorization")
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
        if authorize is not None:
            await authorize(conn,board_id,actor)
        stream = await conn.fetchrow(
            """SELECT head,checkpoint_sequence,checkpoint,point_count,stroke_count,archived_points,object_pose_checkpoint
               FROM ink_vnext_streams WHERE board_id=$1""", board_id)
        if stream is None:
            raise InkJournalError("stream_not_initialized")
        if stream["head"] - stream["checkpoint_sequence"] > MAX_TAIL:
            raise InkJournalError("oversized_journal_tail")
        rows = await conn.fetch(
            """SELECT sequence,actor,payload FROM ink_vnext_operations
               WHERE board_id=$1 AND sequence>$2 AND sequence<=$3 ORDER BY sequence""",
            board_id, stream["checkpoint_sequence"], stream["head"])
        packed = stream["archived_points"] and await conn.fetchval("""
            SELECT EXISTS(SELECT 1 FROM ink_vnext_geometry WHERE board_id=$1 AND style ? 'archiveHash')
        """,board_id)
    room = await asyncio.to_thread(_replay, stream["checkpoint"], stream["head"],
                                   rows, stream["point_count"], stream["stroke_count"],stream["checkpoint_sequence"],stream["object_pose_checkpoint"])
    if room.archived_points != stream["archived_points"]:
        # Validate against the same MVCC snapshot (the writer may already have packed it).
        if packed or sum(s.count for _,s in room._archive.values())!=stream["archived_points"]:
            raise InkJournalError("inconsistent_archive")
    return room


async def compact(pool, board_id: UUID) -> bool:
    """Build a checkpoint from a consistent committed prefix without writer lock.

    Install that prefix atomically with deletion of covered operations. New
    writes may advance head meanwhile; keep every later operation. Only
    redundant q1 evidence and exactly reconstructible, historically observed
    D2 receipts in poisoned prefixes may be cleaned. Concurrent compactors
    cannot regress the checkpoint watermark.
    """
    room = await recover(pool, board_id)
    if room.sequence == 0:
        return False
    encoded,poses = await asyncio.to_thread(lambda: (_encode(room.snapshot()),
        _encode(encode_poses(room.object_poses)) if room.object_poses is not None else None))
    async with pool.acquire() as conn, conn.transaction():
        updated = await conn.fetchval(
            """UPDATE ink_vnext_streams SET checkpoint_sequence=$2,checkpoint=$3::jsonb,object_pose_checkpoint=$4::jsonb
               WHERE board_id=$1 AND checkpoint_sequence<$2 AND head>=$2
               RETURNING checkpoint_sequence""", board_id, room.sequence, encoded,poses)
        if updated is None:
            return False
        await conn.execute(
            "DELETE FROM ink_vnext_operations WHERE board_id=$1 AND sequence<=$2",
            board_id, room.sequence)
        await prune_observed_fork_suffix(conn, board_id, room.sequence)
        await pack_observed_fork_draws(conn, board_id, room.sequence)
    return True



async def audit_index(pool,board_id: UUID) -> None:
    """Offline consistency check against independent journal replay.

    One MVCC snapshot even if writers/compactors run concurrently. Not used
    in the motion path. Compare all IDs, geometry, generations and archives,
    not merely total object/point counts.
    """
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        await audit_index_on_connection(conn,board_id)


async def audit_index_on_connection(conn,board_id: UUID) -> InkReplay:
    """Caller holds stream lock or a consistent repeatable-read snapshot."""
    stream=await conn.fetchrow(
        """SELECT head,checkpoint_sequence,checkpoint,point_count,stroke_count,archived_points,guard_count,object_pose_checkpoint
           FROM ink_vnext_streams WHERE board_id=$1""",board_id)
    if stream is None:
        raise InkJournalError("stream_not_initialized")
    if stream["head"]-stream["checkpoint_sequence"]>MAX_TAIL:
        raise InkJournalError("oversized_journal_tail")
    rows=await conn.fetch(
        """SELECT sequence,actor,payload FROM ink_vnext_operations
           WHERE board_id=$1 AND sequence>$2 AND sequence<=$3 ORDER BY sequence""",
        board_id,stream["checkpoint_sequence"],stream["head"])
    room=await asyncio.to_thread(_replay,stream["checkpoint"],stream["head"],rows,
                                 stream["point_count"],stream["stroke_count"],stream["checkpoint_sequence"],stream["object_pose_checkpoint"])
    await _check_archive(conn,board_id,room,stream["archived_points"])
    projected=await conn.fetch(
        """SELECT s.stroke_id,s.generation,s.author,s.point_count,s.finished,s.erased,
                  g.style,g.raw_bounds,g.translation,g.erased_by,g.cut_children,g.rotation
           FROM ink_vnext_strokes s LEFT JOIN ink_vnext_geometry g
             ON g.board_id=s.board_id AND g.stroke_id=s.stroke_id
           WHERE s.board_id=$1""",board_id)
    if {r["stroke_id"] for r in projected}!=set(room._strokes)|set(room._tombstones):
        raise InkJournalError("indexed_identity_mismatch")
    guards=await conn.fetch(
        "SELECT object_id,guard_type FROM ink_vnext_object_guards WHERE board_id=$1",board_id)
    if len(guards)!=stream["guard_count"]:
        raise InkJournalError("object_guard_count_mismatch")
    for guard in guards:
        key=guard["object_id"]
        if (guard["guard_type"]=="locked_ink" and room.get(key) is None
                or guard["guard_type"]=="nonink" and (room.get(key) is not None or key in room._tombstones)):
            raise InkJournalError("object_guard_identity_mismatch")
    if room.object_poses is not None:
        if (not set(room.object_poses)<={g["object_id"] for g in guards if g["guard_type"]=="nonink"}
                or not await conn.fetchval("SELECT object_pose_index_ready FROM ink_vnext_imports WHERE board_id=$1",board_id)):
            raise InkJournalError("object_pose_source_mismatch")
        await audit_initial_pose_index(conn,board_id,room.object_poses)
    elif await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_object_poses WHERE board_id=$1 AND generation>1)",board_id):
        raise InkJournalError("object_pose_checkpoint_required")
    for r in projected:
        key=r["stroke_id"]
        live=room.get(key)
        archive=room._archive.get(key)
        expected=live if live is not None else archive[1] if archive else None
        if (r["erased"]!=(live is None) or r["generation"]!=(
                live.generation if live is not None else room._tombstones[key])):
            raise InkJournalError("indexed_generation_mismatch")
        if expected is None:
            if r["style"] is not None:
                raise InkJournalError("unexpected_tombstone_geometry")
            continue
        if (r["style"] is None or r["point_count"]!=expected.count
                or indexed_author(r["author"])!=expected.author or r["finished"]!=expected.finished
                or {k:v for k,v in unpack_style(geometry.decode(r["style"])).items() if not archive or k not in ("archiveSource","archiveHash")}!=style_payload(expected.style)
                or tuple(geometry.decode(r["translation"]))!=expected.translation
                or r["rotation"]!=expected.rotation
                or (str(r["erased_by"]) if r["erased_by"] is not None else None)!=(archive[0] if archive else None)
                or geometry.decode(r["cut_children"])!=(list(room._cut_children[key]) if key in room._cut_children else None)):
            raise InkJournalError("indexed_metadata_mismatch")
        raw=await geometry.load_raw_points(conn,board_id,key,expected.count,r)
        if raw!=expected.raw_points() or tuple(geometry.decode(r["raw_bounds"]))!=expected.bounds:
            raise InkJournalError("indexed_geometry_mismatch")
    return room


@dataclass(frozen=True, slots=True)
class CommittedRecord:
    sequence: int
    actor: UUID
    payload_json: str
    public_effect_json: str | None = None


@dataclass(frozen=True, slots=True)
class JournalPage:
    head: int
    next_sequence: int
    batches: tuple[tuple[CommittedRecord,...],...]
    snapshot_required: bool = False


# Mandatory read authorization on every page, including empty/gap pages.
# Raw operations are for trusted server replicas, not a public wire format.
AuthorizeRead = Callable[[Any, UUID, UUID], Awaitable[None]]


async def read_page(pool, board_id: UUID, actor: UUID, after: int, *,
                    authorize: AuthorizeRead, max_records: int = MAX_PAGE_RECORDS) -> JournalPage:
    """Bounded, atomic-batch catch-up from one repeatable-read snapshot.

    Cursor is the last fully applied transaction end, not a client version.
    A stale/partial cursor requires a fresh snapshot; future cursors and
    corrupt chains fail closed. Never divide a committed group operation
    across pages, even if the requested soft record limit is smaller.
    No archived snapshot is returned to the caller.
    """
    if (not isinstance(board_id,UUID) or not isinstance(actor,UUID)
            or not callable(authorize) or type(after) is not int or not 0<=after<=MAX_SEQUENCE
            or type(max_records) is not int or not 1<=max_records<=MAX_PAGE_RECORDS):
        raise InkJournalError("invalid_read_cursor")
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        await authorize(conn,board_id,actor)
        stream=await conn.fetchrow(
            "SELECT head,checkpoint_sequence FROM ink_vnext_streams WHERE board_id=$1",board_id)
        if stream is None:
            raise InkJournalError("stream_not_initialized")
        head=stream["head"]
        if after>head:
            raise InkJournalError("future_read_cursor")
        if after<stream["checkpoint_sequence"]:
            return JournalPage(head,after,(),True)
        if after==head:
            return JournalPage(head,after,())
        # Fetch one extra maximum-sized transaction to finish the last
        # candidate group. Payloads are strictly bounded at append admission.
        rows=await conn.fetch(
            """SELECT sequence,actor,payload,batch_start,batch_end,public_effect FROM ink_vnext_operations
               WHERE board_id=$1 AND sequence>$2 AND sequence<=$3
               ORDER BY sequence LIMIT $4""",board_id,after,head,max_records+MAX_CUT_HISTORY_BATCH)
    if not rows or rows[0]["sequence"]!=after+1:
        raise InkJournalError("inconsistent_journal")
    if rows[0]["batch_start"]<=after:
        return JournalPage(head,after,(),True)
    cursor=after
    count=0
    size=0
    batches=[]
    i=0
    while i<len(rows) and count<max_records:
        first=rows[i]
        start,end=first["batch_start"],first["batch_end"]
        if start!=cursor+1 or not start<=end<=head or end-start+1>MAX_CUT_HISTORY_BATCH:
            raise InkJournalError("invalid_batch_boundary")
        n=end-start+1
        if i+n>len(rows):
            raise InkJournalError("incomplete_journal_batch")
        group=[]
        group_size=0
        for seq,row in enumerate(rows[i:i+n],start):
            if (row["sequence"]!=seq or row["batch_start"]!=start or row["batch_end"]!=end
                    or row["actor"]!=first["actor"]):
                raise InkJournalError("invalid_batch_boundary")
            payload=_encode(_decode(row["payload"]))
            effect=_encode(_decode(row["public_effect"])) if row["public_effect"] is not None else None
            if effect is not None and len(effect.encode("utf-8"))>MAX_PUBLIC_EFFECT_BYTES:
                raise InkJournalError("oversized_public_effect")
            group_size+=len(payload.encode("utf-8"))+(len(effect.encode("utf-8")) if effect else 0)+160
            group.append(CommittedRecord(seq,row["actor"],payload,effect))
        if n>MAX_BATCH and not valid_batch_shape([_decode(record.payload_json) for record in group]):
            raise InkJournalError("invalid_batch_boundary")
        if group_size>MAX_PAGE_BYTES:
            # Large valid cut-history transactions may exceed the page's
            # aggregate byte budget even when every individual effect fits.
            # Do not split their atomic visibility or send an oversized frame.
            if n>MAX_BATCH:
                return JournalPage(head,after,(),True)
            raise InkJournalError("oversized_journal_batch")
        if batches and (size+group_size>MAX_PAGE_BYTES or count+n>max_records):
            break
        batches.append(tuple(group))
        cursor=end
        size+=group_size
        count+=n
        i+=n
    if not batches or (i==len(rows) and cursor<head):
        raise InkJournalError("incomplete_journal_tail")
    return JournalPage(head,cursor,tuple(batches))

