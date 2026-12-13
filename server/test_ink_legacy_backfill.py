import math
from uuid import UUID
import pytest
from ink_legacy_backfill import legacy_checkpoint, prepare_import

AUTHOR="00000000-0000-4000-8000-000000000001"
BOARD=UUID("00000000-0000-4000-8000-000000000002")


def stroke(key="a", **fields):
    return {"id":key,"kind":"pen","createdBy":AUTHOR,"x":10,"y":20,
            "width":20,"height":10,"color":"#123456","weight":3,"text":"",
            "points":[{"x":0,"y":0},{"x":20,"y":10}],**fields}


def doc(items, ink=None):
    return {"version":1,"items":items,**({"ink":ink} if ink is not None else {})}


@pytest.mark.parametrize("angle",[0,90,-90,37.123456,180,360])
def test_world_geometry_preserves_pivot_and_fractional_angle(angle):
    item=stroke(rotation=angle)
    manifest,replay,digest=legacy_checkpoint(doc([item]))
    live=replay.get("a")
    expected=[]
    c,s=math.cos(angle*math.pi/180),math.sin(angle*math.pi/180)
    for p in item["points"]:
        dx,dy=p["x"]-10,p["y"]-5
        expected.append((20+dx*c-dy*s,25+dx*s+dy*c))
    for got,wanted in zip(live.all_points(),expected):
        assert got==pytest.approx(wanted,abs=1e-10)
    assert live.author==AUTHOR and live.finished and live.generation==1
    assert live.rotation==0 and live.translation==(0,0) and len(digest)==64
    assert manifest.ink_ids==("a",)
    assert item["rotation"]==angle


def test_interleaved_marker_dot_and_long_path_chunks():
    marker=stroke("m",kind="marker",weight=12.5,points=[{"x":5,"y":4}])
    long=stroke("long",points=[{"x":i/8,"y":i/16} for i in range(401)])
    data=doc([{"id":"photo","kind":"image","assetId":"file"},long],
             [{"after":0,"stroke":marker}])
    manifest,count,checkpoint,digest,strokes,geometry,chunks=prepare_import(BOARD,data,["photo","long"])
    assert [i.id for i in manifest.objects]==["m","photo","long"]
    assert count==402 and [row[1] for row in strokes]==["m","long"]
    assert [row[2] for row in chunks if row[1]=="long"]==[0,200,400]
    import json
    from ink_operations import InkReplay
    restored=InkReplay.from_snapshot(json.loads(checkpoint))
    assert restored.get("m").style.kind=="marker" and restored.get("m").style.weight==12.5
    assert restored.get("m").all_points()==[(15,24)]
    assert restored.get("long").raw_points()==[(10+i/8,20+i/16) for i in range(401)]
    assert legacy_checkpoint(data)[2]==digest


@pytest.mark.parametrize("fields,reason",[
    ({"createdBy":"unknown"},"legacy_ink_author_unresolved"),
    ({"hidden":"true"},"invalid_mixed_hidden"),
    ({"groupId":1},"invalid_mixed_group"),
    ({"weight":0},"invalid_style"),
    ({"width":0},"invalid_legacy_ink_box"),
    ({"rotation":True},"invalid_legacy_ink_rotation"),
    ({"points":[]},"legacy_ink_point_capacity"),
    ({"points":[{"x":True,"y":0}]},"invalid_legacy_ink_point"),
    ({"x":10000001},"legacy_ink_world_bounds"),
])
def test_unsupported_strokes_stop_whole_import(fields,reason):
    with pytest.raises(ValueError,match=reason):
        legacy_checkpoint(doc([stroke("valid"),stroke("bad",**fields)]))


def test_empty_baseline_and_source_fingerprint():
    manifest,replay,digest=legacy_checkpoint(doc([]))
    assert replay.sequence==1 and replay.point_count==0 and not manifest.objects
    assert legacy_checkpoint({"items":[],"version":1})[2]==digest
    assert legacy_checkpoint({**doc([]),"title":"different"})[2]!=digest


def test_missing_author_survives_import_and_index_preparation():
    data=doc([stroke("unowned",createdBy=None),stroke("known")])
    del data["items"][0]["createdBy"]
    manifest,count,checkpoint,digest,strokes,geometry,chunks=prepare_import(BOARD,data,None)
    import json
    from ink_operations import InkReplay
    restored=InkReplay.from_snapshot(json.loads(checkpoint))
    assert count==4 and restored.get("unowned").author is None
    assert strokes[0][2] is None and strokes[1][2]==UUID(AUTHOR)
    assert restored.get("known").author==AUTHOR
    assert "createdBy" not in data["items"][0]


def test_hidden_and_grouped_ink_remains_in_mixed_layer():
    import json
    from ink_legacy_partition import ordered_baseline_entries
    hidden=stroke("hidden",hidden=True)
    grouped=stroke("grouped",groupId="g")
    note={"id":"note","kind":"text","groupId":"g","text":"group member"}
    live=stroke("live")
    data=doc([note,live],[{"after":0,"stroke":hidden},{"after":1,"stroke":grouped}])
    manifest,count,checkpoint,digest,strokes,geometry,chunks=prepare_import(BOARD,data,["note","live"])
    assert manifest.ink_ids==("hidden","grouped","live")
    assert manifest.retained_ink_ids==("hidden","grouped")
    assert manifest.stream_ink_ids==("live",)
    assert manifest.reserved_ids==("hidden","note","grouped")
    assert count==2 and [row[1] for row in strokes]==["live"]
    entries=ordered_baseline_entries(manifest,data,json.loads(checkpoint))
    assert [entry["id"] for entry in entries]==["hidden","note","grouped","live"]
    assert entries[0]["item"]==hidden and entries[0]["hidden"]
    assert entries[1]["groupId"]==entries[2]["groupId"]=="g"
    assert entries[2]["item"]==grouped
    assert entries[3]["layer"]=="ink"


def test_invalid_retained_geometry_is_not_silently_accepted():
    with pytest.raises(ValueError,match="invalid_legacy_ink_point"):
        legacy_checkpoint(doc([stroke("hidden",hidden=True,points=[{"x":True,"y":0}])]))


def rollback_bundle(data):
    from ink_mixed_order import make_order_frame
    manifest,room,digest=legacy_checkpoint(data)
    return dict(source=dict(document=data,sourceDigest=digest,version=1,epoch=2,
                            importedInkIds=list(manifest.stream_ink_ids)),
                head=room.sequence,snapshot=room.snapshot(),
                order=make_order_frame([obj.id for obj in manifest.objects],manifest.stream_ink_ids,
                                       manifest.reserved_ids,head=room.sequence,version=1,revision=1),
                guards=[dict(object_id=key,guard_type="nonink") for key in manifest.reserved_ids])


def test_rollback_static_visibility_group_lock_and_exact_bodies():
    import copy
    from ink_legacy_rollback import project_legacy_candidate
    text={"id":"note","kind":"text","text":"protected","groupId":"g","locked":True,
          "createdBy":AUTHOR,"rotation":37,"x":10,"y":20,"width":120,"height":40}
    shape={"id":"shape","kind":"shape","shapeType":"triangle","groupId":"g","hidden":True,
           "locked":True,"color":"#123456","x":40,"y":10,"width":20,"height":30}
    data=doc([text,shape],[{"after":1,"stroke":stroke("live")}])
    bundle=rollback_bundle(data)
    before=copy.deepcopy(bundle)
    result=project_legacy_candidate(bundle)
    assert result["document"]["items"]==[text,stroke("live"),shape]
    assert result["document"]["items"][0] is not text
    assert result["document"]["items"][2] is not shape
    assert "ink" not in result["document"]
    assert bundle==before and result["readyForLegacyActivation"] is False
    manifest,room,digest=legacy_checkpoint(result["document"])
    assert manifest.reserved_ids==("note","shape") and manifest.stream_ink_ids==("live",)
    assert room.point_count==2 and result["documentDigest"]==digest
    assert project_legacy_candidate(bundle)==result
    for guards in (bundle["guards"][:1],bundle["guards"]+[bundle["guards"][0]]):
        with pytest.raises(ValueError,match="rollback_guard_mismatch"):
            project_legacy_candidate({**bundle,"guards":guards})


@pytest.mark.parametrize("item",[
    {"id":"photo","kind":"image","assetId":"file","hidden":True},
    {"id":"quiz","kind":"quiz","hidden":True},
    {"id":"note","kind":"sticky","hidden":True,"stickerInk":[{"id":"nested"}]},
])
def test_rollback_unsupported_legacy_still_refused(item):
    from ink_legacy_rollback import project_legacy_candidate
    with pytest.raises(ValueError,match="rollback_unsupported_source"):
        project_legacy_candidate(rollback_bundle(doc([item,stroke("live")])))


def test_rollback_retained_ink_exact_bodies_and_world_geometry():
    import copy
    from ink_legacy_rollback import project_legacy_candidate
    hidden=stroke("hidden",hidden=True,rotation=-37)
    grouped=stroke("grouped",kind="marker",groupId="g",rotation=90,weight=12.5)
    live=stroke("live")
    data=doc([live],[{"after":0,"stroke":hidden},{"after":1,"stroke":grouped}])
    bundle=rollback_bundle(data)
    before=copy.deepcopy(bundle)
    result=project_legacy_candidate(bundle)
    assert result["document"]["items"]==[hidden,live,grouped]
    assert bundle==before and result["readyForLegacyActivation"] is False
    manifest,room,digest=legacy_checkpoint(result["document"])
    assert manifest.retained_ink_ids==manifest.reserved_ids==("hidden","grouped")
    assert manifest.stream_ink_ids==("live",) and room.point_count==2
    assert room.get("hidden") is None and room.get("grouped") is None
    assert result["documentDigest"]==digest
    assert project_legacy_candidate(bundle)==result


def test_rollback_plain_sticky_and_frame_preserves_complete_bodies():
    from ink_legacy_rollback import project_legacy_candidate
    note={"id":"note","kind":"sticky","text":"Plain note","color":"#fff3a6","fontSize":18,
          "locked":True,"groupId":"g","stickerInk":[],"x":1,"y":2,"width":90,"height":80}
    frame={"id":"frame","kind":"frame","text":"Lesson","notes":"Speaker notes",
           "presentationOrder":4,"color":"#123456","x":0,"y":0,"width":300,"height":200}
    data=doc([frame,note],[{"after":1,"stroke":stroke("live")}])
    bundle=rollback_bundle(data)
    result=project_legacy_candidate(bundle)
    assert result["document"]["items"]==[frame,stroke("live"),note]
    assert result["document"]["items"][0] is not frame and result["document"]["items"][2] is not note
    assert result==project_legacy_candidate(bundle)
    manifest,room,digest=legacy_checkpoint(result["document"])
    assert manifest.reserved_ids==("frame","note") and manifest.stream_ink_ids==("live",)
    assert room.point_count==2 and result["documentDigest"]==digest


def test_frozen_resource_reserve_counts_both_storage_forms():
    from ink_pilot_budget import frozen_resource_reserve,pilot_live_limits
    hidden=stroke("hidden",hidden=True)
    grouped=stroke("grouped",groupId="g",points=[{"x":0,"y":0}])
    note={"id":"note","kind":"sticky"}
    data=doc([note,hidden,stroke("live")],[{"after":1,"stroke":grouped}])
    manifest,room,_=legacy_checkpoint(data)
    assert frozen_resource_reserve(data,manifest)==(3,3)
    assert room.point_count==2
    assert pilot_live_limits(3,3,max_objects=5,max_points=5)==(2,2)
    assert pilot_live_limits(5,5,max_objects=5,max_points=5)==(0,0)


@pytest.mark.parametrize("objects,points",[(None,0),(0,None),(True,0),(0,True),(-1,0),(0,-1),
    (10001,0),(0,500001),(1.0,0),(0,"1")])
def test_invalid_pilot_reservation_fails_closed(objects,points):
    from ink_pilot_budget import pilot_live_limits
    with pytest.raises(ValueError,match="pilot_resource_reserve_invalid"):
        pilot_live_limits(objects,points)


@pytest.mark.parametrize("changed",[False,True])
def test_encoded_reserve_bounds_real_reverse_projection(changed):
    import copy
    from ink_legacy_backfill import encode
    from ink_pilot_budget import frozen_pilot_reserves,pilot_encoded_upper_bound
    from ink_legacy_rollback import project_legacy_candidate
    from ink_operations import InkReplay,parse_ink_operation
    from ink_mixed_order import make_order_frame
    from ink_mixed_manifest import mixed_manifest
    original=stroke("a"*128,rotation=37.123456,extra="ю"*1500,
        points=[{"x":0.00000000001,"y":0,"metadata":"Ж"*1500},{"x":20,"y":10}])
    hidden=stroke("hidden",hidden=True)
    data={**doc([{"id":"note","kind":"sticky","text":"<é>📌"*100},hidden],
                [{"after":1,"stroke":original}]),"title":"Школа","other":{"keep":"☃"}}
    bundle=rollback_bundle(data)
    before=copy.deepcopy(data)
    manifest=mixed_manifest(data)
    objects,points,reserve=frozen_pilot_reserves(data,manifest)
    assert (objects,points)==(2,2)
    if changed:
        room=InkReplay.from_snapshot(bundle["snapshot"])
        room.apply_confirmed(2,AUTHOR,parse_ink_operation({"type":"translate","op_id":"move",
            "stroke_id":original["id"],"generation":1,"dx":1.123456789,"dy":-2.345678901}))
        bundle.update(head=2,snapshot=room.snapshot(),order=make_order_frame(
            [obj.id for obj in manifest.objects],manifest.stream_ink_ids,manifest.reserved_ids,
            head=2,version=1,revision=1))
    result=project_legacy_candidate(bundle)
    assert len(encode(result["document"]).encode("utf-8"))<=pilot_encoded_upper_bound(reserve,1,2)
    assert data==before
    assert result["document"]["items"][1]["extra"]==original["extra"]


@pytest.mark.parametrize("reserve,objects,points",[(None,0,0),(True,0,0),(-1,0,0),(1,False,0),(0,0,1.5)])
def test_bad_encoded_reserve_is_not_a_zero_budget(reserve,objects,points):
    from ink_pilot_budget import pilot_encoded_upper_bound
    with pytest.raises(ValueError,match="pilot_encoded_reserve_invalid"):
        pilot_encoded_upper_bound(reserve,objects,points)


def test_generated_body_byte_bound_at_extreme_precision():
    import math
    from ink_operations import InkReplay
    from ink_legacy_rollback import legacy_stroke_body
    from ink_legacy_backfill import encode
    from ink_pilot_budget import ROLLBACK_STROKE_BYTES,ROLLBACK_POINT_BYTES
    # Max-length ASCII ID, UUID, exponent forms, subnormal and adjacent
    # representable coordinates. Use the actual reverse body encoder.
    points=[[-9999999.999999998,math.nextafter(0,1)],[9999999.999999998,-1.2345678901234567e-100]]
    snapshot={"sequence":1,"strokes":[{"id":"z"*128,"generation":1,"author":AUTHOR,
        "kind":"marker","color":"#abcdef","weight":99.99999999999999,"points":points,
        "bounds":[points[0][0],points[1][1],points[1][0],points[0][1]],"finished":True}],"tombstones":{}}
    room=InkReplay.from_snapshot(snapshot)
    body=legacy_stroke_body(room.get("z"*128))
    assert len(encode(body).encode("utf-8"))+1<=ROLLBACK_STROKE_BYTES+len(points)*ROLLBACK_POINT_BYTES


def test_nested_sticker_reverse_exact_and_shared_point_budget(monkeypatch):
    from ink_pilot_budget import frozen_pilot_reserves,pilot_encoded_upper_bound
    from ink_legacy_rollback import project_legacy_candidate
    from ink_legacy_backfill import encode
    import ink_legacy_backfill
    note={"id":"note","kind":"sticky","text":"Local ink","x":10,"y":20,"width":200,"height":120,
          "rotation":90,"hidden":True,"locked":True,"groupId":"g",
          "stickerInk":[{"id":"local","kind":"marker","weight":0.04,"color":"#123456",
                         "points":[{"x":-0.1,"y":0.2},{"x":1.2,"y":0.7}]}]}
    data=doc([note,stroke("live")],[{"after":0,"stroke":stroke("hidden",hidden=True)}])
    manifest,room,_=legacy_checkpoint(data)
    assert room.point_count==2 and manifest.reserved_ids==("hidden","note")
    objects,points,reserve=frozen_pilot_reserves(data,manifest)
    assert (objects,points)==(2,4)
    result=project_legacy_candidate(rollback_bundle(data))
    assert result["document"]["items"][1]==note
    assert len(encode(result["document"]).encode("utf-8"))<=pilot_encoded_upper_bound(reserve,1,2)
    monkeypatch.setattr(ink_legacy_backfill,"MAX_BOARD_POINTS",5)
    with pytest.raises(ValueError,match="legacy_ink_point_capacity"):
        legacy_checkpoint(data)


def test_rollback_checked_raster_preserves_hidden_and_visible_bodies():
    from ink_legacy_rollback import project_legacy_candidate
    image={"id":"photo","kind":"image","assetId":"file","name":"pic.png","mime":"image/png",
           "text":"","x":10,"y":20,"width":200,"height":120,"rotation":90,
           "imageCrop":{"x":.5,"y":0,"width":.5,"height":1},"groupId":"g","locked":True}
    hidden={**image,"id":"hidden","hidden":True}
    data=doc([image,stroke("live"),hidden])
    bundle=rollback_bundle(data)
    entry={"id":"file","mime":"image/png","size":10,"sha256":"a"*64}
    bundle["source"]["rasterAssets"]=[entry]
    assert project_legacy_candidate(bundle)["document"]["items"]==data["items"]
    for bad in ([],[entry,entry],[dict(entry,mime="image/jpeg")],[dict(entry,size=True)],
                [dict(entry,id="other")],[dict(entry,storage="private")]):
        bundle["source"]["rasterAssets"]=bad
        with pytest.raises(ValueError,match="rollback_unsupported_source"):
            project_legacy_candidate(bundle)


def test_copy_inventory_uses_real_partition_and_never_outputs_content(tmp_path, capsys):
    import json, io, base64
    from PIL import Image
    from ink_copy_inventory import main

    raw = io.BytesIO()
    Image.new("RGB",(2,3)).save(raw,"PNG")
    payload=base64.b64encode(raw.getvalue()).decode()
    asset = {"id":"private-asset", "mime":"image/jpeg", "name":"private.jpg",
             "data":"data:image/png;base64,"+payload, "size":999}
    document = doc([stroke("private-group", groupId="g"), stroke("private-pen"),
        {"id":"label", "kind":"text", "text":"private body", "x":2, "y":1, "width":90, "height":60},
        {"id":"photo", "kind":"image", "x":0,"y":1,"width":20,"height":30,"name":"private.png","text":"","mime":"image/png","assetId":asset["id"], "hidden":True},
        {"id":"second", "kind":"image", "x":0,"y":1,"width":20,"height":30,"name":"private.png","text":"","mime":"image/png","assetId":asset["id"]}])
    bundle = {"format":"onlinerepetitor-board", "version":2, "document":document, "assets":[asset]}
    path = tmp_path / "private-title.orboard"
    path.write_text(json.dumps(bundle))
    saved = path.read_bytes()
    assert main([path]) == 0
    output = capsys.readouterr().out
    assert "private" not in output and AUTHOR not in output and payload not in output
    result = json.loads(output)
    assert result["kinds"] == {"pen":2, "image":2, "text":1}
    assert result["stream_ink"] == result["retained_ink"] == result["hidden"] == result["grouped"] == 1
    assert result["stream_points"] == 2 and result["unlocked_pose_candidates"] == {"text":1}
    assert result["decoded_pixels"] == 6 and result["stale_mime"] == 1
    assert result["attachment_bytes"] == len(raw.getvalue()) and result["required_attachments"] == {"image":1}
    assert path.read_bytes() == saved
    # Old exports have both stale attachment metadata and a stale image
    # source. The strict activation fence must still reject that mismatch.
    document["items"][-1]["mime"]="image/jpeg"
    path.write_text(json.dumps(bundle))
    assert main([path]) == 1
    assert json.loads(capsys.readouterr().out)["issues"] == ["pilot_raster_source_mismatch"]
    # Old exports could omit an unavailable blob. Check hidden references
    # and keep the count of unsupported objects even when assets are absent.
    document["items"].pop()
    document["items"].append({"id":"private-comment", "kind":"comment", "hidden":True})
    broken = tmp_path / "private-invalid.orboard"
    broken.write_text('{"private":1,"private":2}')
    for assets in ([], [asset, asset], [{**asset, "data":"data:image/png;base64,??"}],
                   [{**asset, "data":"data:image/jpeg;base64,"+payload}]):
        path.write_text(json.dumps({**bundle, "assets":assets}))
        assert main([broken, path]) == 1
        output = capsys.readouterr().out
        assert "private" not in output
        invalid, incomplete = map(json.loads, output.splitlines())
        assert invalid == {"copy":1, "issues":["unreadable_or_incompatible_copy"]}
        assert incomplete["copy"] == 2 and incomplete["kinds"]["comment"] == 1
        assert incomplete["issues"] == ["attachment_inventory", "static_preview_policy"]
