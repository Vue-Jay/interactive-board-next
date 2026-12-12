"""Disposable Uvicorn process for real browser restart acceptance only."""
import asyncio
import json
import os
import sys
from uuid import UUID

import asyncpg
import uvicorn
from fastapi import FastAPI, WebSocket
from ink_board_identity import create_ink_authenticator
from ink_test_role_policy import allow_unlocked_test_ink
from ink_pilot_gateway import InkPilotGateway
from ink_room_registry import InkRoomRegistry
from ink_room import InkRoom


def marker(data):
    print("INK_SOCKET_TEST " + json.dumps(data), flush=True)


async def main(config):
    board=UUID(config["board"])
    victim=UUID(config["victim"])
    armed=config["crash"]
    release_after_death=asyncio.Event()
    async with asyncpg.create_pool(os.environ["DATABASE_URL"],min_size=1,max_size=5) as pool:
        registry=InkRoomRegistry(pool,max_rooms=1,max_connections=3,max_room_connections=3,
                                 room_options={"poll_seconds":.05,"send_timeout":3})
        authenticate=create_ink_authenticator(pool,authorize_object=allow_unlocked_test_ink)
        gateway=InkPilotGateway(registry,boards=frozenset({board}),
            allowed_origins=frozenset({config["origin"]}),authenticate=authenticate)
        original=InkRoom.submit
        async def submit(room,actor,frames,*,authorize,**kwargs):
            nonlocal armed
            receipts=await original(room,actor,frames,authorize=authorize,**kwargs)
            if armed and actor==victim and any(f["type"]=="append" for f in frames):
                armed=False
                # COMMIT has returned; reader has not received receipts and
                # therefore cannot emit its ACK. Other delivery tasks may run.
                marker({"point":"committed_before_ack","frames":frames,
                        "sequences":[r.sequence for r in receipts]})
                await release_after_death.wait()
                # Only the browser-death scenario can release this test
                # barrier, after the parent has verified SIGKILL. This is
                # the original receipt, not a replay observation.
                return receipts
            if not armed and actor==victim:
                marker({"point":"replayed","frames":frames,
                        "receipts":[{"sequence":r.sequence,"duplicate":r.duplicate} for r in receipts]})
            return receipts
        InkRoom.submit=submit
        isolated=FastAPI()
        @isolated.get("/health")
        async def health():
            return {"pid":os.getpid(),**gateway.stats()}
        if config.get("browser_crash"):
            @isolated.post("/release-dead-browser-ack")
            async def release():
                release_after_death.set()
                return {"released":True}
        @isolated.websocket("/ink")
        async def route(ws:WebSocket):
            await gateway.serve(ws,board)
        server=uvicorn.Server(uvicorn.Config(isolated,host="127.0.0.1",
            port=config["port"],log_level="error",lifespan="off"))
        try:
            await server.serve()
        finally:
            InkRoom.submit=original
            await gateway.aclose()


if __name__=="__main__":
    asyncio.run(main(json.loads(sys.stdin.readline())))
