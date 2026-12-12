import json
import pytest
from ink_compare_phases import mixed_status, WirePhases


BASE = {'edit': (('teacher', 'pen', '#000', 4), ((500, 100), (600, 100)))}
MOVED = {'edit': (BASE['edit'][0], ((500, 160), (600, 160)))}
STYLE = ('student', 'pen', '#123456', 4)
POINTS = ((360, 110), (440, 110), (360, 110), (440, 110))


def check(actual, finished):
    return mixed_status(BASE, actual, finished, lambda before, after: after == MOVED,
                        author='student', y=110, min_length=228)


@pytest.mark.parametrize('case,expected', [
    ('edit_only', (True, False)), ('prefix', (True, False)),
    ('unfinished', (True, False)), ('short', (True, False)),
    ('both', (True, True)), ('draw_only', (False, True)),
    ('duplicate', (False, False)), ('wrong_author', (False, False)),
    ('off_lane', (False, False)), ('extra', (False, True)),
])
def test_independent_observations(case, expected):
    actual = dict(MOVED)
    finished = set(actual) | {'draw'}
    if case != 'edit_only':
        actual['draw'] = (STYLE, POINTS)
    if case == 'prefix': actual['draw'] = (STYLE, POINTS[:1])
    if case == 'unfinished': finished.remove('draw')
    if case == 'short': actual['draw'] = (STYLE, POINTS[:2])
    if case == 'draw_only': actual.update(BASE)
    if case == 'duplicate': actual['draw2'] = actual['draw']
    if case == 'wrong_author': actual['draw'] = (('teacher', *STYLE[1:]), POINTS)
    if case == 'off_lane': actual['draw'] = (STYLE, ((360, 110), (440, 120)))
    if case == 'extra': actual['other'] = (STYLE, ((1, 1),))
    assert check(actual, finished) == expected


def send(trace, key, kinds, at):
    trace.sent(json.dumps({'type': 'submit', 'request_id': key,
                           'operations': [{'type': k} for k in kinds]}), at)


def ack(trace, key, sequence, at):
    trace.received(json.dumps({'type': 'ack', 'request_id': key,
                               'receipts': [{'sequence': sequence}]}), at)


def echo(trace, sequence, at):
    trace.received(json.dumps({'type': 'operations', 'through': sequence}), at)


def test_wire_separates_finish_from_cut_and_handles_echo_before_ack():
    t = WirePhases()
    send(t, 'private-cut-id', ['cut_sweep'], 9.0)
    echo(t, 6, 9.2)
    ack(t, 'private-cut-id', 6, 9.3)
    send(t, 'private-append-id', ['append', 'append'], 9.9)
    send(t, 'private-finish-id', ['append', 'finish'], 10.4)
    ack(t, 'private-append-id', 8, 10.1)
    echo(t, 8, 10.2)
    ack(t, 'private-finish-id', 10, 10.6)
    echo(t, 10, 10.7)
    s = t.summary(10)
    assert s['cut_sweep']['last_ack_ms'] == -700
    assert s['cut_sweep']['last_echo_ms'] == -800
    assert s['finish']['last_submit_ms'] == 400
    assert s['finish']['last_ack_ms'] == 600
    assert s['finish']['last_echo_ms'] == 700
    assert s['append']['ops'] == 3 and s['append']['pending_at_release'] == 1
    assert 'private' not in json.dumps(s)


def test_unknown_ack_retry_and_missing_echo_are_not_success():
    t = WirePhases()
    ack(t, 'old', 1, 1)
    t.sent('{"type":"hello","token":"secret"}', 1)
    t.received('invalid', 1)
    send(t, 'a', ['finish'], 2)
    send(t, 'a', ['finish'], 3)
    send(t, 'b', ['finish'], 4)
    ack(t, 'a', 2, 5)
    s = t.summary(3)['finish']
    assert s['retries'] == 1 and s['unacked_at_sample'] == 1
    assert s['echo_unobserved_at_sample'] == 2
    assert s['last_echo_ms'] is None and s['pending_at_release'] == 1


def test_trace_is_bounded_and_fails_closed():
    t = WirePhases(); t.LIMIT = 1
    send(t, 'a', ['finish'], 1)
    send(t, 'b', ['finish'], 2)
    with pytest.raises(AssertionError, match='overflow'): t.summary(3)
    t = WirePhases(); t.LIMIT = 1
    echo(t, 1, 1); echo(t, 2, 2)
    with pytest.raises(AssertionError, match='overflow'): t.summary(3)


def test_peer_watermark_observation_is_separate_from_local_ack():
    actor, peer = WirePhases(), WirePhases()
    send(actor, 'private-one', ['translate', 'translate'], 8)
    send(actor, 'private-two', ['translate'], 9)
    echo(actor, 4, 8.3)
    ack(actor, 'private-one', 4, 8.4)
    echo(peer, 4, 8.6)
    ack(actor, 'private-two', 6, 9.5)
    echo(actor, 6, 9.6)
    row = actor.summary(10, peer)['translate']
    assert row['first_submit_ms'] == -2000
    assert row['first_ack_ms'] == -1600
    assert row['last_echo_ms'] == -400
    assert row['first_peer_echo_ms'] == row['last_peer_echo_ms'] == -1400
    assert row['peer_echo_unobserved_at_sample'] == 1
    assert 'private' not in json.dumps(row)
    peer.overflow = True
    with pytest.raises(AssertionError, match='overflow'):
        actor.summary(10, peer)


def test_control_counts_are_independent_and_contain_no_private_fields():
    t = WirePhases()
    t.sent('{"type":"mixed_order","request_id":"private-order"}', 1)
    t.received('{"type":"mixed_order","status":"unavailable","request_id":"private-order"}', 2)
    t.sent('{"type":"mixed_order","request_id":"private-retry"}', 3)
    t.received('{"type":"mixed_order","status":"ready","order":{"entries":[{"id":"private"}]}}', 4)
    t.received('{"type":"rejected","reason":"private-reason"}', 5)
    t.received('{"type":"snapshot_begin","sequence":5}', 6)
    t.received('{"type":"ready"}', 7)
    t.received('{"type":"caught_up"}', 8)
    assert t.control == dict(mixed_requests=2, mixed_ready=1, mixed_unavailable=1,
                             rejected=1, ready=1, caught_up=1, snapshots=1)
    assert t.summary(0) == {} and 'private' not in json.dumps(t.control)
