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
