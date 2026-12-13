"""Bounded diagnostics for mixed BoardApp acceptance."""
import json
from math import hypot
from ink_compare_geometry import MIXED_DRAW_X


def mixed_status(before, actual, finished, edit_match, *, author, y, min_length):
    """Independent edit and completed pen observations from ONE durable snapshot.

    An unfinished but legitimate pen prefix may be removed from the edit
    comparison, never a duplicate, wrong author or off-lane stroke. The final
    compound gate still requires the original exact-geometry matcher.
    """
    left, right = MIXED_DRAW_X
    candidates = []
    for key in actual.keys() - before.keys():
        style, points = actual[key]
        if (style[:2] == (author, 'pen') and points
                and abs(points[0][0]-left) <= 3
                and all(left-3 <= x <= right+3 and abs(py-y) <= 3 for x, py in points)):
            candidates.append(key)
    if len(candidates) > 1:
        return False, False
    edit = edit_match(before, {k: v for k, v in actual.items() if k not in candidates})
    if not candidates:
        return edit, False
    key = candidates[0]
    _, pts = actual[key]
    length = sum(hypot(b[0]-a[0], b[1]-a[1]) for a, b in zip(pts, pts[1:]))
    draw = (key in finished and len(pts) >= 2 and abs(pts[-1][0]-right) <= 3
            and length >= min_length)
    return edit, draw


class WirePhases:
    """Playwright callback observations; no payloads or IDs in exported data.

    ACK is correlated by request ID and echo by its receipt watermark. The
    observer measures receipt of a wire page, not store application or IDB.
    """
    LIMIT = 4096
    KINDS = ('begin', 'append', 'finish', 'translate', 'cut_sweep')

    def __init__(self):
        self.requests = {}
        self.pages = []
        self.overflow = False
        self.control = dict(mixed_requests=0, mixed_ready=0, mixed_unavailable=0,
                            rejected=0, ready=0, caught_up=0, snapshots=0)

    @staticmethod
    def frame(payload):
        try:
            frame = json.loads(payload)
            return frame if isinstance(frame, dict) else {}
        except (ValueError, TypeError, UnicodeError):
            return {}

    def sent(self, payload, at):
        frame = self.frame(payload)
        if frame.get('type') == 'mixed_order':
            self.control['mixed_requests'] += 1
        key = frame.get('request_id')
        if frame.get('type') != 'submit' or not isinstance(key, str):
            return
        ops = frame.get('operations')
        if not isinstance(ops, list):
            return
        counts = {kind: sum(isinstance(op, dict) and op.get('type') == kind for op in ops)
                  for kind in self.KINDS}
        if not any(counts.values()):
            return
        if key in self.requests:
            self.requests[key]['sends'] += 1
            return
        if len(self.requests) >= self.LIMIT:
            self.overflow = True
            return
        self.requests[key] = {'sent': at, 'sends': 1, 'counts': counts, 'ack': None, 'seq': None}

    def received(self, payload, at):
        frame = self.frame(payload)
        kind = frame.get('type')
        if kind == 'mixed_order' and frame.get('status') in ('ready','unavailable'):
            self.control['mixed_'+frame['status']] += 1
        elif kind in ('rejected','ready','caught_up'):
            self.control[kind] += 1
        elif kind == 'snapshot_begin':
            self.control['snapshots'] += 1
        if kind == 'operations' and type(frame.get('through')) is int:
            if len(self.pages) >= self.LIMIT:
                self.overflow = True
            else:
                self.pages.append((frame['through'], at))
        if frame.get('type') != 'ack' or not isinstance(frame.get('request_id'), str):
            return
        row = self.requests.get(frame['request_id'])
        receipts = frame.get('receipts')
        if row is None or row['ack'] is not None or not isinstance(receipts, list) or not receipts:
            return
        if not all(isinstance(r, dict) and type(r.get('sequence')) is int and r['sequence'] > 0
                   for r in receipts):
            return
        row['ack'] = at
        row['seq'] = max(r['sequence'] for r in receipts)

    def summary(self, release, peer=None):
        assert not self.overflow and (peer is None or not peer.overflow), 'mixed wire phase observation overflow'
        def delta(at):
            return round((at-release)*1000, 2) if at is not None else None
        result = {}
        for kind in self.KINDS:
            rows = [r for r in self.requests.values() if r['counts'][kind]]
            if not rows:
                continue
            acked = [r for r in rows if r['ack'] is not None]
            echoes = [next((at for seq, at in self.pages if seq >= r['seq']), None)
                      for r in acked]
            observed = [at for at in echoes if at is not None]
            result[kind] = {'batches': len(rows), 'ops': sum(r['counts'][kind] for r in rows),
                            'retries': sum(r['sends']-1 for r in rows),
                            'pending_at_release': sum(r['sent'] <= release and
                                (r['ack'] is None or r['ack'] > release) for r in rows),
                            'unacked_at_sample': len(rows)-len(acked),
                            'echo_unobserved_at_sample': len(rows)-len(observed),
                            'first_submit_ms': delta(min(r['sent'] for r in rows)),
                            'first_ack_ms': delta(min((r['ack'] for r in acked), default=None)),
                            'last_submit_ms': delta(max(r['sent'] for r in rows)),
                            'last_ack_ms': delta(max((r['ack'] for r in acked), default=None)),
                            'last_echo_ms': delta(max(observed, default=None))}
            if peer is not None:
                peer_echoes = [next((at for seq, at in peer.pages if seq >= r['seq']), None)
                               for r in acked]
                observed_peer = [at for at in peer_echoes if at is not None]
                result[kind].update({
                    'peer_echo_unobserved_at_sample': len(rows)-len(observed_peer),
                    'first_peer_echo_ms': delta(min(observed_peer, default=None)),
                    'last_peer_echo_ms': delta(max(observed_peer, default=None)),
                })
        return result
