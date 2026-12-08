"""Unprivileged tests of the privileged network fixture's guards and accounting."""
import socket
from unittest.mock import Mock

import pytest

import ink_test_netem as netem


SAMPLE = ("ESTAB 0 0 127.0.0.1:32100 127.0.0.1:40000 rtt:82.3/1.2 retrans:0/3\n"
          "ESTAB 0 0 127.0.0.1:40000 127.0.0.1:32100\n\t cubic rtt:79.5/2.1\n")
NOQUEUE = '[{"kind":"noqueue","root":true}]'


def test_tcp_stats_inline_multiline_and_missing_rtt():
    assert list(netem._tcp_stats(SAMPLE).values()) == [(82.3, 3), (79.5, 0)]
    assert list(netem._tcp_stats("ESTAB 0 0 127.0.0.1:1 127.0.0.1:2 rto:0.2\n").values()) == [(None, 0)]


def test_real_socket_selection_excludes_unrelated_connections():
    with socket.socket() as listener, socket.socket() as other:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        other.bind(("127.0.0.1", 0))
        other.listen()
        port = listener.getsockname()[1]
        with socket.create_connection(("127.0.0.1", port)) as client, socket.create_connection(other.getsockname()) as unrelated:
            accepted, _ = listener.accept()
            other_accepted, _ = other.accept()
            with accepted, other_accepted:
                client.sendall(b"hello")
                assert accepted.recv(5) == b"hello"
                flows = netem._tcp_stats(netem._command("ss", "-Htin", f"( sport = :{port} or dport = :{port} )"))
                assert len(flows) == 2
                assert all(any(endpoint.endswith(f":{port}") for endpoint in key) for key in flows)


def test_counter_delta(monkeypatch):
    monkeypatch.setattr(netem, "_tc", Mock(return_value='[{"kind":"netem","handle":"30:","packets":10,"drops":2}]'))
    monkeypatch.setattr(netem, "_command", Mock(side_effect=[SAMPLE, SAMPLE.replace("0/3", "0/5"), SAMPLE]))
    state = netem.KernelNetem(32100)
    first = state.snapshot()
    assert first["tcp_retrans_since_previous"] == 3 and first["qdisc_drops"] == 2
    assert first["tcp_rtt_ms"] == [79.5, 82.3]
    assert state.snapshot()["tcp_retrans_since_previous"] == 2
    assert state.snapshot()["tcp_retrans_since_previous"] == 0


def test_refuses_unapproved_or_custom_qdisc(monkeypatch):
    tc = Mock(return_value='[{"kind":"fq_codel","root":true}]')
    monkeypatch.setattr(netem, "_tc", tc)
    monkeypatch.delenv("LEKTRUS_ALLOW_TEST_NETEM", raising=False)
    with pytest.raises(RuntimeError, match="opt-in"):
        with netem.kernel_netem(32100, 80, 1):
            pytest.fail("must refuse")
    tc.assert_not_called()
    monkeypatch.setenv("LEKTRUS_ALLOW_TEST_NETEM", "1")
    with pytest.raises(RuntimeError, match="existing loopback"):
        with netem.kernel_netem(32100, 80, 1):
            pytest.fail("must refuse")
    assert tc.call_count == 1


def test_filters_both_directions_and_cleanup(monkeypatch):
    tc = Mock(side_effect=[NOQUEUE, "", "", "", "", ""])
    monkeypatch.setenv("LEKTRUS_ALLOW_TEST_NETEM", "1")
    monkeypatch.setattr(netem, "_tc", tc)
    with netem.kernel_netem(32100, 80, 1) as network:
        assert network.port == 32100
    commands = [call.args for call in tc.call_args_list]
    assert commands[1][-16:] == ("0",) * 16
    assert commands[2][-4:] == ("40ms", "loss", "random", "1%")
    assert commands[3][-5:] == ("dport", "32100", "0xffff", "flowid", "1:3")
    assert commands[4][-5:] == ("sport", "32100", "0xffff", "flowid", "1:3")
    assert commands[5] == ("qdisc", "del", "dev", "lo", "root", "handle", "1:")


@pytest.mark.parametrize("setup_fails", [True, False])
def test_cleanup_on_setup_or_body_failure(monkeypatch, setup_fails):
    tc = Mock(side_effect=[NOQUEUE, "", RuntimeError("setup"), ""] if setup_fails else [NOQUEUE, "", "", "", "", ""])
    monkeypatch.setenv("LEKTRUS_ALLOW_TEST_NETEM", "1")
    monkeypatch.setattr(netem, "_tc", tc)
    with pytest.raises(RuntimeError, match="setup" if setup_fails else "body"):
        with netem.kernel_netem(32100, 80, 1):
            raise RuntimeError("body")
    assert tc.call_args.args == ("qdisc", "del", "dev", "lo", "root", "handle", "1:")
