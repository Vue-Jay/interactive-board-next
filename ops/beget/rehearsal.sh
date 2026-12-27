#!/usr/bin/env bash
# Synthetic data only. Never reuse an operator project or backup repository.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
root=$(mktemp -d)
image=${1:?pass the locally built image tag}
unset COMPOSE_FILE COMPOSE_PROJECT_NAME LEKTRUS_IMAGE LEKTRUS_PORT LEKTRUS_ORIGIN DB_ADMIN_PASSWORD DB_APP_PASSWORD LEKTRUS_JWT_SECRET
export RESTIC_REPOSITORY="$root/repo" RESTIC_PASSWORD_FILE="$root/password" RESTIC_CACHE_DIR="$root/cache"
openssl rand -hex 32 > "$RESTIC_PASSWORD_FILE"
restic init
manage() { python3 "$here/manage.py" "$@"; }
dc() { docker compose --env-file "$PWD/.env" -f "$here/compose.yaml" -p "$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' .env)" "$@"; }
sql() { dc exec -T db psql -XAtq -v ON_ERROR_STOP=1 -U lektrus -d lektrus "$@"; }
check_fixture() {
  [[ "$(sql -c 'select email from account_users')" == demo@example.invalid ]]
  dc exec -T --user lektrus app python - <<'CHECK'
from pathlib import Path
assets = Path("/data/assets")
names = [
    "00000000-0000-4000-8000-000000000002",
    "templates/00000000-0000-4000-8000-000000000003",
    "materials",
]
for name in names:
    assert (assets / name / ("a" * 32)).read_bytes() == b"abc"
CHECK
}
reject() {
  local message=$1
  shift
  if manage "$@" > "$root/rejection" 2>&1 || ! grep -Fq "$message" "$root/rejection"; then
    cat "$root/rejection" >&2
    exit 1
  fi
  echo "Rejected as expected: $message"
}
cleanup() {
  for folder in "$root"/{source,target,rollback,damaged}; do
    if [[ -f "$folder/.env" ]]; then
      (cd "$folder" && dc --profile '*' down -v) || true
    fi
  done
  python3 -c 'import shutil,sys; shutil.rmtree(sys.argv[1])' "$root"
}
trap cleanup EXIT
mkdir "$root"/{source,target,rollback,damaged}
cd "$root/source"
manage init "$image" 18471 https://source.invalid
dc up -d --wait app || { dc logs --tail=35 app db; exit 1; }
[[ "$(sql -c 'select rolsuper from pg_roles where rolname=current_user')" == f ]]
dc exec -T --user lektrus app python - <<'PY'
from pathlib import Path
for name in ['00000000-0000-4000-8000-000000000002', 'templates/00000000-0000-4000-8000-000000000003', 'materials']:
    path = Path('/data/assets') / name
    path.mkdir(parents=True, exist_ok=True)
    (path / ('a' * 32)).write_bytes(b'abc')
PY
sql <<'SQL'
INSERT INTO account_users(id,email,password_hash) VALUES ('00000000-0000-4000-8000-000000000001','demo@example.invalid','synthetic');
INSERT INTO boards(id,owner_id) SELECT '00000000-0000-4000-8000-000000000002', id FROM account_users;
INSERT INTO board_documents(board_id,document,updated_by) SELECT id,'{"items":[]}',owner_id FROM boards;
INSERT INTO board_assets(board_id,asset_id,storage_name,content_type,size_bytes,sha256,created_by)
 SELECT id,'img',repeat('a',32)::uuid,'image/png',3,'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',owner_id FROM boards;
INSERT INTO board_templates(id,owner_id,title,document,assets)
 SELECT '00000000-0000-4000-8000-000000000003',id,'Test','{}',
 '[{"storage":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sha":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","size":3}]' FROM account_users;
INSERT INTO learning_materials(id,owner_id,title,file_name,mime,size_bytes,storage_name)
 SELECT '00000000-0000-4000-8000-000000000004',id,'Test','demo.pdf','application/pdf',3,repeat('a',32)::uuid FROM account_users;
SQL
manage backup
restic check
restic restore latest --target "$root/restored"
bundle="$root/restored/bundle"
# Use the actual 17.x clients in db for the Amvera export path, with no published SQL port.
export DB_TEST_CONTAINER=$(dc ps -q db)
dc exec -T db sh -c 'printf "[synthetic]\nuser=lektrus\ndbname=lektrus\n" >/tmp/pg_service.conf'
mkdir "$root/bin"
cat > "$root/bin/pg_dump" <<'CLIENT'
#!/bin/sh
exec docker exec -e PGOPTIONS -e PGSERVICE -e PGSERVICEFILE=/tmp/pg_service.conf "$DB_TEST_CONTAINER" "$(basename "$0")" "$@"
CLIENT
chmod 700 "$root/bin/pg_dump"
ln -s pg_dump "$root/bin/psql"
PATH="$root/bin:$PATH" PGSERVICE=synthetic manage preflight --assets "$bundle/assets" > "$root/size.json"
python3 - "$root/size.json" <<'CHECK'
import json, sys
data = json.load(open(sys.argv[1]))
assert data["references"] == data["files"] == 3 and data["asset_bytes"] == 9
assert data["database_bytes"] > 0 and not data["newer_than_target"]
print("Source inventory:", data)
CHECK
PATH="$root/bin:$PATH" PGSERVICE=synthetic manage export "$root/amvera" "$bundle/assets"
test -s "$root/amvera/source.counts"
dc --profile "*" down -v
cd "$root/target"
manage init "$image" 18472 https://target.invalid
# Restore the external export through the same command used for the move.
manage restore "$root/amvera"
reject 'Use a new isolated project' restore "$root/amvera"
manage start
check_fixture
echo 'External export restored with matching source counts and all attachments'
next_image=${2:-}
if [[ -z "$next_image" ]]; then
  # A single-image smoke run still exercises replacement by immutable ID.
  next_image="lektrus-test:next-${DB_TEST_CONTAINER:0:12}"
  printf 'FROM %s\nLABEL lektrus.rehearsal=next\n' "$image" | docker build -t "$next_image" -
fi
migration="SELECT count(*) FROM lektrus_schema_versions WHERE filename='214_board_access_plans.sql'"
before_update=$(sql -c "$migration")
echo "Access plans before update: $before_update"
docker image inspect "$next_image" --format '{{.Id}}' > approved-image
manage update
test ! -e pending-update
[[ "$(sql -c "$migration")" == 1 ]]
echo "Access plans after update: $(sql -c "$migration")"
check_fixture
# Restore the update's own backup using its project tag. A later write on the
# upgraded copy must be absent in the pre-update recovery project.
project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' .env)
sql -c "UPDATE account_users SET email='post-update@example.invalid'"
restic restore latest --tag "$project" --target "$root/pre-update"
dc --profile "*" down -v
cd "$root/rollback"
manage init "$image" 18472 https://rollback.invalid
manage restore "$root/pre-update/bundle"
[[ "$(sql -c "$migration")" == "$before_update" ]]
manage start
[[ "$(sql -c "$migration")" == "$before_update" ]]
check_fixture
echo 'Pre-update image and backup recovered in a separate project'
dc --profile "*" down -v
cd "$root/damaged"
manage init "$image" 18473 https://damaged.invalid
printf bad > "$bundle/assets/materials/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
reject 'Bundle checksum mismatch' restore "$bundle"
bundle="$root/amvera"
# A validly packed source may already have lost an attachment.
PYTHONPATH="$here" python3 - "$bundle" <<'PY'
from manage import Path, manifest, json
import sys
bundle = Path(sys.argv[1])
next((bundle/'assets'/'templates').rglob('a'*32)).unlink()
(bundle/'manifest.json').write_text(json.dumps(manifest(bundle)))
PY
reject 'Missing or damaged attachment' restore "$bundle"
reject 'No successful import' start
reject 'Destination database is not empty' restore "$bundle"
[[ ! -e import-ok ]]
echo 'Rehearsal passed'
