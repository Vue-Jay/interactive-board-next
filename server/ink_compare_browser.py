"""Comparable, bounded real-UI measurements for both BoardApp writers.

Sample actual rendered SVG geometry / legacy raster alpha at the same world
coordinate. Frame gaps include probe and automation overhead; they are not
physical display FPS. No speculative state or HTTP ACK substitutes for pixels.
"""
import asyncio
from math import isfinite
from statistics import median
from time import perf_counter
from ink_compare_phases import mixed_status, WirePhases
from ink_compare_brush import set_legacy_brush, require_legacy_brush
from ink_compare_sustain import (HOLD_SECONDS, EXTRA_CUT_OFFSETS, pass_path, needs_pass,
                                 DRAW_PROGRESS, POINTER_WATCH, POINTER_HELD, sustained_frame_memory)
from ink_compare_geometry import (MOVE_IDS, MOVE_DY, MOVE_RECT, CUT_ID, CUT_X, CUT_Y,
                                  MIXED_DRAW_X, mixed_turns, group_returns_to_initial,
                                  matches_move, matches_cut, matches_with_draw,
                                  require_move_selection, STROKE_HIT)

PROBE = r"""({mode,point,start,checks,beforeChecks,moveIds,ownPoint,peerMilestones,sentMilestones,independent})=>{
    if(!independent&&window.__pairedProbe?.stop)window.__pairedProbe.stop();
    const pilot=mode==="vnext",root=()=>document.querySelector(pilot?'[data-board-ink-pilot] svg[aria-label="Тестовая доска"] > g':'.world');
    const screen=p=>{
      const w=root();if(!w)throw Error("comparison_world_missing");
      if(pilot){const q=new DOMPoint(p.x,p.y).matrixTransform(w.getScreenCTM());return {x:q.x,y:q.y}}
      const r=w.getBoundingClientRect(),s=new DOMMatrix(getComputedStyle(w).transform).a;
      return {x:r.left+p.x*s,y:r.top+p.y*s}
    };
    const selector=pilot?'[data-ink-id]:not([data-ink-id^="comparison-base-"]) path,[data-ink-id]:not([data-ink-id^="comparison-base-"]) circle':
        'svg[data-live-stroke] polyline,.board-object.object-pen:not([data-object^="comparison-base-"]) svg polyline,.board-object.object-marker:not([data-object^="comparison-base-"]) svg polyline,.board-object.object-pen:not([data-object^="comparison-base-"]) svg circle,.board-object.object-marker:not([data-object^="comparison-base-"]) svg circle';
    let frameElements=null,frameCanvases=null;
    const seen=point=>{
      const {x,y}=screen(point);
      const elements=frameElements??[...document.querySelectorAll(selector)];
      if(elements.some(el=>{
        const m=el.getScreenCTM(),style=getComputedStyle(el);
        if(!m||style.visibility==="hidden"||style.display==="none"||Number(style.opacity)===0)return false;
        // Chromium versions with the older SVGGeometryElement binding
        // reject a plain DOMPoint, even though its coordinates are valid.
        const p=el.ownerSVGElement.createSVGPoint();p.x=x;p.y=y;
        const local=p.matrixTransform(m.inverse());
        return (style.stroke!=="none"&&el.isPointInStroke(local))||(style.fill!=="none"&&el.isPointInFill(local));
      }))return true;
      return !pilot&&(frameCanvases??[...document.querySelectorAll('.viewer-ink-canvas')]).some(c=>{
        const r=c.getBoundingClientRect(),style=getComputedStyle(c);
        if(style.visibility!=="visible"||style.display==="none"||Number(style.opacity)===0||
          x<r.left||x>r.right||y<r.top||y>r.bottom||!c.width||!c.height||!r.width||!r.height)return false;
        const px=Math.max(0,Math.min(c.width-1,Math.round((x-r.left)*c.width/r.width)));
        const py=Math.max(0,Math.min(c.height-1,Math.round((y-r.top)*c.height/r.height)));
        const sx=Math.max(0,px-2),sy=Math.max(0,py-2);
        return c.getContext('2d').getImageData(sx,sy,Math.min(5,c.width-sx),Math.min(5,c.height-sy)).data.some((v,i)=>i%4===3&&v>25);
      });
    };
    const matches=rows=>rows.every(({x,y,visible})=>seen({x,y})===visible);
    const target=checks??[{...point,visible:true}];
    const initial=matches(target);
    if(beforeChecks&&!matches(beforeChecks))throw Error("comparison_probe_wrong_initial_geometry");
    if(!start)return {initial,screen:screen(point??target[0])};
    if(initial)throw Error("comparison_probe_already_satisfied");
    if(ownPoint&&seen(ownPoint))throw Error("comparison_probe_own_already_drawn");
    if(peerMilestones?.some(seen))throw Error("comparison_probe_peer_already_drawn");
    const ownScreen=ownPoint&&screen(ownPoint);
    const sentScreen=sentMilestones?.map(screen)??[];
    const sentTimes=sentScreen.map(()=>null);
    // Both contexts are in one Chromium on one runner. timeOrigin puts
    // their monotonic clocks in the same time domain; it is not NTP or a
    // measurement of physical input-to-photon latency on separate devices.
    let ownInput=null;
    const at=(event,p)=>Math.hypot(event.clientX-p.x,event.clientY-p.y)<=1.5;
    const onMove=event=>{
      if(!event.isTrusted||!(event.buttons&1))return;
      if(ownScreen&&ownInput===null&&at(event,ownScreen))ownInput=performance.now();
      for(let i=0;i<sentScreen.length;i++)
        if(sentTimes[i]===null&&at(event,sentScreen[i]))
          sentTimes[i]=performance.timeOrigin+performance.now();
    };
    // Independent observation of an actual atomic intermediate translation.
    // The existing endpoint geometry gate remains unchanged.
    const translations=()=>moveIds?.map(id=>{
      const g=root()?.querySelector('[data-ink-id="'+CSS.escape(id)+'"]');
      const list=g?.transform?.baseVal;
      if(!list?.numberOfItems)return null;
      const m=list.getItem(0).matrix;
      return [m.e,m.f];
    });
    const origin=translations();
    const state={first:null,frameOpportunity:null,gaps:[],droppedGaps:0,released:false,beforeRelease:null,
      firstAtomicMove:null,atomicMoveBeforeRelease:null,probeError:false,
      ownPointerToGeometryMs:null,ownBeforeRelease:null,peerProgress:[],sentTimes};
    if(moveIds&&(!origin?.length||origin.some(p=>!p)))throw Error("comparison_move_probe_missing");
    const t=performance.now();let previous=null,frame=0,paintFrames=0,observedFrame=0;
    const tick=now=>{
      try{
      if(previous!==null){
        if(state.gaps.length<2000)state.gaps.push(now-previous);
        else state.droppedGaps++;
      }
      previous=now;observedFrame++;
      if(peerMilestones){
        if(state.peerProgress.length<peerMilestones.length||state.first===null||
           ownInput!==null&&state.ownPointerToGeometryMs===null){
          frameElements=[...document.querySelectorAll(selector)];
          frameCanvases=pilot?null:[...document.querySelectorAll('.viewer-ink-canvas')];
        }
        while(state.peerProgress.length<peerMilestones.length&&seen(peerMilestones[state.peerProgress.length])){
          const observed=performance.now();
          state.peerProgress.push({elapsedMs:observed-t,at:performance.timeOrigin+observed,
            frame:observedFrame,held:!state.released});
        }
      }
      if(origin&&state.firstAtomicMove===null){
        const current=translations();
        if(current.every(p=>p)){
          const deltas=current.map((p,i)=>[p[0]-origin[i][0],p[1]-origin[i][1]]);
          const [dx,dy]=deltas[0];
          if(Math.hypot(dx,dy)>0.01&&deltas.every(([x,y])=>Math.abs(x-dx)<0.001&&Math.abs(y-dy)<0.001)){
            state.firstAtomicMove=performance.now()-t;
            state.atomicMoveBeforeRelease=!state.released;
          }
        }
      }
      if(ownInput!==null&&state.ownPointerToGeometryMs===null&&seen(ownPoint)){
        state.ownPointerToGeometryMs=performance.now()-ownInput;
        state.ownBeforeRelease=!state.released;
      }
      if(state.first===null&&matches(target)){
        state.first=performance.now()-t;state.beforeRelease=!state.released;
      }
      if(state.first!==null&&state.frameOpportunity===null&&++paintFrames>=3)
        state.frameOpportunity=performance.now()-t;
      frame=requestAnimationFrame(tick);
      }catch{state.probeError=true}
      finally{frameElements=frameCanvases=null}
    };
    if(ownScreen||sentScreen.length)window.addEventListener("pointermove",onMove,true);
    frame=requestAnimationFrame(tick);
    window.__pairedProbe={state,matches,inspect:()=>({
      state,expected:target.map(p=>({x:p.x,y:p.y,visible:p.visible,actual:seen(p)})),
      translations:translations()??null
    }),stop:()=>{
      cancelAnimationFrame(frame);
      if(ownScreen||sentScreen.length)window.removeEventListener("pointermove",onMove,true);
    }};
    return {initial,screen:screen(point??target[0])};
}"""


def timing_summary(values):
    ordered=sorted(values)
    if not ordered:
        return None
    return {"count":len(ordered),"median":round(median(ordered),2),
            "p95_nearest_rank":round(ordered[max(0,(95*len(ordered)+99)//100-1)],2),
            "max":round(ordered[-1],2)}


def held_progress_evidence(trails, expected):
    """Report jumps while the pointer was held, not display FPS or raw RTT."""
    rows=[]
    for trail in trails:
        held=[mark for mark in trail if mark["held"]]
        frames={}
        for mark in held:
            frames[mark["frame"]]=frames.get(mark["frame"],0)+1
        gaps=[b["elapsedMs"]-a["elapsedMs"] for a,b in zip(held,held[1:]) if b["frame"]!=a["frame"]]
        rows.append({"held_samples":len(held),"held_frames_with_progress":len(frames),
                     "late_samples":len(trail)-len(held),"unobserved_samples":expected-len(trail),
                     "largest_visible_jump":max(frames.values(),default=0),
                     "interval_between_progress_ms":timing_summary(gaps)})
    return rows


def paired_input_evidence(pairs, expected):
    """Correlate the trusted sender event with the matching peer milestone.

    Report late samples separately, but include them in the complete delivery
    distribution: held-only results would hide bursts after pointer release.
    Missing samples and timestamp contradictions remain explicit counts.
    """
    held, after = [], []
    missing_input = missing_geometry = contradictory = 0
    for pair in pairs:
        assert len(pair)==2, "one drawing pair contains two browser contexts"
        for index, receiver in enumerate(pair):
            source=pair[1-index]["sentTimes"]
            marks=receiver["peerProgress"]
            assert len(source)==expected and len(marks)<=expected, "unexpected paired probe shape"
            for step in range(expected):
                start=source[step]
                if start is None or not isfinite(start):
                    missing_input+=1
                elif step>=len(marks):
                    missing_geometry+=1
                else:
                    mark=marks[step]
                    delta=mark["at"]-start
                    if not isfinite(delta) or delta<0:
                        contradictory+=1
                    else:
                        (held if mark["held"] else after).append(delta)
    return {"expected":len(pairs)*2*expected,"all_observed_ms":timing_summary(held+after),
        "held_ms":timing_summary(held),
        "after_release_ms":timing_summary(after),"missing_trusted_input":missing_input,
        "missing_geometry":missing_geometry,"clock_or_geometry_order_conflicts":contradictory}


class WireCounter:
    """Payload bytes only, not TCP/TLS overhead; CDP HTTP encoded response bytes."""
    def __init__(self):
        self.reset()

    def reset(self):
        self.ws_sent=self.ws_received=self.http_response_encoded=self.http_request_body=0
        self.http_requests=0
        self.trace=None

    async def attach(self,page):
        def count_socket(ws):
            def size(payload):
                return len(payload.encode("utf-8")) if isinstance(payload,str) else len(payload)
            ink_socket=ws.url.split("?",1)[0].endswith(("/ink","/ink-vnext/events"))
            def sent(payload):
                self.ws_sent+=size(payload)
                if ink_socket and self.trace is not None:
                    self.trace.sent(payload,perf_counter())
            def received(payload):
                self.ws_received+=size(payload)
                if ink_socket and self.trace is not None:
                    self.trace.received(payload,perf_counter())
            ws.on("framesent",sent)
            ws.on("framereceived",received)
        page.on("websocket",count_socket)
        self.cdp=await page.context.new_cdp_session(page)
        await self.cdp.send("Network.enable")
        await self.cdp.send("Performance.enable")
        def request(event):
            self.http_requests+=1
            self.http_request_body+=len(event["request"].get("postData","").encode("utf-8"))
        def response(event):
            self.http_response_encoded+=event.get("encodedDataLength",0)
        self.cdp.on("Network.requestWillBeSent",request)
        self.cdp.on("Network.loadingFinished",response)

    async def metrics(self):
        data=await self.cdp.send("Performance.getMetrics")
        return {m["name"]:m["value"] for m in data["metrics"]}

    async def post_gc_memory(self):
        # Outside timed gesture windows only. JS heap/DOM are not process RSS.
        # Page console messages can retain detached DOM. Clear this CDP
        # session's buffer before collecting, without touching diagnostics
        # already emitted. Avoid element-returning polls during the workload
        # too: another DevTools session can keep its own evaluation handles.
        await self.cdp.send("Runtime.discardConsoleEntries")
        await self.cdp.send("HeapProfiler.collectGarbage")
        metrics=await self.metrics()
        dom=await self.cdp.send("Memory.getDOMCounters")
        return {"js_heap_used_bytes":metrics["JSHeapUsedSize"],
                "js_heap_total_bytes":metrics["JSHeapTotalSize"],
                "documents":dom["documents"],"nodes":dom["nodes"],
                "js_event_listeners":dom["jsEventListeners"]}

    def wire(self):
        return {k:getattr(self,k) for k in ("ws_sent","ws_received","http_response_encoded","http_request_body","http_requests")}


async def paired_draws(mode,pages,counters,settled,rounds=3,*,geometry_mode=None):
    """Identical input points/cadence, bidirectional active-pointer samples."""
    geometry_mode=geometry_mode or mode
    for counter in counters:
        counter.reset()
    before=await asyncio.gather(*(c.metrics() for c in counters))
    results=[]
    for index in range(rounds):
        ys=(140+100*index,190+100*index)
        # 12 moves (one point per 16ms plus real automation dispatch time).
        paths=[[(220+10*i,y) for i in range(13)] for y in ys]
        points=[{"x":280,"y":ys[1-i]} for i in range(2)]
        own_points=[{"x":280,"y":y} for y in ys]
        milestones=[[{"x":x,"y":point["y"]} for x in (240,260,280,300,320)] for point in points]
        baseline=await asyncio.gather(*(p.evaluate(PROBE,{"mode":geometry_mode,"point":point,"start":False}) for p,point in zip(pages,points)))
        assert all(not row["initial"] for row in baseline)
        async def screen(page,xy):
            # Do not stop the running probe when converting pointer coords.
            return await page.evaluate("""({mode,x,y})=>{
                if(mode==="vnext"){const g=document.querySelector('[data-board-ink-pilot] svg[aria-label="Тестовая доска"] > g');
                    const q=new DOMPoint(x,y).matrixTransform(g.getScreenCTM());return [q.x,q.y]}
                const w=document.querySelector('.world'),r=w.getBoundingClientRect(),s=new DOMMatrix(getComputedStyle(w).transform).a;
                return [r.left+x*s,r.top+y*s]
            }""",{"mode":geometry_mode,"x":xy[0],"y":xy[1]})
        # Precompute screen coordinates using one transform per page to avoid
        # per-point Playwright RPCs adding asymmetric input cost.
        screen_paths=[]
        for page,path in zip(pages,paths):
            start,end=await screen(page,path[0]),await screen(page,path[-1])
            screen_paths.append([[start[0]+(end[0]-start[0])*i/12,start[1]+(end[1]-start[1])*i/12] for i in range(13)])
            size=page.viewport_size
            assert all(0<x<size["width"] and 0<y<size["height"] for x,y in screen_paths[-1])
        try:
            try:
                await asyncio.gather(*(page.mouse.move(*path[0]) for page,path in zip(pages,screen_paths)))
                # Start clocks immediately before dispatch; no per-point RPCs to probes.
                await asyncio.gather(*(page.evaluate(PROBE,{"mode":geometry_mode,"point":point,"start":True,"ownPoint":own,
                                                            "peerMilestones":peer,"sentMilestones":sent})
                                       for page,point,own,peer,sent in zip(pages,points,own_points,milestones,reversed(milestones))))
                started=perf_counter()
                await asyncio.gather(*(page.mouse.down() for page in pages))
                for step in range(1,13):
                    await asyncio.gather(*(page.mouse.move(*path[step]) for page,path in zip(pages,screen_paths)))
                    await asyncio.sleep(.016)
                dispatch_ms=(perf_counter()-started)*1000
                await asyncio.sleep(.4)
                held=await asyncio.gather(*(p.evaluate("window.__pairedProbe.state.first!==null") for p in pages))
                await asyncio.gather(*(p.evaluate("window.__pairedProbe.state.released=true") for p in pages))
            finally:
                await asyncio.gather(*(p.mouse.up() for p in pages))
            await asyncio.gather(*(p.wait_for_function("window.__pairedProbe.state.frameOpportunity!==null",timeout=15000) for p in pages))
            probes=await asyncio.gather(*(p.evaluate("()=>{window.__pairedProbe.stop();return window.__pairedProbe.state}") for p in pages))
        finally:
            await asyncio.gather(*(p.evaluate("window.__pairedProbe?.stop()") for p in pages))
        # Confirm actual persistence and two distinct identities before the
        # next round. No ID deduplication may hide a lost stroke.
        await settled(index+1)
        assert all(not p["probeError"] for p in probes), (mode,index,"draw probe failed",probes)
        if mode=="vnext":
            assert all(p["ownBeforeRelease"] is True and p["ownPointerToGeometryMs"] is not None
                       for p in probes), (mode,index,"local ink must render during held input",probes)
        results.append({"dispatch_ms":round(dispatch_ms,2),"held":held,"peers":probes})
    after=await asyncio.gather(*(c.metrics() for c in counters))
    gaps=[v for r in results for p in r["peers"] for v in p["gaps"]]
    latency=[p["frameOpportunity"] for r in results for p in r["peers"]]
    local=[p for r in results for p in r["peers"]]
    own_latency=[p["ownPointerToGeometryMs"] for p in local if p["ownPointerToGeometryMs"] is not None]
    return {"mode":mode,"geometry_mode":geometry_mode,"rounds":rounds,"samples":results,"peer_frame_opportunity_ms":timing_summary(latency),
            "peer_held_progress":held_progress_evidence([p["peerProgress"] for p in local],5),
            "paired_input_to_peer_geometry":paired_input_evidence([r["peers"] for r in results],5),
            "own_pointer_to_geometry_ms":timing_summary(own_latency),
            "own_geometry_missing":len(local)-len(own_latency),
            "own_geometry_while_held":sum(p["ownBeforeRelease"] is True for p in local),
            "raf_gap_ms":timing_summary(gaps),"raf_gaps_over_33ms":sum(g>33.34 for g in gaps),
            "seen_while_both_held":sum(sum(r["held"]) for r in results),
            "wire":[c.wire() for c in counters],
            "page_metrics":[{"task_ms":round((a["TaskDuration"]-b["TaskDuration"])*1000,2),
                "js_heap_start":b["JSHeapUsedSize"],"js_heap_end":a["JSHeapUsedSize"]} for b,a in zip(before,after)]}


SCREEN = r"""({mode,x,y})=>{
    if(mode==="vnext"){
        const g=document.querySelector('[data-board-ink-pilot] svg[aria-label="Тестовая доска"] > g');
        const q=new DOMPoint(x,y).matrixTransform(g.getScreenCTM());return [q.x,q.y];
    }
    const w=document.querySelector('.world'),r=w.getBoundingClientRect(),s=new DOMMatrix(getComputedStyle(w).transform).a;
    return [r.left+x*s,r.top+y*s];
}"""


async def configure_matched_erasers(mode,pages):
    """Match the actual UI brush width, without private state mutation."""
    for page in pages:
        a=await page.evaluate(SCREEN,{"mode":mode,"x":500,"y":100})
        b=await page.evaluate(SCREEN,{"mode":mode,"x":600,"y":200})
        assert all(abs((v-u)-100)<.1 for u,v in zip(a,b)), (mode,"nonunit comparison scale",a,b)
        if mode=="legacy":
            await page.locator('[data-interface-control="eraser"]:visible').first.click()
            await set_legacy_brush(page)
        else:
            await page.get_by_role("button",name="Ластик",exact=True).click()
            # Ordinary route defaults to 22px; explicitly select matched
            # 16px using its public UI. Isolated fixture remains fixed at 8.
            settings=page.get_by_role("button",name="Настройки ластика",exact=True)
            if await settings.count():
                await settings.click()
                await page.get_by_role("button",name="16 пикселей",exact=True).click()
                await page.get_by_role("button",name="Готово с настройками",exact=True).click()
                assert await page.locator("[data-pilot-eraser-diameter]").get_attribute("data-pilot-eraser-diameter")=="16"


async def paired_edits(mode,pages,counters,read_geometry,*,move_from=100,dy=MOVE_DY,
                       cut_id=CUT_ID,cut_y=CUT_Y,cut_x=CUT_X,cut_sweep=30,
                       draw_author=None,draw_ys=None,sustained=False):
    """Group move and partial cut; optionally a simultaneous independent pen.

    Both brushes have diameter 16 at the asserted 1:1 camera scale.
    Keep the matched center/endpoint checks; do not require equal cut IDs.
    """
    actor,peer=pages
    mixed=draw_author is not None
    assert mixed == (draw_ys is not None)
    assert not sustained or (mode=="vnext" and mixed)

    async def screen(x,y):
        return await actor.evaluate(SCREEN,{"mode":mode,"x":x,"y":y})

    def check(x,y,visible):
        return {"x":x,"y":y,"visible":visible}

    async def edit(kind,start,end,baseline,target,match):
        gesture_started=perf_counter()
        before=await read_geometry()
        paths=[(actor,start,end)]
        observations=[(peer,baseline,target)]
        final_checks=list(target)
        if mixed:
            y=draw_ys[0 if kind=="group_move" else 1]
            if mode=="legacy":
                await peer.locator('[data-interface-control="pen"]:visible').first.click()
            else:
                await peer.get_by_role("button",name="Карандаш",exact=True).click()
            left,right=MIXED_DRAW_X
            draw_start,draw_end=[await peer.evaluate(SCREEN,{"mode":mode,"x":x,"y":y}) for x in (left,right)]
            paths.append((peer,draw_start,draw_end))
            observer_draw_start=await screen(left,y)
            draw_check=check((left+right)/2,y,True)
            observations.append((actor,[{**draw_check,"visible":False}],[draw_check]))
            final_checks.append(draw_check)
            edit_match=match
            match=lambda before,after:matches_with_draw(before,after,edit_match,author=draw_author,y=y)
        for page in pages:
            probe=await page.evaluate(PROBE,{"mode":mode,"start":False,"checks":target,"beforeChecks":baseline})
            assert not probe["initial"], (kind,"already satisfied",mode)
            if mixed:
                assert not (await page.evaluate(PROBE,{"mode":mode,"start":False,"checks":[draw_check]}))["initial"], (mode,kind,"draw lane occupied")
        for page,first,last in paths:
            size=page.viewport_size
            assert all(0<x<size["width"] and 0<y<size["height"] for x,y in (first,last)),(mode,kind,"offscreen gesture",first,last)
        admission_wait_ms=None
        if mode=="vnext":
            # The prior gesture's geometry may be visible/durable on the
            # server while its local FIFO still awaits ACK/echo retirement.
            # Measure this delay separately; do not retry an unadmitted down.
            admission_started=perf_counter()
            async def ready(page,attribute):
                await page.wait_for_function("""attribute=>{
                    const pilot=document.querySelector('[data-board-ink-pilot]');
                    return pilot?.getAttribute(attribute)==="true"&&!pilot.querySelector('[role="alert"]');
                }""",arg=attribute,timeout=15000)
            await asyncio.gather(ready(actor,"data-ink-edit-ready"),
                                 *([ready(peer,"data-ink-draw-ready")] if mixed else []))
            admission_wait_ms=round((perf_counter()-admission_started)*1000,2)
        for counter in counters:
            counter.reset()
            if mode=="vnext":
                counter.trace=WirePhases()
        metrics_before=await asyncio.gather(*(c.metrics() for c in counters))
        await asyncio.gather(*(page.mouse.move(*first) for page,first,_ in paths))
        try:
            await asyncio.gather(*(page.evaluate(PROBE,{"mode":mode,"start":True,"checks":checks,"beforeChecks":initial,
                "moveIds":list(MOVE_IDS) if mode=="vnext" and kind=="group_move" and page is peer else None})
                                   for page,initial,checks in observations))
            started=perf_counter()
            if mode=="vnext":
                await asyncio.gather(*(page.evaluate(POINTER_WATCH) for page,_,_ in paths))
            await asyncio.gather(*(page.mouse.down() for page,_,_ in paths))
            if mode=="vnext":
                initial_capture=await asyncio.gather(*(page.evaluate(POINTER_HELD) for page,_,_ in paths))
                if not all(initial_capture):
                    admission=await asyncio.gather(*(page.evaluate("""()=>{
                        const p=document.querySelector('[data-board-ink-pilot]');
                        return {state:p?.dataset.inkPilotState,draw:p?.dataset.inkDrawReady,
                          edit:p?.dataset.inkEditReady,status:p?.querySelector('[role="status"]')?.textContent,
                          alert:p?.querySelector('[role="alert"]')?.textContent??null};
                    }""") for page,_,_ in paths))
                    raise AssertionError((mode,kind,"pointer not admitted",initial_capture,admission,admission_wait_ms))
            else:
                initial_capture=None
            held_started=perf_counter()
            async def dispatch(segments):
                for step in range(1,13):
                    await asyncio.gather(*(page.mouse.move(*(a+(b-a)*step/12 for a,b in zip(first,last)))
                                           for page,first,last in segments))
                    await asyncio.sleep(.016)
            await dispatch(paths)
            dispatch_ms=(perf_counter()-started)*1000
            await asyncio.sleep(.4)
            passes=1
            if sustained:
                async def checkpoint():
                    expected=(baseline if kind=="group_move" and passes%2==0 else target)
                    if kind=="partial_erase":
                        offsets=EXTRA_CUT_OFFSETS[:min(2,passes-1)]
                        expected=target+[check(cut_x+offset,cut_y,False) for offset in offsets]
                        expected.extend(check(cut_x+offset/2,cut_y,True) for offset in offsets)
                    await asyncio.gather(
                        peer.wait_for_function("rows=>window.__pairedProbe.matches(rows)",arg=expected,timeout=10000),
                        actor.wait_for_function(DRAW_PROGRESS,arg={"start":observer_draw_start,
                            "length":(MIXED_DRAW_X[1]-MIXED_DRAW_X[0])*passes*.95},timeout=10000))
                    assert all(await asyncio.gather(*(page.evaluate(POINTER_HELD) for page,_,_ in paths))), (
                        mode,kind,"sustained pointer lost or pilot error",passes)
                await checkpoint()
                while needs_pass(perf_counter()-held_started,passes):
                    passes+=1
                    segments=[(page,*pass_path(first,last,passes,erase=kind=="partial_erase" and page is actor))
                              for page,first,last in paths]
                    # Changing cut x occurs at the outer end of the sweep,
                    # outside every seeded stroke. Both pointers stay held.
                    await asyncio.gather(*(page.mouse.move(*first) for page,first,_ in segments))
                    await dispatch(segments)
                    await checkpoint()
                if kind=="partial_erase":
                    final_checks.extend(check(cut_x+offset,cut_y,False) for offset in EXTRA_CUT_OFFSETS)
                    final_checks.extend(check(cut_x+offset/2,cut_y,True) for offset in EXTRA_CUT_OFFSETS)
            held_seconds=perf_counter()-held_started
            held_flags=await asyncio.gather(*(page.evaluate("window.__pairedProbe.state.first!==null") for page,_,_ in observations))
            await asyncio.gather(*(page.evaluate("window.__pairedProbe.state.released=true") for page,_,_ in observations))
            released_at=perf_counter()
            await asyncio.gather(*(page.mouse.up() for page,_,_ in paths))
            try:
                await asyncio.gather(*(page.wait_for_function(
                    "window.__pairedProbe.state.frameOpportunity!==null||window.__pairedProbe.state.probeError",
                    timeout=15000) for page,_,_ in observations))
                probes=await asyncio.gather(*(page.evaluate("()=>{window.__pairedProbe.stop();return window.__pairedProbe.state}")
                                              for page,_,_ in observations))
                assert not any(probe["probeError"] for probe in probes),"render probe failed"
            except Exception:
                # The previous timeout discarded every observation before
                # wire/geometry diagnostics. Capture them before cleanup.
                if mode=="vnext":
                    diagnostics=await asyncio.gather(*(page.evaluate("""()=>{
                        const pilot=document.querySelector('[data-board-ink-pilot]');
                        let probe=null;try{probe=window.__pairedProbe.inspect()}catch{probe={inspectFailed:true}}
                        const alert=pilot?.querySelector('[role="alert"]');
                        return {probe,state:pilot?.dataset.inkPilotState,alert:!!alert,
                          alertCode: /^Error: [a-z_]+$/.test(alert?.textContent??"")?alert.textContent:null,
                          pointerCaptured:!!pilot?.querySelector('svg')?.hasPointerCapture(window.__sustainedPointer),
                          disabledPen:pilot?.querySelector('button[aria-pressed]')?.disabled};
                    }""") for page,_,_ in observations),return_exceptions=True)
                    phase_evidence=[c.trace.summary(released_at,counters[1-i].trace)
                                    if c.trace else None for i,c in enumerate(counters)]
                    actual=await read_geometry()
                    changed=sorted(k for k in before.keys() & actual.keys() if before[k]!=actual[k])
                    added=sorted(actual.keys()-before.keys())
                    removed=sorted(before.keys()-actual.keys())
                    print("Mixed render timeout evidence",{"gesture":kind,"mixed":mixed,
                        "initial_capture":initial_capture,"held":held_flags,
                        "observations":diagnostics,"wire_phases":phase_evidence,
                        "wire_control":[dict(c.trace.control) if c.trace else None for c in counters],
                        "durable_counts":[len(changed),len(added),len(removed)],
                        "group_endpoints":[(key,actual[key][1][0],actual[key][1][-1])
                            for key in MOVE_IDS if key in actual and actual[key][1]],
                        "durable_matches":match(before,actual)},flush=True)
                raise
        finally:
            await asyncio.gather(*(page.mouse.up() for page,_,_ in paths))
            await asyncio.gather(*(page.evaluate("window.__pairedProbe?.stop()") for page,_,_ in observations))
        held,evidence=held_flags[0],probes[0]
        first_edit_ms=first_draw_ms=None
        snapshot_times=[]
        for poll_count in range(1,201):
            independent=True
            if sustained:
                read_started=perf_counter()
                actual,finished=await read_geometry(include_finished=True)
                observed=perf_counter()
                snapshot_times.append((observed-read_started)*1000)
                edit_done,draw_done=mixed_status(before,actual,finished,edit_match,
                    author=draw_author,y=y,min_length=(MIXED_DRAW_X[1]-MIXED_DRAW_X[0])*passes*.95)
                if edit_done and first_edit_ms is None:
                    first_edit_ms=(observed-released_at)*1000
                if draw_done and first_draw_ms is None:
                    first_draw_ms=(observed-released_at)*1000
                independent=edit_done and draw_done and finished==set(actual)
            else:
                actual=await read_geometry()
            if independent and match(before,actual):
                durable_ms=(perf_counter()-released_at)*1000
                break
            await asyncio.sleep(.05)
        else:
            def describe(key):
                style,points=actual[key]
                return (key,style,len(points),points[0] if points else None,points[-1] if points else None)
            changed=sorted(k for k in before.keys() & actual.keys() if before[k]!=actual[k])
            added=sorted(actual.keys()-before.keys())
            removed=sorted(before.keys()-actual.keys())
            raise AssertionError((mode,kind,"mixed",mixed,"durable geometry did not converge",
                "counts",(len(changed),len(added),len(removed)),
                "changed",[describe(k) for k in changed[:8]],"added",[describe(k) for k in added[:8]],"removed",removed[:8]))
        for page in pages:
            await page.wait_for_function("args=>("+PROBE+")(args).initial",
                arg={"mode":mode,"start":False,"checks":final_checks},timeout=15000)
            # Check again after two actual frame opportunities to catch a
            # transient matching state followed by a stale redraw.
            await page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))")
            assert (await page.evaluate(PROBE,{"mode":mode,"start":False,"checks":final_checks}))["initial"], (mode,kind,"post-commit render")
        both_render_ms=(perf_counter()-released_at)*1000
        metrics_after=await asyncio.gather(*(c.metrics() for c in counters))
        phases=None
        wire_phases=None
        if mode=="vnext":
            actor_wire,draw_wire=[c.trace.summary(released_at,counters[1-i].trace) for i,c in enumerate(counters)]
            wire_phases={"editor":actor_wire,"peer":draw_wire,
                         "control":[dict(c.trace.control) for c in counters]}
            for counter in counters:
                counter.trace=None
        if sustained:
            expected_kind="translate" if kind=="group_move" else "cut_sweep"
            assert expected_kind in actor_wire and draw_wire.get("finish",{}).get("ops")==1, (
                mode,kind,"missing wire phase evidence",actor_wire,draw_wire)
            phases={"edit_observed_ms":round(first_edit_ms,2),
                    "draw_finished_observed_ms":round(first_draw_ms,2),
                    "snapshot_read_ms":timing_summary(snapshot_times),
                    "editor_wire":actor_wire,"drawer_wire":draw_wire}
        if mode=="vnext":
            # Keep the held gate unchanged. Log the common monotonic clock
            # reference for correlation with server write timing, not thousands
            # of redundant frame gaps in the exception.
            compact_probes=[{**{k:v for k,v in probe.items() if k!="gaps"},
                             "gaps_ms":timing_summary(probe["gaps"])} for probe in probes]
            assert all(held_flags),(mode,kind,"not visible while held",held_flags,
                {"release_clock_ms":round(released_at*1000,2),"probes":compact_probes,
                 "wire_phases":wire_phases})
        print(f"Matched BoardApp edit PASS: {mode} {kind} mixed={mixed} held={held_flags} peer_frame_ms={evidence['frameOpportunity']:.2f} admission_wait_ms={admission_wait_ms}",flush=True)
        return {"gesture":kind,"held":held,"dispatch_ms":round(dispatch_ms,2),
                "admission_wait_ms":admission_wait_ms,
                "peer_frame_opportunity_ms":round(evidence["frameOpportunity"],2),
                "raf_gap_ms":timing_summary(evidence["gaps"]),
                "raf_gaps_over_33ms":sum(g>33.34 for g in evidence["gaps"]),
                "probe":evidence,"durable_geometry_checked":True,
                "release_to_durable_observed_ms":round(durable_ms,2),
                "release_to_both_render_observed_ms":round(both_render_ms,2),
                "geometry_poll_count":poll_count,
                "gesture_elapsed_ms":round((perf_counter()-gesture_started)*1000,2),
                "held_seconds":held_seconds,"passes":passes,
                "durable_phases":phases,"wire_phases":wire_phases,
                "concurrent_draw":({"author":draw_author,"held":held_flags[1],"probe":probes[1],
                                   "frame_opportunity_ms":probes[1]["frameOpportunity"]} if mixed else None),
                "wire":[c.wire() for c in counters],
                "page_metrics":[{"task_ms":round((a["TaskDuration"]-b["TaskDuration"])*1000,2),
                    "js_heap_start":b["JSHeapUsedSize"],"js_heap_end":a["JSHeapUsedSize"]} for b,a in zip(metrics_before,metrics_after)]}

    if mode=="legacy":
        await actor.locator('[data-interface-control="select"]:visible').first.click()
        # The selection toolbar can cover a second Shift-click on nearby
        # strokes. Use the actual empty-canvas marquee instead; its setup
        # is deliberately outside the measured move gesture.
        corner,opposite=[await screen(x,y+move_from-100) for x,y in MOVE_RECT]
        hit=await actor.evaluate("""([x,y])=>{
            const el=document.elementFromPoint(x,y);
            return {inside:!!el?.closest('section.board'),
                    blocked:!!el?.closest('button,input,select,textarea,[role="button"],.selection-toolbar-screen,[data-object],[data-board-interactive]'),
                    tag:el?.tagName,cls:el?.getAttribute('class')};
        }""",corner)
        assert hit["inside"] and not hit["blocked"], ("legacy marquee start obstructed",corner,hit)
        await actor.mouse.move(*corner)
        await actor.mouse.down()
        try:
            await actor.mouse.move(*opposite,steps=8)
        finally:
            await actor.mouse.up()
        selected_js="""()=>Array.from(document.querySelectorAll('.board-object.selected[data-object]'),el=>el.dataset.object)"""
        try:
            await actor.wait_for_function("""ids=>{
                const selected=Array.from(document.querySelectorAll('.board-object.selected[data-object]'),el=>el.dataset.object);
                return selected.length===ids.length&&ids.every(id=>selected.includes(id))&&
                       document.querySelector('.group-count-badge')?.textContent==='2';
            }""",arg=list(MOVE_IDS),timeout=5000)
        except Exception as error:
            actual=await actor.evaluate(selected_js)
            badge=await actor.locator(".group-count-badge").all_text_contents()
            raise AssertionError(("legacy marquee did not select exact group",corner,opposite,actual,badge)) from error
        require_move_selection(await actor.evaluate(selected_js))
        # Drag a member of the selection, just like the normal user gesture.
        # The group grip exists but is not a hit target in the desktop fixture.
        # Do not force clicks through an overlay or mutate selection state.
    else:
        await actor.get_by_role("button",name="Перемещение",exact=True).click()
        await actor.keyboard.down("Shift")
        try:
            for index,key in enumerate(MOVE_IDS,1):
                hit=await actor.evaluate(STROKE_HIT,{"mode":mode,"id":key})
                assert hit["point"] is not None,("pilot selection stroke not hittable",key,hit)
                await actor.mouse.click(*hit["point"])
                await actor.wait_for_function(
                    """count=>document.querySelector('[data-pilot-selection-count="'+count+'"]')!==null""",
                    arg=index,timeout=5000)
        finally:
            await actor.keyboard.up("Shift")
    hit=await actor.evaluate(STROKE_HIT,{"mode":mode,"id":MOVE_IDS[0]})
    assert hit["point"] is not None,(mode,"selected stroke not hittable",hit)
    start=hit["point"]
    old_screen=await screen(595,move_from)
    new_screen=await screen(595,move_from+dy)
    end=[a+b-c for a,b,c in zip(start,new_screen,old_screen)]
    old=[check(550,y,True) for y in (move_from,move_from+25)]
    new=[check(550,y+dy,False) for y in (move_from,move_from+25)]
    target=[{**p,"visible":not p["visible"]} for p in old+new]
    move=await edit("group_move",start,end,old+new,target,lambda a,b:matches_move(a,b,dy=dy))

    if mode=="legacy":
        await actor.locator('[data-interface-control="eraser"]:visible').first.click()
        await require_legacy_brush(actor)
    else:
        await actor.get_by_role("button",name="Ластик",exact=True).click()
        diameter=actor.locator("[data-pilot-eraser-diameter]")
        if await diameter.count():
            assert await diameter.get_attribute("data-pilot-eraser-diameter")=="16"
    ends=[check(x,cut_y,True) for x in (cut_x-70,cut_x+80)]
    center=check(cut_x,cut_y,True)
    cut=await edit("partial_erase",await screen(cut_x,cut_y-cut_sweep),await screen(cut_x,cut_y+cut_sweep),
                   ends+[center],ends+[{**center,"visible":False}],
                   lambda a,b:matches_cut(a,b,cut_id=cut_id,cut_y=cut_y,cut_x=cut_x,
                                          extra_centers=tuple(cut_x+x for x in EXTRA_CUT_OFFSETS) if sustained else ()))
    return [move,cut]


async def paired_mixed_edits(mode,pages,counters,read_geometry,*,teacher,student,sustained=False):
    """Five repeated role swaps; no reconnect, reset, or cleared board.

    Every compound gesture must retain all unaffected durable ink, including
    previous cuts and drawings. Capture actual elapsed time and separate the
    first render observation from post-release durable/render observation.
    """
    results=[]
    initial=await read_geometry()
    memory_before=(await asyncio.gather(*(c.post_gc_memory() for c in counters))) if sustained else None
    started=perf_counter()
    for index,(cut_id,cut_x,cut_y,sweep,ys) in enumerate(mixed_turns()):
        actor_index,draw_author,move_from,dy=(1,teacher,160,-MOVE_DY) if index%2==0 else (0,student,100,MOVE_DY)
        order=(actor_index,1-actor_index)
        rows=await paired_edits(mode,[pages[i] for i in order],[counters[i] for i in order],read_geometry,
                               move_from=move_from,dy=dy,cut_id=cut_id,cut_y=cut_y,cut_x=cut_x,cut_sweep=sweep,
                               draw_author=draw_author,draw_ys=ys,sustained=sustained)
        results.extend({**row,"actor":"student" if actor_index else "teacher","turn":index+1,
                        "draw_y":ys[j],"cut_target":cut_id if j else None,
                        "cut_center":[cut_x,cut_y] if j else None,"cut_sweep":sweep if j else None}
                       for j,row in enumerate(rows))
        print(f"Matched mixed turn {index+1}/{len(mixed_turns())}: {mode} elapsed_ms={(perf_counter()-started)*1000:.2f}",flush=True)
    final=await read_geometry()
    assert group_returns_to_initial(initial,final),(mode,"accumulated group drift")
    assert len(results)==2*len(mixed_turns())
    summary={}
    for kind in ("group_move","partial_erase"):
        rows=[row for row in results if row["gesture"]==kind]
        summary[kind]={metric:timing_summary([row[metric] for row in rows])
                       for metric in ("peer_frame_opportunity_ms","dispatch_ms",
                                      "release_to_durable_observed_ms","release_to_both_render_observed_ms",
                                      "gesture_elapsed_ms","geometry_poll_count")}
        summary[kind]["concurrent_draw_frame_ms"]=timing_summary([row["concurrent_draw"]["frame_opportunity_ms"] for row in rows])
        summary[kind]["held_both_count"]=sum(row["held"] and row["concurrent_draw"]["held"] for row in rows)
        if mode=="vnext":
            summary[kind]["admission_wait_ms"]=timing_summary([row["admission_wait_ms"] for row in rows])
        if sustained:
            summary[kind]["independent_durable"]={key:timing_summary([row["durable_phases"][key] for row in rows])
                for key in ("edit_observed_ms","draw_finished_observed_ms")}
            summary[kind]["snapshot_read_medians_ms"]=timing_summary(
                [row["durable_phases"]["snapshot_read_ms"]["median"] for row in rows])
        summary[kind]["first_half_peer_frame_ms"]=timing_summary([row["peer_frame_opportunity_ms"] for row in rows[:len(rows)//2]])
        summary[kind]["last_half_peer_frame_ms"]=timing_summary([row["peer_frame_opportunity_ms"] for row in rows[len(rows)//2:]])
    held_total=sum(row["held_seconds"] for row in results)
    if sustained:
        assert all(row["held_seconds"]>=HOLD_SECONDS and row["passes"]>=3 and row["passes"]%2==1
                   for row in results)
        assert held_total>=HOLD_SECONDS*len(results)
    elapsed_ms=round((perf_counter()-started)*1000,2)
    performance_evidence=None
    if sustained:
        memory_after=await asyncio.gather(*(c.post_gc_memory() for c in counters))
        performance_evidence=sustained_frame_memory(results,memory_before,memory_after)
    return results,{"turns":len(mixed_turns()),"gestures":len(results),
                    "sustained":sustained,"held_seconds":round(held_total,3),
                    "passes":sum(row["passes"] for row in results),
                    "elapsed_ms":elapsed_ms,
                    "group_no_accumulated_drift":True,"summary":summary,
                    "frame_memory_evidence":performance_evidence,
                    "timing_note":"release-to-durable observation includes peer probe completion and polling; not isolated DB latency"}
