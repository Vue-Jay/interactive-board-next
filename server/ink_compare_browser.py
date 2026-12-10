"""Comparable, bounded real-UI measurements for both BoardApp writers.

Sample actual rendered SVG geometry / legacy raster alpha at the same world
coordinate. Frame gaps include probe and automation overhead; they are not
physical display FPS. No speculative state or HTTP ACK substitutes for pixels.
"""
import asyncio
from statistics import median
from time import perf_counter

PROBE = r"""({mode,point,start})=>{
    if(window.__pairedProbe?.stop)window.__pairedProbe.stop();
    const pilot=mode==="vnext",root=()=>document.querySelector(pilot?'[data-board-ink-pilot] svg[aria-label="Тестовая доска"] > g':'.world');
    const screen=p=>{
      const w=root();if(!w)throw Error("comparison_world_missing");
      if(pilot){const q=new DOMPoint(p.x,p.y).matrixTransform(w.getScreenCTM());return {x:q.x,y:q.y}}
      const r=w.getBoundingClientRect(),s=new DOMMatrix(getComputedStyle(w).transform).a;
      return {x:r.left+p.x*s,y:r.top+p.y*s}
    };
    const seen=()=>{
      const {x,y}=screen(point);
      const selector=pilot?'[data-ink-id]:not([data-ink-id^="comparison-base-"]) path,[data-ink-id]:not([data-ink-id^="comparison-base-"]) circle':
        '.board-object.object-pen:not([data-object^="comparison-base-"]) svg polyline,.board-object.object-marker:not([data-object^="comparison-base-"]) svg polyline,.board-object.object-pen:not([data-object^="comparison-base-"]) svg circle,.board-object.object-marker:not([data-object^="comparison-base-"]) svg circle';
      if([...document.querySelectorAll(selector)].some(el=>{
        const m=el.getScreenCTM(),style=getComputedStyle(el);
        if(!m||style.visibility==="hidden"||style.display==="none"||Number(style.opacity)===0)return false;
        const p=new DOMPoint(x,y).matrixTransform(m.inverse());
        return (style.stroke!=="none"&&el.isPointInStroke(p))||(style.fill!=="none"&&el.isPointInFill(p));
      }))return true;
      return !pilot&&[...document.querySelectorAll('.viewer-ink-canvas')].some(c=>{
        const r=c.getBoundingClientRect();
        if(x<r.left||x>r.right||y<r.top||y>r.bottom||!c.width||!c.height)return false;
        const px=Math.max(0,Math.min(c.width-1,Math.round((x-r.left)*c.width/r.width)));
        const py=Math.max(0,Math.min(c.height-1,Math.round((y-r.top)*c.height/r.height)));
        const sx=Math.max(0,px-2),sy=Math.max(0,py-2);
        return c.getContext('2d').getImageData(sx,sy,Math.min(5,c.width-sx),Math.min(5,c.height-sy)).data.some((v,i)=>i%4===3&&v>25);
      });
    };
    const initial=seen();
    if(!start)return {initial,screen:screen(point)};
    if(initial)throw Error("comparison_probe_already_inked");
    const state={first:null,frameOpportunity:null,gaps:[],released:false,beforeRelease:null};
    const t=performance.now();let previous=null,frame=0,paintFrames=0;
    const tick=now=>{
      if(previous!==null&&state.gaps.length<2000)state.gaps.push(now-previous);
      previous=now;
      if(state.first===null&&seen()){
        state.first=performance.now()-t;state.beforeRelease=!state.released;
      }
      if(state.first!==null&&state.frameOpportunity===null&&++paintFrames>=3)
        state.frameOpportunity=performance.now()-t;
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    window.__pairedProbe={state,stop:()=>cancelAnimationFrame(frame)};
    return {initial,screen:screen(point)};
}"""


def timing_summary(values):
    ordered=sorted(values)
    if not ordered:
        return None
    return {"count":len(ordered),"median":round(median(ordered),2),
            "p95_nearest_rank":round(ordered[max(0,(95*len(ordered)+99)//100-1)],2),
            "max":round(ordered[-1],2)}


class WireCounter:
    """Payload bytes only, not TCP/TLS overhead; CDP HTTP encoded response bytes."""
    def __init__(self):
        self.reset()

    def reset(self):
        self.ws_sent=self.ws_received=self.http_response_encoded=self.http_request_body=0
        self.http_requests=0

    async def attach(self,page):
        def count_socket(ws):
            def size(payload):
                return len(payload.encode("utf-8")) if isinstance(payload,str) else len(payload)
            def sent(payload):
                self.ws_sent+=size(payload)
            def received(payload):
                self.ws_received+=size(payload)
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

    def wire(self):
        return {k:getattr(self,k) for k in ("ws_sent","ws_received","http_response_encoded","http_request_body","http_requests")}


async def paired_draws(mode,pages,counters,settled,rounds=3):
    """Identical input points/cadence, bidirectional active-pointer samples."""
    for counter in counters:
        counter.reset()
    before=await asyncio.gather(*(c.metrics() for c in counters))
    results=[]
    for index in range(rounds):
        ys=(140+100*index,190+100*index)
        # 12 moves (one point per 16ms plus real automation dispatch time).
        paths=[[(220+10*i,y) for i in range(13)] for y in ys]
        points=[{"x":280,"y":ys[1-i]} for i in range(2)]
        baseline=await asyncio.gather(*(p.evaluate(PROBE,{"mode":mode,"point":point,"start":False}) for p,point in zip(pages,points)))
        assert all(not row["initial"] for row in baseline)
        async def screen(page,xy):
            # Do not stop the running probe when converting pointer coords.
            return await page.evaluate("""({mode,x,y})=>{
                if(mode==="vnext"){const g=document.querySelector('[data-board-ink-pilot] svg[aria-label="Тестовая доска"] > g');
                    const q=new DOMPoint(x,y).matrixTransform(g.getScreenCTM());return [q.x,q.y]}
                const w=document.querySelector('.world'),r=w.getBoundingClientRect(),s=new DOMMatrix(getComputedStyle(w).transform).a;
                return [r.left+x*s,r.top+y*s]
            }""",{"mode":mode,"x":xy[0],"y":xy[1]})
        # Precompute screen coordinates using one transform per page to avoid
        # per-point Playwright RPCs adding asymmetric input cost.
        screen_paths=[]
        for page,path in zip(pages,paths):
            start,end=await screen(page,path[0]),await screen(page,path[-1])
            screen_paths.append([[start[0]+(end[0]-start[0])*i/12,start[1]+(end[1]-start[1])*i/12] for i in range(13)])
            size=page.viewport_size
            assert all(0<x<size["width"] and 0<y<size["height"] for x,y in screen_paths[-1])
        try:
            await asyncio.gather(*(page.mouse.move(*path[0]) for page,path in zip(pages,screen_paths)))
            # Start clocks immediately before dispatch; no per-point RPCs to probes.
            await asyncio.gather(*(page.evaluate(PROBE,{"mode":mode,"point":point,"start":True}) for page,point in zip(pages,points)))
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
        try:
            await asyncio.gather(*(p.wait_for_function("window.__pairedProbe.state.frameOpportunity!==null",timeout=15000) for p in pages))
            probes=await asyncio.gather(*(p.evaluate("()=>{window.__pairedProbe.stop();return window.__pairedProbe.state}") for p in pages))
        finally:
            await asyncio.gather(*(p.evaluate("window.__pairedProbe?.stop()") for p in pages))
        # Confirm actual persistence and two distinct identities before the
        # next round. No ID deduplication may hide a lost stroke.
        await settled(index+1)
        results.append({"dispatch_ms":round(dispatch_ms,2),"held":held,"peers":probes})
    after=await asyncio.gather(*(c.metrics() for c in counters))
    gaps=[v for r in results for p in r["peers"] for v in p["gaps"]]
    latency=[p["frameOpportunity"] for r in results for p in r["peers"]]
    return {"mode":mode,"rounds":rounds,"samples":results,"peer_frame_opportunity_ms":timing_summary(latency),
            "raf_gap_ms":timing_summary(gaps),"raf_gaps_over_33ms":sum(g>33.34 for g in gaps),
            "seen_while_both_held":sum(sum(r["held"]) for r in results),
            "wire":[c.wire() for c in counters],
            "page_metrics":[{"task_ms":round((a["TaskDuration"]-b["TaskDuration"])*1000,2),
                "js_heap_start":b["JSHeapUsedSize"],"js_heap_end":a["JSHeapUsedSize"]} for b,a in zip(before,after)]}
