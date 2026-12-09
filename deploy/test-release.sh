#!/usr/bin/env bash
set -Eeuo pipefail
# Run only on disposable CI runners. Test a relocated copy with mocked commands.
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
source deploy/test-rootless-fixture.sh
setup_test_deployment
cat > "$TEST_DOCKER_ACTIONS" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$*" in
  "image inspect"*) if [[ "$SCENARIO" == mismatch && "$*" == *backend-migration* ]]; then printf '%040d\n' 2; else printf '%040d\n' 1; fi ;;
  *" pull "*) [[ "$SCENARIO" != pull_fail ]] ;;
  *" run "*) [[ "$SCENARIO" != migration_fail ]] ;;
  *" up "*)
    if [[ "$*" == *candidate.env* ]]; then [[ "$SCENARIO" != rollback && "$SCENARIO" != rollback_fail ]]; else [[ "$SCENARIO" != rollback_fail ]]; fi ;;
  *) exit 0 ;;
esac
MOCK
cat > "$root/bin/curl" <<'MOCK'
#!/usr/bin/env bash
exit 0
MOCK
chmod +x "$root/bin/"*
export TEST_LOG="$root/log"
old=sha256:$(printf '%064d' 1)
new=sha256:$(printf '%064d' 2)
prefix=ghcr.io/shafayetullah7/solve-tracker-
for SCENARIO in success invalid pull_fail mismatch migration_fail rollback rollback_fail pending missing_context wrong_endpoint daemon_down rootful; do
  export SCENARIO
  rm -rf "$root/app/releases"
  : > "$TEST_LOG"
  printf 'BACKEND_IMAGE=%sbackend@%s\nMIGRATION_IMAGE=%sbackend-migration@%s\nFRONTEND_IMAGE=%sfrontend@%s\n' "$prefix" "$old" "$prefix" "$old" "$prefix" "$old" > "$root/app/images.env"
  cp "$root/app/images.env" "$root/original"
  args=(backend "$new" "$new")
  if [[ "$SCENARIO" == invalid ]]; then args=(backend invalid "$new"); fi
  if [[ "$SCENARIO" == pending ]]; then mkdir "$root/app/releases"; touch "$root/app/releases/pending"; fi
  status=0
  DOCKER_HOST=unix:///var/run/docker.sock DOCKER_CONTEXT=default \
    DOCKER_TLS_VERIFY=1 DOCKER_CERT_PATH=/unused "$root/release" "${args[@]}" || status=$?
  if [[ "$SCENARIO" == success ]]; then
    [[ $status == 0 ]]
    grep -Fx "BACKEND_IMAGE=${prefix}backend@$new" "$root/app/images.env"
    grep -Fx "FRONTEND_IMAGE=${prefix}frontend@$old" "$root/app/images.env"
  else
    [[ $status != 0 ]]
    cmp "$root/original" "$root/app/images.env"
  fi
  case "$SCENARIO" in
    migration_fail|rollback_fail|pending) test -f "$root/app/releases/pending" ;;
    *) test ! -e "$root/app/releases/pending" ;;
  esac
  case "$SCENARIO" in
    invalid|pending) test ! -s "$TEST_LOG" ;;
    pull_fail|mismatch|migration_fail)
      if grep -Fq ' up ' "$TEST_LOG"; then
        echo "Release started application containers during $SCENARIO" >&2
        exit 1
      fi
      ;;
    rollback|rollback_fail) grep -q 'previous.env.* up ' "$TEST_LOG" ;;
  esac
  case "$SCENARIO" in
    missing_context|wrong_endpoint|daemon_down|rootful)
      if grep -Eq ' compose | image inspect ' "$TEST_LOG"; then
        echo "Deployment reached Docker operations during $SCENARIO" >&2
        exit 1
      fi
      ;;
  esac
  echo "PASS: $SCENARIO"
done

export SCENARIO=success
rm -rf "$root/app/releases"
: > "$TEST_LOG"
for command in '' "backend $new" "frontend invalid" "frontend $new extra" 'status'; do
  if SSH_ORIGINAL_COMMAND="$command" "$root/ssh-gate"; then
    echo "SSH gate accepted an invalid release request" >&2
    exit 1
  fi
done
test ! -s "$TEST_LOG"

SSH_ORIGINAL_COMMAND="backend $new $new" "$root/ssh-gate"
grep -Fxq "BACKEND_IMAGE=${prefix}backend@$new" "$root/app/images.env"
SSH_ORIGINAL_COMMAND="frontend $new" "$root/ssh-gate"
grep -Fxq "FRONTEND_IMAGE=${prefix}frontend@$new" "$root/app/images.env"
echo "PASS: restricted SSH releases without sudo"

: > "$TEST_LOG"
for command in 'TEST_UID=0' 'TEST_USER=operator'; do
  if env "$command" "$root/release" backend "$new" "$new"; then
    echo "Release accepted the wrong execution user" >&2
    exit 1
  fi
done
test ! -s "$TEST_LOG"
echo "PASS: release requires deploy"

(
  exec 7>>"$root/app/.deploy.lock"
  flock -n 7
  if "$root/release" backend "$new" "$new" || "$root/bootstrap"; then
    echo "Deployment proceeded while the shared lock was held" >&2
    exit 1
  fi
)
test ! -s "$TEST_LOG"
echo "PASS: release and bootstrap share a lock"
