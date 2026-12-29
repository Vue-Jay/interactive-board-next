# Beget: Legacy comparison and first optimization (29 December 2026)

Test-only branch `test/beget-legacy`, base `67e1982` plus `10bf8fe`.
The Publisher's `VITE_LEKTRUS_KEEP_TRIAL_ORIGIN=true` build pauses native board creation; the native gateway remains enabled. Existing vNext boards (including area-mask histories) retain their writer. Do not publish this branch to Amvera, change DB schema, or convert existing boards just to benchmark.

## Live observation

On Beget, two separate administrator-owned boards were used: same 48 px marker and 16 px partial eraser at 100% zoom. Both had 12 original horizontal strokes and 55 erase sweeps; Legacy removes the affected full-width cross-section, so the first edge sweeps removed most of the strokes and 12 extra strokes were drawn to continue the remaining workload. User explicitly chose to retain this Legacy eraser behavior on 29 Dec. Do not introduce the vNext area masks into Legacy.

* vNext before switching: 568 cut_sweep operations, 110 sent/acknowledged/retired batches, final head 615, no archive capacity refusal. Early erase server mean submit 11.2 ms; dense second window 46.7 ms. One 4403 close followed by resume 1.51 s later; exact cause not identified. Do not infer this is a code bug solely from the close reason: the trial IP access list also blocked the cloud browser in the later test.
* Legacy: `vnext_state: null`, 297 final document revision. Most sampled normalized server saves took 5–10 ms; version 220 took 83 ms (74 ms prune), version 260 took 123 ms (112 ms prune). In four active rendering windows, max frame intervals 250/517/233/333 ms. Two `1001` reconnect diagnostics and 185 dropped client journal rows; the browser was temporarily denied by the trial IP access list. No comparable peer or physical display timings, so the two tests do not establish end-to-end speed superiority.

## Candidate: move history pruning out of the continuous-ink save transaction

The exact retained-history coverage SQL remains unchanged. Ordinary saves keep their synchronous retention behavior; grouped ink checkpoint saves schedule one coalesced cleanup after commit, on the existing background worker. It reads a committed snapshot, takes no board-writer lock, skips locked history rows, and uses bounded lock/statement time. The history list and restore access still enforce the same quotas, and all retained checkpoint chains are preserved. No schema change. The in-memory pending queue and hard per-board revision/row bounds fall back to the original synchronous path when the worker cannot keep up. A process restart can leave extra retained rows until a subsequent cleanup; it cannot drop an accepted operation or erase history based on time/disconnect.

Tests on disposable PostgreSQL 17.12 cover a held worker, grouped drawing, concurrent board-row lock, restore of retained checkpoints, post-prune write and queue coalescing/bound. The existing guest/history API suite is also required. A separate benchmark compared the original correlated range SQL against a single-pass window rewrite; although that improved several small cases, it regressed some long histories. It was not adopted. The candidate reduces hot-path contention by scheduling the original query off the writer path instead of changing its coverage.

UI: the administrator visibility toggle reuses the ordinary 34 px top-bar button and theme, shared eye/eye-off icon, and active accent. Semantics and presence permissions remain unchanged.

After publishing this test branch, verify new boards are Legacy (`vnext_state: null`), repeat the workload and compare `history_prune_ms`, server save times, client ACK/long frames and revision waits. Test teacher/student simultaneous drawing and erasing and reconnect with the same actual data. A successful local suite does not establish Beget latency or touch acceptance.

Observed local results: PostgreSQL 17.12 integration (47 passed, including nine guest/history tests); TypeScript/Vite production build passed; eraser regression suite passed; realtime suite 40/40 passed after updating its pre-existing SVG marker-opacity assertion to accept the optional mask attribute already present in the base branch. No geometry change. `git diff --check` passed.

## Direction after the Beget trial

Owner decision: Legacy remains the editor architecture for further development on Beget. Fix its specific latency, correctness and stability defects in place; do not propose a replacement engine or migration to solve a performance regression. Preserve the existing full-thickness partial cut and all participant rules. Validate teacher/student and teacher/guest separately; a solo eraser test is not a collaboration acceptance. Accumulate coherent, measured fixes first, then run one relevant regression batch rather than repeating unchanged full suites.

Beget build `3b60ea2d` (57acf8b): 24 marker strokes and 55 erase sweeps, revision 297→460, no visible crash. Eight server ink-save samples: 3–23 ms, median 6.5 ms, prune 0 ms; earlier samples included 83/123 ms with 74/112 ms synchronous prune. Client active-frame maximum 283 ms and sampled ACK max 473 ms remained. Initial HTTP fallback and later socket recovery were observed; individual samples are not a physical pointer-to-peer benchmark.

An independent PostgreSQL 17/Chromium development-build run of the first frame-batching change verified 120 simultaneous teacher/student motions, early peer raster, foreign stroke erase including delayed extension, filled sheets, content/drag, and durable convergence. The dense guest test (2,685 existing strokes, 150 motions per participant, guest journal accepted) passed. Dual-session undo/redo, network loss and reload passed the principal scenario; a later extended scenario was interrupted by a disposable local DB process collision, so the entire suite is not green. The 300-second impaired test retained all 48 strokes, but **failed** the existing p95<1000/max<1500 ms budget: p95 1534.2, max 2309.3, median 1067.6 ms. Input dispatch median 447.9 ms, post-dispatch median 611.5 ms, proxy extra delay p95 268 ms; therefore these measurements include substantial harness time. Do not equate them with a VPS RTT or reduce the acceptance threshold.

## Second optimization packet

1. Reuse the existing exact immutable-snapshot fingerprint cache in incoming dirty checks and own-ACK comparisons; on 2,685 synthetic unchanged strokes and 30 one-stroke changes, a Node VM microbenchmark produced identical hashes (12,916 ms uncached vs 1,337 ms cached, under concurrent local work). This is only an operation benchmark, not an end-to-end speed claim.
2. Avoid forcing an extra synchronous React commit on the eraser animation frame and same-account receive echoes. All model updates, permission validation, checkpoint, merge, actual foreign revision priority and pointer-up finalization remain. No echo is discarded on author identity alone.
3. On early stroke splitting, reuse spatial spans of unchanged prefix/suffix rather than rebuilding the entire sorted raster index just because z-order positions shifted. Preserve exact ordering and geometry; broad edits still use the full rebuild.
4. Allocate eraser results only on real geometry changes; skip permission checks for distant non-rotated ink, avoid the separate whole-board sticker array unless a sticker actually changes, and use the growing tail fast path where the active ink is the last ordinary item.
5. Journal slow eraser geometry, frame, finish and Canvas paint phases separately, so the next live measurement distinguishes work from network acknowledgement. Canvas timing is synchronous CPU submission, not physical GPU presentation.

No schema migration, no changed eraser geometry, no production deployment. Publish only test branch and then compare the same actual user workload. Keep remaining performance work open until measured.

The shifted-index regression confirms zero geometry reads for the untouched suffix and exact query/z-order equivalence. A separate 10,000-stroke, 30-update CPU microbenchmark was approximately neutral (345 ms full rebuild vs 351 ms shifted update); do not claim a measured end-to-end speedup from this optimization alone.

Final packet local checks: eraser regressions, 40/40 realtime tests, shifted spatial index and hot-path suites, the focused eraser handler test, and the PostgreSQL journal event round-trip passed. The first compilation detected a missing TypeScript narrowing after the new eraser bounding-candidate helper; its return value is now an explicit type guard with unchanged runtime behavior. The final publication decision must use the actual build result, not these unit tests alone.
