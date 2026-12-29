import unittest

from document_delta import (
    DeltaHistory, MAX_HISTORY_BYTES, MAX_HISTORY_ENTRIES, apply_delta,
    document_bytes_from_parts, encoded_bytes, student_ink_delta_keys, student_object_delta_keys,
    independent_ink_keys, rebase_disjoint_ink,
)


class DocumentDeltaTests(unittest.TestCase):
    def test_disjoint_ink_rebase_requires_complete_unchanged_id_proof(self):
        a = {"id":"a","kind":"pen","points":[{"x":0,"y":0}]}
        b = {"id":"b","kind":"marker","points":[{"x":1,"y":1}]}
        patch = {"set":{"preview":"old"},"items":{"upsert":[a]}}
        peer = {"items":{"upsert":[b]}}
        self.assertEqual(independent_ink_keys(patch,"a"),{"a"})
        self.assertEqual(rebase_disjoint_ink(patch,"a",[peer]),{"items":{"upsert":[a]}})
        self.assertEqual(apply_delta({"version":1,"preview":"new","items":[b]},rebase_disjoint_ink(patch,"a",[peer])),
                         {"version":1,"preview":"new","items":[b,a]})
        for history in (None,[{"items":{"remove":["a"]}}],[{"items":{"upsert":[a]}}],
                        [{"set":{"title":"changed"}}],[{"set":{"ink":[]}}]):
            self.assertIsNone(rebase_disjoint_ink(patch,"a",history))
        self.assertIsNone(rebase_disjoint_ink({"items":{"upsert":[a],"order":["a","b"]}},"a",[peer]))
        self.assertIsNone(rebase_disjoint_ink(patch,"b",[peer]))
        c = {"id":"c","kind":"pen","points":[{"x":2,"y":2}]}
        burst = {"items":{"upsert":[a,c]}}
        self.assertEqual(independent_ink_keys(burst,"c"),{"a","c"})
        self.assertEqual(rebase_disjoint_ink(burst,"c",[peer]),burst)
        self.assertIsNone(rebase_disjoint_ink(burst,"c",[{"items":{"remove":["a"]}}]))
        self.assertIsNone(rebase_disjoint_ink({"items":{"upsert":[a,c],"remove":["b"]}},"c",[peer]))
        ordered = {"items":{"upsert":[a,c],"order":["a","c"]}}
        self.assertEqual(rebase_disjoint_ink(ordered,"c",[peer],["b"])["items"]["order"],["b","a","c"])
        erase = {"items":{"remove":["a"]}}
        self.assertEqual(rebase_disjoint_ink(erase,"erase:1",[peer]),erase)
        self.assertIsNone(rebase_disjoint_ink(erase,"erase:1",[{"items":{"upsert":[a]}}]))
        edit = {"items":{"point_edits":[{"id":"a","count":1,"keep":1,"points":[]}]}}
        self.assertEqual(rebase_disjoint_ink(edit,"a",[peer]),edit)
        self.assertIsNone(rebase_disjoint_ink(edit,"a",[{"items":{"remove":["a"]}},{"items":{"upsert":[a]}}]))

    def test_ordered_erase_rebase_preserves_peer_layers_and_removals(self):
        fragment = {"id":"fragment","kind":"pen"}
        patch = {"items":{"remove":["old"],"upsert":[fragment],"order":["a","fragment","b"]}}
        peer = {"items":{"upsert":[{"id":"peer","kind":"pen"}]}}
        result = rebase_disjoint_ink(patch,"erase:gesture",[peer],["a","old","b","peer"])
        self.assertEqual(result["items"]["order"],["a","fragment","b","peer"])
        result = rebase_disjoint_ink(patch,"erase:gesture",[{"items":{"remove":["b"]}},peer],["a","old","peer"])
        self.assertEqual(result["items"]["order"],["a","peer","fragment"])
        self.assertIsNone(rebase_disjoint_ink(patch,"erase:gesture",[{"items":{"remove":["old"]}}],["a","b"]))
        self.assertIsNone(rebase_disjoint_ink(patch,"erase:gesture",[peer],["b","old","a","peer"]))
        self.assertIsNone(rebase_disjoint_ink(patch,"erase:gesture",None,["a","old","b"]))
        self.assertIsNone(rebase_disjoint_ink(patch,"erase:gesture",[],["a","old","b","unknown"]))
        self.assertIsNone(rebase_disjoint_ink({"items":{**patch["items"],"order":["a","fragment","unknown","b"]}},"erase:gesture",[],["a","old","b"]))
        self.assertIsNone(rebase_disjoint_ink(patch,"not-an-eraser",[peer],["a","old","b","peer"]))

    def test_concurrent_cut_lineage_is_not_disjoint(self):
        # A stale delta that creates a different random fragment of an
        # already-recut original cannot skip the client geometry rebase.
        a = {"id":"local-fragment","kind":"pen","inkRoot":"root","inkTrace":[0,0.3]}
        b = {"id":"remote-fragment","kind":"pen","inkRoot":"root","inkTrace":[0.5,1]}
        x = {"id":"other-fragment","kind":"pen","inkRoot":"other","inkTrace":[0,0.5]}
        patch = {"items":{"upsert":[a],"remove":["local-parent"]}}
        peer = {"items":{"upsert":[b],"remove":["remote-parent"]}}
        independent = {"items":{"upsert":[x],"remove":["unrelated-parent"]}}
        self.assertIsNone(rebase_disjoint_ink(patch,"erase:local",[peer]))
        self.assertEqual(rebase_disjoint_ink(patch,"erase:local",[independent]),patch)
        self.assertIsNone(rebase_disjoint_ink(patch,"erase:local",[{"items":{"remove":["root"]}}]))

    def test_student_ink_classifier_is_narrow(self):
        ink = {"id": "a", "kind": "pen"}
        self.assertEqual(student_ink_delta_keys({"items": {"upsert": [ink], "remove": ["b"]}}), {"a", "b"})
        self.assertEqual(student_ink_delta_keys({"items": {"point_edits": [{"id": "a"}]}}), {"a"})
        self.assertEqual(student_ink_delta_keys({"items": {"point_edits": [{"id": "sheet", "stroke_id": "a"}]}}), {"sheet"})
        self.assertEqual(student_ink_delta_keys({"items": {"upsert": [{"id": "sheet", "kind": "sticky", "stickerInk": []}]}}), {"sheet"})
        for delta in (
            {"set": {"title": "Changed"}, "items": {"upsert": [ink]}},
            {"items": {"upsert": [{"id": "a", "kind": "quiz"}]}},
            {"items": {"point_edits": [{"id": "a", "stroke_id": ""}]}},
            {"items": {"point_edits": [{"id": "a", "stroke_id": "b", "geometry": {}}]}},
            {"items": {"upsert": [{"id": "sheet", "kind": "sticky", "stickerInk": {}}]}},
            {"items": {"remove": [{}]}},
            {"items": {"upsert": [ink, ink]}},
            {"items": {"order": ["a"]}},
        ):
            self.assertIsNone(student_ink_delta_keys(delta))

    def test_student_object_classifier(self):
        item = {"id": "text", "kind": "text", "text": "lesson"}
        self.assertEqual(student_object_delta_keys({"items": {"upsert": [item], "remove": ["old"]}}), {"text", "old"})
        for invalid in (
            {"set": {"title": "Changed"}, "items": {"upsert": [item]}},
            {"items": {"point_edits": [{"id": "text"}]}},
            {"items": {"order": ["text"]}},
            {"items": {"upsert": [item, item]}},
            {"items": {"remove": [{}]}},
            {"items": {"upsert": [{"id": "я"*600}]}},
        ):
            self.assertIsNone(student_object_delta_keys(invalid))

    def test_split_size_matches_exact_utf8_serialization(self):
        for metadata in ({}, {"version": 1, "title": "Яков\\\n😀", "ink": [{"x": -0.00001}]}):
            for items in ([], [{"id": "a"}], [{"id": "a", "value": 10**20}, {"id": "б", "v": True}]):
                size = document_bytes_from_parts(metadata, sum(map(encoded_bytes, items)), len(items))
                self.assertEqual(size, encoded_bytes({**metadata, "items": items}))

    def test_native_roundtrip(self):
        old = {"version": 1, "items": [{"id": "a", "text": "first"}, {"id": "b"}], "subject": "math"}
        patch = {"remove": ["subject"], "set": {"title": "Новая доска"}, "items": {
            "remove": ["b"], "upsert": [{"id": "a", "text": "changed"}, {"id": "c"}], "order": ["c", "a"]}}
        self.assertEqual(apply_delta(old, patch), {"version": 1, "title": "Новая доска", "items": [{"id": "c"}, {"id": "a", "text": "changed"}]})
        self.assertEqual(old["items"][0]["text"], "first")
        for invalid in (
            {"set": {"version": 2}}, {"set": {"pilot_schema": 1}},
            {"items": {"order": ["a", "a"]}}, {"items": {"remove": ["b", "b"]}},
            {"items": {"upsert": [{"id": "a"}, {"id": "a"}]}},
        ):
            with self.assertRaises(ValueError):
                apply_delta(old, invalid)

    def test_compact_ink_suffix_roundtrip_and_missing_base(self):
        points = [{"x": i / 10, "y": i % 5} for i in range(200)]
        ink = {"id": "ink", "kind": "pen", "x": 10, "y": 20,
               "width": 25, "height": 10, "points": points, "createdBy": "teacher"}
        base = {"version": 1, "items": [ink, {"id": "other"}]}
        edit = {"id": "ink", "count": 200, "keep": 199,
                "geometry": {"x": 9, "y": 18, "width": 27, "height": 12},
                "points": [{"x": 0, "y": 0}, {"x": 1, "y": 1}]}
        delta = {"items": {"point_edits": [edit]}}
        expected = {**ink, **edit["geometry"], "points":
                    [{"x": round(p["x"] + 1, 2), "y": p["y"] + 2} for p in points[:199]] + edit["points"]}
        self.assertEqual(apply_delta(base, delta)["items"], [expected, {"id": "other"}])
        self.assertEqual(base["items"][0], ink)
        self.assertLess(encoded_bytes(delta), encoded_bytes({"items": {"upsert": [expected]}}) // 10)
        for invalid in ({**edit, "count": 199}, {**edit, "keep": 201},
                        {**edit, "points": [{"x": True, "y": 0}]}, {**edit, "id": "other"}):
            with self.assertRaises(ValueError):
                apply_delta(base, {"items": {"point_edits": [invalid]}})
        with self.assertRaises(ValueError):
            apply_delta({"version": 1, "items": []}, delta)
        with self.assertRaises(ValueError):
            apply_delta(base, {"items": {"point_edits": [edit], "remove": ["ink"]}})

    def test_sticker_point_suffix_preserves_other_ink(self):
        a = {"id": "a", "kind": "marker", "points": [{"x": .001, "y": .002}], "weight": .1}
        b = {"id": "b", "kind": "pen", "points": [{"x": .3, "y": .4}]}
        item = {"id": "note", "kind": "sticky", "stickerInk": [a, b], "text": "note"}
        base = {"version": 1, "items": [item]}
        edit = {"id": "note", "stroke_id": "a", "count": 1, "keep": 1, "points": [{"x": -.1234567, "y": 1.2}]}
        result = apply_delta(base, {"items": {"point_edits": [edit]}})
        self.assertEqual(result["items"], [{**item, "stickerInk": [{**a, "points": a["points"] + edit["points"]}, b]}])
        self.assertEqual(item["stickerInk"], [a, b])
        with self.assertRaises(ValueError):
            apply_delta(base, {"items": {"point_edits": [{**edit, "stroke_id": "erased"}]}})

    def test_history_is_bounded_and_gap_safe(self):
        history = DeltaHistory()
        delta = {"set": {"title": "hello"}}
        history.remember("board", 2, delta)
        history.remember("board", 4, delta)
        self.assertEqual(history.chain("board", 4, 4), [])
        self.assertIsNone(history.chain("board", 1, 4))
        history.remember("board", 3, delta)
        self.assertEqual(history.chain("board", 1, 4), [delta, delta, delta])
        compact = {"items": {"point_edits": [{"id": "a"}]}}
        history.remember("board", 3, delta, compact)
        self.assertEqual(history.chain("board", 1, 4), [delta, delta, delta])
        self.assertEqual(history.chain("board", 1, 4, True), [delta, compact, delta])
        self.assertIsNone(history.chain("other", 1, 4))
        for i in range(MAX_HISTORY_ENTRIES + 1):
            history.remember("board", i + 10, {"set": {"text": "x" * 50000}})
        self.assertLessEqual(history.size, MAX_HISTORY_BYTES)
        self.assertLessEqual(len(history.entries), MAX_HISTORY_ENTRIES)
        self.assertIsNone(history.chain("board", 1, 4))

    def test_draw_rebase_chain_has_separate_bounded_proof_window(self):
        history = DeltaHistory()
        for rev in range(343,353):
            history.remember("board",rev,{"items":{"upsert":[{"id":str(rev),"kind":"pen"}]}})
        self.assertIsNone(history.chain("board",342,352,True))
        chain = history.chain("board",342,352,True,independent_draw=True)
        self.assertEqual(len(chain),10)
        self.assertEqual(rebase_disjoint_ink({"items":{"upsert":[{"id":"guest","kind":"marker"}]}},"guest",chain),
                         {"items":{"upsert":[{"id":"guest","kind":"marker"}]}})
        self.assertIsNone(history.chain("board",336,353,True,independent_draw=True))
        history.entries.pop(("board",347))
        self.assertIsNone(history.chain("board",342,352,True,independent_draw=True))
        for rev in range(343,353):
            history.remember("large",rev,{"items":{"upsert":[{"id":str(rev),"kind":"pen","data":"x"*110000}]}})
        self.assertIsNone(history.chain("large",342,352,True,independent_draw=True))


class InkHistoryLoadTests(unittest.IsolatedAsyncioTestCase):
    async def test_dense_eraser_history_matches_styles_in_linear_work(self):
        from board_history import ink_history_group
        from uuid import UUID
        actor = UUID("00000000-0000-4000-8000-000000000001")
        gesture = "erase:00000000-0000-4000-8000-000000000002"
        reads = 0

        class CountedStroke(dict):
            def get(self, key, default=None):
                nonlocal reads
                if key in ("kind", "color", "weight"):
                    reads += 1
                return super().get(key, default)

        size = 1000
        sources = [CountedStroke(id=f"source-{i}", kind="pen", color=f"#{i:06x}", weight=2) for i in range(size)]
        fragments = [dict(id=f"fragment-{i}", kind="pen", color=f"#{i:06x}", weight=2, createdBy=str(actor)) for i in reversed(range(size))]
        untouched = {"id":"shape","kind":"shape"}
        base = {"version":1,"items":[untouched,*sources]}
        def candidate_and_patch(items):
            return ({"version":1,"items":[untouched,*items]},
                    {"items":{"remove":[s["id"] for s in sources],"upsert":items}})
        candidate, patch = candidate_and_patch(fragments)
        # Full in-memory originals require no database lookup.
        self.assertEqual(await ink_history_group(None,"board",{"id":actor},base,candidate,patch,gesture),
                         str(actor)+":"+gesture)
        self.assertLess(reads, size*8, "Style matching must not perform a source × fragment scan")
        for change in ({"color":"#ffffff"},{"weight":3},{"createdBy":"other"},{"id":"source-0"}):
            bad = [*fragments[:-1],{**fragments[-1],**change}]
            candidate, patch = candidate_and_patch(bad)
            self.assertIsNone(await ink_history_group(None,"board",{"id":actor},base,candidate,patch,gesture))
        # Unhashable legacy JSON must retain exact old comparison semantics.
        sources[0]["color"] = ["legacy"]
        fragments[-1]["color"] = ["legacy"]
        candidate, patch = candidate_and_patch(fragments)
        self.assertEqual(await ink_history_group(None,"board",{"id":actor},base,candidate,patch,gesture),
                         str(actor)+":"+gesture)

    def test_long_lesson_revision_cache_stays_bounded(self):
        # Equivalent event volume to a 90-minute lesson at six checkpoints
        # per second. Deterministic stress, not a wall-clock duration claim.
        history = DeltaHistory()
        for version in range(1,32401):
            board = "teacher" if version % 2 else "student"
            # Board-local versions remain consecutive across interleaved writes.
            revision = (version+1)//2
            delta = {"items":{"upsert":[{"id":f"{board}-{revision}","kind":"pen","points":[{"x":revision,"y":0}]}]}}
            history.remember(board,revision,delta)
            if version % 1000 == 0:
                self.assertLessEqual(history.size,MAX_HISTORY_BYTES)
                self.assertLessEqual(len(history.entries),MAX_HISTORY_ENTRIES)
        for board in ("teacher","student"):
            chain = history.chain(board,16192,16200)
            self.assertEqual(len(chain),8)
            self.assertEqual(chain[-1]["items"]["upsert"][0]["id"],f"{board}-16200")
            self.assertIsNone(history.chain(board,1,2))
        self.assertEqual(history.size,sum(entry[2] for entry in history.entries.values()))


if __name__ == "__main__":
    unittest.main()
