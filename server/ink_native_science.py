"""Bounded native science models; no arbitrary nested payloads."""
import re
from ink_operations import _integer, _number

SCIENCE_IDS = ["physics-forces","physics-optics","physics-circuit-free","chem-atom","chem-periodic"]
FIELDS = {"physics-forces":{"scienceMechanics"},"physics-optics":{"scienceOptics"},
          "physics-circuit-free":{"scienceCircuit"},"chem-atom":{"scienceAtomModel"},
          "chem-periodic":{"sciencePeriodicHighlights","sciencePeriodicLayout","sciencePeriodicShowNames"}}

def require(ok):
    if not ok:
        raise ValueError("invalid_native_science")

def keys(v,required,optional=()):
    require(isinstance(v,dict) and set(required)<=v.keys() and v.keys()<=set(required)|set(optional))

def string(v,n):
    return isinstance(v,str) and len(v)<=n

def flag(v):
    return type(v) is bool

def array(v,n):
    require(isinstance(v,list) and len(v)<=n)
    return v

def identity(v,ids,n=72):
    require(string(v,n) and bool(v) and v not in ids)
    ids.add(v)

def coords(v,xmax,ymax,xmin=0,ymin=0):
    require(_number(v["x"],xmin,xmax) and _number(v["y"],ymin,ymax))

def document(v,arrays,flags):
    keys(v,["version",*arrays,*flags])
    require(type(v["version"]) is int and v["version"]==1 and all(flag(v[k]) for k in flags))
    for k,n in arrays.items():
        array(v[k],n)

def mechanics(v):
    document(v,{"bodies":60,"supports":60,"forces":180},["grid","labels"])
    ids=set()
    for b in v["bodies"]:
        keys(b,["id","kind","x","y","width","height","mass","label"])
        identity(b["id"],ids,64)
        coords(b,960,560)
        require(b["kind"] in ("block","circle") and string(b["label"],75)
                and _number(b["width"],20,420) and _number(b["height"],20,420) and _number(b["mass"],0,1e7))
    bodies=set(ids)
    for b in v["supports"]:
        keys(b,["id","kind","x","y","width","angle","label"])
        identity(b["id"],ids,64)
        coords(b,960,560)
        require(b["kind"] in ("floor","incline","pivot") and string(b["label"],75)
                and _number(b["width"],30,500) and _number(b["angle"],-75,75))
    for b in v["forces"]:
        keys(b,["id","bodyId","x","y","angle","length","magnitude","label","showValue"])
        identity(b["id"],ids,64)
        anchored=b["bodyId"] is not None
        require(not anchored or string(b["bodyId"],64) and b["bodyId"] in bodies)
        coords(b,960,560,-960 if anchored else 0,-560 if anchored else 0)
        require(string(b["label"],75) and flag(b["showValue"]) and _number(b["angle"],-360,360)
                and _number(b["length"],15,400) and _number(b["magnitude"],0,1e9))

def optics(v):
    document(v,{"elements":80,"rays":160},["grid","labels","normals"])
    ids=set()
    sources=set()
    for e in v["elements"]:
        keys(e,["id","kind","x","y","label","length","focalLength","n1","n2"])
        identity(e["id"],ids)
        coords(e,960,560)
        require(e["kind"] in ("source","mirror","converging-lens","diverging-lens","interface","screen","prism")
                and string(e["label"],75) and _number(e["length"],30,530)
                and _number(e["focalLength"],20,500) and _number(e["n1"],1,3) and _number(e["n2"],1,3))
        if e["kind"]=="source":
            sources.add(e["id"])
    ray_ids=set()
    for r in v["rays"]:
        keys(r,["id","sourceId","angle","color"])
        identity(r["id"],ray_ids)
        require(string(r["sourceId"],72) and r["sourceId"] in sources and _number(r["angle"],-85,85)
                and string(r["color"],7) and re.fullmatch("#[0-9a-fA-F]{6}",r["color"]))

def circuit(v):
    document(v,{"components":120,"junctions":240,"wires":400},["showGrid","snap"])
    ids=set()
    for c in v["components"]:
        keys(c,["id","type","x","y","rotation","label","value"],["closed"])
        identity(c["id"],ids)
        coords(c,900,580)
        require(c["type"] in ("resistor","variable-resistor","lamp","source","cell","battery","ac-source",
            "switch","push-button","fuse","ammeter","voltmeter","galvanometer","motor","diode","led",
            "capacitor","capacitor-polarized","inductor","bell","ground","photoresistor")
            and _integer(c["rotation"],0,270) and c["rotation"] in (0,90,180,270)
            and string(c["label"],60) and string(c["value"],60) and ("closed" not in c or flag(c["closed"])))
    components=set(ids)
    for j in v["junctions"]:
        keys(j,["id","x","y"])
        identity(j["id"],ids)
        coords(j,900,580)
    junctions=ids-components
    def anchor(a):
        require(isinstance(a,dict))
        if a.get("kind")=="terminal":
            keys(a,["kind","componentId","side"])
            require(string(a["componentId"],72) and a["componentId"] in components and a["side"] in ("a","b"))
        else:
            keys(a,["kind","junctionId"])
            require(a["kind"]=="junction" and string(a["junctionId"],72) and a["junctionId"] in junctions)
    for w in v["wires"]:
        keys(w,["id","from","to","route"])
        identity(w["id"],ids)
        anchor(w["from"])
        anchor(w["to"])
        require(w["from"]!=w["to"] and w["route"] in ("hvh","vhv","straight"))

def validate_science(body,extra,graph_fields):
    figure=body["graphFigureId"]
    require(not extra-graph_fields-FIELDS[figure])
    if figure=="physics-forces":
        mechanics(body.get("scienceMechanics"))
    elif figure=="physics-optics":
        optics(body.get("scienceOptics"))
    elif figure=="physics-circuit-free":
        circuit(body.get("scienceCircuit"))
    elif figure=="chem-atom":
        v=body.get("scienceAtomModel")
        keys(v,["atomicNumber","mode","labelX","labelY","showElectronConfiguration"])
        require(_integer(v["atomicNumber"],1,118) and v["mode"] in ("shell","orbit","orbital","nucleus","lewis")
                and _number(v["labelX"],-10000,10000) and _number(v["labelY"],-10000,10000)
                and flag(v["showElectronConfiguration"]))
    else:
        require(body.get("sciencePeriodicLayout","school") in ("school","long")
                and flag(body.get("sciencePeriodicShowNames",True)))
        require(all(_integer(n,1,118) for n in array(body.get("sciencePeriodicHighlights",[]),24)))
    require(all(body.get(k,[])==[] for k in ("graphPoints","graphSegments","graphAngles",
        "graphCircles","graphPolygons","graphMidpoints","graphConstraints")))

# Mirror movePhysicalPart. A pupil can move an existing part but cannot
# introduce a component, rewire a circuit or alter the teacher's parameters.
MOVABLE_PARTS = {
    "physics-forces": ("scienceMechanics", ("bodies", "supports", "forces")),
    "physics-optics": ("scienceOptics", ("elements",)),
    "physics-circuit-free": ("scienceCircuit", ("components", "junctions")),
}


def student_movement(previous, incoming):
    from ink_native_subject import unchanged
    field, parts = MOVABLE_PARTS[previous["graphFigureId"]]
    old, new = previous[field], incoming.get(field)
    if not isinstance(new, dict) or not unchanged(old, new, parts):
        return False
    for part in parts:
        a, b = old[part], new.get(part)
        editable = {"angle", "length"} if part == "forces" else {"x", "y"}
        if (not isinstance(b, list) or len(a) != len(b)
                or any(not isinstance(y, dict) or not unchanged(x, y, editable) for x, y in zip(a, b))):
            return False
    return True
