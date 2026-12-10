#!/usr/bin/env bash
set -Eeuo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
source deploy/test-rootless-fixture.sh
setup_test_deployment
cat > "$TEST_DOCKER_ACTIONS" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$*" in
  *" ps -aq "*) if [[ "$SCENARIO" == ps_fail ]]; then exit 1; fi; if [[ "$SCENARIO" == existing ]]; then echo existing-container; fi ;;
  *" pull"*) [[ "$SCENARIO" != pull_fail ]] ;;
  "image inspect"*) if [[ "$SCENARIO" == mismatch && "$*" == *backend-migration* ]]; then printf '%040d\n' 2; else printf '%040d\n' 1; fi ;;
  *" run "*" db:seed") [[ "$SCENARIO" != seed_fail ]] ;;
  *" run "*) [[ "$SCENARIO" != migration_fail ]] ;;
  *) exit 0 ;;
esac
MOCK
cat > "$root/bin/curl" <<'MOCK'
#!/usr/bin/env bash
echo "curl $*" >> "$TEST_LOG"
[[ "$SCENARIO" != probe_fail ]]
MOCK
chmod +x "$root/bin/"*
export TEST_LOG="$root/log"
digest=sha256:$(printf '%064d' 1)
for SCENARIO in success existing ps_fail pull_fail mismatch migration_fail seed_fail probe_fail pending missing_context wrong_endpoint daemon_down rootful; do
  export SCENARIO
  rm -rf "$root/app/releases" "$root/app/images.env"
  : > "$TEST_LOG"
  printf 'BACKEND_IMAGE=ghcr.io/shafayetullah7/solve-tracker-backend@%s\nMIGRATION_IMAGE=ghcr.io/shafayetullah7/solve-tracker-backend-migration@%s\nFRONTEND_IMAGE=ghcr.io/shafayetullah7/solve-tracker-frontend@%s\n' "$digest" "$digest" "$digest" > "$root/app/bootstrap.env"
  if [[ "$SCENARIO" == pending ]]; then mkdir "$root/app/releases"; touch "$root/app/releases/pending"; fi
  status=0
  DOCKER_HOST=unix:///var/run/docker.sock DOCKER_CONTEXT=default \
    DOCKER_TLS_VERIFY=1 DOCKER_CERT_PATH=/unused "$root/bootstrap" || status=$?
  if [[ "$SCENARIO" == success ]]; then
    [[ $status == 0 ]]
    cmp "$root/app/bootstrap.env" "$root/app/images.env"
    grep -q 'db:seed' "$TEST_LOG"
    grep -q 'curl .*http://127.0.0.1:3101/health/ready$' "$TEST_LOG"
    grep -q 'curl .*http://127.0.0.1:3100/$' "$TEST_LOG"
    if grep -Fq '3100/api/' "$TEST_LOG"; then
      echo 'Bootstrap must not probe the retired frontend API proxy' >&2
      exit 1
    fi
  else
    [[ $status != 0 ]]
    test ! -e "$root/app/images.env"
  fi
  case "$SCENARIO" in
    migration_fail|seed_fail|probe_fail|pending) test -f "$root/app/releases/pending" ;;
    *) test ! -e "$root/app/releases/pending" ;;
  esac
  case "$SCENARIO" in
    existing|ps_fail|pull_fail|mismatch|migration_fail|seed_fail|pending)
      if grep -Fq ' up ' "$TEST_LOG"; then
        echo "Bootstrap started application containers during $SCENARIO" >&2
        exit 1
      fi
      ;;
  esac
  case "$SCENARIO" in
    missing_context|wrong_endpoint|daemon_down|rootful)
      if grep -Eq ' compose | image inspect ' "$TEST_LOG"; then
        echo "Deployment reached Docker operations during $SCENARIO" >&2
        exit 1
      fi
      ;;
  esac
  echo "PASS: bootstrap $SCENARIO"
done
