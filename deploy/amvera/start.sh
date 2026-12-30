#!/bin/bash
set -euo pipefail

# Keep the existing single-replica deployment. Do not expose port 8080
# until the API has finished startup and its authoritative DB is writable.
api=""
proxy=""
shutdown() {
  for pid in "$api" "$proxy"; do
    if [[ -n "$pid" ]]; then kill -TERM "$pid" 2>/dev/null || true; fi
  done
  for pid in "$api" "$proxy"; do
    if [[ -n "$pid" ]]; then wait "$pid" 2>/dev/null || true; fi
  done
}
trap 'echo "Lektrus: termination requested" >&2; shutdown; exit 0' TERM INT
trap 'status=$?; echo "Lektrus: startup/entrypoint failed (status $status)" >&2; shutdown; exit "$status"' ERR

echo "Lektrus: preparing persistent directories" >&2
# Amvera mounts /data at runtime. It can initially be owned by root.
install -d -m 0700 -o lektrus -g lektrus /data/assets
# APK cache is separate from private user attachments and persists across deploys.
if ! install -d -m 0700 -o lektrus -g lektrus /data/android-releases; then
  echo "Android APK cache unavailable" >&2
fi
# The exact Beget migration/trial origin uses a separate APK channel. Never
# expose the production mirror from this test deployment or mix its files.
if [[ "${LEKTRUS_PUBLIC_ORIGIN:-}" == "https://lectrus.ru" ]]; then
  if ! install -d -m 0700 -o lektrus -g lektrus /data/android-beget-releases; then
    echo "Beget Android APK cache unavailable" >&2
  fi
fi
# Only generated public build files are copied here, never user assets. An
# unavailable/full cache must not prevent the new application from starting.
if install -d -m 0700 -o lektrus -g lektrus /data/web-releases; then
  gosu lektrus python /srv/lektrus/retain_web_assets.py || echo "Public chunk retention unavailable" >&2
fi

echo "Lektrus: starting private API" >&2
gosu lektrus uvicorn app:app --host 127.0.0.1 --port 8000 --workers 1 &
api=$!
deadline=$((SECONDS + 90))
until gosu lektrus python -c 'from urllib.request import urlopen; from json import load; r=urlopen("http://127.0.0.1:8000/api/v1/ready",timeout=4); assert load(r)["ok"] is True' >/dev/null 2>&1; do
  if ! kill -0 "$api" 2>/dev/null || (( SECONDS >= deadline )); then
    echo "Lektrus: API did not become ready (database/storage/startup); refusing public traffic" >&2
    shutdown
    exit 1
  fi
  sleep 1
done
echo "Lektrus: API ready; opening public listener" >&2
gosu lektrus caddy run --config /srv/lektrus/Caddyfile --adapter caddyfile &
proxy=$!

status=0
wait -n "$api" "$proxy" || status=$?
echo "Lektrus: child process exited (status $status)" >&2
shutdown
# Any unexpected child exit must be visible to the container supervisor.
if [[ "$status" == 0 ]]; then status=1; fi
exit "$status"
