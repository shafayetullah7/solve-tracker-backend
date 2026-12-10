#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $# -ge 2 ]] || exit 2
component=$1
shift
digest() { [[ "$1" =~ ^sha256:[a-f0-9]{64}$ ]]; }
case "$component" in
  backend) [[ $# == 2 ]] && digest "$1" && digest "$2" || exit 2 ;;
  frontend) [[ $# == 1 ]] && digest "$1" || exit 2 ;;
  *) exit 2 ;;
esac
source /opt/scripts/solve-tracker-rootless
prepare_deployment
state=images.env
[[ -f "$state" && ! -e releases/pending ]] || { echo "Missing initial state or unresolved release; operator intervention required" >&2; exit 1; }
verify_rootless_docker
mkdir -p releases
declare -A refs
while IFS='=' read -r key value; do
  case "$key" in BACKEND_IMAGE|MIGRATION_IMAGE|FRONTEND_IMAGE) ;; *) exit 2 ;; esac
  [[ ! -v refs[$key] ]] || exit 2
  refs[$key]=$value
done < "$state"
prefix=ghcr.io/shafayetullah7/solve-tracker-
for pair in BACKEND_IMAGE:backend MIGRATION_IMAGE:backend-migration FRONTEND_IMAGE:frontend; do
  key=${pair%%:*}; repo=${pair#*:}
  value=${refs[$key]:-}
  [[ "$value" == "$prefix$repo@"* ]] && digest "${value#*@}" || exit 2
done
run=$(mktemp -d releases/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX)
cp "$state" "$run/previous.env"
case "$component" in
  backend) refs[BACKEND_IMAGE]="$prefix"backend@"$1"; refs[MIGRATION_IMAGE]="$prefix"backend-migration@"$2" ;;
  frontend) refs[FRONTEND_IMAGE]="$prefix"frontend@"$1" ;;
esac
for key in BACKEND_IMAGE MIGRATION_IMAGE FRONTEND_IMAGE; do printf '%s=%s\n' "$key" "${refs[$key]}"; done > "$run/candidate.env"
compose() (
  local env_file=$1
  shift
  unset BACKEND_IMAGE MIGRATION_IMAGE FRONTEND_IMAGE
  docker_rootless compose --env-file "$env_file" -f compose.production.yaml "$@"
)
probe() {
  local url
  if [[ "$component" == backend ]]; then url=http://127.0.0.1:3101/health/ready; else url=http://127.0.0.1:3100/; fi
  curl --fail --silent --show-error --max-time 10 "$url" >/dev/null
}
compose "$run/candidate.env" config --quiet
# Preserve previous image locally before touching the live service.
compose "$run/previous.env" pull "$component"
if [[ "$component" == backend ]]; then
  compose "$run/candidate.env" --profile migration pull backend migration
  api_revision=$(docker_rootless image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "${refs[BACKEND_IMAGE]}")
  migration_revision=$(docker_rootless image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "${refs[MIGRATION_IMAGE]}")
  [[ "$api_revision" =~ ^[a-f0-9]{40}$ && "$api_revision" == "$migration_revision" ]] || { echo "Backend and migration revisions differ" >&2; exit 1; }
else
  compose "$run/candidate.env" pull frontend
fi
printf '%s\n' "$component" > "$run/component"
printf '%s\n' "$run" > releases/.pending.next
mv -f releases/.pending.next releases/pending
if [[ "$component" == backend ]]; then
  if ! compose "$run/candidate.env" run --rm --no-deps migration; then
    echo "Migration failed; inspect database before clearing pending marker" >&2
    exit 1
  fi
fi
if compose "$run/candidate.env" up -d --no-deps --wait --wait-timeout 180 "$component" && probe; then
  cp "$run/candidate.env" "$run/committed.env"
  cp "$run/candidate.env" .images.env.next
  mv -f .images.env.next "$state"
  rm releases/pending
  echo "Release successful: $run"
else
  echo "Candidate failed; attempting previous application image" >&2
  if compose "$run/previous.env" up -d --no-deps --wait --wait-timeout 180 "$component" && probe; then
    touch "$run/rolled-back"
    rm releases/pending
    echo "Application rollback succeeded; database schema was not reversed" >&2
  else
    echo "Rollback failed; pending marker retained for operator recovery" >&2
  fi
  exit 1
fi
