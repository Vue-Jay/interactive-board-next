"""Native matching documents accept only the existing bounded lesson model."""
import json
from pathlib import Path
import re
from uuid import UUID

import pytest

from ink_native_geography import COUNTRY_CODES, matching_assignment
from ink_native_objects import native_pose


def exercise():
    return dict(kind="geo-training", title="Сопоставление", exercise="matching",
                relation="country-capital", reverse=False, countryCodes=["RU","AU"],
                practice=dict(order=["AU","RU"], matched=["RU"], wrong=0, index=0,
                              revealed=False, known=[], selected=None, feedback="correct"))


def body(diagram):
    return dict(kind="graph", graphFigureId="geo-matching", createdBy=str(UUID(int=1)),
                width=650, height=440, text=diagram["title"], color="#437483", schoolDiagram=diagram)


def test_native_matching_round_trips_and_separates_answers_from_assignment():
    diagram=exercise()
    original={k:v for k,v in diagram.items() if k!="practice"}
    draft=native_pose("geo",1,2,body(original),1)
    answered=native_pose("geo",1,2,body(diagram),2)
    assert matching_assignment(json.loads(draft.body))==matching_assignment(json.loads(answered.body))
    assert json.loads(answered.body)["schoolDiagram"]["practice"]==diagram["practice"]
    assert matching_assignment(body(diagram))!=matching_assignment(body(dict(diagram,reverse=True)))
    assert matching_assignment(body(diagram))!=matching_assignment(body(dict(diagram,countryCodes=["AU","RU"])))


def test_native_matching_catalog_agrees_with_existing_web_exercise():
    path=Path(__file__).resolve().parents[1]/"src/lektrusGeographyTrainingModel.ts"
    raw=path.read_text().split("const raw:",1)[1].split("};",1)[0]
    assert set(re.findall(r"(?:`|\n)([A-Z]{2})\|",raw))==COUNTRY_CODES


@pytest.mark.parametrize("patch",[
    dict(countryCodes=["AU","ZZ"]),dict(countryCodes=["AU","AU"]),
    dict(countryCodes=["RU",{}]),dict(exercise="cards"),dict(reverse=1),
    dict(difficulty="unknown"),dict(extra={"url":"https://example.test/"}),
])
def test_native_matching_rejects_malformed_assignment(patch):
    with pytest.raises(ValueError):
        native_pose("geo",1,2,body(dict(exercise(),**patch)),2)


@pytest.mark.parametrize("patch",[
    dict(order=["AU","AU"]),dict(matched=["FR"]),dict(wrong=True),
    dict(index=2),dict(selected=dict(side="left",code="RU")),
    dict(selected=dict(side="right",key="AU")),dict(revealed=None),
])
def test_native_matching_rejects_malformed_response(patch):
    diagram=exercise()
    diagram["practice"].update(patch)
    with pytest.raises(ValueError):
        native_pose("geo",1,2,body(diagram),2)


def history_body():
    atlas=dict(kind="atlas",scope="history",title="Атлас",mode="historical",year=1914,
               showLabels=True,showGrid=False,showEvents=False,markers=[
                 dict(id="fixture",title="Точка урока",lat=60.1,lon=48.2,year=1917,description="Подпись")])
    return dict(graphFigureId="history-atlas", kind="graph",createdBy=str(UUID(int=1)),text=atlas["title"],
                width=810,height=450,color="#437483",schoolDiagram=atlas)


def test_native_atlas_date_and_marker_survive_round_trip():
    original=history_body()
    pose=native_pose("history",12,20,original,1)
    assert json.loads(pose.body)==original
    from ink_native_geography import HISTORY_YEARS
    path=Path(__file__).resolve().parents[1]/"src/lektrusAtlasModel.ts"
    snapshots=path.read_text().split("export const historicalSnapshots=",1)[1].split("] as const",1)[0]
    assert set(map(int,re.findall(r"\{year:(-?\d+),file:",snapshots)))==HISTORY_YEARS


@pytest.mark.parametrize("patch",[
    dict(scope="geography"),dict(mode="contour"),dict(year=1917),dict(year=True),
    dict(regionId="x/y"),dict(contourAssignment={"showBorders":"yes"}),
    dict(contourStrokes=[]),dict(paintedCountries={"XX":"#000000"}),
    dict(markers=[{"url":"https://example.test/"}]),dict(cityMinPopulation=True),
])
def test_native_history_atlas_rejects_foreign_payload_or_invalid_setting(patch):
    data=history_body()
    data["schoolDiagram"].update(patch)
    with pytest.raises(ValueError):
        native_pose("history",12,20,data,1)


def test_native_geography_keeps_inert_legacy_graph_fields_without_discarding_content():
    from types import SimpleNamespace
    from ink_editable_import import editable_poses, project_editable_bodies
    for original in (body(exercise()),history_body()):
        original.pop("color")
        # A normal Legacy graph wrapper created for a school object.
        original.update(graphPurpose="geometry",graphAxisMode="none",graphGrid=False,
                        graphSnap=False,graphPoints=[],graphSegments=[],id="geo",x=5,y=6)
        manifest=SimpleNamespace(reserved_ids=["geo"],objects=[SimpleNamespace(id="geo",hidden=False,
            group_id=None,kind="graph")],stream_ink_ids=[])
        source={"items":[original]}
        poses=editable_poses(source,manifest)
        projected=project_editable_bodies(source,manifest,poses)
        assert projected=={"geo":original}
        invalid=dict(original,graphPoints=[{"x":0,"y":0}])
        with pytest.raises(ValueError):
            editable_poses({"items":[invalid]},manifest)
