"""Isolated ordinary-object motion contract; no new writer is mounted."""
from dataclasses import replace
from collections.abc import Mapping
import pytest

from ink_object_motion import seed_object_pose, parse_object_translation, prepare_object_translations, project_object_motion
from ink_operations import MAX_SEQUENCE


def body(key="a", kind="text", **patch):
    return {"id":key,"kind":kind,"createdBy":"teacher","x":10,"y":20,
            "width":100,"height":40,"rotation":30,"text":"Lesson","color":"#123456",
            "locked":False,**patch}


def move(key="a", op="op", generation=1, x=120, y=140, **patch):
    return {"type":"object_translate","op_id":op,"object_id":key,
            "generation":generation,"x":x,"y":y,**patch}


def prepare(poses, frames, role="editor", participant="student"):
    return prepare_object_translations(poses,frames,role=role,participant=participant)


@pytest.mark.parametrize("role,participant",[
    ("owner","owner"),("editor","co_teacher"),("editor","student"),("editor",None)])
@pytest.mark.parametrize("kind",["text","shape"])
def test_shared_motion_preserves_source_fields(role,participant,kind):
    original=body(kind=kind, futureMetadata={"nested":[1,2]}, createdBy=None)
    pose=seed_object_pose(original)
    updates=prepare({"a":pose},[move()],role,participant)
    new=updates["a"]
    assert new==replace(pose,generation=2,x=120,y=140)
    assert project_object_motion(original,new)=={**original,"x":120,"y":140}
    assert original["x"]==10 and pose.generation==1
    assert project_object_motion(original,new)["futureMetadata"] is original["futureMetadata"]


@pytest.mark.parametrize("role,participant",[("viewer","observer"),("editor","observer"),("viewer","student"),("owner","observer"),("none",None)])
def test_read_only_cannot_move(role,participant):
    with pytest.raises(PermissionError,match="read_only"):
        prepare({"a":seed_object_pose(body())},[move()],role,participant)


@pytest.mark.parametrize("patch",[
    {"kind":"pen"},{"kind":"sticky"},{"kind":"frame"},{"kind":"connector"},{"kind":"image"},
    {"hidden":True},{"hidden":1},{"groupId":"g"},{"assetId":"asset"},{"stickerInk":[]},
    {"x":True},{"x":float("nan")},{"y":float("inf")},{"width":0},{"height":-1},
    {"rotation":float("nan")},{"locked":"true"},{"createdBy":False},{"id":"bad:id"}])
def test_unsupported_source_is_not_promoted(patch):
    raw=body()
    raw.update(patch)
    with pytest.raises(ValueError):
        seed_object_pose(raw)


@pytest.mark.parametrize("patch",[
    {"type":"translate"},{"createdBy":"student"},{"actor":"teacher"},{"text":"spoof"},
    {"locked":False},{"width":50},{"rotation":90},{"x":True},{"x":float("inf")},
    {"y":float("nan")},{"generation":True},{"generation":0},{"generation":MAX_SEQUENCE},
    {"object_id":"bad:id"},{"op_id":""}])
def test_strict_wire_does_not_accept_body_edits(patch):
    with pytest.raises(ValueError):
        parse_object_translation({**move(),**patch})


@pytest.mark.parametrize("role,participant",[("owner","owner"),("editor","co_teacher"),("editor","student")])
def test_atomic_group_refuses_locked_suffix(role,participant):
    a=seed_object_pose(body())
    b=seed_object_pose(body("b",locked=True))
    poses={"a":a,"b":b}
    with pytest.raises(PermissionError,match="protected_object"):
        prepare(poses,[move(),move("b","b-op")],role,participant)
    assert poses=={"a":a,"b":b}


def test_group_overlay_is_sparse_and_independent_generations():
    a,b=seed_object_pose(body()),seed_object_pose(body("b","shape"))
    class NoScan(Mapping):
        def __getitem__(self,key):
            return {"a":a,"b":b}[key]
        def __iter__(self):
            raise AssertionError("motion may not scan the inventory")
        def __len__(self):
            raise AssertionError("motion may not count the inventory")
    updates=prepare(NoScan(),[move(),move("b","b-op",x=-100,y=-200)])
    assert updates=={"a":replace(a,generation=2,x=120,y=140),
                     "b":replace(b,generation=2,x=-100,y=-200)}
    with pytest.raises(ValueError,match="stale_object_motion_generation"):
        prepare(updates,[move(x=500)])
    next_updates=prepare(updates,[move(generation=2,x=10,y=20)])
    assert next_updates=={"a":replace(a,generation=3)}
    assert updates["b"].generation==2


@pytest.mark.parametrize("frames,reason",[
    ([], "invalid_object_motion_batch"),
    ([move()]*33,"invalid_object_motion_batch"),
    ([move(),move(op="other")],"duplicate_object_motion_target"),
    ([move(),move("b")],"duplicate_object_motion_target"),
    ([move("missing")],"unsupported_object_motion_target"),
    ([move(x=10,y=20)],"empty_object_motion"),
    ([move(x=10_000_000)],"invalid_object_motion_geometry")])
def test_failed_batch_leaves_index_intact(frames,reason):
    poses={key:seed_object_pose(body(key)) for key in ("a","b")}
    before=poses.copy()
    with pytest.raises(ValueError,match=reason):
        prepare(poses,frames)
    assert poses==before


def test_reverse_projection_rejects_mismatched_metadata():
    raw=body()
    pose=prepare({"a":seed_object_pose(raw)},[move()])["a"]
    for bad in (replace(pose,author="student"),replace(pose,locked=True),
                replace(pose,width=99),replace(pose,rotation=0),replace(pose,generation=1)):
        with pytest.raises(ValueError,match="object_motion_source_mismatch"):
            project_object_motion(raw,bad)


@pytest.mark.parametrize("patch",[
    {"hidden":True},{"groupId":"g"},{"assetId":"i"},{"stickerInk":[]},
    {"width":0},{"x":float("nan")},{"kind":"pen"},{"kind":"frame"},{"kind":"sticky"}])
def test_initial_index_keeps_unsupported_objects_read_only(patch):
    from ink_object_pose_index import initial_object_poses
    raw=body("a")
    unsupported={**body("b"),**patch}
    locked=body("c","shape",locked=True,createdBy=None)
    doc={"items":[raw,unsupported,locked]}
    assert initial_object_poses(doc,["a","b","c"])=={
        "a":seed_object_pose(raw),"c":seed_object_pose(locked)}
    assert doc["items"]==[raw,unsupported,locked]


@pytest.mark.parametrize("ids",[[],["a"]])
def test_initial_index_refuses_unreserved_or_duplicate_identity(ids):
    from ink_object_pose_index import initial_object_poses
    with pytest.raises(ValueError,match="object_pose_source_mismatch"):
        initial_object_poses({"items":[body(),body()]},ids)


@pytest.mark.asyncio
@pytest.mark.parametrize("ids",[[],["a","a"],["bad:id"],["a"]*33,"a",[False]])
async def test_sparse_index_lookup_rejects_bad_requests_before_sql(ids):
    from ink_object_pose_index import read_object_poses
    with pytest.raises(ValueError,match="invalid_object_pose_lookup"):
        await read_object_poses(None,None,ids)


def test_private_pose_checkpoint_roundtrip_and_replay():
    from ink_object_motion_replay import encode_poses,decode_poses,replay_translation,project_pose_bodies,motion_coordinate_reserve
    a,b=body(),body("b","shape",locked=True)
    original={"version":1,"items":[a,b]}
    poses={"a":seed_object_pose(a),"b":seed_object_pose(b)}
    assert motion_coordinate_reserve(poses)==48
    assert decode_poses(encode_poses(poses),1)==poses
    replay_translation(poses,move())
    replay_translation(poses,move(generation=2,x=11,y=12))
    restored=decode_poses(encode_poses(poses),3)
    assert restored==poses
    assert project_pose_bodies(original,restored)=={
        "a":{**a,"x":11,"y":12},"b":b}
    with pytest.raises(ValueError,match="stale_object_motion_generation"):
        replay_translation(restored,move())
    assert restored==poses
    with pytest.raises(ValueError,match="object_pose_source_mismatch"):
        project_pose_bodies(original,{"a":restored["a"]})
    with pytest.raises(ValueError,match="object_pose_checkpoint_required"):
        replay_translation(None,move())


@pytest.mark.parametrize("patch",[
    {"generation":2},{"generation":True},{"x":float("inf")},{"locked":"true"},
    {"author":False},{"kind":"pen"},{"width":0},{"unexpected":1}])
def test_private_pose_checkpoint_rejects_bad_rows(patch):
    from ink_object_motion_replay import encode_poses,decode_poses
    row=encode_poses({"a":seed_object_pose(body())})[0]
    with pytest.raises(ValueError):
        decode_poses([{**row,**patch}],1)


def test_raster_pose_scope_preserves_old_checkpoint_and_full_source():
    from ink_object_pose_index import initial_object_poses
    from ink_object_motion_replay import encode_poses, decode_poses, replay_translation, project_pose_bodies
    a=body()
    photo=body("photo","image",assetId="asset",mime="image/png",name="image.png",text="",
               imageCrop={"x":0.1,"y":0.2,"width":0.7,"height":0.6})
    locked=body("locked","image",assetId="asset",mime="image/png",name="image.png",locked=True)
    hidden={**photo,"id":"hidden","hidden":True}
    original={"version":1,"items":[a,photo,locked,hidden]}
    reserved=["a","photo","locked","hidden"]
    old=initial_object_poses(original,reserved)
    old_checkpoint=encode_poses(old)
    assert isinstance(old_checkpoint,list)
    assert project_pose_bodies(original,decode_poses(old_checkpoint,1))=={"a":a}
    poses=initial_object_poses(original,reserved,include_images=True)
    assert set(poses)=={"a","photo","locked"}
    with pytest.raises(PermissionError,match="protected_object"):
        prepare(poses,[move("photo"),move("locked","b")])
    replay_translation(poses,move("photo",x=-120,y=44))
    checkpoint=encode_poses(poses)
    assert checkpoint["version"]==2
    restored=decode_poses(checkpoint,2)
    assert restored.scope_version==2 and restored==poses
    assert project_pose_bodies(original,restored)=={
        "a":a,"photo":{**photo,"x":-120,"y":44},"locked":locked}
    with pytest.raises(ValueError,match="invalid_object_pose_checkpoint"):
        decode_poses(checkpoint["poses"],2)
    missing={**checkpoint,"poses":[p for p in checkpoint["poses"] if p["kind"]!="image"]}
    with pytest.raises(ValueError,match="object_pose_source_mismatch"):
        project_pose_bodies(original,decode_poses(missing,2))
    with pytest.raises(ValueError):
        seed_object_pose({**photo,"assetId":None})
