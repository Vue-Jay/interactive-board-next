"""Controlled checkpoint decode/restore comparison; not browser/FPS evidence.

Run from the checkout: python scripts/benchmark-ink-checkpoint.py --baseline-ref SHA
Both versions receive identical JSON on this interpreter, alternating run order.
Only the selected historical ink_operations module is loaded; no network/write API.
"""
import argparse
import gc
import hashlib
import importlib.util
import json
from pathlib import Path
import statistics
import subprocess
import sys
import tempfile
from time import perf_counter

ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT/"server"))


def load_module(path,name):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec)
    sys.modules[name]=module
    spec.loader.exec_module(module)
    return module


def fixture(count):
    strokes=[]
    for i in range(count):
        x,y=(i%100)*8,(i//100)*4
        points=[[x+j/4,y+j%2] for j in range(20)]
        strokes.append(dict(id=f"s{i}",generation=1,author="teacher",kind="pen",color="#123456",weight=3,
                            points=points,bounds=[x,y,x+19/4,y+1],finished=True,translation=[0,0],rotation=0))
    return json.dumps(dict(sequence=count*2,strokes=strokes,tombstones={},archive={},cut_children={}),
                      separators=(",",":"),allow_nan=False)


def timed(module,raw):
    started=perf_counter()
    snapshot=json.loads(raw)
    decoded=perf_counter()
    room=module.InkReplay.from_snapshot(snapshot)
    restored=perf_counter()
    return {"decode_ms":(decoded-started)*1000,"restore_ms":(restored-decoded)*1000,
            "total_ms":(restored-started)*1000},room


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline-ref",required=True)
    parser.add_argument("--rounds",type=int,default=7)
    parser.add_argument("--strokes",default="2700,10000")
    args=parser.parse_args()
    counts=[int(value) for value in args.strokes.split(",")]
    if not 1<=args.rounds<=31 or not counts or any(not 1<=n<=10000 for n in counts):
        parser.error("rounds must be 1..31 and scene sizes 1..10000")
    source=subprocess.check_output(["git","show",f"{args.baseline_ref}:server/ink_operations.py"],cwd=ROOT,text=True)
    with tempfile.TemporaryDirectory(prefix="lektrus-checkpoint-") as directory:
        path=Path(directory)/"baseline.py"
        path.write_text(source)
        baseline=load_module(path,"ink_checkpoint_baseline")
        current=load_module(ROOT/"server/ink_operations.py","ink_checkpoint_candidate")
        scenes=[]
        for count in counts:
            raw=fixture(count)
            before=baseline.InkReplay.from_snapshot(json.loads(raw)).snapshot()
            after=current.InkReplay.from_snapshot(json.loads(raw)).snapshot()
            if json.dumps(before,sort_keys=True)!=json.dumps(after,sort_keys=True):
                raise AssertionError("canonical checkpoint projection differs")
            for module in (baseline,current):
                timed(module,raw)
            samples={"baseline":[],"candidate":[]}
            modules={"baseline":baseline,"candidate":current}
            for i in range(args.rounds):
                for name in (("baseline","candidate") if i%2==0 else ("candidate","baseline")):
                    gc.collect()
                    timing,room=timed(modules[name],raw)
                    samples[name].append(timing)
                    del room
            medians={name:{key:round(statistics.median(sample[key] for sample in values),3)
                           for key in values[0]} for name,values in samples.items()}
            scenes.append({"strokes":count,"points":count*20,"json_bytes":len(raw.encode()),
                           "canonical_equal":True,"median_ms":medians,
                           "samples":{name:[{key:round(value,3) for key,value in row.items()} for row in values]
                                      for name,values in samples.items()}})
        print(json.dumps({"baseline_ref":args.baseline_ref,"python":sys.version.split()[0],
                          "baseline_module_sha256":hashlib.sha256(source.encode()).hexdigest(),
                          "candidate_module_sha256":hashlib.sha256((ROOT/"server/ink_operations.py").read_bytes()).hexdigest(),
                          "rounds":args.rounds,"alternating_order":True,"gc_collect_before_each":True,
                          "scope":"synthetic JSON decode and checkpoint restoration only","scenes":scenes},indent=2))


if __name__=="__main__":
    main()
