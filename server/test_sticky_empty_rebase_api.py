"""Authenticated CAS regression: first stroke on an untouched Legacy sticky."""
from copy import deepcopy
import pytest
from test_api import client, sign_in, TEACHER

P=lambda x,y:{"x":x,"y":y}
def mark(identity):return {"id":identity,"kind":"pen","color":"#000000","weight":.01,"points":[P(.1,.2),P(.3,.4)]}
def card(identity,locked=False):return {"id":identity,"kind":"sticky","createdBy":str(TEACHER),"locked":locked,"x":10,"y":20,"width":200,"height":120,"text":"Fixture"}
def peer_pen(identity):return {"id":identity,"kind":"pen","createdBy":str(TEACHER),"color":"#000000","weight":2,"x":0,"y":0,"width":20,"height":20,"points":[P(0,0),P(4,4)]}
def patch(item):return {"items":{"upsert":[item]}}
def with_mark(sticky,identity):return {**sticky,"stickerInk":[mark(identity)]}

@pytest.mark.asyncio
async def test_missing_sticker_ink_first_stroke_actual_api(client):
    _,owner=await sign_in(client,"teacher@example.test")
    _,student=await sign_in(client,"student@example.test")
    _,viewer=await sign_in(client,"outsider@example.test")
    bid=(await client.post("/api/v1/boards",headers=owner,json={"title":"First sticky ink"})).json()["id"]
    root="/api/v1/boards/"+bid
    for email,role,kind in [("student@example.test","editor","student"),("outsider@example.test","viewer","observer")]:
        result=await client.post(root+"/invitations",headers=owner,json={"email":email,"role":role,"participant_role":kind})
        assert result.status_code==200,result.text
    url=root+"/document?version_only=true"
    async def put(h,v,gesture,item,opt=True):
        return await client.patch(url+"&ink_gesture="+gesture+("&disjoint_ink_rebase=true" if opt else ""),
                                  headers=h,json={"expected_version":v,"delta":patch(item)})
    async def get(h=owner):
        return (await client.get(root+"/document",headers=h)).json()
    empty,locked,null,overlap=card("empty"),card("locked",True),{**card("null"),"stickerInk":None},card("overlap")
    base={"version":1,"title":"First sticky ink","items":[empty,locked,null,overlap]}
    r=await client.put(url,headers=owner,json={"expected_version":0,"document":base})
    assert r.status_code==200,r.text
    assert (await get())["document"]==base
    peer=peer_pen("peer")
    r=await put(owner,1,"peer",peer)
    assert r.status_code==200,r.text
    assert (await get())["version"]==2
    new=with_mark(empty,"first")
    for h,v,g,item,opt,code in [
        (student,1,"first",new,False,409),
        (viewer,1,"first",new,True,403),
        (student,1,"wrong",new,True,409),
        (student,1,"first",with_mark(card("wrong-parent"),"first"),True,409),
        (student,1,"first",with_mark(locked,"first"),True,409),
        (student,1,"first",with_mark(null,"first"),True,409),
        (student,1,"first",{**empty,"stickerInk":[mark("first"),mark("first")]},True,409),
        (student,1,"first",{**new,"text":"forged"},True,409),
    ]:
        r=await put(h,v,g,item,opt)
        assert r.status_code==code,(g,item["id"],r.status_code,r.text)
        assert (await get())["version"]==2
        assert (await get())["document"]["items"]==[empty,locked,null,overlap,peer]
    r=await put(student,1,"first",new)
    assert r.status_code==200,r.text
    assert r.json()=={"version":3,"rebased":True}
    for h in (owner,student,viewer):
        row=await get(h)
        assert row["version"]==3 and row["document"]["items"]==[new,locked,null,overlap,peer]
    # Two participants edit the same remaining empty card; stale replacement
    # must not erase the peer's new mark or advance the revision.
    peeredit=with_mark(overlap,"peer-overlap")
    r=await put(owner,3,"peer-overlap",peeredit)
    assert r.status_code==200,r.text
    r=await put(student,3,"local-overlap",with_mark(overlap,"local-overlap"))
    assert r.status_code==409,r.text
    for h in (owner,student,viewer):
        row=await get(h)
        assert row["version"]==4 and row["document"]["items"]==[new,locked,null,peeredit,peer]
    # Stale append with an already present mark ID remains denied.
    r=await put(student,3,"first",{**new,"stickerInk":[mark("first"),mark("first")]})
    assert r.status_code==409,r.text
    assert (await get())["version"]==4
