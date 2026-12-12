"""Measure pinned Playwright test-client argument serialization, not ink speed.

Run without browsers/DB: python scripts/benchmark-ink-observer.py
The JSON-text candidate retains every coordinate; fixture construction and
text creation are outside the timed Python protocol-serialization region.
Uses a private serializer from the acceptance environment (Playwright 1.64.1).
"""
import argparse
import gc
from importlib.metadata import version
import json
import statistics
import sys
from time import perf_counter

from playwright._impl._js_handle import serialize_argument


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--strokes",type=int,default=5000)
    parser.add_argument("--rounds",type=int,default=5)
    args=parser.parse_args()
    if not 1<=args.strokes<=10000 or not 1<=args.rounds<=31:
        parser.error("strokes must be 1..10000; rounds 1..31")
    scene=[]
    for i in range(args.strokes):
        x,y=10+(i%90)*8,460+(i//90)*4
        scene.append(dict(id=f"load-base-{i}",author="00000000-0000-4000-8000-000000000001",
            generation=1,kind="pen",color="#123456",weight=3,
            points=[[x+j/4,y+j%2] for j in range(20)],translation=[0,0],rotation=0,finished=True))
    text=json.dumps(scene,separators=(",",":"))
    assert json.loads(text)==scene
    samples={name:[] for name in ("nested","json_text")}
    sizes={}
    values={"nested":scene,"json_text":text}
    for i in range(args.rounds):
        for name in (("nested","json_text") if i%2==0 else ("json_text","nested")):
            gc.collect()
            started=perf_counter()
            packet=json.dumps(serialize_argument(values[name]),separators=(",",":"))
            elapsed=(perf_counter()-started)*1000
            samples[name].append(round(elapsed,3))
            sizes[name]=len(packet.encode())
            del packet
    print(json.dumps({"scope":"synthetic Playwright Python argument serialization only",
        "python":sys.version.split()[0],"playwright":version("playwright"),
        "strokes":args.strokes,"points":args.strokes*20,"rounds":args.rounds,
        "alternating_order":True,"gc_collect_before_each":True,"full_geometry_equal":True,
        "protocol_bytes":sizes,"samples_ms":samples,
        "median_ms":{name:statistics.median(values) for name,values in samples.items()}},indent=2))


if __name__=="__main__":
    main()
