"""Child process for disposable journal crash tests; never mounted in the app."""
import asyncio
from contextlib import asynccontextmanager
import json
import os
import sys
from uuid import UUID

import asyncpg
from app import board_access
from ink_journal import compact, recover, audit_index
from ink_room import InkRoom


def emit(value):
    print("INK_CRASH_TEST " + json.dumps(value), flush=True)


async def pause(conn, point):
    assert conn.is_in_transaction()
    emit({"point":point,"backend":conn.get_server_pid()})
    await asyncio.Event().wait()


class CrashConnection:
    """Pause only AFTER the actual SQL succeeds, before transaction exit."""
    def __init__(self, conn, phase):
        self.conn = conn
        self.phase = phase

    def __getattr__(self, name):
        return getattr(self.conn, name)

    async def execute(self, query, *args, **kwargs):
        result = await self.conn.execute(query, *args, **kwargs)
        if self.phase == "before_commit" and query.strip().startswith("UPDATE ink_vnext_streams SET head="):
            await pause(self.conn, self.phase)
        if self.phase == "checkpoint_before_commit" and query.strip().startswith("DELETE FROM ink_vnext_operations"):
            await pause(self.conn, self.phase)
        return result


class CrashPool:
    def __init__(self, pool, phase):
        self.pool = pool
        self.phase = phase

    def get_max_size(self):
        return self.pool.get_max_size()

    @asynccontextmanager
    async def acquire(self):
        async with self.pool.acquire() as conn:
            yield CrashConnection(conn, self.phase)


async def authorize(conn, board, actor, op, current, duplicate):
    _, role = await board_access(conn, board, actor, lock=True)
    if role not in ("owner", "editor"):
        raise PermissionError("read_only")


async def main(config):
    phase = config["phase"]
    board, actor = UUID(config["board"]), UUID(config["actor"])
    if phase not in ("before_commit","after_commit","checkpoint_before_commit","retry"):
        raise ValueError("invalid_test_phase")
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=2) as pool:
        wrapped = CrashPool(pool, phase)
        if phase == "checkpoint_before_commit":
            await compact(wrapped, board)
            raise AssertionError("checkpoint crash barrier not reached")
        room = InkRoom(wrapped, board)
        try:
            receipts = await room.submit(actor, config["frames"], authorize=authorize)
            result = {"point":phase,"receipts":[{"sequence":r.sequence,"duplicate":r.duplicate}
                      for r in receipts]}
            if phase == "after_commit":
                # Journal COMMIT and pool release succeeded; no receipt has
                # been returned to the calling test/client yet.
                emit(result)
                await asyncio.Event().wait()
            if phase != "retry":
                raise AssertionError("write crash barrier not reached")
            await audit_index(pool,board)
            result["snapshot"] = (await recover(pool,board)).snapshot()
            emit(result)
        finally:
            await room.aclose()


if __name__ == "__main__":
    asyncio.run(main(json.loads(sys.stdin.readline())))
