from pathlib import Path
import sys

import pytest
from ink_browser_ci import SHARDS, HELPERS, execute, validate_collection, verify_report


def nodes():
    return [node for entries in SHARDS.values() for node, _ in entries] + [path + '::test_helper' for path in HELPERS]


def test_exact_partition():
    actual = nodes()
    assert len(actual) == 19
    comparison = 'server/test_ink_browser_e2e.py::test_full_boardapp_paired_draw_comparison'
    assert [shard for shard, entries in SHARDS.items() if any(node == comparison for node, _ in entries)] == ['capacity']
    mixed = 'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[mixed-1k-two]'
    assert [shard for shard, entries in SHARDS.items() if any(node == mixed for node, _ in entries)] == ['capacity']
    assert len(validate_collection(actual)) == 2
    classroom = 'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[loaded-2700-thirty-1min]'
    assert [shard for shard, entries in SHARDS.items() if any(node == classroom for node, _ in entries)] == ['sustained']
    guarded = 'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[guarded-2700-thirty-1min]'
    assert [shard for shard, entries in SHARDS.items() if any(node == guarded for node, _ in entries)] == ['sustained']
    erase = 'server/test_ink_browser_e2e.py::test_two_real_ink_browser_sessions[loaded-2700-erase-five-5min]'
    assert [shard for shard, entries in SHARDS.items() if any(node == erase for node, _ in entries)] == ['erase']
    for target in ('gateway', 'browser'):
        restart = f'server/test_ink_browser_e2e.py::test_real_browser_recovers_after_gateway_process_death[{target}]'
        assert [shard for shard, entries in SHARDS.items() if any(node == restart for node, _ in entries)] == ['erase']


@pytest.mark.parametrize('change', [lambda n: n[1:], lambda n: n + [n[0]],
                                     lambda n: n + ['server/test_ws_e2e.py::test_new'], lambda n: n[:-1]])
def test_collection_drift_is_fatal(change):
    with pytest.raises(RuntimeError):
        validate_collection(change(nodes()))


@pytest.mark.parametrize('body', ['<testcase><skipped/></testcase>', '<testcase><error/></testcase>',
                                  '<testcase><failure/></testcase>', '', '<testcase/><testcase/>'])
def test_report_refuses_missing_or_nonpassing(tmp_path, body):
    path = tmp_path / 'result.xml'
    path.write_text(f'<testsuites><testsuite>{body}</testsuite></testsuites>')
    with pytest.raises(RuntimeError):
        verify_report(path, 1)


def test_actual_pytest_invocation(tmp_path):
    case = tmp_path / 'test_example.py'
    case.write_text('def test_ok():\n    assert 2 + 2 == 4\n')
    execute([str(case) + '::test_ok'], '20s', tmp_path / 'result.xml')


def test_paired_timing_summary():
    from ink_compare_browser import timing_summary
    assert timing_summary([]) is None
    assert timing_summary([4,1,3,2])=={"count":4,"median":2.5,"p95_nearest_rank":4,"max":4}
    assert timing_summary(list(range(1,101)))["p95_nearest_rank"]==95
