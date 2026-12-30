# Retirement of the vNext editor — first safe removal package

Base: `fe621f65debe6d8d7bc808a343255174414498c3`. This is a local candidate, not deployment approval.

## What changes

- New and existing ordinary boards use the Legacy editor; removed native editor mounts, pilot selectors, migration administration UI, and public native entry/metadata/presence/socket/history/replace/snapshot routes. Native creation and gateway startup cannot be reactivated with stale environment flags.
- The administrator API inventory still exposes historical engine markers for archive identification; the ordinary admin UI no longer shows engine selectors or labels. Normal board/role/trash/restore operations are retained. The old migration deep link opens the Boards tab, not a dead screen.
- An archived native/frozen board fails closed on ordinary document reads and writes, including version-only reads, rename, native socket admission, upload, template operations, pairing and attachment decisions. Its database representation is never converted silently to a writable Legacy document. Old imports cannot be reactivated.
- Retained legacy recovery admission for an already released native archive with a scoped grant. This is not a native writer, does not create boards, and does not change archive state. Other retired recovery tooling must be run only against a backup restored in isolation using the historical release.
- This change does not drop tables, mutate existing archive rows, edit applied migrations, or modify existing SQL constraints. The opt-in historical schema installer is deliberately retained; use an isolated copy of the exact old release for archive recovery. Do not remove archive assets or restore an old release into the live service without separate validated backup/recovery steps.

## Code physically removed / separated

Deleted `src/AdminBoardMigrationPanel.tsx`, `src/ApplicationInkBoard.tsx`, `src/NativeAuthorityBoard.tsx`. Moved former isolated pilot UI fixtures `BoardInkPilotApp.tsx`, `BoardInkObserverApp.tsx`, `ControlledWriterScreen.tsx` out of production source into `tests/fixtures/archive-vnext`. Deleted old HTTP/WebSocket routes, native upload/reservation and template-copy branches, and old native attachment registration and presence merge from production handlers. The packaged runtime smoke no longer treats a native application as a supported user journey.

Historical integration tests dependent on public native endpoints belong to the exact historical release, not to ordinary Legacy acceptance. Retained Legacy browser shards, ordinary API tests, and introduced explicit retirement tests covering retired routes, stale enabling environment flags, ordinary create/write/read/authorization, and archive retention across trash/restore.

## Still to dismantle (not a claim of full source deletion)

The current source retains a shared `BoardApp.tsx` implementation containing 372 references to `authorityEditor`, 32 `src/inkVNext*.ts` modules and 92 server `ink*.py` modules (including shared geometry/recovery and historical test utilities). Some old authority paths remain in the BoardApp bundle because the pooled Legacy implementation still contains branches and types. They are no longer reachable through any normal application route, but the code is not all physically removed. Remove these branches by extracting shared geometry, assets and role/persistence helpers, then removing test-only authority entry points; do not delete modules based on their names. Historical SQL and archive records should remain untouched even after source removal.

The production service no longer starts or registers an operation gateway. Old gateway modules and lower-level offline writer/recovery tools remain in the repository to keep historical regression fixtures and maintain recovery evidence; isolating them outside the shipped package is a subsequent package. The old release SHA retains the complete executable source and historical acceptance suite.

## Evidence

- TypeScript app and Vite self-hosted web build pass; generated production chunks include BoardApp but no separate pilot/authority/migration editor chunks.
- Chromium real browser fixture smoke: ordinary Legacy admin inspection, all seven admin tabs at five widths, guests and profile, no native API or mutations.
- Role/permissions preview contract: 96 scenarios pass.
- Local disposable PostgreSQL 16.2 broad ordinary API suite: 138 passed. This run preceded the final native upload/attachment/pair removal, which is independently retested: 37/37 ordinary API/asset/retirement tests and 5/5 final targeted admin/pair/retirement tests pass.
- No production database, remote Git branch, deploy or real user account has been modified. Physical-device Android and production acceptance remain out of scope.

## Second package: physical archive relocation

An import-closure audit from the normal web entry point identified 22 more old-only client modules, now physically relocated to `tests/fixtures/archive-vnext`. This includes the controlled writer entry, standalone surface/renderer, mixed slots/baseline/order, and old raster/PDF preview adapters. Their historical tests read the relocated modules; 24/24 affected fixture scripts pass after two historical VM loaders were corrected to resolve real dependencies. These modules are neither app TypeScript input nor normal web bundle entry points.

The old server gateway implementation, pilot gateway and native replace logic now physically reside in `server/retired_vnext`; the top-level module COPY of both server images excludes this directory. The old gateway unit suite remains explicitly accessible through pytest (55/55 pass), but the production app imports none of them. Historical standalone scripts that need them should be run only on the previous release or with explicit archive PYTHONPATH in a disposable environment. The active server routes, SQL and data rules are unchanged by this relocation.

Remaining source cleanup: the shared BoardApp authority branch, shared type imports and old recovery/export helpers should be detached. Do not equate old module names with active execution.


## Third/fourth package: the remaining application paths removed

Board creation/import/template initialization no longer has a native writer switch or native-created response flag. The shared BoardApp has been specialized to its Legacy path; the old authorityEditor parameter, mount, native render/motion/gesture/history/metadata/attachment commands and private routes have been removed. Shared Legacy persistence, role and membership fences, undo, table/study/scalar draft protection, attachment handling and geometry remain. The actual source import closure from main includes zero inkVNext/inkPilot/authority modules. Further 35 old-only modules have been relocated to historical fixtures. Shared Legacy motion playback and ordinary PDF handling were extracted rather than removed.

The only historical protocol identifier in the built JS is the **original IndexedDB database name** in a separately extracted read-only recovery/export helper. This is intentionally retained to let an authorized recovered-board user export unsent historical operations; it exposes no transport, writer, or replay. It reads unchanged historical scoped storage, and no document/asset records were touched. All public retired routes and old switches are gone. Historical SQL/migrations remain intact and lower-level offline recovery code can still inspect an isolated archive; the 3 actual gateway modules are outside the shipped Python directory.

The old native-only browser test's ControlledAuthorityBoard fixture is no longer a valid current-release entry point. Use the exact historical base SHA for reproducing that old editor. The current Verify workflow retains all ordinary browser and collaboration assertions, and adds a retired-entry source check; the API workflow retains ordinary Legacy browser shards, ordinary API/assets/roles, database fence/recovery tests, and current retirement acceptance. The old operation engine's indexed-motion test already failed on the historical base; this is not silently described as a current Legacy success.

Current evidence: exact TSC exit 0; Vite 7.61s, generated bundles contain no retired route or authority mount. Legacy role, background, individual tool isolation, undo, authorship, image crop, scalar CAS/modal draft, subject conflicts, attachments, collaborative editor, pointer interaction and runtime hotpath/asset queue contracts pass. The stale image cache VM test harness omitted actual path/backend dependencies; fixtures were corrected, preserving real queue/bounds/hash/abort/decoder assertions. Historical pure JS fixture scripts in Verify pass on relocated modules. Browser smoke on current and baseline both reaches grid/lasso/resize/sticker tests successfully and then fails the identical touch coordinate double-tap scenario; it is a confirmed pre-existing defect, not hidden. Separate repair is required before full browser green.

Final safety package treats incomplete native-only or frozen-only board markers as archived (denies ordinary entry/save/rename/uploads and socket admission, while leaving verified rollback grants intact). Packaged CI smoke preserves default launch, old enabling flag restart, three PNG assets and nine image objects, authenticated Legacy WebSocket presence/cleanup; isolated final PG16 suite passed 71/71 including incomplete markers; actual Docker CI has not yet been run in this local checkout.

## Final browser and integration evidence

Separate test-harness fixes preserve actual pointer hit testing and measure the transient notification opacity in the browser rather than through an unreliable outer polling cadence. The runtime coordinate double-tap uses the actual input-event timestamp. Full headless Chromium release smoke on `849917c` passed including real coordinate entry/touch, drawing and erasing/Undo, images, chart, curated subjects, and all four mobile landscape layouts.

The combined tree adds the corrected isolated Android channel link tests, chart-conflict draft acceptance test, and the narrow first-ink-on-empty-sticker fix. Missing `stickerInk` is treated as an empty list only when the field is absent: malformed/null, overwritten geometry, role violations and overlapping deltas remain rejected. The exact combined tree passed a disposable authenticated PostgreSQL/FastAPI regression and 13 pure sticky proof tests. No production rows were changed.
