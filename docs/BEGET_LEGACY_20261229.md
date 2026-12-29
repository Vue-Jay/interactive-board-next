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
