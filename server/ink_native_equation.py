"""A chemistry worksheet object is a bounded text display, not a simulator."""

EQUATION_IDS = ("chem-formula-free", "chem-formula-water", "chem-formula-combustion", "chem-formula-neutralization")
# Preserve only the inert graph envelope emitted by the existing worksheet.
DEFAULTS = {
    "graphPurpose":"geometry","graphAxisMode":"none","graphType":"quadratic",
    "graphShowCurve":False,"graphConnectPoints":False,"graphA":1,"graphB":0,"graphC":0,
    "graphXMin":-7,"graphXMax":7,"graphYMin":-5,"graphYMax":5,
    "graphGrid":False,"graphGridStep":1,"graphSnap":False,"graphAxisLabels":True,
    "graphShowLabels":True,"graphPoints":[],"graphProjections":False,
    "graphSegments":[],"graphCircles":[],"graphAngles":[],"graphPolygons":[],"graphMidpoints":[],
    "graphIntervalStartClosed":True,"graphIntervalEndClosed":True,
}
FIELDS = {"color","graphFigureId","graphExpression","scienceReactionConditions","scienceReactionDomain","scienceReactionSteps"}

def text(value, limit):
    try:
        return isinstance(value,str) and "\x00" not in value and len(value.encode("utf-16-le"))<=limit*2
    except UnicodeEncodeError:
        return False

def validate_equation(body, extra):
    bad=ValueError("invalid_native_equation")
    if extra-FIELDS-DEFAULTS.keys():
        raise bad
    for field,default in DEFAULTS.items():
        if field in body and (type(body[field]) is not type(default) or body[field]!=default):
            raise bad
    if ("graphExpression" in body and not text(body["graphExpression"],500)
            or "scienceReactionConditions" in body and not text(body["scienceReactionConditions"],180)
            or body.get("scienceReactionDomain","inorganic") not in ("organic","inorganic")):
        raise bad
    if "scienceReactionSteps" not in body:
        if not body.get("graphExpression","").strip():
            raise bad
        return
    steps=body["scienceReactionSteps"]
    if (not isinstance(steps,list) or not 1<=len(steps)<=8
            or any(not isinstance(step,dict) or set(step)!={"expression","conditions"}
                   or not text(step["expression"],500) or not step["expression"].strip()
                   or not text(step["conditions"],180) for step in steps)
            or body.get("graphExpression",steps[0]["expression"])!=steps[0]["expression"]
            or body.get("scienceReactionConditions",steps[0]["conditions"])!=steps[0]["conditions"]):
        raise bad
