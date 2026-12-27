"""Worksheet, diagram and chemistry payloads for existing graph objects."""
from ink_operations import _integer, _number

SUBJECTS = {"subject-board-"+tone for tone in (
    "chemistry","physics","mathematics","geography","history","biology","russian",
    "literature","social","languages","informatics")}
DIAGRAMS = {"maps-atlas":"atlas","history-atlas":"atlas","contour-atlas":"atlas",
    "geo-matching":"geo-training","geo-question-cards":"geo-training",
    "language-sentence-builder":"sentence-builder","language-flashcards":"flashcards",
    "ru-syntax":"syntax","ru-morphology":"morphology","ru-phonetics":"phonetics",
    "ru-orthography":"orthography","ru-morphemes":"morphemes",
    # Existing documents may contain tools no longer offered in the menu.
    "bio-anatomy":"bio-anatomy","bio-microscope":"bio-microscope","info-programming":"programming",
    "info-circuit":"logic-circuit","bio-dna":"dna","bio-taxonomy":"taxonomy","bio-division":"division",
    "info-encoding":"encoding","bio-genetics":"genetics","info-logic":"logic","bio-cell":"cell",
    "bio-food-chain":"food-chain","geo-climate":"climate","history-timeline":"timeline",
    "info-flowchart":"flowchart","info-place-value":"place-value","bio-organ-systems":"organs",
    "geo-relief-profile":"relief","history-family-tree":"family-tree","ru-sentence-builder":"sentence-builder",
    "civics-structure":"state-structure","literature-analysis":"state-structure"}
CHEMISTRY = {
    "chem-organic-free":{"scienceOrganicAnnotations","scienceOrganicShowSystematic","scienceOrganicShowTrivial"},
    "chem-formula-free":{"scienceReactionConditions","scienceReactionDomain","scienceReactionSteps"},
    "chem-experiment-free":{"scienceLabBench","scienceReagents","scienceEnvironment","scienceExperimentStage"},
}
SUBJECT_FIGURES = SUBJECTS | DIAGRAMS.keys() | CHEMISTRY.keys()


def require(value):
    if not value:
        raise ValueError("invalid_native_subject")


def text(value,limit):
    return isinstance(value,str) and len(value)<=limit


def bounded(value,depth=0):
    require(depth<=24)
    if isinstance(value,dict):
        require(len(value)<=512)
        for k,v in value.items():
            require(text(k,128) and k not in ("__proto__","constructor","prototype"))
            bounded(v,depth+1)
    elif isinstance(value,list):
        require(len(value)<=10000)
        for child in value:
            bounded(child,depth+1)
    elif isinstance(value,str):
        require(len(value)<=50000)
    elif value is not None and type(value) is not bool:
        require(_number(value,-9007199254740991,9007199254740991))


def validate_subject(body,extra,graph_fields):
    figure=body["graphFigureId"]
    require(body.get("graphPurpose")=="geometry" and body.get("graphAxisMode")=="none")
    bounded(body)
    if figure in SUBJECTS:
        require(not extra-graph_fields-{"subjectBoardEntries","subjectBoardStandalone"})
        require(type(body.get("subjectBoardStandalone",False)) is bool)
        entries=body.get("subjectBoardEntries")
        require(isinstance(entries,list) and len(entries)<=48)
        ids=set()
        for e in entries:
            require(isinstance(e,dict) and e.get("kind") in ("task","equation") and
                    text(e.get("id"),100) and e["id"] and e["id"] not in ids and
                    e.get("subject") in (None,figure.removeprefix("subject-board-")) and
                    (e["kind"]!="equation" or figure=="subject-board-chemistry") and
                    type(e.get("revealed")) is bool and
                    all(text(e.get(k),n) for k,n in (("title",120),("prompt",2500),
                        ("answer",2000),("solution",2000))))
            ids.add(e["id"])
    elif figure in DIAGRAMS:
        d=body.get("schoolDiagram")
        require(not extra-graph_fields-{"schoolDiagram"} and isinstance(d,dict)
                and d.get("kind")==DIAGRAMS[figure] and text(d.get("title"),120))
        if d["kind"]=="geo-training":
            codes=d.get("countryCodes")
            require(isinstance(codes,list) and 2<=len(codes)<=12 and all(text(c,3) for c in codes)
                    and len(set(codes))==len(codes) and d.get("exercise") in ("matching","cards"))
        if d["kind"]=="atlas":
            require(isinstance(d.get("markers"),list) and isinstance(d.get("paintedCountries",{}),(dict,list)))
        if d["kind"] in ("flashcards","sentence-builder"):
            require(isinstance(d.get("cards" if d["kind"]=="flashcards" else "parts"),list))
    else:
        require(not extra-graph_fields-CHEMISTRY[figure])
        if figure=="chem-experiment-free":
            model=body.get("scienceLabBench")
            require(isinstance(model,dict) and isinstance(model.get("vessels"),list)
                    and len(model["vessels"])<=6 and _integer(model.get("event"),0,9007199254740991))
            for vessel in model["vessels"]:
                require(isinstance(vessel,dict) and text(vessel.get("id"),128)
                        and isinstance(vessel.get("reagents"),list) and len(vessel["reagents"])<=48)
        elif figure=="chem-formula-free":
            steps=body.get("scienceReactionSteps",[])
            require(isinstance(steps,list) and len(steps)<=8 and
                    all(isinstance(s,dict) and text(s.get("expression"),500) and
                        text(s.get("conditions"),180) for s in steps))
        else:
            require(isinstance(body.get("scienceOrganicAnnotations",[]),list))


def unchanged(a,b,allowed):
    return ({k:v for k,v in a.items() if k not in allowed}==
            {k:v for k,v in b.items() if k not in allowed})


def student_response(previous,incoming):
    """Compare nested immutable fields under the same lock as the write."""
    figure=previous["graphFigureId"]
    if figure in SUBJECTS:
        key="subjectBoardEntries"
        old,new=previous[key],incoming.get(key)
        allowed={"answer","workedSolution","activityResponse","russianWork"}
        return (unchanged(previous,incoming,{key}) and isinstance(new,list) and len(old)==len(new)
                and all(isinstance(b,dict) and unchanged(a,b,allowed) for a,b in zip(old,new)))
    if figure not in DIAGRAMS or not unchanged(previous,incoming,{"schoolDiagram"}):
        return False
    old,new=previous["schoolDiagram"],incoming.get("schoolDiagram")
    if not isinstance(new,dict):
        return False
    if old["kind"]=="place-value":
        digits=new.get("digits")
        base=old.get("base")
        return (unchanged(old,new,{"digits"}) and base in (2,8,10,16) and type(base) is int
                and text(digits,10) and all(c in "0123456789ABCDEF"[:base] for c in digits))
    if old["kind"]=="sentence-builder":
        parts=old.get("parts")
        order=new.get("answerOrder")
        return (unchanged(old,new,{"answerOrder","answerChecked"}) and type(new.get("answerChecked")) is bool
                and isinstance(parts,list) and isinstance(order,list) and len(order)==len(parts)
                and all(isinstance(v,str) for v in order) and len(set(order))==len(order)
                and all(isinstance(p,dict) and p.get("id") in order for p in parts))
    if old["kind"]=="flashcards":
        response=new.get("response")
        return (unchanged(old,new,{"response"}) and isinstance(response,dict)
                and set(response)=={"index","revealed"} and type(response["revealed"]) is bool
                and _integer(response["index"],0,len(old["cards"])-1))
    if old["kind"]=="syntax":
        a,b=old.get("words"),new.get("words")
        return (unchanged(old,new,{"words"}) and isinstance(a,list) and isinstance(b,list)
                and len(a)==len(b) and all(isinstance(x,dict) and isinstance(y,dict) and unchanged(x,y,{"role"})
                and y.get("role") in ("subject","predicate","attribute","object","adverbial","none")
                for x,y in zip(a,b)))
    fields={"contour-atlas":{"contourMarks","contourStrokes","contourLegend","paintedCountries","contourCamera"},
            "geo-matching":{"practice"},"geo-question-cards":{"practice"},
            "ru-orthography":{"response"}}.get(figure)
    return bool(fields) and unchanged(old,new,fields)
