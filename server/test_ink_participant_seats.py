import asyncio
from contextlib import ExitStack
from uuid import uuid4

import pytest

from ink_participant_seats import InkParticipantSeats


def test_free_owner_and_five_unique_accounts_not_tabs():
    seats=InkParticipantSeats()
    board,owner=uuid4(),uuid4()
    peers=[uuid4() for _ in range(6)]
    with ExitStack() as stack:
        for actor in peers[:5]:
            stack.enter_context(seats.lease(board,actor,owner,False))
        stack.enter_context(seats.lease(board,owner,owner,False))
        stack.enter_context(seats.lease(board,peers[0],owner,False))
        with pytest.raises(PermissionError,match="participant_seat_limit"):
            with seats.lease(board,peers[5],owner,False):
                pytest.fail("sixth unique peer admitted")
        with seats.lease(uuid4(),peers[5],owner,False):
            pass
    assert seats._boards=={}


def test_downgrade_and_release_last_tab():
    seats=InkParticipantSeats()
    board,owner=uuid4(),uuid4()
    peers=[uuid4() for _ in range(6)]
    with ExitStack() as stack:
        first=stack.enter_context(seats.lease(board,peers[0],owner,True))
        for actor in peers[1:]:
            stack.enter_context(seats.lease(board,actor,owner,True))
        with seats.lease(board,peers[0],owner,False):
            for actor in peers[:5]:
                seats.require(board,actor,owner,False)
            with pytest.raises(PermissionError,match="participant_seat_limit"):
                seats.require(board,peers[5],owner,False)
        with pytest.raises(PermissionError,match="participant_seat_limit"):
            seats.require(board,peers[5],owner,False)
    with seats.lease(board,peers[5],owner,False):
        pass
    assert seats._boards=={}


def test_two_tabs_release_only_on_last_close():
    seats=InkParticipantSeats()
    board,owner=uuid4(),uuid4()
    peers=[uuid4() for _ in range(6)]
    with ExitStack() as stack:
        for actor in peers[1:5]:
            stack.enter_context(seats.lease(board,actor,owner,False))
        with seats.lease(board,peers[0],owner,False):
            with seats.lease(board,peers[0],owner,False):
                pass
            with pytest.raises(PermissionError,match="participant_seat_limit"):
                seats.require(board,peers[5],owner,False)
        with seats.lease(board,peers[5],owner,False):
            pass
    assert seats._boards=={}


def test_concurrent_admission_and_cancel():
    async def run():
        seats=InkParticipantSeats()
        board,owner=uuid4(),uuid4()
        admitted=[]
        release=asyncio.Event()
        async def join(actor):
            try:
                with seats.lease(board,actor,owner,False):
                    admitted.append(actor)
                    await release.wait()
            except PermissionError:
                return False
            return True
        tasks=[asyncio.create_task(join(uuid4())) for _ in range(30)]
        try:
            await asyncio.sleep(0)
            assert len(admitted)==5
            assert sum(t.done() for t in tasks)==25
            tasks[0].cancel()
            await asyncio.gather(tasks[0],return_exceptions=True)
            with seats.lease(board,uuid4(),owner,False):
                assert len(seats._boards[board])==5
            release.set()
            await asyncio.gather(*tasks,return_exceptions=True)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks,return_exceptions=True)
        assert seats._boards=={}
    asyncio.run(run())


@pytest.mark.parametrize("bad",[None,0,1,"true"])
def test_invalid_plan_value_denied(bad):
    seats=InkParticipantSeats()
    with pytest.raises(PermissionError,match="invalid_seat_identity"):
        with seats.lease(uuid4(),uuid4(),uuid4(),bad):
            pytest.fail("invalid seat status")
    assert seats._boards=={}
