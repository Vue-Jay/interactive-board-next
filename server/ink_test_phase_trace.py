"""Test-only correlated timings for the isolated synthetic ink fixture."""
from time import perf_counter


def now_ms():
    return perf_counter() * 1000


async def calibrate_clock(page):
    samples = []
    for _ in range(5):
        start = now_ms()
        browser = await page.evaluate("performance.now()")
        end = now_ms()
        samples.append({"offset": (start + end) / 2 - browser, "uncertainty": (end - start) / 2})
    return min(samples, key=lambda x: x["uncertainty"])


class PhaseTrace:
    def __init__(self, *, participant_count=5):
        if type(participant_count) is not int or not 2 <= participant_count <= 30:
            raise ValueError("invalid phase trace participant count")
        # At most 4096 submitted operations and one observation per
        # operation/recipient. Keep a strict bound for the 30-context case.
        self.delivery_limit = max(32768, 4096 * participant_count)
        self.active = False
        self.ops = {}
        self.sequences = {}
        self.delivery = {}

    def install(self, monkeypatch, module):
        submit, append, deliver = module.InkRoom.submit, module.append_batch, module.InkRoom.deliver

        async def traced_submit(room, actor, frames, **kwargs):
            if self.active:
                stamp = now_ms()
                for op in frames:
                    assert len(self.ops) < 4096
                    self.ops.setdefault(op["op_id"], {})["submit"] = stamp
            return await submit(room, actor, frames, **kwargs)

        async def traced_append(pool, board, actor, frames, **kwargs):
            active = self.active
            if active:
                stamp = now_ms()
                for op in frames:
                    self.ops[op["op_id"]]["append"] = stamp
            receipts = await append(pool, board, actor, frames, **kwargs)
            if active:
                stamp = now_ms()
                for receipt in receipts:
                    self.ops[receipt.op_id]["append_return"] = stamp
                    self.sequences[receipt.sequence] = receipt.op_id
            return receipts

        async def traced_deliver(room, actor, after, *, authorize, send, caught_up=None, **kwargs):
            async def forward(page):
                active = self.active
                stamp = now_ms() if active else 0
                await send(page)
                if active:
                    end = now_ms()
                    for group in page.batches:
                        for record in group:
                            # A polling reader can see committed rows before
                            # append_batch finishes returning its connection.
                            # Record by sequence even before receipts return.
                            key = (str(actor), record.sequence)
                            if key not in self.delivery:
                                assert len(self.delivery) < self.delivery_limit
                                self.delivery[key] = (stamp, end)
            return await deliver(room, actor, after, authorize=authorize, send=forward, caught_up=caught_up, **kwargs)

        # Test-only correlated socket ingress and group boundaries. Record
        # receipt-return only after the actual group COMMIT, never a savepoint.
        if hasattr(module.InkRoom, "submit_append_group"):
            import ink_socket
            receive, group_submit, group_append = (ink_socket.receive_frame,
                module.InkRoom.submit_append_group,module.append_group)

            async def traced_receive(ws, *args, **kwargs):
                frame=await receive(ws,*args,**kwargs)
                if self.active and ink_socket.valid_submit(frame):
                    stamp=now_ms()
                    for op in frame["operations"]:
                        if isinstance(op,dict) and isinstance(op.get("op_id"),str):
                            assert len(self.ops)<4096
                            self.ops.setdefault(op["op_id"],{})["receive"]=stamp
                return frame

            async def traced_group_submit(room,actor,batches,**kwargs):
                if self.active:
                    stamp=now_ms()
                    for _,frames in batches:
                        for op in frames:
                            assert len(self.ops)<4096
                            self.ops.setdefault(op["op_id"],{})["submit"]=stamp
                return await group_submit(room,actor,batches,**kwargs)

            async def traced_group_append(pool,board,actor,batches,**kwargs):
                active=self.active
                if active:
                    stamp=now_ms()
                    for _,frames in batches:
                        for op in frames:
                            self.ops[op["op_id"]]["append"]=stamp
                            self.ops[op["op_id"]]["group_size"]=len(batches)
                results,failure=await group_append(pool,board,actor,batches,**kwargs)
                if active:
                    stamp=now_ms()
                    for receipts in results:
                        for receipt in receipts:
                            self.ops[receipt.op_id]["append_return"]=stamp
                            self.sequences[receipt.sequence]=receipt.op_id
                return results,failure

            monkeypatch.setattr(ink_socket,"receive_frame",traced_receive)
            monkeypatch.setattr(module.InkRoom,"submit_append_group",traced_group_submit)
            monkeypatch.setattr(module,"append_group",traced_group_append)

        monkeypatch.setattr(module.InkRoom, "submit", traced_submit)
        monkeypatch.setattr(module, "append_batch", traced_append)
        monkeypatch.setattr(module.InkRoom, "deliver", traced_deliver)

    def summarize(self, ids, actors, checkpoints, captures, before, after):
        values = {}
        slowest = []
        ingress_values={}
        by_peer = {i: [] for i in range(len(actors))}
        def add(name, value):
            values.setdefault(name, []).append(value)
        for offset in checkpoints:
            for writer, stroke in enumerate(ids):
                key = f"{stroke}:{offset}"
                source = captures[writer][key]
                op = self.ops[source["op"]]
                wire = source["wire"] + before[writer]["offset"]
                pointer = source["pointer"] + before[writer]["offset"]
                assert pointer <= wire and op["submit"] <= op["append"] <= op["append_return"]
                source_phases = {
                    "pointer_to_wire": wire - pointer,
                    "wire_to_server_submit": op["submit"] - wire,
                    "server_write_lock_wait": op["append"] - op["submit"],
                    "server_append_return": op["append_return"] - op["append"],
                }
                for name, value in source_phases.items():
                    add(name, value)
                ingress={}
                if "receive" in op:
                    assert op["receive"]<=op["submit"]
                    ingress={"wire_to_server_receive":op["receive"]-wire,
                             "server_receive_to_submit":op["submit"]-op["receive"]}
                    for name,value in ingress.items():
                        ingress_values.setdefault(name,[]).append(value)
                group_size=op.get("group_size",1)
                for peer, actor in enumerate(actors):
                    if peer == writer:
                        continue
                    target = captures[peer][key]
                    assert self.sequences[target["sequence"]] == source["op"]
                    send_start, send_end = self.delivery[(actor, target["sequence"])]
                    received = target["received"] + before[peer]["offset"]
                    applied = target["applied"] + before[peer]["offset"]
                    dom = target["dom"] + before[peer]["offset"]
                    assert send_start <= send_end
                    assert received <= applied <= dom
                    peer_phases = {
                        "append_return_to_delivery_start_signed": send_start - op["append_return"],
                        "delivery_call": send_end - send_start,
                        "delivery_return_to_peer_message": received - send_end,
                        "peer_message_to_store": applied - received,
                        "peer_store_to_svg_frame": dom - applied,
                        "pointer_to_peer_svg_frame": dom - pointer,
                    }
                    for name, value in peer_phases.items():
                        add(name, value)
                    by_peer[peer].append(peer_phases["pointer_to_peer_svg_frame"])
                    # Preserve the exact correlated path of the worst samples,
                    # not a misleading sum of independent phase percentiles.
                    # At most three rows, with synthetic context indices only.
                    slowest.append((dom - pointer, writer, peer, offset, {**source_phases, **peer_phases},ingress,group_size))
                    slowest.sort(key=lambda row: row[0], reverse=True)
                    del slowest[3:]
        def stats(samples):
            ordered = sorted(samples)
            def quantile(p):
                return round(ordered[int((len(ordered) - 1) * p)], 2)
            return {"n": len(samples), "min": round(ordered[0], 2), "p50": quantile(.5),
                    "p95": quantile(.95), "p99": quantile(.99), "max": round(ordered[-1], 2)}
        assert len(set(actors)) == len(actors)
        assert all(len(samples) == len(checkpoints) * (1 if peer < len(ids) else len(ids))
                   for peer, samples in by_peer.items())
        return {"checkpoints": len(checkpoints), "phases_ms": {k: stats(v) for k, v in values.items()},
                "ingress_phases_ms":{k:stats(v) for k,v in ingress_values.items()},
                "sampled_group_sizes":{str(size):sum(self.ops[captures[w][f"{stroke}:{offset}"]["op"]].get("group_size",1)==size
                    for offset in checkpoints for w,stroke in enumerate(ids)) for size in range(1,5)},
                "peer_svg_frame_ms_by_context": [{"peer_index": peer,
                    "writer": peer < len(ids), **stats(samples)}
                    for peer, samples in by_peer.items()],
                "slowest_peer_samples": [{"writer_index": w, "peer_index": p, "point_offset": offset,
                    "phases_ms": {name: round(value, 2) for name, value in phases.items()},
                    "ingress_ms":{name:round(value,2) for name,value in ingress.items()},
                    "append_group_size":group_size}
                    for _, w, p, offset, phases,ingress,group_size in slowest],
                "clock_bracket_ms": [round(x["uncertainty"], 3) for x in before],
                "clock_end_bracket_ms": [round(x["uncertainty"], 3) for x in after],
                "clock_offset_drift_ms": [round(b["offset"] - a["offset"], 3) for a, b in zip(before, after)]}
