import copy
from document_delta import apply_delta
from legacy_ink_rebase import rebase_overlapping_erase

def line(key,actor="owner",a=0,b=1,root=None,kind="pen",y=10):
    weight=4
    x=100*a-weight/2
    result={"id":key,"kind":kind,"createdBy":actor,"x":x,"y":y-weight/2,
            "width":100*(b-a)+weight,"height":weight,"points":[{"x":2,"y":2},{"x":100*(b-a)+2,"y":2}],
            "text":"","color":"#333333","weight":weight}
    if root is not None:result.update(inkRoot=root,inkTrace=[a,b])
    return result

def doc(items):return {"version":1,"items":items}

def cut(root="root",actor="guest",a=.2,b=.3):
    left=line("local-left",actor,0,a,root)
    right=line("local-right",actor,b,1,root)
    return {"items":{"remove":[root],"upsert":[left,right],"order":["first","local-left","local-right","last"]}}

def spans(items):
    return [(round(i["inkTrace"][0],6),round(i["inkTrace"][-1],6)) for i in items if i.get("inkRoot")=="root"]

def test_intersect_cuts_is_monotone_and_preserves_layer():
    first={"id":"first","kind":"shape"};last={"id":"last","kind":"text"}
    base=doc([first,line("root"),last])
    peer_left=line("peer-left","owner",0,.6,"root")
    peer_right=line("peer-right","owner",.7,1,"root")
    peer_new=line("another","owner",0,1,None,y=50)
    current=doc([first,peer_left,peer_right,last,peer_new])
    result=rebase_overlapping_erase(base,current,cut(), "erase:1","guest")
    assert result
    after=apply_delta(current,result)["items"]
    assert spans(after)==[(0,.2),(.3,.6),(.7,1)]
    assert after[0]==first and after[-2:]==[last,peer_new]
    assert after[3]==peer_right
    assert {i["createdBy"] for i in result["items"]["upsert"]}=={"guest"}

def test_peer_move_extension_and_forged_fragments_refuse():
    base=doc([{"id":"first","kind":"shape"},line("root"),{"id":"last","kind":"text"}])
    current=doc([base["items"][0],line("peer-left","owner",0,.6,"root"),line("peer-right","owner",.7,1,"root"),base["items"][-1]])
    for variation in ("move","extension","color","other_root","wrong_actor","corner"):
        remote=copy.deepcopy(current);request=copy.deepcopy(cut())
        if variation=="move":remote["items"][1]["y"]+=20
        if variation=="extension":remote["items"][2]=line("peer-right","owner",.7,1.1,"root")
        if variation=="color":remote["items"][1]["color"]="#ff0000"
        if variation=="other_root":request["items"]["upsert"][0]["inkRoot"]="another"
        if variation=="wrong_actor":request["items"]["upsert"][0]["createdBy"]="owner"
        if variation=="corner":request["items"]["upsert"][0]["points"][1]["y"]+=2
        assert rebase_overlapping_erase(base,remote,request,"erase:1","guest") is None,variation

def test_full_erase_and_already_erased_region():
    first={"id":"first","kind":"shape"};last={"id":"last","kind":"text"}
    base=doc([first,line("root"),last])
    current=doc([first,line("peer-left","owner",0,.2,"root"),line("peer-right","owner",.3,1,"root"),last])
    # Old clients keep normal CAS; negotiated clients acknowledge an
    # already-covered cut without generating a new revision or Undo.
    assert rebase_overlapping_erase(base,current,cut(),"erase:1","guest") is None
    assert rebase_overlapping_erase(base,current,cut(),"erase:1","guest",True)=={"covered_roots":["root"]}
    full={"items":{"remove":["root"],"order":["first","last"]}}
    assert rebase_overlapping_erase(base,current,full,"erase:full","guest") is None
    result=rebase_overlapping_erase(base,current,full,"erase:full","guest",True)
    assert result.pop("covered_roots")==["root"]
    assert apply_delta(current,result)["items"]==[first,last]

def test_disjoint_fragments_of_same_root_preserve_other_fragments():
    first={"id":"first","kind":"shape"};last={"id":"last","kind":"text"}
    a=line("a","owner",0,.4,"root");b=line("b","owner",.6,1,"root")
    base=doc([first,a,b,last])
    current=doc([first,a,line("b1","owner",.6,.7,"root"),line("b2","owner",.8,1,"root"),last])
    pieces=[line("local-a1","guest",0,.1,"root"),line("local-a2","guest",.2,.4,"root")]
    delta={"items":{"remove":["a"],"upsert":pieces,"order":["first","local-a1","local-a2","b","last"]}}
    result=rebase_overlapping_erase(base,current,delta,"erase:1","guest")
    assert result
    after=apply_delta(current,result)["items"]
    assert spans(after)==[(0,.1),(.2,.4),(.6,.7),(.8,1)]
    assert after[-3:]==current["items"][-3:]


def test_cut_base_cache_uses_exact_committed_chain_and_fails_closed():
    from document_delta import DeltaHistory
    h=DeltaHistory()
    base=doc([line("root")])
    h.remember_cut_base("board-a",2,base)
    delta={"items":{"remove":["root"],"upsert":[line("a",root="root",a=0,b=.2)]}}
    h.remember("board-a",3,delta)
    assert h.cut_base("board-a",3)==apply_delta(base,delta)
    assert h.cut_base("board-a",4) is None
    assert h.cut_base("board-b",3) is None
    # No large or unbounded historical read can be admitted to the cache.
    for i in range(50):
        h.remember_cut_base("dense",i,{"items":[],"text":"x"*400000})
    assert h.cut_base_bytes<=4*1024*1024 and len(h.cut_bases)<=24


def test_partly_covered_erase_marks_only_affected_family():
    first={"id":"first","kind":"shape"};last={"id":"last","kind":"text"}
    base=doc([first,line("root"),last])
    current=doc([first,line("peer-left","owner",0,.6,"root"),line("peer-right","owner",.7,1,"root"),last])
    requested=cut(a=.5,b=.65)
    assert rebase_overlapping_erase(base,current,requested,"erase:partial","guest") is None
    result=rebase_overlapping_erase(base,current,requested,"erase:partial","guest",True)
    assert result.pop("covered_roots")==["root"]
    after=apply_delta(current,result)["items"]
    assert spans(after)==[(0,.5),(.7,1)]
    assert after[0]==first and after[-1]==last

def dense_unrelated(actor,count=2400):
    items=[]
    for n in range(count):
        item=line(f"dense-{n}",actor,y=100+n%25)
        item["points"]=[{"x":2+100*i/17,"y":2} for i in range(18)]
        items.append(item)
    return items


def test_dense_scope_preserves_unrelated_layers_and_bounds_geometry():
    from document_delta import encoded_bytes,MAX_CUT_BASE_BYTES,DeltaHistory
    from legacy_ink_rebase import MAX_CUT_REBASE_BYTES
    dense=dense_unrelated("owner")
    first={"id":"first","kind":"shape"};last={"id":"last","kind":"text"}
    base=doc([first,*dense,line("root"),last])
    current=doc([first,*dense,line("peer-left","owner",0,.6,"root"),line("peer-right","owner",.7,1,"root"),last])
    assert MAX_CUT_REBASE_BYTES<encoded_bytes(base)<MAX_CUT_BASE_BYTES
    incoming=cut()
    incoming["items"]["order"]=["first",*[x["id"] for x in dense],"local-left","local-right","last"]
    result=rebase_overlapping_erase(base,current,incoming,"erase:dense","guest",True)
    assert result
    after=apply_delta(current,result)["items"]
    assert spans(after)==[(0,.2),(.3,.6),(.7,1)]
    assert after[:1+len(dense)]==[first,*dense] and after[-1]==last
    moved=copy.deepcopy(incoming);moved["items"]["order"][1:3]=list(reversed(moved["items"]["order"][1:3]))
    assert rebase_overlapping_erase(base,current,moved,"erase:dense","guest",True) is None
    h=DeltaHistory();h.remember_cut_base("dense",1,base);assert h.cut_base("dense",1)==base
    for i in range(2,8):h.remember_cut_base("dense",i,base)
    assert h.cut_base_bytes<=4*1024*1024
    too_many=doc([first,*dense_unrelated("owner",4001),line("root"),last])
    assert rebase_overlapping_erase(too_many,current,incoming,"erase:dense","guest",True) is None

def test_dense_scope_rejects_many_affected_fragments():
    # The envelope permits a larger board, not an unbounded same-root proof.
    family=[line(f"piece-{i}","owner",2*i,2*i+1,"root") for i in range(2101)]
    base=doc(family);current=doc(family)
    request={"items":{"remove":["piece-0"],"upsert":[line("local-piece","guest",0,.5,"root")],"order":["local-piece",*[i["id"] for i in family[1:]]]}}
    detail={}
    assert rebase_overlapping_erase(base,current,request,"erase:dense","guest",True,detail) is None
    assert detail["cut_rebase_reason"]=="affected_geometry_limit"


def test_replayed_unchanged_fragments_reuse_only_identical_validated_items(monkeypatch):
    from collections import Counter
    import legacy_ink_rebase as rebase
    first = {"id":"first", "kind":"shape"}
    source = line("root", a=0, b=1, root="root")
    # Nearby surviving spans of the same family retained by the server's
    # authenticated forward replay. Their dictionaries are shared exactly.
    sibling = line("sibling", a=2, b=3, root="root")
    last = {"id":"last", "kind":"text"}
    base = doc([first, source, sibling, last])
    remote = {"items":{"remove":["root"], "upsert":[
        line("peer-left", a=0, b=.6, root="root"),
        line("peer-right", a=.7, b=1, root="root"),
    ],"order":["first","peer-left","peer-right","sibling","last"]}}
    current = apply_delta(base, remote)
    assert current["items"][3] is sibling
    requested = cut(a=.5,b=.65)
    requested["items"]["order"].insert(-1,"sibling")
    span_calls = Counter()
    real_span = rebase.span
    def track(item):
        span_calls[id(item)] += 1
        return real_span(item)
    monkeypatch.setattr(rebase, "span", track)
    result = rebase.rebase_overlapping_erase(base,current,requested,"erase:partial","guest",True)
    assert result.pop("covered_roots") == ["root"]
    items = apply_delta(current,result)["items"]
    assert spans(items) == [(0,.5),(.7,1),(2,3)]
    assert items[-2] is sibling and items[-1] is last
    assert span_calls[id(source)] == span_calls[id(sibling)] == 1
    # A distinct dictionary with the same ID must not inherit trust from
    # the historical sibling: it could have been moved or locked by a peer.
    for field,value in (("x",sibling["x"]+11),("locked",True)):
        changed = {**sibling,field:value}
        invalid = doc([*current["items"][:3],changed,last])
        assert rebase.rebase_overlapping_erase(base,invalid,requested,"erase:partial","guest",True) is None
        assert span_calls[id(changed)] == 1
