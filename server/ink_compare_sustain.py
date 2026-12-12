"""Deterministic held-pointer workload for the isolated vNext BoardApp."""

HOLD_SECONDS = 15
EXTRA_CUT_OFFSETS = (30, -30)


def pass_path(first, last, number, *, erase=False):
    """Alternate endpoints; new cut centers are approached outside the ink."""
    if number < 1:
        raise ValueError('invalid pass number')
    offset = EXTRA_CUT_OFFSETS[number-2] if erase and 2 <= number <= 3 else 0
    start, end = (first, last) if number % 2 else (last, first)
    return ([start[0]+offset, start[1]], [end[0]+offset, end[1]])


def needs_pass(elapsed, passes, seconds=HOLD_SECONDS):
    # End at the original final endpoint, and visit all three cut centers.
    return elapsed < seconds or passes < 3 or passes % 2 == 0


DRAW_PROGRESS = r"""({start,length})=>{
    const nodes=[...document.querySelectorAll('[data-mixed-layer="ink"] [data-ink-id]')].filter(node=>{
        const path=node.querySelector('path');if(!path||!path.getScreenCTM())return false;
        const p=path.getPointAtLength(0),q=new DOMPoint(p.x,p.y).matrixTransform(path.getScreenCTM());
        return Math.hypot(q.x-start[0],q.y-start[1])<=2;
    });
    return nodes.length===1&&[...nodes[0].querySelectorAll('path')].reduce((n,p)=>n+p.getTotalLength(),0)>=length;
}"""

POINTER_WATCH = r"""()=>{
    const svg=document.querySelector('[data-board-ink-pilot] svg[aria-label="Тестовая доска"]');
    if(!svg)throw Error('sustained_surface_missing');
    window.__sustainedPointer=null;
    svg.addEventListener('pointerdown',e=>{window.__sustainedPointer=e.pointerId},{capture:true,once:true});
}"""
POINTER_HELD = r"""()=>{
    const svg=document.querySelector('[data-board-ink-pilot] svg[aria-label="Тестовая доска"]');
    return window.__sustainedPointer!==null&&svg?.hasPointerCapture(window.__sustainedPointer)===true&&
        !document.querySelector('[data-board-ink-pilot] [role="alert"]');
}"""


def frame_evidence(probes):
    """Combine raw rAF intervals, never percentiles of percentiles."""
    import math
    from statistics import median
    gaps = []
    dropped = 0
    for probe in probes:
        samples = probe["gaps"]
        omitted = probe["droppedGaps"]
        if type(omitted) is not int or omitted < 0:
            raise ValueError("invalid omitted frame count")
        if not samples or any(not math.isfinite(x) or x <= 0 for x in samples):
            raise ValueError("invalid frame gap evidence")
        gaps.extend(samples)
        dropped += omitted
    if not gaps:
        raise ValueError("missing frame evidence")
    gaps.sort()
    def percentile(p):
        return round(gaps[(p*len(gaps)+99)//100-1], 3)
    return {
        "sample_count": len(gaps), "dropped_samples": dropped,
        "complete": dropped == 0,
        "p50_ms": round(median(gaps), 3),
        "p95_ms": percentile(95), "p99_ms": percentile(99),
        "max_ms": round(gaps[-1], 3),
        "over_20_ms": sum(x > 20 for x in gaps),
        "over_34_ms": sum(x > 34 for x in gaps),
        "over_250_ms": sum(x > 250 for x in gaps),
    }


def sustained_frame_memory(rows, before, after):
    """Account mapping follows the actual editor/drawer ordering each turn."""
    result = {}
    for index, role in enumerate(("teacher", "student")):
        editor_frames, drawer_frames, heaps = [], [], []
        for row in rows:
            actor = row["actor"]
            if actor not in ("teacher", "student"):
                raise ValueError("unknown sustained actor")
            # The editor's page observes the concurrent draw, and the
            # drawer's page observes the edit. Metrics order is actor, peer.
            if actor == role:
                editor_frames.append(row["concurrent_draw"]["probe"])
                metric = row["page_metrics"][0]
            else:
                drawer_frames.append(row["probe"])
                metric = row["page_metrics"][1]
            heaps.extend((metric["js_heap_start"], metric["js_heap_end"]))
        result[role] = {
            "while_editing": frame_evidence(editor_frames),
            "while_drawing": frame_evidence(drawer_frames),
            "all_gestures": frame_evidence(editor_frames + drawer_frames),
            "sampled_js_heap_min_bytes": min(heaps),
            "sampled_js_heap_max_bytes": max(heaps),
            "post_gc_before": before[index], "post_gc_after": after[index],
            "post_gc_js_heap_delta_bytes": after[index]["js_heap_used_bytes"] - before[index]["js_heap_used_bytes"],
        }
    return result
