import pytest
from ink_compare_sustain import HOLD_SECONDS, EXTRA_CUT_OFFSETS, pass_path, needs_pass


@pytest.mark.parametrize('number', range(1,7))
def test_alternating_move_and_draw(number):
    first,last=[550,100],[550,160]
    a,b=pass_path(first,last,number)
    assert (a,b)==((first,last) if number%2 else (last,first))
    assert first==[550,100] and last==[550,160]


def test_extra_cut_centers_and_safe_approach():
    first,last=[850,76],[850,124]
    rows=[pass_path(first,last,n,erase=True) for n in range(1,6)]
    assert [a[0]-850 for a,b in rows]==[0,*EXTRA_CUT_OFFSETS,0,0]
    assert all(a[0]==b[0] for a,b in rows)
    assert all(a[1]==previous[1] for (_,previous),(a,_) in zip(rows,rows[1:]))
    assert rows[-1][-1]==last


@pytest.mark.parametrize('elapsed,passes,expected', [(0,1,True),(15,1,True),(15,2,True),
    (15,3,False),(14.99,3,True),(25,4,True),(25,5,False)])
def test_duration_requires_odd_final_pass(elapsed,passes,expected):
    assert needs_pass(elapsed,passes)==expected


def test_duration_budget_and_invalid_pass():
    assert HOLD_SECONDS*20==300
    with pytest.raises(ValueError): pass_path([0,0],[1,1],0)


def test_frame_evidence_uses_raw_nearest_rank_and_records_truncation():
    from ink_compare_sustain import frame_evidence
    probes = [{"gaps":[16]*99,"droppedGaps":0},
              {"gaps":[40,300],"droppedGaps":3}]
    evidence = frame_evidence(probes)
    assert evidence == {"sample_count":101,"dropped_samples":3,"complete":False,
        "p50_ms":16,"p95_ms":16,"p99_ms":40,"max_ms":300,
        "over_20_ms":2,"over_34_ms":2,"over_250_ms":1}


@pytest.mark.parametrize("gaps", [[], [0], [-1], [float("nan")], [float("inf")]])
def test_frame_evidence_refuses_invalid_or_missing_intervals(gaps):
    from ink_compare_sustain import frame_evidence
    with pytest.raises(ValueError):
        frame_evidence([{"gaps":gaps,"droppedGaps":0}])


def test_sustained_frame_memory_accounts_follow_role_swaps():
    from ink_compare_sustain import sustained_frame_memory
    def row(actor, edit_receiver_gap, draw_receiver_gap, actor_heap, peer_heap):
        return {"actor":actor,"probe":{"gaps":[edit_receiver_gap],"droppedGaps":0},
            "concurrent_draw":{"probe":{"gaps":[draw_receiver_gap],"droppedGaps":0}},
            "page_metrics":[{"js_heap_start":actor_heap,"js_heap_end":actor_heap+1},
                            {"js_heap_start":peer_heap,"js_heap_end":peer_heap+1}]}
    rows=[row("teacher",21,17,100,200),row("student",22,18,300,400)]
    before=[{"js_heap_used_bytes":50},{"js_heap_used_bytes":70}]
    after=[{"js_heap_used_bytes":80},{"js_heap_used_bytes":60}]
    result=sustained_frame_memory(rows,before,after)
    assert result["teacher"]["while_editing"]["max_ms"]==17
    assert result["teacher"]["while_drawing"]["max_ms"]==22
    assert result["teacher"]["sampled_js_heap_max_bytes"]==401
    assert result["teacher"]["post_gc_js_heap_delta_bytes"]==30
    assert result["student"]["while_editing"]["max_ms"]==18
    assert result["student"]["while_drawing"]["max_ms"]==21
    assert result["student"]["sampled_js_heap_max_bytes"]==301
    assert result["student"]["post_gc_js_heap_delta_bytes"]==-10
