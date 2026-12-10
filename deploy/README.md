# Solve Tracker production Compose

The backend repository owns the shared application Compose manifest. Copy
compose.production.yaml to /home/deploy/applications/solve-tracker/ on the VPS.
Do not copy source code or build images on the VPS.

Files in the `deploy`-owned application directory:
- compose.production.yaml
- bootstrap.env (from deploy/images.env.example; release references, not secrets)
- images.env (the current release, generated after successful bootstrap)
- config/backend.env (from backend .env.production.example)
- config/frontend.env (from frontend .env.production.example)
- config/migration.env (from deploy/migration.env.example)

Keep config/ mode 0700 and credential files mode 0600. The migration receives
only its database URL. Backend and migration images must originate from the
same backend commit. Prefer immutable image digests. Use the digest references from the publishing workflow.

The external solve-tracker-data network and shared-postgres must already exist.
The network and shared services must be available to the rootless daemon.
No database or Redis service is created here. The app network permits outbound
access for backend email/media providers. Nginx uses loopback ports 3100 and
3101; the browser calls https://practice-api.aponika.com directly. Resource limits are
initial budgets, subject to load testing.

For first installation, populate bootstrap.env from deploy/images.env.example
with the three published digest references. Install bootstrap.sh as
`/opt/scripts/solve-tracker-bootstrap` (root:root 0755) and install
`deploy/rootless.sh` as `/opt/scripts/solve-tracker-rootless` (root:root 0644).
Run bootstrap as `deploy` after installing runtime credentials and confirming
`DEPLOY_ENABLED` is false. Bootstrap and release both select the `rootless`
context and hold `.deploy.lock` in the application directory.
It refuses an existing application installation, migrates and seeds the
database, starts both services and checks the backend readiness and frontend root
endpoints before creating images.env. Use a dedicated new database.
If interrupted, inspect releases/pending and the database before recovery.
There is no previous image to restore on first installation.
Never print fully interpolated Compose configuration in CI logs.
