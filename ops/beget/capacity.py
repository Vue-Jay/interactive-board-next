"""Five simultaneous lessons against a disposable, loopback-only Compose project."""
import argparse
import asyncio
from dataclasses import dataclass
import json
import math
import os
from pathlib import Path
import secrets
import shutil
import statistics
import subprocess
import tempfile
from time import perf_counter
from urllib.request import Request, urlopen
from uuid import UUID, uuid4

import websockets

from manage import HERE, require

ORIGIN = "https://capacity.invalid"
ROOMS = 5
MEMORY = 768  # MiB per service, 512 MiB left for the host on a 2 GiB VPS.


@dataclass(frozen=True)
class Lesson:
    name: str
    members: int
    rounds: int
    interval: float
    chunks: int = 1

    def points(self, room, side, step):
        return [[step * 100 + i, room * 100 + side] for i in range(10 * self.chunks)]


CASES = (
    Lesson("pairs", 2, 30, .350),
    Lesson("groups", 4, 30, .350),
    Lesson("continuous", 2, 12, .900, 8),
    Lesson("burst", 2, 60, .120),
)


def command(*args, **kwargs):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, text=True, **kwargs).stdout.strip()


class Trial:
    def __init__(self, path, image, cores):
        self.path = path
        self.cores = cores
        self.image = image
        self.project = "lesson-" + secrets.token_hex(8)
        self.port = 18474
        self.base = f"127.0.0.1:{self.port}"
        self.env = {**os.environ, "LEKTRUS_IMAGE": image, "LEKTRUS_PORT": str(self.port),
                    "LEKTRUS_ORIGIN": ORIGIN, "DB_ADMIN_PASSWORD": secrets.token_hex(32),
                    "DB_APP_PASSWORD": secrets.token_hex(32), "LEKTRUS_JWT_SECRET": secrets.token_hex(32)}
        self.cli = ["docker", "compose", "-p", self.project, "--env-file", "/dev/null",
                    "-f", str(HERE / "compose.yaml")]
        if cores:
            available = sorted(os.sched_getaffinity(0))
            require(len(available) >= cores, "Insufficient CPUs")
            self.cpu_list = ",".join(map(str, available[:cores]))
            limits = {"cpuset": self.cpu_list, "mem_limit": f"{MEMORY}m", "memswap_limit": f"{MEMORY}m"}
            override = path / "limits.json"
            override.write_text(json.dumps({"services": {"app": limits, "db": limits}}))
            self.cli.extend(["-f", str(override)])

    def dc(self, *args, **kwargs):
        return command(*self.cli, *args, cwd=self.path, env=self.env, **kwargs)

    def sql(self, query):
        return self.dc("exec", "-T", "db", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                       "-U", "lektrus", "-d", "lektrus", input=query)

    def sample(self):
        if not self.cores:
            return {}
        samples = {}
        for service in ("app", "db"):
            raw = self.dc("exec", "-T", service, "sh", "-ec", """
                cd /sys/fs/cgroup
                cat cpuset.cpus.effective memory.max memory.peak
                awk '$1=="usage_usec" {print $2}' cpu.stat
                awk '$1=="oom_kill" {print $2}' memory.events
            """)
            cpus, maximum, peak, cpu, oom = raw.splitlines()
            assigned = set()
            for item in cpus.split(","):
                ends = list(map(int, item.split("-")))
                assigned.update(range(ends[0], ends[-1] + 1))
            require(assigned == set(map(int, self.cpu_list.split(","))), "CPU affinity not enforced")
            require(maximum == str(MEMORY * 1024**2) and oom == "0", "RAM limit missing or OOM kill")
            samples[service] = (perf_counter(), int(cpu), int(peak))
        return samples

    def post(self, endpoint, payload, token=None):
        headers = {"Content-Type": "application/json", "Origin": ORIGIN}
        if token:
            headers["Authorization"] = "Bearer " + token
        request = Request(f"http://{self.base}/api/v1/{endpoint}", json.dumps(payload).encode(), headers)
        with urlopen(request, timeout=10) as response:
            return json.load(response)

    def rooms(self, lesson):
        # Only the disposable project created by this process has these credentials.
        password = secrets.token_hex(12)
        hashed = self.dc("exec", "-T", "app", "python", "-c",
                         "import bcrypt,sys; print(bcrypt.hashpw(sys.stdin.buffer.read(),bcrypt.gensalt(4)).decode())",
                         input=password)
        users = [[uuid4() for _ in range(lesson.members)] for _ in range(ROOMS)]
        self.sql("".join(f"""INSERT INTO account_users
            (id,email,password_hash,account_role,teacher_status,email_confirmed_at)
            VALUES ('{uid}','{uid}@example.test','{hashed}','{'student' if i else 'teacher'}',
            '{'none' if i else 'approved'}',now());""" for room in users for i, uid in enumerate(room)))
        self.actors = [list(map(str, room)) for room in users]
        boards = []
        grants = []
        for room in users:
            tokens = [self.post("auth/login", {"email": f"{uid}@example.test", "password": password})
                      ["access_token"] for uid in room]
            board = UUID(self.post("boards", {"title": lesson.name}, tokens[0])["id"])
            boards.append((board, tokens))
            for student in room[1:]:
                grants.append(f"""INSERT INTO board_members(board_id,user_id,role,participant_role)
                              VALUES ('{board}','{student}','editor','student');""")
        self.sql("".join(grants))
        return boards

    def check_database(self, expected):
        # Read all rooms after the last socket closes. Reject extra or incomplete rows too.
        rows = self.sql("""SELECT json_build_array(board_id,stroke_id,finished,point_count,
            start_offset,points) FROM ink_vnext_strokes LEFT JOIN ink_vnext_chunks USING(board_id,stroke_id)
            ORDER BY board_id,stroke_id,start_offset;""")
        actual = {}
        for line in rows.splitlines():
            board, key, finished, count, offset, points = json.loads(line)
            identity = (board, key)
            saved = actual.setdefault(identity, [])
            require(finished and identity in expected and count == len(expected[identity])
                    and offset == len(saved), "Incomplete or unexpected saved stroke")
            saved.extend(points)
        require(actual == expected, "Stored coordinates differ from the input")


def percentile(samples):
    ordered = sorted(samples)
    return dict(n=len(samples), median=round(statistics.median(ordered), 2),
                p95=round(ordered[math.ceil(.95 * len(ordered)) - 1], 2), max=round(ordered[-1], 2))


async def hybrid(trial, expected):
    # Reuse the production TS transport with local ICE, the real /pair endpoint
    # and the very same accounts that hold the durable sockets open.
    from playwright.async_api import async_playwright

    source = command("node", "--input-type=module", "-e",
        "import {stripTypeScriptTypes} from 'node:module';"
        "import {readFileSync} from 'node:fs';"
        "console.log(stripTypeScriptTypes(readFileSync(process.argv[1], 'utf8')))",
        HERE.parents[1] / "src/boardPair.ts")
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            executable_path=shutil.which("google-chrome") or shutil.which("chromium"),
            args=["--no-proxy-server"])
        try:
            page = await browser.new_page()
            await page.goto(f"http://{trial.base}/api/v1/health")
            await page.add_script_tag(type="module", content=source + "\nwindow.startBoardPair=startBoardPair;")
            await page.wait_for_function("typeof window.startBoardPair === 'function'")
            await exercise(trial, Lesson("hybrid", 2, 12, .900, 8), expected, page)
        finally:
            await browser.close()


async def exercise(trial, lesson, expected, preview=None):
    boards = trial.rooms(lesson)
    started, peer, ack = {}, [], []
    ready = asyncio.Barrier(ROOMS * lesson.members)
    t0 = None

    async def client(n, side):
        nonlocal t0
        board, tokens = boards[n]
        url = f"ws://{trial.base}/api/v1/boards/{board}/ink-vnext/events"
        async with websockets.connect(url, origin=ORIGIN) as ws:
            async def recv():
                return json.loads(await asyncio.wait_for(ws.recv(), 15))

            await ws.send(json.dumps(dict(type="hello", protocol="lektrus-ink-v1", token=tokens[side],
                                          after=None, board_id=str(board), pilot_epoch=1, object_motion=True)))
            require((await recv())["type"] == "ready", "Socket admission failed")
            while (await recv())["type"] != "caught_up":
                pass
            await ready.wait()
            if preview:
                if n == side == 0:
                    await preview.evaluate((HERE / "preview.js").read_text(), [
                        dict(board=str(b), actors=actors, tokens=tokens)
                        for (b, tokens), actors in zip(boards, trial.actors, strict=True)])
                await ready.wait()
            if t0 is None:
                t0 = perf_counter()
            # Two active pens in every room, including groups of four.
            remaining = {f"r{n}-{s}-{step}-{chunk}" for s in (0, 1)
                         for step in range(lesson.rounds) for chunk in range(lesson.chunks)}
            pending = {key for key in remaining if key.startswith(f"r{n}-{side}-")}

            async def send():
                if side >= 2:
                    return
                for step in range(lesson.rounds):
                    stroke = f"r{n}-{side}-{step}"
                    points = lesson.points(n, side, step)
                    expected[str(board), stroke] = points
                    for chunk in range(lesson.chunks):
                        key = f"{stroke}-{chunk}"
                        op = dict(stroke_id=stroke, generation=1, op_id=key+"a",
                                  points=points[chunk*10:chunk*10+10])
                        if chunk:
                            op.update(type="append", offset=chunk*10)
                        else:
                            op.update(type="begin", kind="pen", color="#123456", weight=3)
                        ops = [op]
                        if chunk == lesson.chunks - 1:
                            ops.append(dict(type="finish", op_id=key+"b", stroke_id=stroke,
                                            generation=1, offset=len(points)))
                        deadline = t0 + (step + (2*n+side)/10) * lesson.interval + chunk * .064
                        await asyncio.sleep(max(0, deadline - perf_counter()))
                        started[key] = perf_counter()
                        await ws.send(json.dumps(dict(type="submit", request_id=key, operations=ops)))

            async def read():
                while remaining or pending:
                    data = await recv()
                    now = perf_counter()
                    if data["type"] == "ack":
                        key = data["request_id"]
                        pending.remove(key)
                        ids = [key+"a"]
                        if key.endswith(f"-{lesson.chunks-1}"):
                            ids.append(key+"b")
                        require([r["op_id"] for r in data["receipts"]] == ids, "Invalid receipt")
                        ack.append((now-started[key])*1000)
                    elif data["type"] == "operations":
                        for batch in data["batches"]:
                            first = batch[0]["effect"]
                            stroke = first["stroke_id"]
                            offset = first.get("offset", 0)
                            key = f"{stroke}-{offset//10}"
                            remaining.remove(key)
                            points = expected[str(board), stroke]
                            require(first["points"] == points[offset:offset+10], "Peer geometry mismatch")
                            final = offset + 10 == len(points)
                            require(len(batch) == 1 + final and (not final or
                                    (batch[-1]["effect"]["type"] == "finish" and
                                     batch[-1]["effect"]["stroke_id"] == stroke)), "Unexpected batch")
                            if not key.startswith(f"r{n}-{side}-"):
                                require("own_op_id" not in first, "Foreign operation ID")
                                peer.append((now-started[key])*1000)
                    else:
                        require(data["type"] == "caught_up", "Unexpected server frame " + data["type"])

            async with asyncio.TaskGroup() as tasks:
                tasks.create_task(send())
                tasks.create_task(read())
            await ready.wait()

            if preview:
                if n == side == 0:
                    report = await preview.evaluate("window.finishPreview()")
                    print("WEBRTC", json.dumps(dict(cores=trial.cores, stats=report["stats"], frames=report["frames"],
                          received=report["received"], latest_ms=percentile(report["times"]))), flush=True)
                await ready.wait()

    before = trial.sample()
    async with asyncio.timeout(45 + lesson.interval * lesson.rounds):
        async with asyncio.TaskGroup() as tasks:
            for n in range(ROOMS):
                for side in range(lesson.members):
                    tasks.create_task(client(n, side))
    after = trial.sample()
    packets = ROOMS * 2 * lesson.rounds * lesson.chunks
    require(len(ack) == packets and len(peer) == packets * (lesson.members-1), "Delivery count mismatch")
    trial.check_database(expected)
    resources = {}
    for service, (t, cpu, peak) in after.items():
        start, usage, _ = before[service]
        resources[service] = dict(mean_cores=round((cpu-usage)/1e6/(t-start), 3),
                                  peak_mib=round(peak/1024**2, 1))
    delivery = percentile(peer)
    print("LESSONS", json.dumps(dict(image=trial.image, case=lesson.name, cores=trial.cores or "unlimited",
          clients=ROOMS*lesson.members, peer_ms=delivery, ack_ms=percentile(ack),
          services=resources)), flush=True)
    if resources and os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
            if lesson == CASES[0]:
                print(f"\n### {trial.image} · {trial.cores} CPU shared by PostgreSQL and Lektrus\n", file=summary)
                print("| Scenario | Peer deliveries | Median ms | P95 ms | Max ms | Mean cores | App peak MiB | DB peak MiB |",
                      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |", sep="\n", file=summary)
            total = sum(v["mean_cores"] for v in resources.values())
            print(f"| {lesson.name} | {len(peer)} | {delivery['median']} | {delivery['p95']} | "
                  f"{delivery['max']} | {total:.3f} | {resources['app']['peak_mib']} | "
                  f"{resources['db']['peak_mib']} |", file=summary)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("image")
    parser.add_argument("--cores", type=int, choices=[1, 2])
    parser.add_argument("--hybrid", action="store_true", help="Also test direct motion during drawing")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        trial = Trial(Path(tmp), args.image, args.cores)
        try:
            trial.dc("up", "-d", "--wait", "--wait-timeout", "130", "app")
            trial.sample()
            expected = {}
            for lesson in CASES:
                asyncio.run(exercise(trial, lesson, expected))
            if args.hybrid:
                asyncio.run(hybrid(trial, expected))
            print(f"Verified {len(expected)} persisted strokes in {ROOMS*(len(CASES)+args.hybrid)} rooms")
        finally:
            trial.dc("--profile", "*", "down", "-v")


if __name__ == "__main__":
    main()
