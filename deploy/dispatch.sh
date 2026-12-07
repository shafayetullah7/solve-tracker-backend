#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
cd /opt/applications/solve-tracker
exec 9>/run/lock/solve-tracker-deploy.lock
flock -w 600 9
[[ $# -ge 2 ]] || exit 2
component=$1
shift
valid_digest() { [[ "$1" =~ ^sha256:[a-f0-9]{64}$ ]]; }
case "$component" in
  frontend) [[ $# == 1 ]] && valid_digest "$1" || exit 2 ;;
  backend) [[ $# == 2 ]] && valid_digest "$1" && valid_digest "$2" || exit 2 ;;
  *) exit 2 ;;
esac
# Release transaction implementation is installed in phase 8.
exec /opt/scripts/solve-tracker-release "$component" "$@"
