# Lektrus regional resilience: single-region foundation

Status: preparation only. Production remains Moscow-1, one application replica,
one Uvicorn worker, current PostgreSQL and persistent /data. No extra resources,
DNS changes, replication or automatic failover are enabled.

## Implemented foundation

- GET /api/v1/ready is a bounded, uncached readiness signal, separate from the
  existing connectivity endpoint. It requires a reachable writable PostgreSQL
  server (not a recovery/read-only replica) and an accessible private attachment
  directory. It does not disclose credentials/paths or modify data.
- The Amvera entrypoint prepares storage, starts the private API, waits for
  readiness before binding the public port through Caddy, and logs startup
  milestones and unexpected child exits. This makes startup failures observable
  and prevents a static homepage alone from marking an uninitialized API ready.
- Existing CI builds the actual Amvera image, verifies readiness before serving
  and checks that persisted attachments remain available after replacement.

Readiness is not a distributed leadership lease, a write/replication durability
test or proof that all attachments exist. A full disk can still fail writes.
The current production configuration, domain, account roles, database schema,
JWT secrets and user files are unchanged.

## Before enabling overlapping replicas or zeroDowntime

Amvera zeroDowntime may temporarily run multiple application instances. Do NOT
enable it yet: current board socket listeners and delta history live in-process;
background guest cleanup, Telegram polling, release mirror and rate limits may
also run independently. A second healthy instance is not automatically safe.

1. Audit process-local state, background tasks, presence, permission revocation,
   revision history and reconnect semantics. Use PostgreSQL as the authoritative
   store, with a durable revision log/outbox and bounded replay on reconnect;
   use an inter-instance notification channel for live hints, never as the only
   source of committed data. Separate or fence singleton background workers.
2. Implement and test shared or replicated private asset storage, immutable
   public bundles, cache retention and atomic attachment metadata/blob handling.
   Do not assume a second /data mount contains the first region's files.
3. In an isolated test environment run two instances, two browsers on different
   instances, mixed versions during deploy, simultaneous ink/erase/undo,
   reconnect, permissions and interrupted saves. Verify actual pixels and
   persistence, not just health responses. Only then enable overlapping deploys.
4. Introduce a private standby in a second region/provider only when explicitly
   authorized, with compatible secrets and release versions. Keep one writable
   DB primary; arrange replication and backup/restore drills. Require fencing
   (no dual writers) before promotion. Measure replication lag and attachment
   completeness. Define RPO/RTO from actual drills, not promises.
5. Use an independent health-aware traffic router with hysteresis and manual
   override. Route the canonical lektrus.ru only to a fenced active region;
   readiness alone cannot authorize promotion. Keep websocket reconnection,
   pending local edits and exact revision recovery safe across the switch.
6. Simulate region outage, stale/failed standby, database failover and failback.
   Verify account/session continuity, no lost acknowledged changes within
   measured RPO, attachments and one authoritative writer. No automatic failback
   without validation.

During the announced Moscow-1 startup incident (2026-12-05), do not merge
deployment-affecting PRs into main, restart, or change replica count until
provider recovery is confirmed. Never merge the obsolete rollback PR #485
merely because checks pass. This preparation stays in a separate branch.

Provider docs: https://docs.amvera.ru/applications/configuration/config-additional-settings.html
