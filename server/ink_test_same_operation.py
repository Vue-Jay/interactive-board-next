"""Test-only correlation for the existing five-browser RTT80 health profile.

Never log account/board/operation IDs or frame bodies. The output groups
observations by operation internally and emits bounded anonymous stage times.
ASGI text return is an application receipt, not a TCP arrival timestamp.
"""
from contextvars import ContextVar
from time import perf_counter
import json
import pytest

@pytest.fixture
def same_operation_trace(monkeypatch,request):
    if not request.node.name.endswith("[loaded-2700-rtt80]"):
        return
    from starlette.websockets import WebSocket
    from ink_test_phase_trace import PhaseTrace
    import ink_socket, ink_room, ink_journal
    clock=lambda:perf_counter()*1000
    trace=[]
    received=ContextVar("qa_ws_text_received",default=None)
    inflight=ContextVar("qa_write_current",default=())
    spans={}
    install,summary=PhaseTrace.install,PhaseTrace.summarize
    read_text,read_frame=WebSocket.receive_text,ink_socket.receive_frame

    def active():
        return bool(trace and trace[0].active)

    async def text(ws,*args,**kw):
        raw=await read_text(ws,*args,**kw)
        if active():received.set(clock())
        return raw

    async def frame(ws,*args,**kw):
        message=await read_frame(ws,*args,**kw)
        if active() and message.get("type")=="submit":
            stamp=received.get()
            assert stamp is not None
            for op in message.get("operations",()):
                assert len(spans)<4096
                key=op["op_id"]
                assert key not in spans
                spans[key]={"ws_received":stamp,"ws_decoded":clock()}
        return message

    def start(t,mp,module):
        install(t,mp,module)
        trace.append(t)
        traced=module.InkRoom.submit
        async def submit(room,actor,frames,**kw):
            keys=tuple(o["op_id"] for o in frames if o["op_id"] in spans) if active() else ()
            token=inflight.set(keys)
            try:return await traced(room,actor,frames,**kw)
            finally:inflight.reset(token)
        mp.setattr(module.InkRoom,"submit",submit)

    def wrap(original):
        def context(manager,enter,exit):
            underlying=original(manager,enter,exit)
            targets=inflight.get()
            if not targets or enter not in {"room_lock_wait","pool_acquire","transaction_start"}:
                return underlying
            class Timed:
                async def __aenter__(self):
                    a=clock()
                    value=await underlying.__aenter__()
                    b=clock()
                    for key in targets:
                        spans[key][enter+"_start"]=a
                        spans[key][enter+"_end"]=b
                    return value
                async def __aexit__(self,*exc):
                    a=clock()
                    result=await underlying.__aexit__(*exc)
                    b=clock()
                    for key in targets:
                        spans[key][exit+"_start"]=a
                        spans[key][exit+"_end"]=b
                    return result
            return Timed()
        return context

    def finish(t,ids,actors,offsets,captures,before,after):
        report=summary(t,ids,actors,offsets,captures,before,after)
        unique={}
        for offset in offsets:
            for writer,stroke in enumerate(ids):
                point=f"{stroke}:{offset}"
                source=captures[writer][point]
                key=source["op"]
                phases=t.ops[key]
                extra=spans[key]
                assert extra["ws_received"]<=extra["ws_decoded"]<=phases["submit"]
                assert phases["submit"]<=extra["room_lock_wait_end"]<=phases["append"]<=extra["pool_acquire_end"]
                assert extra["pool_acquire_end"]<=extra["transaction_start_end"]<=extra["transaction_end_start"]<=extra["transaction_end_end"]<=phases["append_return"]
                pointer=source["pointer"]+before[writer]["offset"]
                wire=source["wire"]+before[writer]["offset"]
                peers=[]
                for peer,actor in enumerate(actors):
                    if peer==writer:continue
                    target=captures[peer][point]
                    assert key==t.sequences[target["sequence"]]
                    start_send,end_send=t.delivery[(actor,target["sequence"])]
                    b_received=target["received"]+before[peer]["offset"]
                    b_store=target["applied"]+before[peer]["offset"]
                    b_frame=target["dom"]+before[peer]["offset"]
                    peers.append((b_frame-pointer,peer,start_send,end_send,b_received,b_store,b_frame))
                total,peer,send,send_end,b_received,b_store,b_frame=max(peers)
                relative=lambda ts:round(ts-pointer,2)
                if key not in unique or unique[key]["total_ms"]<round(total,2):
                    unique[key]={"writer":writer,"offset":offset,"peer":peer,"total_ms":round(total,2),
                         "receipt_peers":len(peers),"times_ms_since_pointer":{
                         "browser_send":relative(wire),"ASGI_ws_text_return":relative(extra["ws_received"]),
                         "WS_decode":relative(extra["ws_decoded"]),"submit":relative(phases["submit"]),
                         "room_lock_acquired":relative(extra["room_lock_wait_end"]),
                         "connection_acquired":relative(extra["pool_acquire_end"]),
                         "transaction_open":relative(extra["transaction_start_end"]),
                         "commit_call":relative(extra["transaction_end_start"]),
                         "commit_return":relative(extra["transaction_end_end"]),
                         "append_return":relative(phases["append_return"]),"peer_send_start":relative(send),
                         "peer_send_return":relative(send_end),"peer_browser_receive":relative(b_received),
                         "peer_store":relative(b_store),"peer_svg_frame":relative(b_frame)}}
        top=sorted(unique.values(),key=lambda row:row["total_ms"],reverse=True)[:5]
        print("H5 SAME OPERATION PHASES",json.dumps({"correlated_unique_operations":len(unique),
              "worst_by_unique_operation":top,"ASGI_text_return_is_not_wire_arrival":True}),flush=True)
        return report

    monkeypatch.setattr(WebSocket,"receive_text",text)
    monkeypatch.setattr(ink_socket,"receive_frame",frame)
    monkeypatch.setattr(PhaseTrace,"install",start)
    monkeypatch.setattr(PhaseTrace,"summarize",finish)
    monkeypatch.setattr(ink_room,"write_context",wrap(ink_room.write_context))
    monkeypatch.setattr(ink_journal,"write_context",wrap(ink_journal.write_context))
