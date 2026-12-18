"""The native journal persists typed worksheet text through reversible import."""
import copy
import json
from uuid import uuid4

import pytest

from ink_native_equation import DEFAULTS
from ink_native_objects import native_pose


def worksheet():
    equation="2H₂ + O₂ → 2H₂O"
    return dict(DEFAULTS,kind="graph",graphFigureId="chem-formula-free",
        color="#4267ce",createdBy=str(uuid4()),text="Уравнение",width=590,height=240,
        graphExpression=equation,scienceReactionConditions="",
        scienceReactionDomain="inorganic",scienceReactionSteps=[{"expression":equation,"conditions":""}])


def test_native_equation_keeps_reviewed_shape_without_rewriting():
    body=worksheet()
    pose=native_pose("worksheet",10,70,body,1)
    assert json.loads(pose.body)==body
    minimal={k:v for k,v in body.items() if not k.startswith("science") and k not in DEFAULTS}
    assert json.loads(native_pose("worksheet",10,70,minimal,1).body)==minimal


@pytest.mark.parametrize("change",[
    {"scienceReactionSteps":[]},
    {"scienceReactionSteps":[{"expression":"water","conditions":""}]*9},
    {"scienceReactionSteps":[{"expression":" ","conditions":""}]},
    {"scienceReactionSteps":[{"expression":"H₂O","conditions":"","error":True}]},
    {"graphExpression":"different"},
    {"scienceReactionConditions":"x"*181},
    {"scienceReactionDomain":"unknown"},
    {"graphSegments":[{"a":0,"b":1}]},
    {"graphPurpose":"function"},
    {"scienceReactionSteps":[{"expression":"water"+"\0","conditions":""}]},
    {"scienceLabBench":{}},
    {"graphExpression":"🌿"*251},
])
def test_native_equation_rejects_out_of_contract_state(change):
    with pytest.raises(ValueError):
        native_pose("worksheet",10,70,dict(copy.deepcopy(worksheet()),**change),1)
