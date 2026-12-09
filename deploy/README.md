# Solve Tracker production Compose

The backend repository owns the shared application Compose manifest. Copy
compose.production.yaml to /opt/applications/solve-tracker/ on the VPS.
Do not copy source code or build images on the VPS.

Root-owned files:
- compose.production.yaml
- bootstrap.env (from deploy/images.env.example; release references, not secrets)
- images.env (generated after successful bootstrap)
- config/backend.env (from backend .env.production.example)
- config/frontend.env (from frontend .env.production.example)
- config/migration.env (from deploy/migration.env.example)

Keep config/ mode 0700 and credential files mode 0600. The migration receives
only its database URL. Backend and migration images must originate from the
same backend commit. Prefer immutable image digests. Use the digest references from the publishing workflow.

The external solve-tracker-data network and shared-postgres must already exist.
No database or Redis service is created here. The app network permits outbound
access for backend email/media providers. Nginx uses loopback ports 3100 and
3101; the browser calls https://practice-api.aponika.com directly. Resource limits are
initial budgets, subject to load testing.

For first installation, populate bootstrap.env from deploy/images.env.example
with the three published digest references. Install bootstrap.sh as
/opt/scripts/solve-tracker-bootstrap (root:root 0755). Run it as root only
after runtime credentials are installed and DEPLOY_ENABLED is false.
It refuses an existing application installation, migrates and seeds the
database, starts both services and checks the backend readiness and frontend root
endpoints before creating images.env. Use a dedicated new database.
If interrupted, inspect releases/pending and the database before recovery.
There is no previous image to restore on first installation.
Never print fully interpolated Compose configuration in CI logs.
