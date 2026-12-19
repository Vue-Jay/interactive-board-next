from uuid import UUID, uuid4

from board_pair import PairRegistry, PairRequest

a, b, c = (UUID(int=i) for i in (1, 2, 3))
alice = PairRequest(peer=b, client=uuid4())
bob = PairRequest(peer=a, client=uuid4())
sdp = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'


def test_pair_consent_role_session_and_cleanup():
    registry = PairRegistry()
    def call(actor, req, now=0):
        return registry.exchange('room', actor, [a,b], req, now)
    assert call(a, alice) == {}
    assert call(b, bob)['target'] == str(alice.client)
    offer = alice.model_copy(update=dict(kind="offer", sdp=sdp, target=bob.client))
    assert call(a, offer)['signal'] is None
    assert call(b, bob)['signal'] == dict(type="offer", sdp=sdp)
    assert call(b, bob.model_copy(update=dict(client=uuid4()))) == {}
    assert call(b, bob.model_copy(update=dict(kind='offer', sdp=sdp, target=alice.client))) == {}
    assert call(b, bob.model_copy(update=dict(kind='answer', sdp=sdp, target=alice.client)))
    assert call(a, alice)['signal']['type'] == 'answer'
    assert call(b, bob.model_copy(update=dict(leave=True))) == {}
    assert call(a, alice) == {}
    assert call(b, bob.model_copy(update=dict(client=uuid4())))['signal'] is None
    assert call(b, bob, 13) == {}


def test_no_cross_board_or_group_exchange():
    registry = PairRegistry()
    assert registry.exchange(1,a,[a,b],alice)=={}
    assert registry.exchange(2,b,[a,b],bob)=={}
    assert registry.exchange(1,b,[a,b,c],bob)=={}
    assert registry.exchange(1,c,[a,b],bob)=={}
    assert registry.exchange(1,b,[],bob)=={}
    assert registry.exchange(1,b,[a,c],bob)=={}
    assert len(registry.seats)==2
