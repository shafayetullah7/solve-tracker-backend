# Restricted deployment access

Keep automated deployment disabled until the rootless release path and backups
are verified. Install dispatch.sh as `/opt/scripts/solve-tracker-dispatch`,
release.sh as `/opt/scripts/solve-tracker-release`, and ssh-gate.sh as
`/usr/local/libexec/solve-tracker-ssh-gate`, root:root mode 0755. Install
rootless.sh as `/opt/scripts/solve-tracker-rootless`, root:root mode 0644.
Keep the scripts' parent directories root-owned and outside the deploy
account's write access.

The gate invokes the dispatcher directly as `deploy`. The application
directory is `/home/deploy/applications/solve-tracker` and is owned by
`deploy`. The deploy user needs neither sudo nor membership in the docker
group. If the former rootful dispatcher rule is present, remove the Solve
Tracker entry through `visudo` when installing these scripts and validate
the resulting configuration with `visudo -c`.

Use a dedicated CI key with this authorized_keys prefix (single line):

    restrict,command="/usr/local/libexec/solve-tracker-ssh-gate" ssh-ed25519 PUBLIC_KEY_HERE

The forced command accepts the existing `frontend DIGEST` and
`backend API_DIGEST MIGRATION_DIGEST` formats. The gate and dispatcher
validate argument count, component and exact digest syntax. The release
script verifies the deploy account's rootless daemon and holds the shared
application lock.

Prefer a root-controlled authorized keys location for CI keys. Audit other
keys on the deploy account, since an unrestricted login as `deploy` can
control that user's rootless Docker daemon. The forced command does not
distinguish repositories. Both repositories are trusted release publishers.

Obtain the server host public key directly from the trusted VPS console
(/etc/ssh/ssh_host_ed25519_key.pub), construct the known_hosts entry using the
configured host (or [host]:port for non-default ports), and store it as
DEPLOY_SSH_KNOWN_HOSTS. Never trust an unverified ssh-keyscan result.

GitHub settings: production environment restricted to main, required reviewers
if available, DEPLOY_SSH_PRIVATE_KEY and DEPLOY_SSH_KNOWN_HOSTS secrets,
DEPLOY_HOST, DEPLOY_PORT, DEPLOY_USER variables. DEPLOY_ENABLED remains false
or unset until release verification is complete.
DEPLOY_PATH is not consumed; the server path is intentionally fixed.
