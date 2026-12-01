# Android update policy

The regular Android application checks the public endpoint
`GET /api/v1/mobile/android-update` before login on launch, when returning to
the workspace after a while, and on demand in Settings. Browser/PWA, iOS and
isolated offline QA builds do not use this APK prompt.

The server caches the official public GitHub releases for five minutes, ignores
drafts/prereleases and incomplete/foreign assets, and returns the exact tagged
APK URL, size, latest version and minimum supported version. Routine checks use
the small latest-release API response; if it fails, the public GitHub latest
download redirects are an independent fallback. HEAD requests verify that both
official assets exist at the same valid Android tag, without downloading the APK.
A release becomes visible automatically after the existing permanent-signing and
login-smoke publication job succeeds.

Temporary GitHub fetch failures retain the last verified release and are
retried after one minute. On a cold start during an outage, the catalog can
offer the checked-in, previously verified signed release (1.0.4710) until the
live catalog recovers. Requests wait at most five seconds for the shared
refresh, which continues in the background if necessary. A successful empty catalog invalidates that fallback;
it does not advertise a release the live catalog no longer lists.

- Ordinary releases: leave `LEKTRUS_ANDROID_MINIMUM_VERSION` at its default
  `1.0.0`. The prompt can be deferred for 24 hours for that exact release.
- Breaking releases: only **after** a compatible signed APK is published, set
  the Amvera server environment variable `LEKTRUS_ANDROID_MINIMUM_VERSION` to
  the earliest compatible version (e.g. `1.0.4670`). An older updater-aware
  client cannot dismiss the prompt. Revert the variable to relax the policy.
  A minimum beyond the latest published APK is ignored to prevent lockout.
- Failure to reach the release service does not prevent app startup; check
  again on resume or manually. A successful mandatory gate is not bypassed
  by a subsequent transient request failure. Foreground checks do not replace
  or reload an active lesson.
- The official website serves APK and checksum bytes from `https://lektrus.ru/api/v1/mobile/android-apk/latest/Lektrus-Android.apk` (append `.sha256` for the checksum). The server mirrors only the current verified immutable release, verifies exact size and SHA-256, and stores only the newest and the previous verified versions in the persistent Amvera directory `/data/android-releases`. The Amvera process checks the catalog every five minutes and seeds the previous published stable APK even on a fresh disk. After a new APK passes size and SHA-256 verification, older version directories are removed; a failed new download leaves the existing pair untouched. Temporary staging bytes may coexist with the two verified versions. GitHub archives are not removed. GitHub remains the CI artifact origin, but users never follow a GitHub redirect. Older clients retain the legacy catalog URL for compatibility.
- The Android app checks versions and opens only the fixed official release information page on explicit user action. It no longer downloads executable updates, invokes Android's package installer, requests unknown-source privileges, or redirects to permission settings. The signed release pipeline verifies the merged APK permissions as well as certificate identity and web asset hashes. Play Protect remains enabled; do not install a flagged APK. A reported classification must be investigated and, when warranted, appealed through Google's official Play Protect process. A passing build is not a Play Protect verdict.
- A user who missed several releases receives the complete newest APK, not a
  sequence of intermediate updates. Install over the existing `ru.lektrus.board`
  with the permanent signer and a greater timestamp-based versionCode. The
  Android 11 signed-release smoke test installs the published 1.0.4691 first,
  then installs the current APK without uninstalling and verifies package UID,
  original installation time, data directory and increasing versionCode.
- A stale catalog cannot replace a newer previously verified optional or
  mandatory update (even across app restarts), and cannot lower a confirmed
  mandatory floor. A fresh successful catalog remains authoritative. Manual
  checks during an outage can open the fixed official release page in the
  system browser; a stale response never claims the installed version is current.

Versions shipped before this updater cannot display an update dialog. They
must install the first updater-aware APK manually. This is a client UX gate,
not a replacement for backward-compatible server protocols or server-side
authorization.
