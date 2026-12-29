"""Optional regression input for the disposable two-profile area browser test.

Run only from the isolated lesson stand. No supplied account, token, board or
request ID is sent. The export has pointer samples but no source geometry.
"""
import asyncio
import json
import os
from pathlib import Path
from statistics import median
import sys
from time import perf_counter
from uuid import uuid4, UUID


def prepare(path):
    doc=json.loads(Path(path).read_text())
    erase=doc["memory"]["erase"]
    batch=doc["durable"]["data"]["batches"][0]
    ops=json.loads(batch["wire"])["operations"]
    assert doc["memory"]["blockedReason"]=="archive_capacity" and doc["memory"]["sequence"]==3175
    assert len(ops)==32 and len(erase["pending"])==608
    assert all(o["type"]=="cut_sweep" and o["area"] and o["offset"]==536
               and o["generation"]==1 and len(o["children"])==1 for o in ops)
    assert all(a["children"]==[b["stroke_id"]] for a,b in zip(ops,ops[1:]))
    for i,op in enumerate(ops):
        op.update(op_id=f"flight-{i}",stroke_id=f"edge-{901+i}",children=[f"edge-{902+i}"])
    samples=[(o["x"],o["y"]) for o in ops]+[p["end"] for p in erase["pending"]]
    points=[samples[round(i*(len(samples)-1)/535)] for i in range(536)]
    # IDs are allocated for this test board only.
    return points,ops,erase["pending"]


async def seed(board,teacher,student,points):
    """Run the pinned prior writer in a separate interpreter on the test DB."""
    before=Path(os.environ["LEKTRUS_AREA_OLD_SERVER"]).resolve()
    env={**os.environ,"PYTHONPATH":str(before)}
    proc=await asyncio.create_subprocess_exec(sys.executable,"-B",str(Path(__file__).resolve()),str(before),
        cwd=before,env=env,stdin=asyncio.subprocess.PIPE)
    await proc.communicate(json.dumps([str(board),teacher,student,points]).encode())
    assert proc.returncode==0


async def write_prior_state():
    sys.path.insert(0,sys.argv[1])
    import asyncpg
    from ink_application_gateway import create_application_gateway
    from ink_journal import append_batch
    from test_ink_operations import begin,append,finish,cut_sweep
    board,t,s,points=json.load(sys.stdin)
    board=UUID(board)
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=4) as pool:
        gateway=create_application_gateway(pool,[],["https://board.test"],legacy_busy=lambda _:False,new_boards=True)
        teacher=await gateway.authenticate(board,t["access_token"])
        student=await gateway.authenticate(board,s["access_token"])
        async def submit(identity,frames):
            await append_batch(pool,board,identity.actor,frames,authorize=identity.write,pilot_epoch=1)
        # Pad the independent lesson history to the reported watermark
        # through actual journal operations, never by rewriting the stream.
        head=await pool.fetchval("SELECT head FROM ink_vnext_streams WHERE board_id=$1",board)
        n=3175-901-4-head
        earlier=[begin("earlier","first",[[280,700]])]
        earlier.extend(append("earlier",f"previous-{i}",i,[[280+i/100,700]]) for i in range(1,n-1))
        earlier.append(finish("earlier","finished",n-1))
        for start in range(0,n,32):
            await submit(teacher,earlier[start:start+32])
        await submit(teacher,[{**begin("edge-0","start",points[:200]),"weight":48,"kind":"marker"},
            append("edge-0","more1",200,points[200:400]),append("edge-0","more2",400,points[400:]),finish("edge-0","end",536)])
        x,y=points[0]
        times=[]
        for start in range(0,901,32):
            cuts=[{**cut_sweep(f"edge-{i}",f"seed-{i}",offset=536,x=x,y=y+21,end_x=x+1,end_y=y+21,
                radius=4,children=[f"edge-{i+1}"]),"area":True} for i in range(start,min(901,start+32))]
            now=perf_counter()
            await submit(student,cuts)
            times.append(round((perf_counter()-now)*1000,1))
        print("prior 901 cuts submit ms",median(times),sorted(times)[-2],max(times),flush=True)
        await gateway.aclose()


async def setup_browser(pool,board,teacher,student,pages,origin,path):
    points,ops,pending=prepare(path)
    await seed(board,teacher,student,points)
    count=await pool.fetchval("SELECT archived_points FROM ink_vnext_streams WHERE board_id=$1",board)
    assert count==901*536
    assert await pool.fetchval("SELECT head FROM ink_vnext_streams WHERE board_id=$1",board)==3175
    a,b=pages
    account=str(student["user"]["id"])
    scope=json.dumps([account,str(board),"application-ink-v1",1],separators=(",",":"))
    req=str(uuid4())
    wire=json.dumps(dict(type="submit",request_id=req,operations=ops),separators=(",",":"))
    await b.goto(origin+"/web-build.json")
    await b.evaluate("""row=>new Promise((resolve,reject)=>{
        const req=indexedDB.open("lektrus-ink-vnext-outbox",1);
        req.onupgradeneeded=()=>{
          req.result.createObjectStore("queue",{keyPath:"key",autoIncrement:true}).createIndex("scope","scope");
          req.result.createObjectStore("meta",{keyPath:"scope"});
        };
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{
          const db=req.result,tx=db.transaction(["meta","queue"],"readwrite");
          tx.objectStore("queue").add(row);
          tx.objectStore("meta").put({scope:row.scope,count:1,bytes:row.bytes});
          tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error)
        }
    })""",dict(scope=scope,wire=wire,requestId=req,bytes=len(wire.encode())))
    flight=[{**o,"op_id":o["op_id"]} for o in ops]
    return dict(format="lektrus-ink-blocked-recovery-v1",account=account,board=str(board),writer="application-ink-v1",
        epoch=1,memory=dict(blockedReason="archive_capacity",sequence=3175,
            erase=dict(mode="partial",pending=pending,flight=flight,following=[],queued=True)),
        durable=dict(status="read",data=dict(account=account,board=str(board),writer="application-ink-v1",
            epoch=1,batches=[dict(scope=scope,wire=wire,requestId=req)])))


if __name__=="__main__":
    asyncio.run(write_prior_state())


async def measure_gestures(gateway,pool,board,teacher,pages,ready,choose,screen,pixel,check,acks):
    """Same 105 independent click targets on both revisions.

    Arm pixel probes before pointerdown. Both browser profiles are on this
    host. Timings include animation scheduling and canvas readback overhead.
    """
    from math import ceil
    from ink_journal import append_batch, audit_index
    from test_ink_operations import begin,append,finish
    from ink_compare_brush import set_legacy_brush
    a,b=pages
    identity=await gateway.authenticate(board,teacher["access_token"])
    for row in range(5):
        points=[[300+i,220+row*90] for i in range(536)]
        key=f"band-{row}"
        ops=[{**begin(key,key+"-b",points[:200]),"weight":48,"kind":"marker"},
             append(key,key+"-1",200,points[200:400]),append(key,key+"-2",400,points[400:]),
             finish(key,key+"-f",536)]
        await append_batch(pool,board,identity.actor,ops,authorize=identity.write,pilot_epoch=1)
    await asyncio.gather(*(pixel(page,[check(715,580)]) for page in pages))
    await choose(b,"eraser")
    await b.locator('[data-eraser-mode="partial"]:visible').first.click()
    await set_legacy_brush(b)
    local,peer=[],[]
    probe="""([x,y])=>{
        const alpha=()=>[...document.querySelectorAll(".viewer-ink-canvas")].some(c=>{
            const r=c.getBoundingClientRect();
            if(x<r.left||x>=r.right||y<r.top||y>=r.bottom)return false;
            return c.getContext("2d").getImageData((x-r.left)*c.width/r.width,
                (y-r.top)*c.height/r.height,1,1).data[3]>0;
        });
        if(!alpha())throw Error("missing pre-cut edge");
        const stamp=()=>performance.timeOrigin+performance.now();
        document.addEventListener("pointerdown",()=>window.inkDown=stamp(),{capture:true,once:true});
        window.firstClear=new Promise(resolve=>{
            function next(){if(!alpha())resolve(stamp());else requestAnimationFrame(next)}
            requestAnimationFrame(next);
        });
    }"""
    for j in range(105):
        x,y=await screen(b,330+(j%21)*23,238+(j//21)*90)
        await asyncio.gather(*(page.evaluate(probe,[x,y]) for page in pages))
        await b.mouse.click(x,y)
        t,u=await asyncio.wait_for(asyncio.gather(*(page.evaluate("window.firstClear") for page in pages)),10)
        down=await b.evaluate("window.inkDown")
        assert t>=down and u>=down
        local.append(round(u-down,1));peer.append(round(t-down,1))
        await ready(b)
    assert len(acks)==105
    await asyncio.gather(*(pixel(page,[check(330,220),check(330,202)]) for page in pages))
    await audit_index(pool,board)
    def summary(times):
        return [median(times),*(sorted(times)[ceil(len(times)*q)-1] for q in (.95,.99))]
    count=await pool.fetchval("SELECT archived_points FROM ink_vnext_streams WHERE board_id=$1",board)
    print("105 isolated 536-point clicks median/p95/p99. ACK",summary(acks),"local canvas",summary(local),
          "peer canvas",summary(peer),"archive",count,flush=True)
