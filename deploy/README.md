# Solve Tracker production Compose

The backend repository owns the shared application Compose manifest. Copy
compose.production.yaml to /opt/applications/solve-tracker/ on the VPS.
Do not copy source code or build images on the VPS.

Root-owned files:
- compose.production.yaml
- images.env (from deploy/images.env.example; release references, not secrets)
- config/backend.env (from backend .env.production.example)
- config/frontend.env (from frontend .env.production.example)
- config/migration.env (from deploy/migration.env.example)

Keep config/ mode 0700 and credential files mode 0600. The migration receives
only its database URL. Backend and migration images must originate from the
same backend commit. Prefer immutable image digests. Image names are proposed
until the publishing workflow is implemented.

The external solve-tracker-data network and shared-postgres must already exist.
No database or Redis service is created here. The app network permits outbound
access for backend email/media providers. Nginx uses loopback ports 3100 and
3101; frontend SSR uses http://backend:3000 internally. Resource limits are
initial budgets, subject to load testing.

From the VPS application directory, after real credentials and image references
are installed:

```sh
docker compose --env-file images.env -f compose.production.yaml config --quiet
docker compose --env-file images.env -f compose.production.yaml --profile migration pull
docker compose --env-file images.env -f compose.production.yaml run --rm --no-deps migration
docker compose --env-file images.env -f compose.production.yaml up -d --wait backend frontend
```

Stop on migration failure. These are manual first-deployment commands, not a
complete upgrade or rollback procedure. Do not run them until the images are
published and migration compatibility is verified. Reference-data seeding,
proxy trust, release locking and rollback are addressed in later phases.
Never print the fully interpolated Compose configuration in CI logs.
