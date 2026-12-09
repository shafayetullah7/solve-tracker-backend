#!/usr/bin/env bash
set -Eeuo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/bin" "$root/app"
sed -e "s|cd /opt/applications/solve-tracker|cd $root/app|" -e "s|export PATH=/usr/sbin:/usr/bin:/sbin:/bin|export PATH=$root/bin:/usr/bin:/bin|" -e '/^\[\[ \$EUID == 0 /d' -e "s|/run/lock/solve-tracker-deploy.lock|$root/lock|" deploy/bootstrap.sh > "$root/bootstrap.sh"
cat > "$root/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "$*" >> "$TEST_LOG"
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
for SCENARIO in success existing ps_fail pull_fail mismatch migration_fail seed_fail probe_fail pending; do
  export SCENARIO
  rm -rf "$root/app/releases" "$root/app/images.env"
  : > "$TEST_LOG"
  printf 'BACKEND_IMAGE=ghcr.io/shafayetullah7/solve-tracker-backend@%s\nMIGRATION_IMAGE=ghcr.io/shafayetullah7/solve-tracker-backend-migration@%s\nFRONTEND_IMAGE=ghcr.io/shafayetullah7/solve-tracker-frontend@%s\n' "$digest" "$digest" "$digest" > "$root/app/bootstrap.env"
  if [[ "$SCENARIO" == pending ]]; then mkdir "$root/app/releases"; touch "$root/app/releases/pending"; fi
  status=0
  bash "$root/bootstrap.sh" || status=$?
  if [[ "$SCENARIO" == success ]]; then
    [[ $status == 0 ]]
    cmp "$root/app/bootstrap.env" "$root/app/images.env"
    grep -q 'db:seed' "$TEST_LOG"
    grep -q 'curl .*http://127.0.0.1:3101/health/ready
  else
    [[ $status != 0 ]]
    test ! -e "$root/app/images.env"
  fi
  case "$SCENARIO" in
    migration_fail|seed_fail|probe_fail|pending) test -f "$root/app/releases/pending" ;;
    *) test ! -e "$root/app/releases/pending" ;;
  esac
  case "$SCENARIO" in
    existing|ps_fail|pull_fail|mismatch|migration_fail|seed_fail|pending) ! grep -q ' up ' "$TEST_LOG" ;;
  esac
  echo "PASS: bootstrap $SCENARIO"
done
 "$TEST_LOG"
    grep -q 'curl .*http://127.0.0.1:3100/
  else
    [[ $status != 0 ]]
    test ! -e "$root/app/images.env"
  fi
  case "$SCENARIO" in
    migration_fail|seed_fail|probe_fail|pending) test -f "$root/app/releases/pending" ;;
    *) test ! -e "$root/app/releases/pending" ;;
  esac
  case "$SCENARIO" in
    existing|pull_fail|mismatch|migration_fail|seed_fail|pending) ! grep -q ' up ' "$TEST_LOG" ;;
  esac
  echo "PASS: bootstrap $SCENARIO"
done
 "$TEST_LOG"
    ! grep -q '3100/api/' "$TEST_LOG"
  else
    [[ $status != 0 ]]
    test ! -e "$root/app/images.env"
  fi
  case "$SCENARIO" in
    migration_fail|seed_fail|probe_fail|pending) test -f "$root/app/releases/pending" ;;
    *) test ! -e "$root/app/releases/pending" ;;
  esac
  case "$SCENARIO" in
    existing|pull_fail|mismatch|migration_fail|seed_fail|pending) ! grep -q ' up ' "$TEST_LOG" ;;
  esac
  echo "PASS: bootstrap $SCENARIO"
done
