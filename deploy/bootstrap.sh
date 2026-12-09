#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $EUID == 0 && $# == 0 ]] || exit 2
cd /opt/applications/solve-tracker
exec 9>/run/lock/solve-tracker-deploy.lock
flock -w 600 9
mkdir -p releases
[[ ! -e images.env && ! -e releases/pending ]] || { echo "Existing release or unresolved transaction; inspect before proceeding" >&2; exit 1; }
declare -A refs
while IFS='=' read -r key value; do
  case "$key" in BACKEND_IMAGE|MIGRATION_IMAGE|FRONTEND_IMAGE) ;; *) exit 2 ;; esac
  [[ ! -v refs[$key] ]] || exit 2
  refs[$key]=$value
done < bootstrap.env
prefix=ghcr.io/shafayetullah7/solve-tracker-
for pair in BACKEND_IMAGE:backend MIGRATION_IMAGE:backend-migration FRONTEND_IMAGE:frontend; do
  key=${pair%%:*}; repo=${pair#*:}
  value=${refs[$key]:-}
  [[ "$value" == "$prefix$repo@"* && "${value#*@}" =~ ^sha256:[a-f0-9]{64}$ ]] || exit 2
done
compose() { env -u BACKEND_IMAGE -u MIGRATION_IMAGE -u FRONTEND_IMAGE docker compose --env-file bootstrap.env -f compose.production.yaml "$@"; }
compose config --quiet
existing_containers=$(compose ps -aq backend frontend)
[[ -z "$existing_containers" ]] || { echo "Application containers already exist" >&2; exit 1; }
compose --profile migration pull
api_revision=$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "${refs[BACKEND_IMAGE]}")
migration_revision=$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "${refs[MIGRATION_IMAGE]}")
[[ "$api_revision" =~ ^[a-f0-9]{40}$ && "$api_revision" == "$migration_revision" ]] || exit 1
run=$(mktemp -d releases/bootstrap-XXXXXX)
cp bootstrap.env "$run/candidate.env"
printf 'bootstrap\n' > "$run/component"
printf '%s\n' "$run" > releases/.pending.next
mv releases/.pending.next releases/pending
compose run --rm --no-deps migration
compose run --rm --no-deps migration pnpm db:seed
compose up -d --wait --wait-timeout 180 backend frontend
for url in http://127.0.0.1:3101/health/ready http://127.0.0.1:3100/; do
  curl --fail --silent --show-error --max-time 15 "$url" >/dev/null
done
cp bootstrap.env "$run/committed.env"
cp bootstrap.env .images.env.next
mv .images.env.next images.env
rm releases/pending
echo "Bootstrap successful: $run"
