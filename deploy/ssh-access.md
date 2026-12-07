# Restricted deployment access

Do not enable deployment until the phase 8 release transaction is installed and tested.
Install dispatch.sh as /opt/scripts/solve-tracker-dispatch and ssh-gate.sh as
/usr/local/libexec/solve-tracker-ssh-gate, root:root mode 0755. All parent directories,
Compose manifests, release state and runtime configuration must be root-owned
and not writable by deploy. The deploy user must not belong to docker or sudo.

Use visudo -f /etc/sudoers.d/solve-tracker-deploy to install:

    deploy ALL=(root) NOPASSWD: /opt/scripts/solve-tracker-dispatch *

The dispatcher validates argument count, component and exact digest syntax.
It never evaluates shell input and only invokes a fixed root-owned release
script. Do not grant SETENV or arbitrary Docker commands. Validate with visudo -c.

Use a dedicated CI key with this authorized_keys prefix (single line):

    restrict,command="/usr/local/libexec/solve-tracker-ssh-gate" ssh-ed25519 PUBLIC_KEY_HERE

Prefer a root-controlled authorized keys location for CI keys, and audit other
keys on the deploy account: any unrestricted login as deploy can invoke the
same narrow sudo command. The forced command does not distinguish repositories.
Both repositories are trusted release publishers under this initial design.

Obtain the server host public key directly from the trusted VPS console
(/etc/ssh/ssh_host_ed25519_key.pub), construct the known_hosts entry using the
configured host (or [host]:port for non-default ports), and store it as
DEPLOY_SSH_KNOWN_HOSTS. Never trust an unverified ssh-keyscan result.

GitHub settings: production environment restricted to main, required reviewers
if available, DEPLOY_SSH_PRIVATE_KEY and DEPLOY_SSH_KNOWN_HOSTS secrets,
DEPLOY_HOST, DEPLOY_PORT, DEPLOY_USER variables. DEPLOY_ENABLED remains false
or unset until bootstrap and release verification are complete.
DEPLOY_PATH is not consumed; the server path is intentionally fixed.
The server-wide flock serializes frontend and backend release transactions.
