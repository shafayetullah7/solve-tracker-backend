#!/usr/bin/env bash
# Relocate installed paths and point Docker at a test double. Never use a daemon.
setup_test_deployment() {
  mkdir -p "$root/bin" "$root/app" "$root/home"
  local script
  for script in bootstrap dispatch release rootless ssh-gate; do
    sed \
      -e "s|/home/deploy/applications/solve-tracker|$root/app|g" \
      -e "s|/home/deploy|$root/home|g" \
      -e "s|/opt/scripts/solve-tracker-|$root/|g" \
      -e "s|export PATH=/usr/sbin:/usr/bin:/sbin:/bin|export PATH=$root/bin:/usr/bin:/bin|" \
      -e 's/\$EUID == 0/${TEST_UID:-1000} == 0/' \
      -e 's/flock -w 600 9/flock -n 9/' \
      "deploy/$script.sh" > "$root/$script"
    chmod +x "$root/$script"
  done

  cat > "$root/bin/id" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "${TEST_USER:-deploy}"
MOCK
  cat > "$root/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ ${1:-} == --context && ${2:-} == rootless ]]
[[ -z ${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${DOCKER_TLS_VERIFY+x}${DOCKER_CERT_PATH+x} ]]
[[ $DOCKER_CONFIG == "$HOME/.docker" ]]
echo "$*" >> "$TEST_LOG"
shift 2
case "$1 $2" in
  'context inspect')
    [[ $SCENARIO != missing_context ]] || exit 1
    if [[ $SCENARIO == wrong_endpoint ]]; then
      echo 'unix:///var/run/docker.sock'
    else
      echo "unix://$XDG_RUNTIME_DIR/docker.sock"
    fi
    ;;
  'info --format')
    [[ $SCENARIO != daemon_down ]] || exit 1
    if [[ $SCENARIO != rootful ]]; then echo name=rootless; fi
    ;;
  *) exec "$TEST_DOCKER_ACTIONS" "$@" ;;
esac
MOCK
  chmod +x "$root/bin/id" "$root/bin/docker"
  export TEST_LOG="$root/log"
  export TEST_DOCKER_ACTIONS="$root/bin/docker-actions"
}
