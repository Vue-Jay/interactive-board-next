"""Bounded mathematical bodies on the native operation journal."""
import re
from ink_operations import _integer, _number

GRAPH_FIELDS = set(["color","graphFigureId","graphExpression","graphTriangleVertex","graphFreePathStart","graphIntervalStartClosed","graphIntervalEndClosed","graphConnectPoints","graphGrid","graphShowLabels","graphSnap","graphMagneticSnap","graphAxisLabels","graphShowCurve","graphProjections","graphShowArea","graphRotationX","graphRotationY","graphA","graphB","graphC","graphXMin","graphXMax","graphYMin","graphYMax","graphAxisLabelScale","graphAxisLabelStep","graphGridStep","graphPurpose","graphAxisMode","graphType","graphTriangleInputMode","graphPoints","graphSegments","graphAngles","graphCircles","graphPolygons","graphMidpoints","graphConstraints","graphParallelMarks","graphTriangleLines","graphGivenSides","graphGivenAngles"])
MOTION_IDS = ["physics-motion","physics-speed","physics-accelerated-speed","physics-acceleration","physics-braking","physics-rest"]
STUDENT_GRAPH_FIELDS = set(["graphPoints","graphSegments","graphAngles","graphCircles","graphPolygons","graphTriangleLines","graphTriangleVertex","graphMidpoints","graphConstraints","graphFreePathStart","graphGrid","graphSnap","graphMagneticSnap","graphAxisLabelScale","graphXMin","graphXMax","graphYMin","graphYMax","graphRotationX","graphRotationY"])
FIGURES = set(["free","blank","linear","quadratic","hyperbola","sine","cosine","number-line","triangle","quadrilateral","angle","circle","unit-circle","cube","prism","pyramid","cone","cylinder","triangle-right","triangle-equilateral","triangle-isosceles","square","rectangle","parallelogram","rhombus","kite","trapezoid","trapezoid-isosceles","trapezoid-right","pentagon","hexagon","octagon","segment","ray","line","parallel","perpendicular","rectangular-prism","triangular-pyramid","sphere",""])
BOOLS = ["graphIntervalStartClosed","graphIntervalEndClosed","graphConnectPoints","graphGrid","graphShowLabels","graphSnap","graphMagneticSnap","graphAxisLabels","graphShowCurve","graphProjections","graphShowArea"]
NUMS = ["graphRotationX","graphRotationY","graphA","graphB","graphC","graphXMin","graphXMax","graphYMin","graphYMax"]
POSITIVE = ["graphAxisLabelScale","graphAxisLabelStep","graphGridStep"]
ENUMS = {"graphPurpose":["function","coordinates","geometry","unit-circle","number-line"],"graphAxisMode":["both","x","y","none"],"graphType":["linear","quadratic","hyperbola","sin","cos"],"graphTriangleInputMode":["SSS","SAS","ASA"]}

def _fail():
    raise ValueError("invalid_native_math")

def _text(v, length=100):
    return isinstance(v,str) and len(v)<=length

def _color(v):
    return isinstance(v,str) and re.fullmatch("#[0-9a-fA-F]{6}",v) is not None

def _array(body,key,limit=80):
    v=body.get(key,[])
    if not isinstance(v,list) or len(v)>limit:
        _fail()
    return v

def validate_math(body, extra):
    if not _color(body.get("color")) or not _text(body["text"]):
        _fail()
    if body["kind"]=="fraction":
        den=body.get("fractionDenominator")
        if (extra-{"color","fractionMode","fractionNumerator","fractionDenominator"}
                or body.get("fractionMode") not in ("circle","bar")
                or not _integer(den,1,9007199254740991)
                or not _integer(body.get("fractionNumerator"),0,den)):
            _fail()
        return
    from ink_native_subject import SUBJECT_FIGURES, validate_subject
    figure=body.get("graphFigureId","")
    if not isinstance(figure,str):
        _fail()
    if figure in SUBJECT_FIGURES:
        validate_subject(body,extra,GRAPH_FIELDS)
        filtered={k:v for k,v in body.items() if k in GRAPH_FIELDS or k in ("kind","text")}
        if figure=="chem-organic-free":
            bonds=_array(body,"graphSegments",240)
            if any(not isinstance(s,dict) or not _integer(s.get("bondOrder",1),1,3) for s in bonds):
                _fail()
            filtered["graphSegments"]=[{k:v for k,v in s.items() if k!="bondOrder"} for s in bonds]
        filtered["graphFigureId"]="free"
        validate_math(filtered,extra & GRAPH_FIELDS)
        return
    from ink_native_science import SCIENCE_IDS, validate_science
    if body.get("graphFigureId") in SCIENCE_IDS:
        validate_science(body,extra,GRAPH_FIELDS)
        filtered={k:v for k,v in body.items() if not k.startswith("science")}
        filtered["graphFigureId"]="free"
        validate_math(filtered,extra-{k for k in extra if k.startswith("science")})
        return
    if body.get("graphFigureId")=="lektrus-chart":
        entries=_array(body,"chartEntries",12)
        if (extra-{"color","graphFigureId","chartStyle","chartEntries"} or not entries
                or body.get("chartStyle") not in ("bar","line","pie")
                or any(not isinstance(v,dict) or set(v)!={"label","value"}
                       or not _text(v["label"],80) or not _number(v["value"],-1e9,1e9) for v in entries)):
            _fail()
        return
    if (extra-GRAPH_FIELDS or not isinstance(body.get("graphFigureId",""),str)
            or body.get("graphFigureId","") not in FIGURES.union(MOTION_IDS)
            or body.get("graphPurpose") not in ENUMS["graphPurpose"]
            or any(k in body and type(body[k]) is not bool for k in BOOLS)
            or any(k in body and not _number(body[k],-1e6,1e6) for k in NUMS)
            or any(k in body and not _number(body[k],1e-8,1e6) for k in POSITIVE)
            or any(k in body and body[k] not in allowed for k,allowed in ENUMS.items())
            or not _text(body.get("graphExpression",""),2000)
            or not _integer(body.get("graphTriangleVertex",0),0,2)):
        _fail()
    for lo,hi in (("graphXMin","graphXMax"),("graphYMin","graphYMax")):
        if body.get(lo,-10)>=body.get(hi,10):
            _fail()
    points=_array(body,"graphPoints",80)
    for p in points:
        if (not isinstance(p,dict) or p.keys()-{"x","y","label","id","color","labelDx","labelDy"}
                or not _number(p.get("x"),-1e6,1e6) or not _number(p.get("y"),-1e6,1e6)
                or not _text(p.get("label",""),100) or not _text(p.get("id",""),128)
                or ("color" in p and not _color(p["color"]))
                or any(k in p and not _number(p[k],-1e6,1e6) for k in ("labelDx","labelDy"))):
            _fail()
    if body.get("graphFigureId") in MOTION_IDS:
        if (body.get("graphPurpose")!="coordinates" or body.get("graphAxisMode")!="both"
                or body.get("graphXMin")!=0 or not _number(body.get("graphXMax"),1,10000)
                or body.get("graphShowCurve",False) or body.get("graphExpression","")
                or any(body.get(k,[]) for k in ("graphSegments","graphAngles","graphCircles","graphPolygons","graphMidpoints","graphConstraints"))
                or any(not _number(p["x"],0,10000) for p in points)
                or len({p["x"] for p in points})!=len(points)
                or len({p["id"] for p in points if p.get("id")})!=sum(bool(p.get("id")) for p in points)):
            _fail()
    if not _integer(body.get("graphFreePathStart",0),0,len(points)):
        _fail()
    def index(v):
        return _integer(v,0,len(points)-1)
    for key,refs,flags,other in (
        ("graphSegments",("a","b"),("measure","keepPointsOnDelete"),{"kind","color","labelDx","labelDy"}),
        ("graphAngles",("a","vertex","b"),("autoMeasure","keepPointsOnDelete"),set()),
        ("graphCircles",("center","edge"),("measure","keepPointsOnDelete"),set()),
        ("graphMidpoints",("a","b"),("keepPointsOnDelete",),set()),
        ("graphPolygons",(),("measure","showMetrics","keepPointsOnDelete"),{"points"}),
    ):
        for v in _array(body,key):
            if (not isinstance(v,dict) or v.keys()-set(refs)-set(flags)-other-{"label"}
                    or not _text(v.get("label","")) or any(not index(v.get(k)) for k in refs)
                    or any(k in v and type(v[k]) is not bool for k in flags)):
                _fail()
            if key=="graphSegments" and (v.get("kind") not in ("segment","line","ray")
                    or ("color" in v and not _color(v["color"]))
                    or any(k in v and not _number(v[k],-1e6,1e6) for k in ("labelDx","labelDy"))):
                _fail()
            if key=="graphPolygons" and (not isinstance(v.get("points"),list) or not 3<=len(v["points"])<=80
                    or any(not index(i) for i in v["points"])):
                _fail()
    parents={}
    for c in _array(body,"graphConstraints",30):
        if (not isinstance(c,dict) or c.keys()-{"kind","a","b","value"}
                or not index(c.get("a")) or not index(c.get("b")) or c["a"]==c["b"]
                or c["b"] in parents or c.get("kind") not in ("horizontal","vertical","distance")
                or (c["kind"]=="distance" and not _number(c.get("value"),1e-8,1000))
                or (c["kind"]!="distance" and "value" in c)):
            _fail()
        parents[c["b"]]=c["a"]
    for child in parents:
        seen=set()
        while child in parents:
            if child in seen:
                _fail()
            seen.add(child)
            child=parents[child]
    for key,choices in (
        ("graphParallelMarks",("corresponding","alternate-interior","alternate-exterior","same-side-interior","vertical","adjacent")),
        ("graphTriangleLines",("median","altitude","bisector")),
    ):
        if any(v not in choices for v in _array(body,key,20)):
            _fail()
    for key in ("graphGivenSides","graphGivenAngles"):
        if any(not _text(v) for v in _array(body,key,80)):
            _fail()
