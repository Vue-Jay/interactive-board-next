# Beget: release and data isolation contract

Effective after the verified 2026-12-31 cutover.

| Purpose | Branch | Web origin | Data scope |
| --- | --- | --- | --- |
| Production | `main` | `https://lektrus.ru` | real service; separate production DB and assets |
| Test | `test/beget-legacy` | `https://lectrus.ru` | independent disposable QA DB and assets; may run ahead of production |

## Release

1. Check actual remote HEADs and relevant CI, create a candidate from the current baseline. Implement and verify on disposable local data; one scoped batch of CI rather than repeated unrelated jobs. Keep historical archive data intact.
2. Non-force push only the verified candidate to the test branch. Manager must target the exact test SHA; verify deployed build, HTTPS/API ready, and full/relevant QA with teacher, registered student and guest. Do not infer publication from a GitHub push.
3. Promote to `main` only after successful candidate checks and explicit production promotion. Before publication verify exact branch, SHA, build provenance, separate production identity, backup availability, and rollback plan. Desktop/web Manager must target production explicitly; test publication can never affect the production root or its database.
4. Check live readiness, web build, real login/board access, and relevant post-publication tests. Android channels remain distinct; stable package `ru.lektrus.board`, test package `ru.lektrus.board.beget`. Verify actual APK downloaded by its own site, checksum and expected signer. Never publish test APK to production; preserve previous supported update.
5. The previously used Amvera application/webhook are stopped and retained only as fallback. DNS/API, release identity and source data are separate. Do not restart or redirect to the stale old database after production has received new writes; recovery requires a fresh consistent reverse transfer and a verified decision.

## One-way data snapshot (not code synchronization)

Test code is allowed to be newer. A user-triggered snapshot may replace test data with a consistent copy of production only after a private test access policy, exact scope validation, backup, read-only production export, referenced asset validation, removal of credentials/sessions/integrations, staged migration under the test code and strict test-only swap. Synthetic QA login belongs to the test scope. Never copy back into production, point two domains to one DB, or publish real private learning material to an open test service. The Web/Desktop Manager gate must fail closed if the exact backend, private ingress or rollback preflight cannot be verified. No routine data refresh without the user's explicit one-way request.

Production exports must remain private and encrypted/access-restricted. No secrets or database dumps in chat or public logs. Preserve the pre-cutover source and off-host backup; verify local recovery before removing any fallback.
