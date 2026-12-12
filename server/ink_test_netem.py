"""Test-only Linux packet impairment for a disposable runner's loopback port."""
import json
import os
import re
import subprocess
from contextlib import contextmanager


def _command(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=10).stdout


def _tc(*args):
    return _command("sudo", "-n", "tc", *args)


def _tcp_stats(output):
    flows = {}
    current = None
    for line in output.splitlines():
        if line.startswith("ESTAB "):
            fields = line.split()
            current = (fields[3], fields[4])
            flows[current] = (None, 0)
        elif line and not line[0].isspace():
            current = None
        if current is not None:
            rtt = re.search(r"\brtt:([\d.]+)/", line)
            retrans = re.search(r"\bretrans:\d+/(\d+)", line)
            old_rtt, old_count = flows[current]
            flows[current] = (float(rtt[1]) if rtt else old_rtt,
                              int(retrans[1]) if retrans else old_count)
    return flows


class KernelNetem:
    def __init__(self, port):
        self.port = port
        self.previous = {}

    def snapshot(self):
        qdiscs = json.loads(_tc("-s", "-j", "qdisc", "show", "dev", "lo"))
        q = next(q for q in qdiscs if q["kind"] == "netem" and q["handle"] == "30:")
        flows = _tcp_stats(_command("ss", "-Htin", f"( sport = :{self.port} or dport = :{self.port} )"))
        increase = sum(max(0, count - self.previous.get(key, 0))
                       for key, (_, count) in flows.items())
        self.previous = {key: count for key, (_, count) in flows.items()}
        return {"qdisc_packets": q["packets"], "qdisc_drops": q["drops"],
                "tcp_endpoints": len(flows), "tcp_retrans_since_previous": increase,
                "tcp_rtt_ms": sorted(rtt for rtt, _ in flows.values() if rtt is not None)}


@contextmanager
def kernel_netem(port, rtt_ms, loss_percent):
    # Never touch an existing custom qdisc, a physical interface, or an
    # unapproved machine. All unmatched loopback packets use normal band 1.
    if os.environ.get("LEKTRUS_ALLOW_TEST_NETEM") != "1":
        raise RuntimeError("kernel netem requires explicit disposable-runner opt-in")
    if not 1024 <= port <= 65535 or not 0 < rtt_ms <= 500 or not 0 < loss_percent <= 5:
        raise ValueError("invalid test network profile")
    existing = json.loads(_tc("-j", "qdisc", "show", "dev", "lo"))
    if len(existing) != 1 or existing[0]["kind"] != "noqueue" or not existing[0].get("root"):
        raise RuntimeError("refusing to replace existing loopback qdisc")
    _tc("qdisc", "add", "dev", "lo", "root", "handle", "1:", "prio", "bands", "3",
        "priomap", *(["0"] * 16))
    try:
        _tc("qdisc", "add", "dev", "lo", "parent", "1:3", "handle", "30:", "netem",
            "limit", "10000", "delay", f"{rtt_ms / 2:g}ms", "loss", "random", f"{loss_percent:g}%")
        for priority, direction in ((1, "dport"), (2, "sport")):
            _tc("filter", "add", "dev", "lo", "protocol", "ip", "parent", "1:",
                "prio", str(priority), "u32", "match", "ip", "protocol", "6", "0xff",
                "match", "ip", direction, str(port), "0xffff", "flowid", "1:3")
        yield KernelNetem(port)
    finally:
        _tc("qdisc", "del", "dev", "lo", "root", "handle", "1:")
