# Android update policy

The regular Android application checks the public endpoint
`GET /api/v1/mobile/android-update` before login on launch, when returning to
the workspace after a while, and on demand in Settings. Browser/PWA, iOS and
isolated offline QA builds do not use this APK prompt.

The server caches the official public GitHub releases for two minutes, ignores
drafts/prereleases and incomplete/foreign assets, and returns the exact tagged
APK URL, size, latest version and minimum supported version. Routine checks use
the small latest-release API response; if it fails, the public GitHub latest
download redirects are an independent fallback. HEAD requests verify that both
official assets exist at the same valid Android tag, without downloading the APK.
A release becomes visible automatically after the existing permanent-signing and
login-smoke publication job succeeds.

Temporary GitHub fetch failures retain the last verified release and are
retried after one minute. On a cold start during an outage, the catalog can
offer the checked-in, previously verified signed release (1.0.4852) until the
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
- The official website serves APK and checksum bytes from `https://lektrus.ru/api/v1/mobile/android-apk/latest/Lektrus-Android.apk` (append `.sha256` for the checksum). The server mirrors only the current verified immutable release, verifies exact size and SHA-256, and stores only the newest and the previous verified versions in the persistent Amvera directory `/data/android-releases`. The Amvera process checks the catalog every minute (the upstream catalog itself is cached for two minutes) and seeds the previous published stable APK even on a fresh disk. After a new APK passes size and SHA-256 verification, older version directories are removed; a failed new download leaves the existing pair untouched. Temporary staging bytes may coexist with the two verified versions. GitHub archives are not removed. GitHub remains the CI artifact origin, but users never follow a GitHub redirect. Older clients retain the legacy catalog URL for compatibility.
- New Android clients download the versioned first-party URL into private cache, verify checksum, package name, version and installed signer, and immediately open Android's package installer. If Android requires permission to install unknown apps, the app opens its own permission settings and offers an Install button on return. No silent install, temporary signing key or Play Protect bypass is used. A browser cannot force the system installer to open automatically; the browser's download notification may be tapped. Previously installed builds must update once before the new native installer is available.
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

## Beget and isolated testing

The Beget image has a persistent `data:/data` volume. Its rehearsal Compose
intentionally disables proactive external release checks. For an explicit
mobile-delivery test, enable only the application environment
`LEKTRUS_ANDROID_RELEASE_DIR=/data/android-releases` in a separate trusted
deployment override. The application entrypoint creates that dedicated
directory with the runtime user's ownership. Do not write APKs into
`/data/assets`, change the board database, or enable external requests on
ordinary isolated rehearsal runs. A blank release directory never resolves
to the application's code directory.

With the mirror enabled, the public update policy advertises a fresh release
only once its size and SHA-256 are verified on the VPS. During a temporary
download failure it offers the newest retained verified version with
`catalog_stale: true`, or returns a temporary 503 if no verified local bytes
exist. A fresh empty upstream catalog still invalidates the historical
fallback. The background mirror continues independently, with atomic
publication of the APK and checksum together. Cached bytes are revalidated
after process restart or file changes, and unchanged files use a bounded
verification memo. Two verified versions are retained. The background task selects the exact
previous complete stable Android release from the official catalog, even on
an empty VPS disk, and skips its download if already verified. If metadata
or the previous APK is temporarily unavailable, the current verified
release remains available, the last good earlier APK is retained, and the
next bounded poll retries. An unsuccessful download cannot replace either.

This does not change the official origin (`https://lektrus.ru`), release
signing identity or production publication workflow. A test branch build
is not an official update. Never advertise an unsigned/debug APK or use a
temporary key to update an installed package. The previous verified APK is
available for recovery and integrity testing, but Android cannot downgrade
an already installed newer versionCode without uninstalling; recovery for
those users is a permanently signed corrective release with a greater
versionCode, not a forced downgrade or loss of app data.

The server-side fixture validates the release contract with synthetic bytes
only; actual package signing, installer, upgrade and first-party public
delivery remain the signed native CI/release gates.


## Separate Beget Android test channel

The migration/rehearsal domain `https://lectrus.ru` has its own **test**
application and release catalog. Only that exact trusted deployment value in
`LEKTRUS_PUBLIC_ORIGIN` activates the Beget channel; the browser request Host
or query parameters cannot select it. An explicit
`LEKTRUS_ANDROID_RELEASE_CHANNEL=beget` is accepted only with that origin.
Conflicting configuration makes the APK routes unavailable without changing
the rest of the site. Other origins retain the stable catalog by default.

- Stable production stays `ru.lektrus.board`, `android-v1.0.*`,
  `Lektrus-Android.apk`, and the existing GitHub latest release contract.
- Beget uses side-by-side package `ru.lektrus.board.beget`, test origin
  `https://lectrus.ru`, and published **prerelease** tags
  `android-beget-v1.0.*`. Its exact pair is
  `Lektrus-Android-Beget.apk` and `Lektrus-Android-Beget.apk.sha256`.
  Release creation must not change GitHub's stable latest pointer.
- Beget uses separate persistent `/data/android-beget-releases` storage.
  The existing Manager's `/data/android-releases` override on the exact
  test origin maps to this sibling automatically, not to production APKs.
  An empty override also maps to the sibling. An unrelated cache path is
  rejected. The image entrypoint creates it for UID 10001.
- The API paths stay `/api/v1/mobile/android-update` and
  `/api/v1/mobile/android-apk/{version}/{filename}`. The server validates
  exact channel-specific filenames, tag, publication state and URLs.
  The test catalog never falls back to the stable latest redirect or the
  checked-in production release. The mirror retains the newest and exact
  previous verified test APK independently. During catalog outage only
  locally verified test bytes can be offered; an authoritative empty test
  catalog advertises no release.
- The test download page is marked Beget, and its APK and checksum links
  use only `https://lectrus.ru`. The user installs the first Beget build
  manually next to the regular app. Future test updates must preserve this
  package, permanent signing identity and increasing versionCode.
  The stable app and its data are not replaced.
- Local tests cover channel selection, first-party route bytes, checksum,
  retention and outages with synthetic fixtures. An additional signed
  Android release/install acceptance is needed before publishing any real
  test APK. Do not remove the Beget access restrictions or publish a
  debug/unsigned package to compensate for an unavailable signing gate.
