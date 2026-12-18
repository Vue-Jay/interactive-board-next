"""Test-only correlation for the existing five-browser RTT80 health profile.

Never log account/board/operation IDs or frame bodies. The output groups
observations by operation internally and emits bounded anonymous stage times.
ASGI text return is an application receipt, not a TCP arrival timestamp.
"""
import asyncio
from contextlib import contextmanager
from contextvars import ContextVar
import heapq
import threading
from time import perf_counter, process_time, thread_time
import json
import os
import pytest

@pytest.fixture
def same_operation_trace(monkeypatch,request):
    if not request.node.name.endswith("[loaded-2700-rtt80]"):
        yield
        return
    from starlette.websockets import WebSocket
    from uvicorn.protocols.websockets.websockets_impl import WebSocketProtocol
    from ink_test_phase_trace import PhaseTrace
    from ink_diagnostics import InkDiagnostics
    import ink_socket, ink_room, ink_journal
    clock=lambda:perf_counter()*1000
    commit_observer=None
    if os.getenv("LEKTRUS_QA_PG_COMMIT_OBS")=="1":
        from ink_test_pg_waits import CommitObserver
        commit_observer=CommitObserver(os.environ["DATABASE_URL"])
    trace=[]
    received=ContextVar("qa_ws_text_received",default=None)
    # Separate time before this connection calls receive again from time
    # waiting inside receive. Keep only fixed frame/phase labels and clocks.
    previous_frame=ContextVar("qa_ws_previous_frame",default=None)
    read_begin=ContextVar("qa_ws_read_begin",default=None)
    known_frame_types=frozenset({"submit","ping","cursor_exchange","focus_view","mixed_order",
                                  "queue_confirm","queue_retire","guard_page","board_background",
                                  "presence_visibility","enable_terminal_sweep_rejection","hello"})
    diagnostic_phase=InkDiagnostics.phase
    confirm_prefix=ink_socket.confirm_queue_prefix
    inflight=ContextVar("qa_write_current",default=())
    spans={}
    frame_arrivals={}
    timer=None
    stopped=threading.Event()
    thread=None
    loop_late=[]
    thread_late=[]
    interval_ms=20
    install,summary=PhaseTrace.install,PhaseTrace.summarize
    read_text,read_frame,send_text=WebSocket.receive_text,ink_socket.receive_frame,WebSocket.send_text

    def active():
        return bool(trace and trace[0].active)

    def clock_sample():
        return (clock(),thread_time()*1000,process_time()*1000)

    def record_delay(rows,previous,current):
        deadline=previous[0]+interval_ms
        delay=current[0]-deadline
        if not active() or delay<15:
            return
        entry=(delay,deadline,current[0],current[1]-previous[1],current[2]-previous[2])
        if len(rows)<32:
            heapq.heappush(rows,entry)
        else:
            heapq.heappushpop(rows,entry)

    def start_sampler():
        nonlocal thread,timer
        loop=asyncio.get_running_loop()
        def wake(previous):
            nonlocal timer
            now=clock_sample()
            record_delay(loop_late,previous,now)
            timer=loop.call_later(interval_ms/1000,wake,now)
        timer=loop.call_later(interval_ms/1000,wake,clock_sample())
        def sample_thread():
            previous=clock_sample()
            while not stopped.wait(interval_ms/1000):
                now=clock_sample()
                record_delay(thread_late,previous,now)
                previous=now
        thread=threading.Thread(target=sample_thread,daemon=True,name="h5-test-heartbeat")
        thread.start()

    def stop_sampler():
        if timer is not None:
            timer.cancel()
        stopped.set()
        if thread is not None:
            thread.join(timeout=.5)

    def overlaps(rows,start,end):
        return [{"late_ms":round(delay,2),"deadline_ms_since_pointer":round(deadline-start,2),
                 "wakeup_ms_since_pointer":round(now-start,2),
                 "sampler_thread_cpu_ms":round(thread_cpu,2),
                 "shared_python_process_cpu_ms":round(process_cpu,2)}
                for delay,deadline,now,thread_cpu,process_cpu in sorted(rows,reverse=True)
                if start<=now and deadline<=end][:4]

    browser_frame=WebSocketProtocol.read_message

    async def read_message(ws,*args,**kw):
        raw=await browser_frame(ws,*args,**kw)
        if active() and isinstance(raw,str) and '"type":"submit"' in raw:
            # Uvicorn passes this same immutable str through its receive queue;
            # verify the link on actual sampled submits. No extra JSON parse,
            # account information or frame content retained or emitted here.
            assert len(frame_arrivals)<256
            frame_arrivals[id(raw)]=clock()
        return raw

    async def text(ws,*args,**kw):
        read_begin.set(clock() if active() else None)
        raw=await read_text(ws,*args,**kw)
        at=frame_arrivals.pop(id(raw),None)
        if active():received.set((at,clock()))
        return raw

    async def frame(ws,*args,**kw):
        message=await read_frame(ws,*args,**kw)
        if not active():
            return message
        kind=message.get("type")
        current=(kind if isinstance(kind,str) and kind in known_frame_types else "other",clock(),[])
        prior=previous_frame.get()
        previous_frame.set(current)
        if kind=="submit":
            stamp=received.get()
            assert stamp is not None
            for op in message.get("operations",()):
                assert len(spans)<4096
                key=op["op_id"]
                assert key not in spans
                spans[key]={"ws_protocol_frame":stamp[0],"ws_received":stamp[1],"ws_decoded":clock(),
                            "read_begin":read_begin.get(),"previous_frame":prior}
        return message

    async def write(ws,payload,*args,**kw):
        span=previous_frame.get()
        if not active() or span is None:
            return await send_text(ws,payload,*args,**kw)
        started=clock()
        label="ack" if payload.startswith('{"type":"ack",') else "other"
        try:
            return await send_text(ws,payload,*args,**kw)
        finally:
            span[2].append((label,started,clock()))

    @contextmanager
    def phase(diagnostics,name):
        span=previous_frame.get()
        if span is None or not active():
            with diagnostic_phase(diagnostics,name):
                yield
            return
        started=clock()
        try:
            with diagnostic_phase(diagnostics,name):
                yield
        finally:
            ended=clock()
            if ended-started>=1 and len(span[2])<12:
                span[2].append((name,started,ended))

    async def confirm(*args,**kw):
        span=previous_frame.get()
        started=clock()
        try:
            return await confirm_prefix(*args,**kw)
        finally:
            if span is not None and active():
                span[2].append(("confirm_prefix",started,clock()))

    def start(t,mp,module):
        install(t,mp,module)
        trace.append(t)
        start_sampler()
        if commit_observer is not None:
            commit_observer.start()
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
                    if commit_observer is not None and exit=="transaction_end" and exc[0] is None:
                        with commit_observer.track(manager._connection.get_server_pid()) as samples:
                            result=await underlying.__aexit__(*exc)
                            for key in targets:
                                spans[key]["commit_backend_samples"]=samples
                    else:
                        result=await underlying.__aexit__(*exc)
                    b=clock()
                    for key in targets:
                        spans[key][exit+"_start"]=a
                        spans[key][exit+"_end"]=b
                    return result
            return Timed()
        return context

    def finish(t,ids,actors,offsets,captures,before,after):
        stop_sampler()
        if commit_observer is not None:
            commit_observer.stop()
            assert commit_observer.error is None, commit_observer.error
            assert commit_observer.coverage["tracked"]>0
            print("H5 COMMIT BACKEND OBSERVER COVERAGE",json.dumps(commit_observer.coverage),flush=True)
        report=summary(t,ids,actors,offsets,captures,before,after)
        unique={}
        for offset in offsets:
            for writer,stroke in enumerate(ids):
                point=f"{stroke}:{offset}"
                source=captures[writer][point]
                key=source["op"]
                phases=t.ops[key]
                extra=spans[key]
                protocol=extra["ws_protocol_frame"]
                assert protocol is not None,"sampled submit lacks protocol receipt"
                assert protocol<=extra["ws_received"]<=extra["ws_decoded"]<=phases["submit"]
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
                prior=extra["previous_frame"]
                if key not in unique or unique[key]["total_ms"]<round(total,2):
                    unique[key]={"writer":writer,"offset":offset,"peer":peer,"total_ms":round(total,2),
                         "receipt_peers":len(peers),"reader": {
                             "receive_wait_enter_ms_since_pointer":None if extra["read_begin"] is None else relative(extra["read_begin"]),
                             "previous_frame": None if prior is None else {
                                 "type":prior[0],"parsed_ms_since_pointer":relative(prior[1]),
                                 "phases":[{"kind":label,"start_ms_since_pointer":relative(a),
                                           "end_ms_since_pointer":relative(b)}
                                          for label,a,b in prior[2]]}},
                         **({"commit_backend_samples":extra.get("commit_backend_samples",[])}
                            if commit_observer is not None else {}),
                         "scheduler_overlap":{
                            "shared_event_loop":overlaps(loop_late,pointer,b_frame),
                            "observer_thread":overlaps(thread_late,pointer,b_frame)},"times_ms_since_pointer":{
                         "browser_send":relative(wire),"WS_protocol_frame_decoded":relative(protocol),
                         "ASGI_ws_text_return":relative(extra["ws_received"]),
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
              "worst_by_unique_operation":top,"ASGI_text_return_is_not_wire_arrival":True,
              "scheduler_probe":{"period_ms":interval_ms,"minimum_reported_delay_ms":15,
                  "event_loop_late_max_ms":round(max(loop_late,default=(0,))[0],2),
                  "observer_thread_late_max_ms":round(max(thread_late,default=(0,))[0],2),
                  "cpu_delta_covers_entire_probe_interval":True,
                  "overlap_is_not_causation":True}}),flush=True)
        return report

    monkeypatch.setattr(WebSocketProtocol,"read_message",read_message)
    monkeypatch.setattr(WebSocket,"receive_text",text)
    monkeypatch.setattr(WebSocket,"send_text",write)
    monkeypatch.setattr(ink_socket,"receive_frame",frame)
    monkeypatch.setattr(ink_socket,"confirm_queue_prefix",confirm)
    monkeypatch.setattr(InkDiagnostics,"phase",phase)
    monkeypatch.setattr(PhaseTrace,"install",start)
    monkeypatch.setattr(PhaseTrace,"summarize",finish)
    monkeypatch.setattr(ink_room,"write_context",wrap(ink_room.write_context))
    monkeypatch.setattr(ink_journal,"write_context",wrap(ink_journal.write_context))

    try:
        yield
    finally:
        stop_sampler()
        if commit_observer is not None:
            commit_observer.stop()
