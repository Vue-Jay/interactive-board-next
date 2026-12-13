import pytest
from ink_writer_admission import writer_admission


def row(**overrides):
    return dict(frozen=False, epoch=0, version=1, mode="legacy", head=0,
                required=False, automatic=False, imported=False, ordered=False,
                staged=False, stage_epoch=None, released_epoch=None, stage_head=None,
                installed_version=None) | overrides


def pilot(**overrides):
    return row(**(dict(frozen=True, epoch=1, mode="isolated_test", head=4,
                      required=True, automatic=True, imported=True, ordered=True) | overrides))


@pytest.mark.parametrize("value,state", [
    (row(), "legacy"),
    (row(mode=None, head=None, required=None, automatic=None), "legacy"),
    (row(frozen=True, mode="frozen"), "preparing"),
    (row(frozen=True, mode="frozen", head=1, required=True, imported=True), "preparing"),
    (pilot(), "pilot"),
    (pilot(mode="frozen", epoch=2), "suspended"),
    (pilot(mode="frozen", epoch=3, version=2, staged=True, stage_epoch=3, stage_head=4,
           installed_version=2), "rollback_staged"),
    (pilot(mode="frozen", epoch=4, version=7, staged=True, stage_epoch=3, released_epoch=4,
           stage_head=4, installed_version=2), "rollback_grant_required"),
])
def test_writer_states(value, state):
    assert writer_admission(value) == dict(state=state, epoch=value["epoch"], version=value["version"])


@pytest.mark.parametrize("value", [
    None, row(version=None), row(epoch=True), row(frozen=0), row(mode="future"),
    row(head=1), row(required=True), row(imported=True), row(ordered=True),
    row(mode=None, head=0), row(frozen=True), pilot(frozen=False), pilot(required=False),
    pilot(automatic=False), pilot(imported=False), pilot(ordered=False), pilot(epoch=0),
    pilot(head=0), pilot(head=True), pilot(epoch=1 << 53), pilot(staged=True),
    pilot(stage_epoch=1), pilot(mode="frozen", epoch=3, staged=True, stage_epoch=3,
          stage_head=5, installed_version=1),
    pilot(mode="frozen", epoch=3, version=2, staged=True, stage_epoch=3,
          stage_head=4, installed_version=1),
    pilot(mode="frozen", epoch=5, staged=True, stage_epoch=3, released_epoch=5,
          stage_head=4, installed_version=1),
    pilot(mode="frozen", epoch=4, staged=True, stage_epoch=3, released_epoch=4,
          stage_head=4, installed_version=2),
])
def test_unknown_or_inconsistent_never_selects_writer(value):
    assert writer_admission(value) == dict(state="blocked", epoch=None, version=None)


@pytest.mark.parametrize("value",[
    row(version=None),
    row(version=None,mode=None,head=None,required=None,automatic=None),
])
def test_pristine_empty_board_can_enter_normal_editor(value):
    assert writer_admission(value)==dict(state="blocked",epoch=None,version=None)
    assert writer_admission(value,allow_empty_legacy=True)==dict(state="legacy",epoch=0,version=0)

@pytest.mark.parametrize("value",[
    row(version=None,frozen=True,mode="frozen"),pilot(version=None),
    row(version=None,required=True),row(version=None,imported=True),
])
def test_empty_inconsistent_board_never_enters_normal_editor(value):
    assert writer_admission(value,allow_empty_legacy=True)==dict(state="blocked",epoch=None,version=None)
