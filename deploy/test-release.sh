#!/usr/bin/env bash
set -Eeuo pipefail
# Run only on disposable CI runners. Test a relocated copy with mocked commands.
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/bin" "$root/app"
sed -e "s|cd /opt/applications/solve-tracker|cd $root/app|" -e "s|export PATH=/usr/sbin:/usr/bin:/sbin:/bin|export PATH=$root/bin:/usr/bin:/bin|" -e '/^\[\[ \$EUID == 0 \]\]/d' deploy/release.sh > "$root/release.sh"
cat > "$root/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "$*" >> "$TEST_LOG"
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
for SCENARIO in success invalid pull_fail mismatch migration_fail rollback rollback_fail pending; do
  export SCENARIO
  rm -rf "$root/app/releases"
  : > "$TEST_LOG"
  printf 'BACKEND_IMAGE=%sbackend@%s\nMIGRATION_IMAGE=%sbackend-migration@%s\nFRONTEND_IMAGE=%sfrontend@%s\n' "$prefix" "$old" "$prefix" "$old" "$prefix" "$old" > "$root/app/images.env"
  cp "$root/app/images.env" "$root/original"
  args=(backend "$new" "$new")
  if [[ "$SCENARIO" == invalid ]]; then args=(backend invalid "$new"); fi
  if [[ "$SCENARIO" == pending ]]; then mkdir "$root/app/releases"; touch "$root/app/releases/pending"; fi
  status=0
  bash "$root/release.sh" "${args[@]}" || status=$?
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
    pull_fail|mismatch|migration_fail) ! grep -q ' up ' "$TEST_LOG" ;;
    rollback|rollback_fail) grep -q 'previous.env.* up ' "$TEST_LOG" ;;
  esac
  echo "PASS: $SCENARIO"
done
