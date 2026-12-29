# Beget: reversible vNext retirement preparation

Scope: `test/beget-legacy` only. Runtime baseline `e0eee72`; remote `994d987`
adds the contour test and acceptance notes, not runtime changes. This document
and inventory do not authorize any database access or deletion on a real
installation. Never use them on Amvera/main or change production settings.

## What the pause does (and does not do)

- In a Beget trial Docker build, `VITE_LEKTRUS_KEEP_TRIAL_ORIGIN=true` becomes
  `LEKTRUS_INK_VNEXT_PAUSE_NEW_BOARDS=true`. `app.create_board` already creates
  normal Legacy, `board_history.can_create_snapshot` already blocks new native
  copies and file replacement. `LEKTRUS_UNIFIED_BOARD_ONLY` must be false.
- `LEKTRUS_INK_VNEXT_NEW_BOARDS=true` currently has **two** roles: prospective
  creation and existing native/persistent import gateway. Changing it to false
  is **not** a rollback; previously frozen boards would be inaccessible. Keep
  both gateway and the existing schema while any such board is restorable.
- Admin migration could bypass the creation pause when
  `LEKTRUS_ADMIN_MIGRATION_ENABLED=true`. The guard stops forward preflight,
  preparation/clearance and activation (including a previously valid clearance
  and explicit test cutover), and the admin lists tell the UI to hide forward
  controls. Opening, journal, existing native/imported board transport and
  previously supported reverse migration remain intact.

## Where vNext remains coupled

| Path | Dependencies that must survive until retirement is proven |
| --- | --- |
| Entry and catalogue | `server/app.py` document entry returns writer admission; refuses stale frozen Legacy source. `src/App.tsx`, `applicationInkEntry.ts`, `controlledWriterEntry.ts` choose guarded legacy, native/imported/observer or rollback entry. Admin marker is presentation only, not a deletion decision. |
| Existing board writes/read | `server/ink_application_gateway.py`, `ink_socket.py`, `ink_journal.py`, native objects/motion/metadata, snapshots/history; `NativeAuthorityBoard`, `BoardInkPilotApp`, `BoardInkObserverApp`, `AuthorityLiveInk`, `inkVNext*`, `boardAppAuthority*`. `BoardApp` is shared with Legacy. Removing shared abstractions by filename is unsafe. |
| Permissions, images, approvals | `server/assets.py`, `board_templates.py`, `app.py` attachment and presence routes, `board_history.py`, `ink_role_policy`; old and native paths share access checks, billing, and actual files. Do not remove all `ink_*` modules or shared Legacy ink/sync tests. |
| Durable schema | `server/schema.py` installs `experimental_sql/ink_journal.sql` and `ink_protocol_fence.sql` only via versioned installer. `boards.ink_vnext_native`, `ink_vnext_legacy_frozen`, `ink_vnext_pilot_epoch`; stream, strokes, geometry, chunks, operations, receipts, numbered queues, guards, imports, ordering, object poses, staged rollback and Legacy grants. Fences on board documents/items/assets/approvals protect against dual writers. Normal migrations 208–212 contain preparation/assets/clearance/admission/metadata. Never rewrite applied migrations or drop fences to force entry. |
| Reverse/recovery | `admin_migration_rollback.py` only supports admitted **imported** boards, not a new native board. It atomically projects current journal, retains original source/history and releases a **scoped** Legacy grant with a new epoch. `rollback_grant_required` still depends on runtime/schema. Native recovery is a separate, explicitly fenced lifecycle. `InkRetainedRecoveryMenu` and IndexedDB `lektrus-ink-vnext-outbox` can contain unsent actions specific to account/board/writer/epoch; server inventory cannot see them. |

## Read-only inventory (not a deletion script)

`server/vnext_retirement_inventory.py` requires an explicitly approved separate
read-only database connection in `LEKTRUS_VNEXT_INVENTORY_DSN`, an **exact**
owner UUID, test-environment label, independently confirmed DB name, DB server
IP and port. It never uses the application's ambient `DATABASE_URL`. The
query runs on a read-only repeatable-read transaction, checks actual connection
identity and schema, and uses `WHERE b.owner_id=$1`. No drawings, title, email,
other owners, payloads, attachment names, or credentials are returned. The
label is caller-attested, not proof of environment: verify identity separately.

Safe example for a disposable database (replace placeholders only after the
scope is independently approved):

```sh
python server/vnext_retirement_inventory.py --environment isolated-test \
  --owner <confirmed-owner-uuid> --expect-db <confirmed-database-name> \
  --expect-server-address <confirmed-db-server-ip> --expect-server-port <port>
```

The classification uses `ink_writer_admission.writer_admission`, with native
marker, frozen/epoch, stream mode/head, imported baseline, mixed order, staged
release, source-version agreement and the pose-index checkpoint. Native board
creation sets `native=true`, `frozen=true`, `epoch=1`, stream mode
`isolated_test`, seeded source document and order; the normal `board_documents`
row is a frozen baseline and can be empty even when there is valuable work.
No content inference from title/date, `is_pilot` or document emptiness.

- `native_vnext_review`: coherent native-only storage, never auto-delete.
  `owner_only_review` is an additional conservative hint: no current other
  members, foreign asset author or foreign retained ink actor seen. It cannot
  prove nobody ever participated, and cannot see client-only pending work.
- `legacy`: no active/frozen authority, no inconsistent auxiliary metadata.
- `imported_or_transition`: existing Legacy source converted or staged,
  suspended or rollback-grant route. Exclude from native-only deletion.
- `unknown_*`: missing/inconsistent information; stop retirement for review.
- Include **trashed** boards. They still have restorable history and assets.

## Required separately reviewed retirement steps

1. Keep the pause and backwards-compatible gateway. Obtain owner-scoped
   inventory only from explicitly approved Beget test database access; verify
   environment, exact owner UUID and every listed ID. No production query.
2. If the owner chooses deletion, review the exact native-only IDs, ownership,
   attachments, membership/guest/pending approval and client outbox/recovery
   first. Back up the DB and associated assets and verify restore against an
   isolated instance. An archived or previously imported board is excluded.
   Query identity/membership again immediately before any separately approved
   owner-only operation; do not act from stale inventory.
3. For confirmed native test boards only, prefer the existing owner API
   `DELETE /api/v1/boards/{id}` (only sets `deleted_at` and is reversible via
   `/restore`) over raw SQL. **No deletion is performed by this work.**
   Permanent deletion is distinct; current API requires exact title, cascades
   associated DB rows and deletes files after commit. Do not invoke that
   endpoint or remove board data/schema/asset directories without explicitly
   approved IDs, data/export decisions and restore evidence. Trash is still
   restorable and cannot count as absence for gateway retirement.
4. Disable the old runtime only after a separately approved **whole test
   environment** inventory demonstrates that no restorable board needs native,
   imported/transition/recovery entry, including other owners and trash; all
   clients' pending vNext queues are preserved/exported. Single-owner inventory
   is not that proof. Validate no data-free fallback occurs, test Legacy
   creation, roles, attachments, all tools, live sync and rollback on a copied
   DB. Keep an immediately usable prior version and backups.
5. Physically removing the vNext source, schema and recovery readers is a
   later separately scoped change, with import/reference and workflow audit.
   Do not delete the whole `ink_*` tree or historical migrations. No edits to
   main/production, no new migration/cleanup automation.
