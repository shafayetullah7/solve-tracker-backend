#!/usr/bin/env bash
# Installed as /opt/scripts/solve-tracker-rootless and sourced by release and bootstrap.

prepare_deployment() {
  if [[ $EUID == 0 || $(id -un) != deploy ]]; then
    echo "Run Solve Tracker deployment as deploy." >&2
    return 2
  fi

  export HOME=/home/deploy
  export DOCKER_CONFIG=/home/deploy/.docker
  export XDG_RUNTIME_DIR=/run/user/$EUID
  unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH DOCKER_API_VERSION

  cd /home/deploy/applications/solve-tracker
  exec 9>>.deploy.lock
  flock -w 600 9
}

docker_rootless() {
  docker --context rootless "$@"
}

verify_rootless_docker() {
  local endpoint security_options
  if ! endpoint=$(docker_rootless context inspect rootless --format '{{.Endpoints.docker.Host}}') ||
     [[ "$endpoint" != "unix://$XDG_RUNTIME_DIR/docker.sock" ]]; then
    echo "The rootless context must point to deploy's local Docker socket." >&2
    return 1
  fi

  if ! security_options=$(docker_rootless info --format '{{range .SecurityOptions}}{{println .}}{{end}}') ||
     ! grep -Fxq 'name=rootless' <<< "$security_options"; then
    echo "Could not verify that deploy's Docker daemon is running rootless." >&2
    return 1
  fi
}
