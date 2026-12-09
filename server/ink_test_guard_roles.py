"""Real guard-on role and seat transitions, outside the measured load window."""
import asyncio
import json
from time import perf_counter
from uuid import UUID

from ink_test_durable_rows import wait_for_durable_rows


async def wait_connections(gateway, count, timeout=15):
    async def poll():
        while True:
            stats = gateway.stats()
            if stats["connections"] == count and stats["socket_tasks"] == count and stats["handshakes"] == 0:
                return
            await asyncio.sleep(.05)
    await asyncio.wait_for(poll(), timeout)


async def denied(page, reasons):
    await page.wait_for_function("""reasons=>{
        const s=window.networkInk.status();
        return s.state==='blocked'&&reasons.includes(s.blockedReason)&&!s.writable&&window.networkInk.size()===0;
    }""", arg=reasons, timeout=15000)
    await page.wait_for_function("window.networkInk.dom().length===0", timeout=15000)


async def guarded_role_transitions(pool, board, gateway, registry, pages, configs, open_page,
                                   settled, matching, all_peers):
    from ink_journal import recover, audit_index

    a, b = pages[:2]
    owner, student = (UUID(configs[i]["author"]) for i in (0, 1))
    count = len(pages)
    assert count == 30
    async def rows(page):
        return await page.evaluate("window.networkInk.durableRows()")

    async def role(value, participant):
        async with pool.acquire() as conn:
            assert await conn.execute("""UPDATE board_members SET role=$3,participant_role=$4
                WHERE board_id=$1 AND user_id=$2""", board, student, value, participant) == "UPDATE 1"

    async def open_denied(page, config):
        await page.goto(page.url)
        await page.wait_for_function("window.networkInk")
        await page.evaluate("config=>window.networkInk.open(config)", config)
        await denied(page, ["session_or_protocol_rejected"])

    async def no_receipts(ops, actor):
        async with pool.acquire() as conn:
            assert await conn.fetchval("""SELECT count(*) FROM ink_vnext_receipts
                WHERE board_id=$1 AND actor=$2 AND op_id=ANY($3::text[])""",
                board, actor, [op["op_id"] for op in ops]) == 0

    # Start an actual student pointer gesture, wait for the first committed
    # packet, then sample a new point while reconnect is gated. The real
    # server, not the permissive disposable fixture's local canDraw, decides.
    await b.evaluate("window.networkInk.draw('#aa3300')")
    await b.mouse.move(20, 120); await b.mouse.down(); await b.mouse.move(40, 120)
    await a.wait_for_function("""author=>window.networkInk.view(false).some(s=>
        s.author===author&&!s.finished&&JSON.stringify(s.points)==='[[20,120],[40,120]]')
    """, arg=configs[1]["author"], timeout=15000)
    await b.wait_for_function("window.networkInk.status().inFlight===0", timeout=15000)
    assert await rows(b) == []
    await b.evaluate("window.networkInk.pauseReconnect()")
    await b.wait_for_function("window.networkInk.status().state!=='online'", timeout=15000)
    await b.mouse.move(60, 120)
    retained = await wait_for_durable_rows(lambda: rows(b))
    ops = json.loads(retained[0]["wire"])["operations"]
    assert len(ops) == 1 and ops[0]["type"] == "append" and ops[0]["points"] == [[60, 120]]
    stroke_id = ops[0]["stroke_id"]
    before = await recover(pool, board)
    assert not before.get(stroke_id).finished
    assert [list(p) for p in before.get(stroke_id).raw_points()] == [[20, 120], [40, 120]]
    await role("viewer", "observer")
    started = perf_counter()
    await b.evaluate("window.networkInk.resume()")
    await denied(b, ["forbidden"])
    denial_ms = (perf_counter()-started)*1000
    assert await rows(b) == retained
    assert (await recover(pool, board)).sequence == before.sequence
    await no_receipts(ops, student)
    await b.mouse.up()
    saved = await b.evaluate("window.networkInk.close(true)")
    assert saved["blockedReason"] == "forbidden"
    # Restore the actual membership, then replay the same immutable prefix.
    await role("editor", "student")
    await open_page(b, configs[1])
    state = await matching()
    await all_peers(state)
    assert await rows(b) == []
    replayed = await recover(pool, board)
    assert replayed.sequence == before.sequence + 1
    assert [list(p) for p in replayed.get(stroke_id).raw_points()] == [[20,120],[40,120],[60,120]]
    async with pool.acquire() as conn:
        assert await conn.fetchval("""SELECT count(*) FROM ink_vnext_receipts
            WHERE board_id=$1 AND actor=$2 AND op_id=$3""", board, student, ops[0]["op_id"]) == 1

    # Revoke an already connected spectator while guard refresh is enabled.
    # An authorized guard snapshot must never be treated as a permanent grant.
    revoked = pages[-1]
    actor = UUID(configs[-1]["author"])
    async with pool.acquire() as conn:
        assert await conn.execute("DELETE FROM board_members WHERE board_id=$1 AND user_id=$2", board, actor) == "DELETE 1"
    started = perf_counter()
    await denied(revoked, ["session_or_protocol_rejected"])
    revocation_ms = (perf_counter()-started)*1000
    await wait_connections(gateway, count-1)
    await revoked.evaluate("window.networkInk.close(true)")
    await open_denied(revoked, configs[-1])
    await wait_connections(gateway, count-1)
    assert (await recover(pool, board)).sequence == replayed.sequence
    await revoked.evaluate("window.networkInk.close(true)")
    async with pool.acquire() as conn:
        await conn.execute("""INSERT INTO board_members(board_id,user_id,role,participant_role)
            VALUES($1,$2,'editor','student')""", board, actor)
    await open_page(revoked, configs[-1])
    await all_peers(await matching())
    await wait_connections(gateway, count)

    # Admission is ordered by actual account leases, not by browser indices
    # (the 30 connections originally joined in parallel waves).
    members = registry.participant_seats._boards[board]
    peers = [uid for uid in members if uid != owner]
    assert len(peers) == count-1 and all(n == 1 for n in members.values())
    by_actor = {UUID(c["author"]): (p,c) for p,c in zip(pages,configs)}
    kept = peers[:5]
    removed = peers[5:]
    primary, config = by_actor[kept[0]]
    duplicate = await primary.context.new_page()
    duplicate_config = {**config, "writer": "second-seat-test-tab"}
    try:
        await open_page(duplicate, duplicate_config)
        await wait_connections(gateway, count+1)
        assert registry.participant_seats._boards[board][kept[0]] == 2
        async with pool.acquire() as conn:
            await conn.execute("""UPDATE account_users SET subscription_plan='free',subscription_until=NULL
                WHERE id=$1""", owner)
            assert await conn.fetchval("SELECT billing_unlimited($1)", owner) is False
            assert await conn.fetchval("SELECT billing_readonly($1)", board) is False
        started = perf_counter()
        await asyncio.gather(*(denied(by_actor[uid][0], ["session_or_protocol_rejected"]) for uid in removed))
        await wait_connections(gateway, 7)
        seat_ms = (perf_counter()-started)*1000
        assert set(registry.participant_seats._boards[board]) == {owner,*kept}
        admitted = [a,duplicate,*[by_actor[uid][0] for uid in kept]]
        assert all(await asyncio.gather(*(p.evaluate("""()=>{
            const s=window.networkInk.status();return s.state==='online'&&s.writable&&s.guards.ready
        }""") for p in admitted)))
        replacement, replacement_config = by_actor[removed[0]]
        await replacement.evaluate("window.networkInk.close(true)")
        # Closing only one tab does not free the account seat.
        await primary.evaluate("window.networkInk.close()")
        await wait_connections(gateway, 6)
        await open_denied(replacement, replacement_config)
        await wait_connections(gateway, 6)
        await replacement.evaluate("window.networkInk.close(true)")
        await duplicate.evaluate("window.networkInk.close()")
        await wait_connections(gateway, 5)
        await open_page(replacement, replacement_config)
        await wait_connections(gateway, 6)
        assert set(registry.participant_seats._boards[board]) == {owner,*kept[1:],removed[0]}
        # A surviving writer and the replacement receive the same actual
        # geometry without reloading the owner or the other admitted peers.
        remaining = [a,replacement,*[by_actor[uid][0] for uid in kept[1:]]]
        await a.evaluate("window.networkInk.draw('#123456')")
        await a.mouse.move(20, 140); await a.mouse.down(); await a.mouse.move(40, 140); await a.mouse.up()
        await settled(a)
        final_json = await a.evaluate("JSON.stringify(window.networkInk.view())")
        await asyncio.gather(*(p.wait_for_function("""expected=>JSON.stringify(window.networkInk.view())===expected""",
            arg=final_json,timeout=15000) for p in remaining))
        final = await recover(pool, board)
        assert final.sequence > replayed.sequence
        view = json.loads(final_json)
        assert len(view) == len(final._strokes)
        for stroke in view:
            live = final.get(stroke["id"])
            assert live is not None
            assert stroke["generation"] == live.generation and stroke["finished"] == live.finished
            assert stroke["points"] == [list(p) for p in live.raw_points()]
            assert stroke["translation"] == list(live.translation) and stroke["rotation"] == live.rotation
        await audit_index(pool,board)
        return {"viewer_write_denial_ms":round(denial_ms,1),"revocation_ms":round(revocation_ms,1),
                "downgrade_to_six_accounts_ms":round(seat_ms,1),"evicted_unique_accounts":len(removed),
                "duplicate_tab_counted_once":True,"replacement_after_last_tab":True,
                "immutable_role_replay":True,"remaining_geometry_converged":True}
    finally:
        await duplicate.close()
