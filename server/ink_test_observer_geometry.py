"""Painted SVG stroke probes for the actual receive-only BoardApp.

A horizontal or vertical SVG path has a zero-height or zero-width geometric
bounding box. Playwright's locator visibility is not evidence that such a
stroked line is absent. Check the real path's stroke coverage in world
coordinates, including computed visibility, display, opacity and viewport.
"""
OBSERVER_STROKE_COVERAGE = r"""({ids,xs,y,expected})=>{
    const root=document.querySelector('[data-board-ink-observer="true"]');
    const svg=root?.querySelector('svg[aria-label="Тестовая доска"]');
    const world=svg?.querySelector(':scope > g');
    if(root?.dataset.inkObserverState!=="online"||!world||!ids.length)return false;
    const screenMatrix=world.getScreenCTM(),bounds=svg.getBoundingClientRect();
    if(!screenMatrix)return false;
    const paths=[];
    for(const id of ids){
        const nodes=world.querySelectorAll('[data-ink-id="'+CSS.escape(id)+'"]');
        if(nodes.length!==1)return false;
        const segments=nodes[0].querySelectorAll('path');
        if(!segments.length)return false;
        for(const path of segments){
            const style=getComputedStyle(path),matrix=path.getScreenCTM();
            if(!matrix||style.visibility!=="visible"||style.stroke==="none"||
                !(parseFloat(style.strokeWidth)>0)||!(Number(style.strokeOpacity)>0))return false;
            for(let el=path;el;el=el.parentElement){
                const s=getComputedStyle(el);
                if(s.display==="none"||!(Number(s.opacity)>0))return false;
                if(el===root)break;
            }
            paths.push({path,inverse:matrix.inverse()});
        }
    }
    const coverage=xs.map(x=>{
        const point=new DOMPoint(x,y).matrixTransform(screenMatrix);
        if(point.x<bounds.left||point.x>bounds.right||point.y<bounds.top||point.y>bounds.bottom||
           point.x<0||point.x>=innerWidth||point.y<0||point.y>=innerHeight)return null;
        return paths.some(({path,inverse})=>path.isPointInStroke(point.matrixTransform(inverse)));
    });
    return coverage.length===expected.length&&coverage.every((value,i)=>value===expected[i]);
}"""
