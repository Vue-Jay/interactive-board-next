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

def disjoint_sticky_candidate(delta,gesture,history,current):
    # 'history' must be the authoritative complete committed chain from exact
    # expected version to locked current, not supplied by an untrusted client.
    # This helper is not an access decision. Caller MUST retain canonical SQL
    # guard and board membership checks for all roles.
    if not isinstance(gesture,str) or not gesture or gesture.startswith('erase:') or not history:
        return None
    keys=student_ink_delta_keys(delta)
    if not keys or len(keys)!=1:return None
    key=next(iter(keys))
    changes=delta['items']
    if set(changes)=={'point_edits'}:
        edit=changes['point_edits'][0]
        if edit.get('stroke_id')!=gesture:return None
    elif set(changes)=={'upsert'} and len(changes['upsert'])==1 and changes['upsert'][0].get('kind')=='sticky':
        edit=None
    else:return None
    for committed in history:
        if not isinstance(committed,dict) or set(committed)-{'set','remove','items'}:
            return None
        if not isinstance(committed.get('set',{}),dict) or set(committed.get('set',{}))-{'view','preview'} or committed.get('remove'):
            return None
        cs=committed.get('items',{})
        # Conservatively refuse order mutations here (existing code supports
        # more cases for top-level ink, but this proof does not need them).
        if not isinstance(cs,dict) or set(cs)-{'upsert','remove','point_edits'}:
            return None
        try:
            touched=set(item_map(cs.get('upsert',[])))|set(cs.get('remove',[]))|{e['id'] for e in cs.get('point_edits',[])}
        except (ValueError,TypeError,KeyError):return None
        if key in touched:return None
    try:
        # Use the actual locked current target: history proves it is unchanged
        # since expected version. Reject missing or locked existing card.
        old=item_map(current['items']).get(key)
        if old is None or old.get('kind')!='sticky' or old.get('locked',False) is not False:return None
        old_ink=item_map(old.get('stickerInk'))
        replacement={'items':changes} # stale preview/view never overwrites current metadata
        if edit is not None:
            # Exact expansion validates stroke identity, count, finite points,
            # geometry absence and pre-existing stroke; no erased resurrection.
            expanded=expand_point_edits(current,replacement)
            new=expanded['items']['upsert'][0]
            if not _same_card_fields(old,new):return None
        else:
            new=changes['upsert'][0]
            # Single append only: new gesture not previously in card, no other
            # old mark changes/removals/metadata. Full erase remains strict CAS.
            if not _same_card_fields(old,new):return None
            before,after=old['stickerInk'],new.get('stickerInk')
            if not isinstance(after,list) or len(after)!=len(before)+1 or not _json_equal(after[:-1],before):return None
            mark=after[-1]
            if not isinstance(mark,dict) or mark.get('id')!=gesture or gesture in old_ink or mark.get('kind') not in ('pen','marker'):return None
            if not _validate_appended_mark(old,mark):return None
            # Never persist stale copies of authoritative fields or prior
            # marks, even when numeric values are JSON-equivalent.
            replacement={'items':{'upsert':[{**old,'stickerInk':[*before,mark]}]}}
        # Verify exact patch shape and target application, no changes to input.
        apply_delta(current,replacement)
    except (ValueError,TypeError,KeyError,OverflowError,RecursionError):return None
    return replacement
