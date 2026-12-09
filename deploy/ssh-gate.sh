#!/usr/bin/env bash
set -Eeuo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
command_text=${SSH_ORIGINAL_COMMAND:-}
if [[ "$command_text" =~ ^frontend\ (sha256:[a-f0-9]{64})$ ]]; then
  exec sudo -n /opt/scripts/solve-tracker-dispatch frontend "${BASH_REMATCH[1]}"
elif [[ "$command_text" =~ ^backend\ (sha256:[a-f0-9]{64})\ (sha256:[a-f0-9]{64})$ ]]; then
  exec sudo -n /opt/scripts/solve-tracker-dispatch backend "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
fi
exit 2
