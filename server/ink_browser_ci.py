"""Fail-closed sharding of the existing disposable browser acceptance suite."""
import collections
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET

LEGACY = 'server/test_ws_e2e.py'
INK = 'server/test_ink_browser_e2e.py'
HELPERS = ('server/test_ink_test_netem.py', 'server/test_ink_test_phase_trace.py', 'server/test_ink_compare_geometry.py', 'server/test_ink_compare_brush.py', 'server/test_ink_compare_sustain.py', 'server/test_ink_compare_phases.py')
PREFIX = INK + '::test_two_real_ink_browser_sessions'
COMPARISON = INK + '::test_full_boardapp_paired_draw_comparison'


def ink(case):
    return f'{PREFIX}[{case}]'


# Every browser case is assigned exactly once. Each worker has its own DB.
SHARDS = {
    'legacy': [(LEGACY + '::test_two_live_sockets_receive_revision_then_revoke[undo]', '18m')],
    'legacy-eraser': [(LEGACY + '::test_two_live_sockets_receive_revision_then_revoke[eraser]', '18m')],
    'legacy-guest': [(LEGACY + '::test_two_live_sockets_receive_revision_then_revoke[guest-subject]', '18m')],
    'classroom': [(LEGACY + '::test_thirty_socket_sustained_classroom_load', '8m')],
    'capacity': [(INK+'::test_native_fresh_board_normal_editor_lesson','5m')] + [(ink(case), '10m') for case in ('empty-two', 'mixed-1k-two', 'loaded-2700-two-1min')],
    'large': [(ink(case), '10m') for case in ('loaded-1k-five-1min',
                                              'loaded-5k-five-1min', 'loaded-10k-total-five-1min')],
    'compare': [(f'{COMPARISON}[{case}]', '8m') for case in ('legacy-first-local', 'vnext-first-local')],
    'sustained': [(ink('loaded-five-5min'), '15m')],
    'group': [(ink('loaded-2700-thirty-1min'), '15m'),
                  (ink('guarded-2700-thirty-1min'), '10m')],
    'jitter': [(f'{COMPARISON}[vnext-sustained-rtt150-jitter15]', '12m')],
    'erase': [(ink('loaded-2700-erase-five-5min'), '15m')],
    'recovery': [(INK + '::test_real_browser_recovers_after_gateway_process_death[gateway]', '5m'),
              (INK + '::test_real_browser_recovers_after_gateway_process_death[browser]', '5m')],
    'network': [(ink(case), '10m') for case in ('loaded-2700-rtt80', 'loaded-2700-two-rtt80-1min', 'loaded-2700-rtt150-jitter15',
                                                'loaded-2700-kernel-rtt80-loss1')],
    'compare-network': [(f'{COMPARISON}[{case}]', '8m') for case in ('legacy-first-rtt150-jitter15', 'vnext-first-rtt150-jitter15')],
}


def validate_collection(nodes):
    assigned = [node for entries in SHARDS.values() for node, _ in entries]
    actual = [node for node in nodes if node.split('::', 1)[0] in (LEGACY, INK)]
    if collections.Counter(assigned) != collections.Counter(actual) or len(set(assigned)) != len(assigned):
        raise RuntimeError(f'Browser shard coverage mismatch: missing={set(actual)-set(assigned)}, extra={set(assigned)-set(actual)}')
    helpers = [node for node in nodes if node.split('::', 1)[0] in HELPERS]
    if any(not any(node.startswith(path + '::') for node in helpers) for path in HELPERS):
        raise RuntimeError('Missing browser helper collection')
    return helpers


def verify_report(path, expected):
    cases = ET.parse(path).findall('.//testcase')
    if len(cases) != expected or any(case.find(tag) is not None for case in cases for tag in ('failure', 'error', 'skipped')):
        raise RuntimeError(f'Incomplete or non-passing test report: {path}')


def execute(nodes, deadline, report):
    print(f'BEGIN {nodes} (deadline {deadline})', flush=True)
    subprocess.run(['timeout', '--signal=INT', '--kill-after=30s', deadline,
                    sys.executable, '-m', 'pytest', '-vv', '-s', '--durations=0',
                    f'--junitxml={report}', *nodes], check=True)
    verify_report(report, len(nodes))
    print(f'PASS {nodes}', flush=True)


def main(shard):
    if shard not in SHARDS:
        raise ValueError(f'Unknown browser shard: {shard}')
    collected = subprocess.run([sys.executable, '-m', 'pytest', '--collect-only', '-q',
                                LEGACY, INK, *HELPERS], check=True, text=True, capture_output=True)
    nodes = [line.strip() for line in collected.stdout.splitlines()
             if line.startswith('server/test_') and '::' in line]
    helpers = validate_collection(nodes)
    print(f'Shard {shard}: coverage verified for {len(nodes)} collected tests', flush=True)
    directory = Path('artifacts/realtime-browser') / shard
    directory.mkdir(parents=True, exist_ok=True)
    if shard == 'capacity':
        execute(helpers, '3m', directory / 'helpers.xml')
    for index, (node, deadline) in enumerate(SHARDS[shard]):
        execute([node], deadline, directory / f'case-{index}.xml')


if __name__ == '__main__':
    main(sys.argv[1])
