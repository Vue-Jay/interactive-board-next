"""Guard-on Chromium acceptance helpers; no production route or payload logging."""
import asyncio
import json
from math import ceil
from time import perf_counter
from uuid import UUID
from ink_test_durable_rows import wait_for_durable_rows


class GuardWireMetrics:
    def __init__(self):
        self.sent = self.received = self.request_bytes = self.response_bytes = 0
        self.max_in_flight = self.invalid = self.abandoned = 0

    def attach(self, page):
        page.on("websocket", self.socket)

    def socket(self, ws):
        pending = set()

        def packet(payload, sending):
            if not isinstance(payload, str) or not payload.startswith('{"type":"guard_page",'):
                return
            frame = json.loads(payload)
            request = frame["request_id"]
            size = len(payload.encode("utf-8"))
            if sending:
                self.sent += 1
                self.request_bytes += size
                if request in pending:
                    self.invalid += 1
                pending.add(request)
                self.max_in_flight = max(self.max_in_flight, len(pending))
            else:
                self.received += 1
                self.response_bytes += size
                if request not in pending:
                    self.invalid += 1
                pending.discard(request)

        def closed(*_):
            self.abandoned += len(pending)
            pending.clear()

        ws.on("framesent", lambda payload: packet(payload, True))
        ws.on("framereceived", lambda payload: packet(payload, False))
        ws.on("close", closed)

    def snapshot(self):
        return dict(vars(self))


def guard_window(before, after, seconds, refresh_seconds=2):
    assert len(before) == len(after) and seconds >= 0 and refresh_seconds > 0
    keys = ("sent", "received", "request_bytes", "response_bytes")
    deltas = [{k: y[k] - x[k] for k in keys} for x, y in zip(before, after)]
    for x, y, d in zip(before, after, deltas):
        assert y["invalid"] == 0 and y["max_in_flight"] == 1, y
        assert y["abandoned"] == x["abandoned"], (x, y)
        # An interval can straddle the sampled window on either side.
        assert 1 <= d["sent"] <= ceil(seconds / refresh_seconds) + 2, d
        assert d["received"] >= 1 and abs(d["sent"] - d["received"]) <= 1, d
        assert d["request_bytes"] > 0 and d["response_bytes"] > 0, d
    return {"seconds": round(seconds, 2), "contexts": len(deltas),
            "total": {k: sum(d[k] for d in deltas) for k in keys},
            "requests_per_context": [d["sent"] for d in deltas],
            "max_in_flight_per_socket": max(y["max_in_flight"] for y in after)}


async def guarded_gestures(pool, board, teacher, student, pages, configs,
                           open_page, settled, matching, all_peers, aid, bid):
    """Use actual control-plane transactions and held pointer gestures.

    Each explicit reopen uses the same browser context and durable writer scope.
    No test-only HTTP lock endpoint, fabricated server frame, or direct queue edit.
    """
    import pytest
    from playwright.async_api import Error as PlaywrightError
    from ink_object_guards import set_object_guard
    from ink_journal import recover, audit_index

    a, b, observer = pages[:3]
    other = pages[1:]
    timings = []

    async def guard(key, mode, observers):
        started = perf_counter()
        assert await set_object_guard(pool, board, teacher["access_token"], key, mode)
        async with pool.acquire() as conn:
            revision = await conn.fetchval(
                "SELECT guard_revision FROM ink_vnext_streams WHERE board_id=$1", board)
        await asyncio.gather(*(page.wait_for_function("""([revision,id,locked])=>{
            const s=window.networkInk.status();
            return s.guards?.ready&&s.guards.revision===revision&&window.networkInk.isLockedInk(id)===locked;
        }""", arg=[revision, key, mode == "lock_ink"], timeout=15000) for page in observers))
        timings.append({"mode": mode, "observers": len(observers),
                        "commit_to_observed_including_mutation_ms": round((perf_counter()-started)*1000, 1)})

    async def blocked(page):
        await page.wait_for_function("""()=>{
            const s=window.networkInk.status();
            return s.state==='blocked'&&s.blockedReason==='protected_object'&&window.networkInk.size()===0;
        }""", timeout=15000)
        await page.wait_for_function("window.networkInk.dom().length===0", timeout=15000)

    async def reopen_locked(page, config):
        await page.goto(page.url)
        await page.wait_for_function("window.networkInk")
        await page.evaluate("config=>window.networkInk.open(config)", config)
        await blocked(page)

    async def rows(page):
        return await page.evaluate("window.networkInk.durableRows()")

    async def converge():
        state = await matching()
        await all_peers(state)
        await audit_index(pool, board)
        return state

    # The student's last completed sustained stroke is the top undo entry.
    initial = await matching()
    target = next(s["id"] for s in initial if s["author"] == configs[1]["author"]
                  and s["points"][0] == [50, 370])
    assert await b.evaluate("window.networkInk.canUndo()")
    with pytest.raises(PermissionError, match="teacher_guard_required"):
        await set_object_guard(pool, board, student["access_token"], target, "lock_ink")
    await guard(target, "lock_ink", pages)
    before = await recover(pool, board)
    undo_count = await b.evaluate("window.networkInk.status().history.undo")
    assert not await b.evaluate("window.networkInk.canUndo()")
    with pytest.raises(PlaywrightError, match="unified_history_undo_conflict"):
        await b.evaluate("window.networkInk.undo()")
    assert await b.evaluate("window.networkInk.status().history.undo") == undo_count
    await a.evaluate("ids=>window.networkInk.move(ids)", [aid, target])
    await a.mouse.move(50, 370); await a.mouse.down(); await a.mouse.move(60, 380); await a.mouse.up()
    assert await a.evaluate("window.networkInk.status().pointer") is None
    assert any("stream_move_target_unavailable" in error for error in await a.evaluate("window.networkInk.errors()"))
    await a.evaluate("window.networkInk.cut(2)")
    await a.mouse.move(50, 370); await a.mouse.down(); await a.mouse.up()
    await settled(a)
    assert await rows(a) == []
    after = await recover(pool, board)
    assert after.sequence == before.sequence and after.get(target) is not None
    await guard(target, "unlock_ink", pages)
    assert await b.evaluate("window.networkInk.canUndo()")
    await b.evaluate("window.networkInk.undo()")
    await settled(b)
    await asyncio.gather(*(page.wait_for_function("id=>window.networkInk.absent(id)", arg=target,
                                                timeout=15000) for page in pages))
    assert await b.evaluate("window.networkInk.canRedo()")
    await b.evaluate("window.networkInk.redo()")
    await converge()
    assert (await recover(pool, board)).get(target) is not None

    # Freeze a committed but unfinished stroke while its button is still held.
    await a.evaluate("window.networkInk.draw('#123456')")
    await a.mouse.move(20, 180); await a.mouse.down(); await a.mouse.move(40, 180)
    await observer.wait_for_function("""author=>window.networkInk.view(false).some(s=>
        s.author===author&&!s.finished&&s.points.length===2&&s.points[0][0]===20&&s.points[0][1]===180)
    """, arg=configs[0]["author"], timeout=15000)
    stroke = next(s for s in await observer.evaluate("window.networkInk.view(false)")
                  if not s["finished"] and s["points"][0] == [20, 180])
    draw_id = stroke["id"]
    await a.wait_for_function("window.networkInk.status().inFlight===0", timeout=15000)
    assert await a.evaluate("window.networkInk.status().pointer") == "draw"
    await guard(draw_id, "lock_ink", other)
    await blocked(a)
    # The conflict is isolated to the protected writer. Other real peers
    # keep drawing and seeing the unfinished stroke before mouse-up.
    await b.evaluate("window.networkInk.draw('#aa3300')")
    await b.mouse.move(30, 210); await b.mouse.down(); await b.mouse.move(60, 210)
    await observer.wait_for_function("""author=>window.networkInk.view(false).some(s=>
        s.author===author&&!s.finished&&s.points.length===2&&s.points[0][0]===30&&s.points[0][1]===210)
    """, arg=configs[1]["author"], timeout=15000)
    assert await b.evaluate("window.networkInk.status().pointer") == "draw"
    await b.mouse.up(); await settled(b)
    await a.mouse.up()
    saved = await a.evaluate("window.networkInk.close(true)")
    assert saved["blockedReason"] == "protected_object"
    assert any(s["stroke"]["id"] == draw_id and s["points"] == [[20, 180], [40, 180]] for s in saved["draw"])
    live = (await recover(pool, board)).get(draw_id)
    assert live is not None and not live.finished and [list(p) for p in live.raw_points()] == [[20, 180], [40, 180]]
    await guard(draw_id, "unlock_ink", other)
    await open_page(a, configs[0])
    await converge()
    print("guarded checkpoint: locked selection, erase skip, history unlock, held draw and independent peer passed", flush=True)

    # Queue a real group move while reconnect is gated. Lock one member
    # before reconnect; exact durable rows must survive both conflict and
    # explicit reopen while locked, then retire only on ACK plus projection.
    base = await recover(pool, board)
    original = {key: base.get(key) for key in (aid, bid)}
    assert all(s is not None and s.finished for s in original.values())
    await a.evaluate("ids=>window.networkInk.move(ids)", [aid, bid])
    await a.mouse.move(80, 80); await a.mouse.down()
    assert await a.evaluate("window.networkInk.status().pointer") == "move"
    await a.evaluate("window.networkInk.pauseReconnect()")
    await a.wait_for_function("window.networkInk.status().state!=='online'", timeout=15000)
    await a.mouse.move(90, 90)
    assert await a.evaluate("window.networkInk.status().pointer") == "move"
    retained = await wait_for_durable_rows(lambda: rows(a))
    assert await a.evaluate("window.networkInk.status().inFlight===0&&!window.networkInk.status().writable")
    ops = json.loads(retained[0]["wire"])["operations"]
    assert len(ops) == 2 and {op["stroke_id"] for op in ops} == {aid, bid}
    assert all(op["type"] == "translate" and op["dx"] == op["dy"] == 10 for op in ops)
    await guard(aid, "lock_ink", other)
    await a.evaluate("window.networkInk.resume()")
    await blocked(a)
    assert await rows(a) == retained
    await a.mouse.up()
    saved_move = await a.evaluate("window.networkInk.close(true)")
    assert saved_move["move"]["operations"] == ops
    await reopen_locked(a, configs[0])
    assert await rows(a) == retained
    assert (await recover(pool, board)).sequence == base.sequence
    await a.evaluate("window.networkInk.close(true)")
    await guard(aid, "unlock_ink", other)
    await open_page(a, configs[0])
    await converge()
    assert await rows(a) == []
    final = await recover(pool, board)
    assert final.sequence == base.sequence + len(ops)
    for key, old in original.items():
        new = final.get(key)
        assert new.generation == old.generation + 1
        assert list(new.translation) == [v + 10 for v in old.translation]
    async with pool.acquire() as conn:
        receipts = await conn.fetch("""SELECT op_id FROM ink_vnext_receipts
            WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[])""",
            board, UUID(configs[0]["author"]), [op["op_id"] for op in ops])
    assert {row["op_id"] for row in receipts} == {op["op_id"] for op in ops}
    print("guarded checkpoint: immutable group move reopen and exact receipt recovery passed", flush=True)
    # Start an eraser in empty space, then cut the live target offline. A
    # lock on its still-live server source must stop the active gesture and
    # preserve the exact durable cut and the later unsent sweep separately.
    cut_base = await recover(pool, board)
    assert cut_base.get(target) is not None
    await a.evaluate("window.networkInk.cut(2)")
    await a.mouse.move(150, 390); await a.mouse.down()
    assert await a.evaluate("window.networkInk.status().pointer") == "cut"
    await a.evaluate("window.networkInk.pauseReconnect()")
    await a.wait_for_function("window.networkInk.status().state!=='online'", timeout=15000)
    await a.mouse.move(150, 370)
    cut_rows = await wait_for_durable_rows(lambda: rows(a))
    assert await a.evaluate("window.networkInk.status().inFlight===0&&!window.networkInk.status().writable")
    cut_ops = json.loads(cut_rows[0]["wire"])["operations"]
    assert len(cut_ops) == 1 and cut_ops[0]["type"] == "cut_sweep" and cut_ops[0]["stroke_id"] == target
    assert cut_ops[0]["children"]
    await a.mouse.move(151, 370)
    assert await a.evaluate("window.networkInk.status().pointer") == "cut"
    await guard(target, "lock_ink", other)
    await a.evaluate("window.networkInk.resume()")
    await blocked(a)
    assert await rows(a) == cut_rows
    await a.mouse.up()
    saved_cut = await a.evaluate("window.networkInk.close(true)")
    assert saved_cut["erase"]["flight"] == cut_ops
    assert saved_cut["erase"]["invalid"] and saved_cut["erase"]["pending"]
    assert (await recover(pool, board)).sequence == cut_base.sequence
    await guard(target, "unlock_ink", other)
    await open_page(a, configs[0])
    await converge()
    cut_final = await recover(pool, board)
    assert cut_final.sequence == cut_base.sequence + 1 and cut_final.get(target) is None
    assert all(cut_final.get(key) is not None for key in cut_ops[0]["children"])
    assert await rows(a) == []
    async with pool.acquire() as conn:
        count = await conn.fetchval("""SELECT count(*) FROM ink_vnext_receipts
            WHERE board_id=$1 AND actor=$2 AND op_id=$3""", board,
            UUID(configs[0]["author"]), cut_ops[0]["op_id"])
    assert count == 1
    print("guarded checkpoint: held cut, durable replay and fragment convergence passed", flush=True)
    return {"guard_mutations": timings, "student_lock_denied": True,
            "locked_group_and_erase_denied": True, "undo_redo_after_unlock": True,
            "held_draw_conflict_and_independent_peer": True,
            "immutable_fifo_reopen": True, "held_cut_conflict_and_recovery": True,
            "replayed_operations": len(ops) + len(cut_ops)}
