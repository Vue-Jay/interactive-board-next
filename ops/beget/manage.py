"""One private state directory per rehearsal. No remote writes or DNS operations."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
from urllib.request import urlopen

from files import copy_tree, digest, inventory, regular, verify_refs

HERE = Path(__file__).resolve().parent
STATE = Path.cwd()
ENV = STATE / ".env"
READY = STATE / "import-ok"
IMAGE = "LEKTRUS_IMAGE"
COUNTS = """SELECT (SELECT count(*) FROM account_users), (SELECT count(*) FROM boards),
        (SELECT count(*) FROM board_documents), (SELECT count(*) FROM lektrus_schema_versions),
        (SELECT count(*) FROM board_members), (SELECT count(*) FROM board_assets),
        (SELECT count(*) FROM board_templates), (SELECT count(*) FROM learning_materials)"""
REFS = """
SELECT json_build_array(path, bytes, sha) FROM (
 SELECT board_id::text || '/' || replace(storage_name::text,'-','') AS path,
        size_bytes AS bytes, trim(sha256) AS sha FROM board_assets
 UNION ALL
 SELECT 'materials/' || replace(storage_name::text,'-',''), size_bytes, null
 FROM learning_materials
 UNION ALL
 SELECT 'templates/' || id::text || '/' || replace((a->>'storage')::uuid::text,'-',''),
        (a->>'size')::bigint, coalesce(a->>'sha','')
 FROM board_templates CROSS JOIN LATERAL jsonb_array_elements(assets) a
) items ORDER BY path
"""


def require(ok, reason):
    if not ok:
        raise SystemExit(reason)


def run(args, **kw):
    return subprocess.run(args, check=True, **kw)


def config():
    return dict(line.split("=", 1) for line in ENV.read_text().splitlines())


def compose(*args, **kw):
    settings = config()
    return run(["docker", "compose", "--env-file", str(ENV), "-f", str(HERE / "compose.yaml"),
                "-p", settings["COMPOSE_PROJECT_NAME"], *args],
               env={**os.environ, **settings}, **kw)


def sql(query):
    return compose("exec", "-T", "db", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                   "-U", "lektrus", "-d", "lektrus", "-c", query,
                   stdout=subprocess.PIPE).stdout.decode().strip()


def refs():
    return [json.loads(line) for line in sql(REFS).splitlines()]


def files(action, directory=None, rows=None):
    mount = ["-v", f"{directory}:/bundle" + (":ro" if action == "import" else "")] if directory else []
    compose("run", "--rm", "-T", "--no-deps", *mount, "files", action,
            input=json.dumps(rows).encode())


def init(image, port, origin):
    require(1024 <= port <= 65535, "Invalid local port")
    require(re.fullmatch(r"https://[A-Za-z0-9.-]+", origin), "Use a single HTTPS origin")
    require(re.fullmatch(r"[a-zA-Z0-9.:_/@-]+", image), "Invalid image")
    with ENV.open("x") as stream:
        for key, value in {
            "COMPOSE_PROJECT_NAME": "lektrus-" + secrets.token_hex(8),
            IMAGE: image, "LEKTRUS_PORT": port, "LEKTRUS_ORIGIN": origin,
            **{name: secrets.token_hex(32) for name in
               ("DB_ADMIN_PASSWORD", "DB_APP_PASSWORD", "LEKTRUS_JWT_SECRET")},
        }.items():
            print(f"{key}={value}", file=stream)
    compose("config", "-q")


def manifest(directory):
    dump = directory / "db.dump"
    regular(dump)
    with dump.open("rb") as stream:
        require(stream.read(5) == b"PGDMP", "Use pg_dump --format=custom")
    result = {"format": 1, "dump": digest(dump), "assets": inventory(directory / "assets")}
    counts = directory / "source.counts"
    if counts.exists():
        regular(counts)
        result["counts"] = counts.read_text()
    return result


def source_sql(query, env):
    return run(["psql", "-XAtqw", "-v", "ON_ERROR_STOP=1", "-c", query],
               stdout=subprocess.PIPE, env=env).stdout.decode().strip()


def source_env():
    require(os.environ.get("PGSERVICE"), "Use a dedicated read-only PGSERVICE")
    return {**os.environ, "PGOPTIONS": "-c default_transaction_read_only=on"}


def preflight(assets):
    """Output aggregates only. The optional assets directory must be a private copy."""
    env = source_env()
    meta = source_sql("""SELECT current_setting('transaction_read_only'),
        current_setting('server_version_num'), pg_database_size(current_database())""", env)
    readonly, version, database_bytes = meta.split("|")
    require(readonly == "on", "Source connection is not read-only")
    result = {"postgres_version_num": int(version), "database_bytes": int(database_bytes),
              "newer_than_target": int(version) >= 180000}
    if assets is not None:
        rows = [json.loads(row) for row in source_sql(REFS, env).splitlines()]
        result.update(verify_refs(assets, rows))
    print(json.dumps(result, sort_keys=True))
    require(not result["newer_than_target"], "Source is newer than the target PostgreSQL 17")


def pack(directory, source=None):
    directory = directory.resolve()
    require(not directory.exists(), "Use a new bundle directory")
    if source:
        require(not directory.is_relative_to(source.resolve()), "Output must be outside assets")
    with tempfile.TemporaryDirectory(dir=directory.parent) as tmp:
        stage = Path(tmp) / "bundle"
        stage.mkdir()
        with (stage / "db.dump").open("xb") as output:
            if source:
                env = source_env()
                require(int(source_sql("SHOW server_version_num", env)) < 180000,
                        "Source is newer than the target PostgreSQL 17")
                counts = source_sql(COUNTS, env)
                run(["pg_dump", "-Fc", "--no-acl", "--no-password"], stdout=output, env=env)
                copy_tree(source, stage / "assets", os.getuid(), os.getgid())
                require(counts == source_sql(COUNTS, env), "Source changed during export")
                (stage / "source.counts").write_text(counts)
            else:
                before = refs()
                compose("exec", "-T", "db", "pg_dump", "-U", "lektrus", "-Fc",
                        "--no-acl", "lektrus", stdout=output)
                files("export", stage, before)
                require(before == refs(), "Attachment set changed. Retry the snapshot.")
        (stage / "manifest.json").write_text(json.dumps(manifest(stage), sort_keys=True))
        stage.rename(directory)


def audit():
    files("audit", rows=refs())
    print("Accounts | boards | documents | schema versions | members | attachments | templates | materials")
    print(sql(COUNTS))


def restore(directory):
    regular(directory / "manifest.json")
    require(manifest(directory) == json.loads((directory / "manifest.json").read_text()),
            "Bundle checksum mismatch")
    require(not READY.exists() and not compose("ps", "-aq", "app", stdout=subprocess.PIPE).stdout.strip(),
            "Use a new isolated project, never a current or previously started site")
    compose("up", "-d", "--wait", "db")
    require(sql("""SELECT count(*) FROM pg_namespace
        WHERE nspname NOT LIKE 'pg_%' AND nspname NOT IN ('information_schema','public')""") == "0"
            and sql("SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace") == "0",
            "Destination database is not empty")
    files("empty")
    with (directory / "db.dump").open("rb") as stream:
        compose("exec", "-T", "db", "pg_restore", "-U", "lektrus", "-d", "lektrus",
                "--no-owner", "--no-acl", "--single-transaction", stdin=stream)
    counts = directory / "source.counts"
    if counts.exists():
        require(sql(COUNTS) == counts.read_text(), "Source and destination row counts differ")
    files("import", directory, refs())
    audit()
    READY.write_text(digest(directory / "manifest.json") + "\n")


def start():
    require(READY.is_file(), "No successful import")
    # A surviving marker must never initialize an empty replacement volume.
    compose("up", "-d", "--wait", "db")
    sql(COUNTS)
    files("audit", rows=refs())
    compose("up", "-d", "--wait", "--wait-timeout", "130", "app")
    base = "http://127.0.0.1:" + config()["LEKTRUS_PORT"]
    with urlopen(base + "/api/v1/ready", timeout=5) as response:
        require(json.load(response).get("ok") is True, "API not ready")
    with urlopen(base + "/web-build.json", timeout=5) as response:
        print("Web build", json.load(response)["build"])
    audit()


def backup():
    require(os.environ.get("RESTIC_REPOSITORY") and os.environ.get("RESTIC_PASSWORD_FILE"),
            "Configure a separate encrypted Restic repository")
    with tempfile.TemporaryDirectory(dir=STATE) as tmp:
        bundle = Path(tmp) / "bundle"
        pack(bundle)
        run(["restic", "backup", "--tag", config()["COMPOSE_PROJECT_NAME"], "bundle"], cwd=tmp)


def update():
    # A release is staged locally only after its CI checks. Never follow a floating tag.
    desired = (STATE / "approved-image").read_text().strip()
    require(re.fullmatch(r"sha256:[a-f0-9]{64}", desired), "Expected an approved Docker image ID")
    pending = STATE / "pending-update"
    require(not pending.exists(), "Investigate the last interrupted update before proceeding")
    if desired == config()[IMAGE]:
        return
    run(["docker", "image", "inspect", desired], stdout=subprocess.DEVNULL)
    require(READY.is_file(), "No successful import")
    backup()
    # Do not silently downgrade a potentially upgraded DB.
    pending.write_text(config()[IMAGE] + "\n")
    candidate = ENV.with_suffix(".candidate")
    candidate.write_text(ENV.read_text().replace(f"{IMAGE}={config()[IMAGE]}\n", f"{IMAGE}={desired}\n"))
    candidate.replace(ENV)
    try:
        start()
        actual = compose("ps", "-q", "app", stdout=subprocess.PIPE).stdout.decode().strip()
        require(run(["docker", "inspect", "-f", "{{.Image}}", actual],
                    stdout=subprocess.PIPE).stdout.decode().strip() == desired, "Unexpected running image")
        pending.unlink()
    except BaseException:
        compose("stop", "app")
        raise


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="action", required=True)
    setup = commands.add_parser("init")
    setup.add_argument("image")
    setup.add_argument("port", type=int)
    setup.add_argument("origin")
    commands.add_parser("preflight").add_argument("--assets", type=Path)
    for name in ("export", "pack", "restore"):
        cmd = commands.add_parser(name)
        cmd.add_argument("directory", type=Path)
        if name == "export":
            cmd.add_argument("assets", type=Path)
    for name in ("audit", "start", "backup", "update"):
        commands.add_parser(name)
    args = parser.parse_args()
    require(STATE.stat().st_mode & 0o077 == 0, "Work in a private directory (chmod 700)")
    require(not STATE.is_relative_to(HERE.parents[1]), "Keep state and secrets outside the checkout")
    with (STATE / ".operation.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.action == "init":
            init(args.image, args.port, args.origin)
        elif args.action == "preflight":
            preflight(args.assets)
        elif args.action == "export":
            pack(args.directory, args.assets)
        elif args.action == "pack":
            pack(args.directory)
        elif args.action == "restore":
            restore(args.directory.resolve())
        else:
            {"audit": audit, "start": start, "backup": backup, "update": update}[args.action]()


if __name__ == "__main__":
    main()
