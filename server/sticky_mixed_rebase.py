"""Conservative proof for a queued last sticker tail plus independent pen saves.

This handles the observed transition from a nested native pen gesture to
top-level pens. It is not generic mixed-object merging or an authorization
decision. The caller must pass the locked canonical objects and complete
committed chains, and retain the standard SQL role/persistence checks.
"""
from document_delta import item_map, student_ink_delta_keys, rebase_disjoint_ink
from sticky_disjoint_rebase import _json_equal, _same_card_fields, _validate_appended_mark

MAX_MIXED_PENS=4

def mixed_sticky_key(delta,gesture):
    if not isinstance(gesture,str) or not gesture or gesture.startswith("erase:"):
        return None
    keys=student_ink_delta_keys(delta)
    if not keys or not 2<=len(keys)<=1+MAX_MIXED_PENS:
        return None
    changes=delta["items"]
    if set(changes)!={"upsert"} or len(changes["upsert"])!=len(keys):
        return None
    cards=[item for item in changes["upsert"] if item.get("kind")=="sticky"]
    pens=[item for item in changes["upsert"] if item.get("kind")=="pen"]
    if len(cards)!=1 or len(pens)!=len(keys)-1 or not any(pen["id"]==gesture for pen in pens):
        return None
    return cards[0]["id"]

def _card_untouched(history,key,canonical=None):
    """Complete chain only. Exact no-op card copies may be tolerated solely
    while proving the older actor-bound tail; no edits/removes/order changes."""
    if history is None:return False
    try:
        for commit in history:
            if not isinstance(commit,dict) or set(commit)-{"set","remove","items"}:
                return False
            if set(commit.get("set",{}))-{"view","preview"} or commit.get("remove"):
                return False
            fields=commit.get("items",{})
            if not isinstance(fields,dict) or set(fields)-{"upsert","remove","point_edits"}:
                return False
            if key in fields.get("remove",[]) or any(edit["id"]==key for edit in fields.get("point_edits",[])):
                return False
            for item in fields.get("upsert",[]):
                if item["id"]==key and (canonical is None or not _json_equal(item,canonical)):
                    return False
        return True
    except (TypeError,KeyError,ValueError):return False

def last_tail_shape(old,proposed):
    """Return exact prior/new mark only for the native last-point refinement:
    same mark order/card fields, no mark removed, only last mark points
    differ, >= old count and all but at most one old tail point retained."""
    try:
        if not _same_card_fields(old,proposed):return None
        before=old.get("stickerInk");after=proposed.get("stickerInk")
        if not isinstance(before,list) or not isinstance(after,list) or not before or len(before)!=len(after):
            return None
        if len(item_map(before))!=len(before) or len(item_map(after))!=len(after):return None
        if not _json_equal(before[:-1],after[:-1]):return None
        first,last=before[-1],after[-1]
        if not isinstance(first,dict) or not isinstance(last,dict):
            return None
        if not _json_equal({k:v for k,v in first.items() if k!="points"},{k:v for k,v in last.items() if k!="points"}):
            return None
        if not _validate_appended_mark(old,first) or not _validate_appended_mark(old,last):
            return None
        a,b=first["points"],last["points"]
        keep=max(1,len(a)-1)
        if len(b)<len(a) or not _json_equal(a[:keep],b[:keep]):
            return None
        if _json_equal(a,b):return None
        return first,last
    except (TypeError,KeyError,ValueError,RecursionError):return None

def actor_tail_chain_proven(chain,card,mark_id):
    """The first commit's actor-bound gesture is verified by board_history
    outside this helper. Bind it to this exact nested target using the actual
    committed delta; then prove no later change (canonical no-op copies only)."""
    if not chain:return False
    key=card["id"]
    try:
        first=chain[0]
        if set(first.get("set",{}))-{"view","preview"} or first.get("remove"):return False
        fields=first["items"]
        if set(fields)=={"point_edits"}:
            edit=fields["point_edits"][0]
            if len(fields["point_edits"])!=1 or edit["id"]!=key or edit.get("stroke_id")!=mark_id:
                return False
        elif set(fields)=={"upsert"}:
            # At the last proved commit the complete card was stored exactly.
            if len(fields["upsert"])!=1 or not _json_equal(fields["upsert"][0],card):return False
            if card["stickerInk"][-1]["id"]!=mark_id:return False
        else:return False
        return _card_untouched(chain[1:],key,card)
    except (TypeError,KeyError,IndexError,ValueError):return False

def mixed_sticky_candidate(delta,gesture,history,current_order,canonical,actor,tail_proven=False):
    key=mixed_sticky_key(delta,gesture)
    if key is None or not history or not _card_untouched(history,key):
        return None
    try:
        proposed=item_map(delta["items"]["upsert"])
        old=canonical.get(key);card=proposed[key]
        if old is None or old.get("kind")!="sticky" or old.get("locked",False) is not False:
            return None
        pens={k:v for k,v in proposed.items() if k!=key}
        # Only the actor's current/queued pens. Keep existing pen wire grammar
        # and prevent a hidden author/type/style edit on an existing pen.
        for pk,pen in pens.items():
            if pen.get("createdBy")!=actor:return None
            if pk in current_order:
                prior=canonical.get(pk)
                if prior is None or prior.get("kind")!="pen" or prior.get("createdBy")!=actor:return None
                if not _json_equal({k:v for k,v in prior.items() if k not in ("x","y","width","height","points")},
                                   {k:v for k,v in pen.items() if k not in ("x","y","width","height","points")}):return None
        pen_delta={"items":{"upsert":list(pens.values())}}
        replacement=rebase_disjoint_ink(pen_delta,gesture,history,current_order)
        if replacement is None:return None
        if _json_equal(old,card):
            # A queued exact no-op card never needs rewriting.
            return replacement
        tail=last_tail_shape(old,card)
        if tail is None or not tail_proven:return None
        first,last=tail
        # Preserve every authoritative card field and old mark; replace only
        # the last mark's proved native points. No client style normalization.
        rebuilt={**old,"stickerInk":[*old["stickerInk"][:-1],{**first,"points":last["points"]}]}
        # Preserve request insertion order for pens; existing card order never
        # changes because no explicit order/remove is permitted.
        return {"items":{"upsert":[rebuilt if item["id"]==key else item for item in delta["items"]["upsert"]]}}
    except (TypeError,KeyError,ValueError,RecursionError):return None
