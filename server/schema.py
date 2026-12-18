"""Apply the versioned PostgreSQL schema for the Timeweb deployment."""
from pathlib import Path
import hashlib

SCHEMA_LOCK = 4983390431404923


async def apply_schema(conn):
    files = sorted(Path(__file__).with_name("sql").glob("[0-9][0-9][0-9]_*.sql"))
    if not files:
        raise RuntimeError("No Lektrus schema files found")
    async with conn.transaction():
        await conn.execute("SELECT pg_advisory_xact_lock($1)", SCHEMA_LOCK)
        await conn.execute(
            "CREATE TABLE IF NOT EXISTS lektrus_schema_versions "
            "(filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
        )
        applied = {row["filename"] for row in await conn.fetch("SELECT filename FROM lektrus_schema_versions")}
        for sql_file in files:
            if sql_file.name in applied:
                continue
            await conn.execute(sql_file.read_text(encoding="utf-8"))
            await conn.execute("INSERT INTO lektrus_schema_versions(filename) VALUES($1)", sql_file.name)


async def terminal_sweep_schema_available(conn):
    return await conn.fetchval("""SELECT count(*)=2 FROM pg_attribute
        WHERE attrelid=to_regclass('ink_vnext_queue_batches') AND NOT attisdropped
          AND ((attname='rejected_sweep' AND atttypid='boolean'::regtype AND attnotnull)
            OR (attname='rejected_observed_head' AND atttypid='bigint'::regtype))""")


async def require_native_terminal_sweep_schema(conn):
    # A configured gateway must not pass startup and then fail bound D2
    # operation replay against the previous ink schema. This is read-only
    # whether the deployment installed the schema itself or ahead of time.
    if not await terminal_sweep_schema_available(conn):
        raise RuntimeError("native_release_terminal_sweep_schema_required")


async def apply_native_release_schema(conn):
    """Explicit, versioned installation on a stopped/starting single-writer service.

    Normal apply_schema never installs these files. Install both scripts in
    one transaction under the normal migration lock. Refuse unversioned
    existing vNext streams and unknown schema changes rather than overwrite
    live history. Existing legacy board rows are not selected for migration.
    """
    folder = Path(__file__).with_name("experimental_sql")
    scripts = [(name, (folder / name).read_bytes())
               for name in ("ink_journal.sql", "ink_protocol_fence.sql")]
    digest = hashlib.sha256(b"\0".join(name.encode() + b"\0" + body for name, body in scripts)).hexdigest()
    async with conn.transaction():
        await conn.execute("SELECT pg_advisory_xact_lock($1)", SCHEMA_LOCK)
        await conn.execute("SET LOCAL lock_timeout = '5s'")
        await conn.execute("""CREATE TABLE IF NOT EXISTS lektrus_native_schema_versions (
            version integer PRIMARY KEY CHECK(version=1),
            digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
            applied_at timestamptz NOT NULL DEFAULT now())""")
        installed = await conn.fetchval("SELECT digest FROM lektrus_native_schema_versions WHERE version=1")
        if installed is not None:
            # Upgrade only the exact prior release. Never replay the full
            # installation scripts on an existing board inventory.
            older = installed in ("fc32cc8590baf454b9034caf28de5e857dc19d52cd0d7d6a153c7693590b3e6f",
                              "14cc8f37ad974e3b17716270c90c882e3f735d36b076d05e453d92124de3068f",
                              "8eb4fbd11447b7326b11d708545bcc2af583b29b0f248a677f451c9595b41844",
                              "ef80918afdd1c491dc9e35c182ea0bfa572f653d5b14d95bad9bc5741aea4109",
                              "1cd28cd1a7816b27ebac4c1c36f5f7a373a66349f642ddf3b5868755da0b7750",
                              "8f87dcfa0d8106141af6ad8b60148055a618d0afcec9d58bcaa1d1dede830218",
                              "9d7a272c387f48442cdbdcce9dacc266ffd5788a100fdd861c1d8a703f8520c1",
                              "88f193742b5eb2226f355a128abb45b796d20920497feb9a2792dd2c72005087",
                              "6b85c20afe5f4735b8eabd7eafbbc4f32fa8fa056349c8e59b35e26c332504b0",
                              "1789b043c8eb4b847fd984f3c59b9e4872ba294a640608c61e56e8c9125e5e33")
            can_upgrade = digest == "d1414d0ad59da44c945c5d73c5e3d1e9dbd822b4bfacc8ed6330ee72c22d131a"
            if older and can_upgrade:
                await conn.execute("""ALTER TABLE ink_vnext_object_poses
                    DROP CONSTRAINT ink_vnext_object_poses_kind_check,
                    ADD CONSTRAINT ink_vnext_object_poses_kind_check
                    CHECK(kind IN ('text','shape','image','pdf','formula','sticky','table','frame','connector','cover','checklist','quiz','flashcard','graph','fraction','instrument','comment','linkmedia'))""")
                # Install only the final trigger function, keeping all
                # existing rows, triggers and rollback grants in place.
                fence = scripts[1][1].decode("utf-8")
                await conn.execute(fence[fence.rindex("CREATE OR REPLACE FUNCTION ink_vnext_fence_legacy_row()"):])
            if (older or installed == "2c99630f1f209d519b2cf8fd5f82a070143c347dd4c45897656fb0375c0921ed") and can_upgrade:
                journal = scripts[0][1].decode("utf-8")
                start = journal.index("-- A negatively settled sweep")
                end = journal.index("CREATE INDEX IF NOT EXISTS ink_vnext_draw_to_pack",start)
                await conn.execute(journal[start:end])
                await conn.execute("UPDATE lektrus_native_schema_versions SET digest=$1,applied_at=now() WHERE version=1",digest)
                return True
            if installed != digest:
                raise RuntimeError("native_release_schema_requires_explicit_upgrade")
            return False
        if await conn.fetchval("SELECT to_regclass('ink_vnext_streams') IS NOT NULL"):
            if await conn.fetchval("SELECT EXISTS(SELECT 1 FROM ink_vnext_streams)"):
                raise RuntimeError("native_release_schema_unversioned_streams")
        for _, body in scripts:
            await conn.execute(body.decode("utf-8"))
        await conn.execute("INSERT INTO lektrus_native_schema_versions(version,digest) VALUES(1,$1)",digest)
        return True
