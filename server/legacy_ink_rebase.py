"""Conservative, authoritative rebase for overlapping Legacy ink erasures.

The client supplies *surviving* spans of old ink. We verify them against an
authenticated historical document and subtract only their missing intervals
from the current geometry. Unknown/moved/changed objects fail closed to CAS.
No client-supplied new geometry is persisted by this path.
"""
from bisect import bisect_left, bisect_right
from dataclasses import dataclass
import math
from uuid import uuid4

from document_delta import (apply_delta, encoded_bytes, independent_ink_keys, item_map,
                            MAX_CUT_BASE_BYTES, MAX_CUT_BASE_ITEMS)

MAX_CUT_REBASE_BYTES = 768 * 1024
MAX_CUT_REBASE_ITEMS = 2000
EPS = 1e-8
# Client ink coordinates may have been rounded to hundredths of a world unit.
# Only allow numerical rounding, not visible translation or reshaping.
GEOMETRY_EPS = .075
GEOMETRY_FIELDS = {"id", "createdBy", "inkRoot", "inkTrace", "x", "y", "width", "height",
                   "points", "rotation", "locked"}


@dataclass
class Span:
    item: dict
    root: str
    marks: list
    points: list

    @property
    def lo(self):
        return self.marks[0]

    @property
    def hi(self):
        return self.marks[-1]


def number(v):
    return type(v) in (int, float) and math.isfinite(v)


def span(item):
    if (item.get("kind") not in ("pen", "marker") or item.get("hidden") or item.get("inkMasks")
            or item.get("locked") or not isinstance(item.get("points"), list)
            or not 1 <= len(item["points"]) <= 5000):
        raise ValueError("not simple erasable ink")
    root = item.get("inkRoot", item["id"])
    marks = item.get("inkTrace", list(range(len(item["points"]))))
    if (not isinstance(root, str) or not root or not isinstance(marks, list)
            or len(marks) != len(item["points"]) or any(not number(t) or t < 0 for t in marks)
            or any(a >= b for a, b in zip(marks, marks[1:]))):
        raise ValueError("invalid lineage")
    x, y, w, h = (item.get(k) for k in ("x", "y", "width", "height"))
    angle = item.get("rotation", 0)
    weight = item.get("weight", 3)
    if not all(number(v) for v in (x, y, w, h, angle, weight)) or min(w, h, weight) <= 0:
        raise ValueError("invalid geometry")
    c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    points = []
    for p in item["points"]:
        if not isinstance(p, dict) or not number(p.get("x")) or not number(p.get("y")):
            raise ValueError("invalid point")
        dx, dy = p["x"] - w/2, p["y"] - h/2
        points.append((x + w/2 + dx*c-dy*s, y + h/2 + dx*s+dy*c))
    return Span(item,root,marks,points)


def at(source, t):
    i = bisect_left(source.marks, t)
    if i == 0:
        return source.points[0]
    if i == len(source.marks):
        return source.points[-1]
    a,b = source.marks[i-1:i+1]
    p,q = source.points[i-1:i+1]
    ratio = (t-a)/(b-a)
    return (p[0]+(q[0]-p[0])*ratio,p[1]+(q[1]-p[1])*ratio)


def style(item):
    return {k:v for k,v in item.items() if k not in GEOMETRY_FIELDS}


def subset(child, parent):
    if (child.root != parent.root or child.lo < parent.lo-EPS or child.hi > parent.hi+EPS
            or style(child.item) != style(parent.item)):
        return False
    # Checking both polylines' vertices prevents an alleged fragment from
    # skipping a corner and replacing it with a shortcut of its own.
    for t,p in zip(child.marks,child.points):
        if math.dist(p,at(parent,t)) > GEOMETRY_EPS:
            return False
    start=bisect_right(parent.marks,child.lo+EPS)
    stop=bisect_left(parent.marks,child.hi-EPS)
    for i in range(start,stop):
        if math.dist(parent.points[i],at(child,parent.marks[i])) > GEOMETRY_EPS:
            return False
    return True


def ordered_unambiguous(spans):
    spans.sort(key=lambda x:(x.lo,x.hi))
    if any(b.lo < a.hi-EPS or (abs(b.lo-a.lo)<=EPS and abs(b.hi-a.hi)<=EPS)
           for a,b in zip(spans,spans[1:])):
        raise ValueError("overlapping or duplicate lineage spans")
    return spans


def enclosing(child, parents, starts):
    # Nonoverlapping parent intervals; only a dot on a shared endpoint can
    # encounter two candidates. That ambiguity preserves strict CAS.
    end=bisect_right(starts,child.lo+EPS)
    matching=[p for p in parents[max(0,end-2):end] if subset(child,p)]
    return matching[0] if len(matching)==1 else None


def subtract(source, survivors):
    # A dot is an atomic one-point span.
    if abs(source.hi-source.lo)<=EPS:
        return [] if survivors else [(source.lo, source.hi)]
    cuts=[]
    end=source.lo
    for child in ordered_unambiguous(survivors):
        if child.lo>end+EPS:
            cuts.append((end,child.lo))
        end=max(end,child.hi)
    if end<source.hi-EPS:
        cuts.append((end,source.hi))
    return cuts


def trim(source, cuts):
    out=[(source.lo,source.hi)]
    for lo,hi in cuts:
        new=[]
        for a,b in out:
            if abs(a-b)<=EPS:
                if not lo-EPS<=a<=hi+EPS:
                    new.append((a,b))
            elif hi<=a+EPS or lo>=b-EPS:
                new.append((a,b))
            else:
                if lo>a+EPS:new.append((a,lo))
                if hi<b-EPS:new.append((hi,b))
        out=new
    return out


def clipped(source, lo, hi, actor):
    marks=[lo]+[t for t in source.marks if lo+EPS<t<hi-EPS]
    if hi>lo+EPS: marks.append(hi)
    pts=[at(source,t) for t in marks]
    weight=source.item.get("weight",3)
    x=min(p[0] for p in pts)-weight/2
    y=min(p[1] for p in pts)-weight/2
    value={**source.item,"id":str(uuid4()),"createdBy":actor,"inkRoot":source.root,"inkTrace":marks,
           "x":x,"y":y,"width":max(weight,max(p[0] for p in pts)-x+weight/2),
           "height":max(weight,max(p[1] for p in pts)-y+weight/2),
           "points":[{"x":p[0]-x,"y":p[1]-y} for p in pts]}
    value.pop("rotation",None)
    value.pop("locked",None)
    return value


def rebase_overlapping_erase(base, current, delta, gesture, actor, allow_covered=False, detail=None):
    """Return a version-bound delta against current or None to keep strict CAS."""
    def reason(value):
        if detail is not None:detail["cut_rebase_reason"]=value
    try:
        reason("gesture_or_delta")
        if not gesture.startswith("erase:") or not independent_ink_keys(delta,gesture,ordered_erase=True):
            return None
        reason("document_limit")
        if base.get("ink") or current.get("ink") or max(len(base["items"]),len(current["items"]))>MAX_CUT_BASE_ITEMS:
            return None
        if max(encoded_bytes(base),encoded_bytes(current))>MAX_CUT_BASE_BYTES:
            return None
        reason("source_ids_or_order")
        changes=delta["items"]
        removed=set(changes.get("remove",[]))
        added=item_map(changes.get("upsert",[]))
        old=item_map(base["items"]);present=item_map(current["items"])
        if not removed:
            reason("no_removed_sources");return None
        if not removed<=old.keys():
            reason("removed_source_missing");return None
        if added.keys()&old.keys():
            reason("upsert_existing_source");return None
        if added.keys()&present.keys():
            reason("already_present_fragment");return None
        reason("historical_delta_invalid")
        candidate=apply_delta(base,delta)
        if ([i["id"] for i in candidate["items"] if i["id"] not in added]
                != [i["id"] for i in base["items"] if i["id"] not in removed]):
            reason("unrelated_order");return None
        reason("affected_geometry_limit")
        if (len(removed)>MAX_CUT_REBASE_ITEMS or len(added)>MAX_CUT_REBASE_ITEMS
                or encoded_bytes([old[k] for k in removed])>MAX_CUT_REBASE_BYTES
                or encoded_bytes(list(added.values()))>MAX_CUT_REBASE_BYTES):
            return None
        reason("source_geometry")
        source_spans={k:span(old[k]) for k in removed}
        roots={s.root for s in source_spans.values()}
        base_groups={root:[] for root in roots}
        current_groups={root:[] for root in roots}
        # A dense board may contain thousands of unrelated fragments. Bound
        # geometry work by the authenticated families actually affected, not
        # by unrelated objects. The full ID order and collision proof above
        # still apply to every object; the full snapshot has a separate cap.
        reason("affected_geometry_limit")
        validated_spans={id(s.item):s for s in source_spans.values()}
        for target,doc in ((base_groups,base),(current_groups,current)):
            relevant=[item for item in doc["items"] if item.get("inkRoot",item["id"]) in roots]
            if len(relevant)>MAX_CUT_REBASE_ITEMS or encoded_bytes(relevant)>MAX_CUT_REBASE_BYTES:
                return None
            for item in relevant:
                # The removed fragments were already validated. Verified
                # forward replay also preserves the identical item dict for
                # unchanged fragments. Reuse only within this proof and only
                # by exact object identity, never by ID or lineage alone.
                validated=validated_spans.get(id(item))
                if validated is None or validated.item is not item:
                    validated=span(item)
                    validated_spans[id(item)]=validated
                target[validated.root].append(validated)
        reason("current_geometry")
        source_groups={root:[] for root in roots}
        for source in source_spans.values():source_groups[source.root].append(source)
        base_starts={};source_starts={}
        for root in roots:
            ordered_unambiguous(base_groups[root]);ordered_unambiguous(current_groups[root])
            ordered_unambiguous(source_groups[root])
            base_starts[root]=[s.lo for s in base_groups[root]]
            source_starts[root]=[s.lo for s in source_groups[root]]
            if any(enclosing(c,base_groups[root],base_starts[root]) is None for c in current_groups[root]):
                # Moved/extended/restored from outside base/different shape:
                # existing client conflict recovery remains authoritative.
                return None
        reason("incoming_geometry")
        children={k:[] for k in removed}
        for item in added.values():
            if item.get("createdBy")!=actor or "inkRoot" not in item or "inkTrace" not in item:
                return None
            child=span(item)
            if child.root not in source_groups:return None
            parent=enclosing(child,source_groups[child.root],source_starts[child.root])
            if parent is None:return None
            children[parent.item["id"]].append(child)
        reason("ambiguous_intervals")
        cuts={root:[] for root in roots}
        for key,source in source_spans.items():
            cuts[source.root].extend(subtract(source,children[key]))
        # A local erase can be partly or wholly covered by existing peer
        # cuts. Such roots must not become a personal Undo that restores
        # the peer's missing interval, even if other portions still mutate.
        protected=set()
        for root in roots:
            for lo,hi in cuts[root]:
                if abs(hi-lo)<=EPS:
                    if not any(c.lo-EPS<=lo<=c.hi+EPS for c in current_groups[root]):
                        protected.add(root)
                else:
                    covered=sum(max(0,min(hi,c.hi)-max(lo,c.lo)) for c in current_groups[root])
                    if covered<hi-lo-EPS:
                        protected.add(root)
        if protected and (not allow_covered or len(protected)>256 or encoded_bytes(sorted(protected))>32*1024):
            reason("covered_requires_negotiation")
            return None
        replacements={}
        for root in roots:
            for current_span in current_groups[root]:
                intervals=trim(current_span,cuts[root])
                if intervals==[(current_span.lo,current_span.hi)]:continue
                replacements[current_span.item["id"]]=[clipped(current_span,a,b,actor) for a,b in intervals]
        if not replacements:
            reason("already_covered")
            # No document mutation is needed. A new negotiated client will
            # reconcile this authoritative revision AND exclude this already
            # erased lineage from its personal Undo. Older clients keep CAS.
            return {"covered_roots":sorted(protected)} if allow_covered and protected else None
        upsert=[piece for pieces in replacements.values() for piece in pieces]
        order=[key for item in current["items"]
               for key in ([p["id"] for p in replacements[item["id"]]] if item["id"] in replacements else [item["id"]])]
        result={"items":{"remove":list(replacements),"upsert":upsert,"order":order}}
        reason("delta_limit")
        if encoded_bytes(result)>MAX_CUT_REBASE_BYTES:return None
        if detail is not None:detail.pop("cut_rebase_reason",None)
        if protected:result["covered_roots"]=sorted(protected)
        return result
    except (ValueError,TypeError,KeyError,OverflowError,AttributeError):
        return None
