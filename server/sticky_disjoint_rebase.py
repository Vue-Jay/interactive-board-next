"""Version-bound disjoint-card nested ink proof; not an authorization decision.
Uses canonical patch expansion and committed history primitives.
It is intentionally limited to one existing unlocked sticky, a nested point
tail or a single new appended stroke, and unchanged whole-card history.
"""
from document_delta import student_ink_delta_keys, item_map, expand_point_edits, apply_delta
from ink_sticker_geometry import sticker_point_count


def _json_equal(a, b):
    """JSON equality, including numbers but never bool == 0/1."""
    if type(a) is bool or type(b) is bool:
        return type(a) is type(b) and a == b
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_json_equal(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_json_equal(x, y) for x, y in zip(a, b))
    if type(a) in (int, float) and type(b) in (int, float):
        return a == b
    return type(a) is type(b) and a == b


def _same_card_fields(a, b):
    return _json_equal({k: v for k, v in a.items() if k != "stickerInk"},
                       {k: v for k, v in b.items() if k != "stickerInk"})


def _validate_appended_mark(card, mark):
    # Native StickerInk wire shape. Reuse the canonical normalized, finite
    # geometry/weight/point-count/colour/identity check on ONLY the new mark;
    # existing Legacy marks may contain historical fields and remain untouched.
    if set(mark) != {"id", "kind", "color", "weight", "points"}:
        return False
    try:
        if sticker_point_count({**card, "stickerInk": [mark]}) <= 0:
            return False
        return all(set(p) == {"x", "y"} for p in mark["points"])
    except (ValueError, TypeError, KeyError, OverflowError):
        return False


def sticky_candidate_key(delta,gesture):
    if not isinstance(gesture,str) or not gesture or gesture.startswith('erase:'):
        return None
    keys=student_ink_delta_keys(delta)
    if not keys or len(keys)!=1:return None
    changes=delta['items']
    if set(changes)=={'point_edits'} and changes['point_edits'][0].get('stroke_id')==gesture:
        return next(iter(keys))
    if set(changes)=={'upsert'} and len(changes['upsert'])==1 and changes['upsert'][0].get('kind')=='sticky':
        return next(iter(keys))
    return None

def ink_conflict_shape(delta,gesture):
    """Bounded scalar diagnostics for rejected ink only. No raw identifiers,
    data values, drawing points, lesson content or untrusted strings."""
    changes=delta.get("items") if isinstance(delta,dict) else None
    changes=changes if isinstance(changes,dict) else {}
    upserts=changes.get("upsert")
    edits=changes.get("point_edits")
    removes=changes.get("remove")
    order=changes.get("order")
    upserts=upserts if isinstance(upserts,list) else []
    edits=edits if isinstance(edits,list) else []
    counts={"sticky":0,"pen":0,"marker":0,"other":0}
    matching_top_level=False
    matching_sticky_mark=False
    for item in upserts:
        kind=item.get("kind") if isinstance(item,dict) else None
        kind=kind if isinstance(kind,str) and kind in ("sticky","pen","marker") else "other"
        counts[kind]+=1
        if not isinstance(item,dict): continue
        matching_top_level=matching_top_level or item.get("id")==gesture
        nested=item.get("stickerInk")
        if kind=="sticky" and isinstance(nested,list):
            matching_sticky_mark=matching_sticky_mark or any(isinstance(mark,dict) and mark.get("id")==gesture for mark in nested)
    fields=delta.get("set") if isinstance(delta,dict) else None
    return {
        "upserts":min(10000,len(upserts)),
        **{kind:min(10000,n) for kind,n in counts.items()},
        "point_edits":min(10000,len(edits)),
        "nested_edits":min(10000,sum(isinstance(edit,dict) and "stroke_id" in edit for edit in edits)),
        "removes":min(10000,len(removes)) if isinstance(removes,list) else 0,
        "order":isinstance(order,list) and bool(order),
        "metadata":isinstance(fields,dict) and bool(set(fields)-{"view","preview"}),
        "erase":isinstance(gesture,str) and gesture.startswith("erase:"),
        "matching_top_level":matching_top_level,
        "matching_sticky_mark":matching_sticky_mark,
        "matching_nested":any(isinstance(edit,dict) and edit.get("stroke_id")==gesture for edit in edits),
    }


def disjoint_sticky_candidate(delta,gesture,history,current,diagnostics=None):
    def reject(reason):
        if diagnostics is not None: diagnostics["sticky_rebase_reason"]=reason
        return None
    # 'history' must be the authoritative complete committed chain from exact
    # expected version to locked current, not supplied by an untrusted client.
    # This helper is not an access decision. Caller MUST retain canonical SQL
    # guard and board membership checks for all roles.
    if not isinstance(gesture,str) or not gesture or gesture.startswith('erase:') or not history:
        return reject("no_history_or_gesture")
    keys=student_ink_delta_keys(delta)
    if not keys or len(keys)!=1:return reject("affected_keys")
    key=next(iter(keys))
    changes=delta['items']
    if set(changes)=={'point_edits'}:
        edit=changes['point_edits'][0]
        if edit.get('stroke_id')!=gesture:return reject("gesture_mismatch")
    elif set(changes)=={'upsert'} and len(changes['upsert'])==1 and changes['upsert'][0].get('kind')=='sticky':
        edit=None
    else:return reject("unsupported_sticky_shape")
    for committed in history:
        if not isinstance(committed,dict) or set(committed)-{'set','remove','items'}:
            return reject("history_delta_shape")
        if not isinstance(committed.get('set',{}),dict) or set(committed.get('set',{}))-{'view','preview'} or committed.get('remove'):
            return reject("history_metadata")
        cs=committed.get('items',{})
        # Conservatively refuse order mutations here (existing code supports
        # more cases for top-level ink, but this proof does not need them).
        if not isinstance(cs,dict) or set(cs)-{'upsert','remove','point_edits'}:
            return reject("history_order_or_shape")
        try:
            touched=set(item_map(cs.get('upsert',[])))|set(cs.get('remove',[]))|{e['id'] for e in cs.get('point_edits',[])}
        except (ValueError,TypeError,KeyError):return reject("history_targets_invalid")
        if key in touched:return reject("same_card_touched")
    try:
        # Use the actual locked current target: history proves it is unchanged
        # since expected version. Reject missing or locked existing card.
        old=item_map(current['items']).get(key)
        if old is None or old.get('kind')!='sticky' or old.get('locked',False) is not False:return reject("missing_locked_or_wrong_card")
        # An untouched sticky is canonically stored without stickerInk.
        # Only absence is the empty list; explicit null or malformed data
        # still fail closed through item_map.
        before=old.get('stickerInk',[])
        old_ink=item_map(before)
        replacement={'items':changes} # stale preview/view never overwrites current metadata
        if edit is not None:
            # Exact expansion validates stroke identity, count, finite points,
            # geometry absence and pre-existing stroke; no erased resurrection.
            expanded=expand_point_edits(current,replacement)
            new=expanded['items']['upsert'][0]
            if not _same_card_fields(old,new):return reject("card_fields_differ")
        else:
            new=changes['upsert'][0]
            # Single append only: new gesture not previously in card, no other
            # old mark changes/removals/metadata. Full erase remains strict CAS.
            if not _same_card_fields(old,new):return reject("card_fields_differ")
            after=new.get('stickerInk')
            if not isinstance(after,list) or len(after)!=len(before)+1:return reject("append_count")
            if not _json_equal(after[:-1],before):return reject("append_prefix_changed")
            mark=after[-1]
            if not isinstance(mark,dict) or mark.get('id')!=gesture or gesture in old_ink or mark.get('kind') not in ('pen','marker'):return reject("appended_mark_identity")
            if not _validate_appended_mark(old,mark):return reject("appended_geometry")
            # Never persist stale copies of authoritative fields or prior
            # marks, even when numeric values are JSON-equivalent.
            replacement={'items':{'upsert':[{**old,'stickerInk':[*before,mark]}]}}
        # Verify exact patch shape and target application, no changes to input.
        apply_delta(current,replacement)
    except (ValueError,TypeError,KeyError,OverflowError,RecursionError):return reject("patch_validation")
    return replacement
