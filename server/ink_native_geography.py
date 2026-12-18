"""Journal schema for an ordinary geography matching exercise.

The catalog follows lektrusGeographyTrainingModel; keep this list in sync.
No URLs, HTML, external geometry, or unbounded state enter the journal.
"""
from ink_native_science import array, flag, keys, string
from ink_operations import _integer

MATCHING_ID="geo-matching"
COUNTRY_CODES=set("""AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HN HR HT HU ID IE IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NZ OM PA PE PG PH PK PL PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TZ UA UG US UY UZ VA VC VE VN VU WS YE ZA ZM ZW""".split())
PRACTICE_FIELDS={"order","matched","wrong","index","revealed","known","selected","feedback"}
# Older BoardApp objects carry these inert graph defaults. Preserve them on
# import and export; do not strip unknown geometry or convert a real graph.
_LEGACY_GRAPH_DEFAULTS={"graphPurpose":"geometry","graphAxisMode":"none","graphGrid":False,
                        "graphSnap":False,"graphPoints":[],"graphSegments":[]}

def validate_outer_fields(body,extra):
    require(not extra-{"color","graphFigureId","schoolDiagram"}-_LEGACY_GRAPH_DEFAULTS.keys())
    for key,default in _LEGACY_GRAPH_DEFAULTS.items():
        if key in body:
            require(type(body[key]) is type(default) and body[key]==default)


def require(ok):
    if not ok:
        raise ValueError("invalid_native_geography")

def validate_matching(body,extra):
    validate_outer_fields(body,extra)
    diagram=body.get("schoolDiagram")
    keys(diagram,{"kind","title","exercise","relation","reverse","countryCodes"},
         {"difficulty","practice"})
    require(diagram["kind"]=="geo-training" and diagram["exercise"]=="matching"
            and string(diagram["title"],120)
            and diagram["relation"] in ("flag-country","country-capital","outline-country")
            and flag(diagram["reverse"])
            and diagram.get("difficulty","custom") in ("custom","easy","medium","hard"))
    codes=array(diagram["countryCodes"],12)
    require(len(codes)>=2 and all(string(code,2) and code in COUNTRY_CODES for code in codes)
            and len(set(codes))==len(codes))
    if "practice" not in diagram:
        return
    practice=diagram["practice"]
    keys(practice,PRACTICE_FIELDS)
    def subset(list_key):
        values=array(practice[list_key],len(codes))
        require(all(string(v,2) and v in codes for v in values) and len(set(values))==len(values))
        return values
    require(len(subset("order"))==len(codes))
    matched=subset("matched")
    subset("known")
    require(_integer(practice["wrong"],0,10000) and _integer(practice["index"],0,len(codes)-1)
            and flag(practice["revealed"]) and practice["feedback"] in ("","correct","wrong"))
    selected=practice["selected"]
    if selected is not None:
        keys(selected,{"side","code"})
        require(selected["side"] in ("left","right") and selected["code"] in codes and selected["code"] not in matched)

def matching_assignment(body):
    """Ignore only the learner's response, not the configured exercise."""
    return dict(body,schoolDiagram={k:v for k,v in body["schoolDiagram"].items() if k!="practice"})


HISTORY_ID="history-atlas"
HISTORY_YEARS={-123000,-10000,-8000,-5000,-4000,-3000,-2000,-1500,-1000,-700,-500,-400,-323,-300,-200,-100,-1,100,200,300,400,500,600,700,800,900,1000,1100,1200,1279,1300,1400,1492,1500,1530,1600,1650,1700,1715,1783,1800,1815,1878,1880,1900,1914,1920,1930,1938,1945,1960,1994,2000,2010,2026}
CONTOUR_BOOLEAN_KEYS={"showBorders","showRegions","showCoastline","showRivers","showLakes","showGrid",
                      "showCapitals","showMajorCities","allowLabels","allowPoints","allowDrawing","allowFill"}

def validate_history_atlas(body,extra):
    validate_outer_fields(body,extra)
    diagram=body.get("schoolDiagram")
    keys(diagram,{"kind","scope","title","mode","year","showLabels","showGrid","showEvents","markers"},
         {"showCoordinates","showCities","borderView","regionId","hypsometry","cityMinPopulation",
          "cityCategory","paintedCountries","contourAssignment"})
    require(diagram["kind"]=="atlas" and diagram["scope"]=="history"
            and diagram["mode"] in ("historical","events")
            and string(diagram["title"],120) and bool(diagram["title"].strip())
            and type(diagram["year"]) is int and diagram["year"] in HISTORY_YEARS
            and all(flag(diagram[k]) for k in ("showLabels","showGrid","showEvents"))
            and all(k not in diagram or flag(diagram[k]) for k in ("showCoordinates","showCities","hypsometry"))
            and diagram.get("borderView","russian") in ("russian","source")
            and diagram.get("cityCategory","all") in ("all","capitals","regional","ordinary")
            and type(diagram.get("cityMinPopulation",0)) is int
            and diagram.get("cityMinPopulation",0) in (0,50000,250000,1000000)
            and diagram.get("paintedCountries",{})=={})
    if "regionId" in diagram:
        from re import fullmatch
        require(string(diagram["regionId"],65) and fullmatch("[-a-z0-9]+",diagram["regionId"]))
    if "contourAssignment" in diagram:
        options=diagram["contourAssignment"]
        keys(options,set(),CONTOUR_BOOLEAN_KEYS)
        require(all(flag(v) for v in options.values()))
    from ink_operations import _number
    marker_ids=set()
    for marker in array(diagram["markers"],40):
        keys(marker,{"id","title","lat","lon","year","description"})
        require(string(marker["id"],64) and bool(marker["id"].strip()) and marker["id"] not in marker_ids
                and string(marker["title"],80) and bool(marker["title"].strip())
                and _number(marker["lat"],-90,90) and _number(marker["lon"],-180,180)
                and _integer(marker["year"],-123000,2100) and string(marker["description"],300))
        marker_ids.add(marker["id"])
