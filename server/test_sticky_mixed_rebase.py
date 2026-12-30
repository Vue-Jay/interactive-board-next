"""Regression: final native nested tail queued with independent pens."""
from copy import deepcopy
import pytest
from app import app
from test_api import client, sign_in, TEACHER, STUDENT, OUTSIDER
from sticky_mixed_rebase import mixed_sticky_key,mixed_sticky_candidate,last_tail_shape,actor_tail_chain_proven
from document_delta import apply_delta

P=lambda x,y:{"x":x,"y":y}
def mark(key,points=None):
    return {"id":key,"kind":"pen","color":"#000000","weight":.01,"points":points or [P(.1,.2),P(.3,.4),P(.5,.6)]}
def card(actor,locked=False):
    return {"id":"card","kind":"sticky","createdBy":str(actor),"locked":locked,"x":10,"y":20,"width":200,"height":120,"text":"Fixture","stickerInk":[mark("older"),mark("tail")]}
def pen(key,actor):
    return {"id":key,"kind":"pen","createdBy":str(actor),"color":"#000000","weight":2,"x":0,"y":0,"width":20,"height":20,"points":[P(0,0),P(4,4)]}
def updated(c):
    result=deepcopy(c);result["stickerInk"][-1]["points"]=[P(.1,.2),P(.3,.4),P(.51,.61),P(.7,.8)]
    return result
def patch(*items):
    return {"items":{"upsert":list(items)}}

def test_mixed_tail_and_exact_noop_preserve_authoritative_order():
    old=card(TEACHER);new=updated(old);mine=pen("next",TEACHER);peer=pen("peer",STUDENT)
    h=[patch(peer)];order=["card","peer"]
    assert mixed_sticky_key(patch(new,mine),"next")=="card"
    assert last_tail_shape(old,new)
    proof=[{"items":{"point_edits":[{"id":"card","stroke_id":"tail","count":2,"keep":2,"points":[P(.5,.6)]}]}},patch(old,pen("prior",TEACHER)),patch(peer)]
    assert actor_tail_chain_proven(proof,old,"tail")
    assert not actor_tail_chain_proven(proof,old,"other")
    assert not actor_tail_chain_proven([proof[0],patch(updated(old))],old,"tail")
    base={"version":1,"items":[old,peer]}
    no_op=mixed_sticky_candidate(patch(old,mine),"next",h,order,{"card":old},str(TEACHER))
    assert no_op==patch(mine)
    assert mixed_sticky_candidate(patch(new,mine),"next",h,order,{"card":old},str(TEACHER)) is None
    good=mixed_sticky_candidate(patch(new,mine),"next",h,order,{"card":old},str(TEACHER),True)
    result=apply_delta(base,good)
    assert result["items"]==[new,peer,mine] and base["items"]==[old,peer]
    for bad in (patch(new,pen("next",STUDENT)),patch(new,mine,pen("peer",TEACHER)),patch(new,mine,{"id":"shape","kind":"shape"}),patch(new,mine,*[pen(str(i),TEACHER) for i in range(4)])):
        assert mixed_sticky_candidate(bad,"next",h,order,{"card":old},str(TEACHER),True) is None
    for bad_history in (None,[],[patch(old)],[{"items":{"order":["peer","card"]}}],[{"items":{"remove":["card"]}}],[patch(mine)]):
        assert mixed_sticky_candidate(patch(new,mine),"next",bad_history,order,{"card":old},str(TEACHER),True) is None
    for change in (
      lambda c:c.update(text="forged"),lambda c:c.update(locked=True),
      lambda c:c["stickerInk"][0]["points"].append(P(.9,.9)),
      lambda c:c["stickerInk"][-1].update(color="#ffffff"),
      lambda c:c["stickerInk"][-1]["points"].__setitem__(0,P(.9,.9)),
      lambda c:c["stickerInk"][-1]["points"].__setitem__(-1,P(float("nan"),.9)),
      lambda c:c["stickerInk"].pop(0),
    ):
        bad=deepcopy(new);change(bad)
        assert mixed_sticky_candidate(patch(bad,mine),"next",h,order,{"card":old},str(TEACHER),True) is None
    assert mixed_sticky_candidate(patch(new,mine),"next",h,order,{"card":card(TEACHER,True)},str(TEACHER),True) is None

@pytest.mark.asyncio
@pytest.mark.parametrize("student_actor",[False,True])
async def test_mixed_native_tail_actual_api_permissions_and_reload(client,student_actor):
    _,owner=await sign_in(client,"teacher@example.test")
    _,pupil=await sign_in(client,"student@example.test")
    _,observer=await sign_in(client,"outsider@example.test")
    bid=(await client.post("/api/v1/boards",headers=owner,json={"title":"Mixed tail proof"})).json()["id"]
    root="/api/v1/boards/"+bid
    for email,role,kind in [("student@example.test","editor","student"),("outsider@example.test","viewer","observer")]:
        assert (await client.post(root+"/invitations",headers=owner,json={"email":email,"role":role,"participant_role":kind})).status_code==200
    actor,peer_actor=(STUDENT,TEACHER) if student_actor else (TEACHER,STUDENT)
    author,peer=(pupil,owner) if student_actor else (owner,pupil)
    url=root+"/document?version_only=true"
    async def put(h,v,gesture,delta,opt=True):
        return await client.patch(url+"&ink_gesture="+gesture+("&disjoint_ink_rebase=true" if opt else ""),headers=h,json={"expected_version":v,"delta":delta})
    base=card(TEACHER);base["stickerInk"].pop()
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":{"version":1,"title":"Mixed tail proof","items":[base]}})).status_code==200
    # Proven previous gesture append persisted by exact actor; no nested author
    # property exists, so actor/gesture record + committed card target is needed.
    old=card(TEACHER)
    a=await put(author,1,"tail",patch(old));assert a.status_code==200,a.text
    # A peer's independent pen makes the writer stale.
    other=pen("peer",peer_actor)
    a=await put(peer,2,"peer",patch(other));assert a.status_code==200,a.text
    pending=updated(old);mine=pen("next",actor)
    # Strict client/CAS still rejects without opt-in.
    assert (await put(author,2,"next",patch(pending,mine),False)).status_code==409
    # Viewer cannot use mixed rebase at all.
    assert (await put(observer,2,"next",patch(pending,mine))).status_code==403
    # Spoofed geometry and another actor fail closed; revision unchanged.
    forged=deepcopy(pending);forged["stickerInk"][-1]["points"][0]=P(.9,.9)
    assert (await put(author,2,"next",patch(forged,mine))).status_code==409
    assert (await put(peer,2,"wrong",patch(pending,pen("wrong",peer_actor)))).status_code==409
    accepted=await put(author,2,"next",patch(pending,mine))
    assert accepted.status_code==200,accepted.text
    assert accepted.json()=={"version":4,"rebased":True}
    for h in (owner,pupil,observer):
        row=(await client.get(root+"/document",headers=h)).json()
        assert row["version"]==4 and row["document"]["items"]==[pending,other,mine]
    # A later peer-only revision must not force an exact no-op card rewrite.
    second=pen("peer2",peer_actor);third=pen("next2",actor)
    assert (await put(peer,4,"peer2",patch(second))).status_code==200
    accepted=await put(author,4,"next2",patch(pending,third))
    assert accepted.status_code==200,accepted.text
    row=(await client.get(root+"/document",headers=owner)).json()
    assert row["version"]==6 and row["document"]["items"]==[pending,other,mine,second,third]

@pytest.mark.asyncio
async def test_mixed_tail_after_prior_noop_commit_and_several_pens(client):
    """Exact shape of the RTT176 native rejection: last sticker gesture
    tail, then a same-card no-op + pen ACK, then independent peer pen tail."""
    _,owner=await sign_in(client,"teacher@example.test")
    _,pupil=await sign_in(client,"student@example.test")
    bid=(await client.post("/api/v1/boards",headers=owner,json={"title":"RTT mixed transition"})).json()["id"]
    root="/api/v1/boards/"+bid
    assert (await client.post(root+"/invitations",headers=owner,json={"email":"student@example.test","role":"editor","participant_role":"student"})).status_code==200
    url=root+"/document?version_only=true"
    async def put(h,v,gesture,delta):
        return await client.patch(url+"&ink_gesture="+gesture+"&disjoint_ink_rebase=true",headers=h,json={"expected_version":v,"delta":delta})
    base=card(TEACHER);base["stickerInk"].pop()
    assert (await client.put(url,headers=owner,json={"expected_version":0,"document":{"version":1,"title":"RTT mixed transition","items":[base]}})).status_code==200
    old=card(TEACHER);old["stickerInk"][-1]["points"]=old["stickerInk"][-1]["points"][:2]
    assert (await put(owner,1,"tail",patch(old))).status_code==200
    suffix={"items":{"point_edits":[{"id":"card","stroke_id":"tail","count":2,"keep":2,"points":[P(.5,.6)]}]}}
    assert (await put(owner,2,"tail",suffix)).status_code==200
    old=card(TEACHER)
    first=pen("first",TEACHER)
    assert (await put(owner,3,"first",patch(old,first))).status_code==200
    other=pen("peer",STUDENT)
    assert (await put(pupil,4,"peer",patch(other))).status_code==200
    # The committed previous gesture is authenticated and bound to this card.
    from uuid import UUID
    async with app.state.pool.acquire() as conn:
        proof=await conn.fetchval("SELECT ink_gesture FROM board_history WHERE board_id=$1 AND version=3",UUID(bid))
        assert proof==str(TEACHER)+":tail"
    pending=updated(old)
    first["points"].append(P(6,6))
    pens=[first,pen("second",TEACHER),pen("third",TEACHER),pen("fourth",TEACHER)]
    # Disable only the new mixed classifier to exercise the exact prior
    # deployed unsupported_ink_delta branch on this same authenticated request.
    from unittest.mock import patch as mocked
    with mocked("app.mixed_sticky_key",return_value=None):
        denied=await put(owner,4,"fourth",patch(pending,*pens))
        assert denied.status_code==409,denied.text
    unchanged=(await client.get(root+"/document",headers=owner)).json()
    assert unchanged["version"]==5 and unchanged["document"]["items"]==[old,pen("first",TEACHER),other]
    accepted=await put(owner,4,"fourth",patch(pending,*pens))
    assert accepted.status_code==200,accepted.text
    assert accepted.json()=={"version":6,"rebased":True}
    expected=[pending,pens[0],other,*pens[1:]]
    for h in (owner,pupil):
        row=(await client.get(root+"/document",headers=h)).json()
        assert row["version"]==6 and row["document"]["items"]==expected
