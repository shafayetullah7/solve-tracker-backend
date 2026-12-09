# Production configuration (codebase)

Hosting-specific packaging (images, reverse proxy, secrets store) is chosen at deploy time. The application enforces production policy through environment validation.

## Required when `NODE_ENV=production`

See commented block in [`.env.example`](.env.example). Summary:

- `SWAGGER_ENABLED=false`
- `AUTH_COOKIE_SECURE=true` with `__Host-access` and `__Host-refresh` cookie names
- `FRONTEND_ORIGIN` must be `https://…` (exact origin, no path)
- `EMAIL_DELIVERY_MODE=resend` with `RESEND_API_KEY` and `RESEND_FROM`
- Independent `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (≥ 32 bytes each)

Validation lives in [`src/config/environment.ts`](src/config/environment.ts). A fixture used in tests is [`test/production-environment.ts`](test/production-environment.ts).

## Health checks

| Path | Purpose |
| --- | --- |
| `GET /health` | Liveness — returns `{ "status": "ok" }`, no database I/O |
| `GET /health/ready` | Readiness — `SELECT 1` via PostgreSQL; `503` if unavailable |

Both responses set `Cache-Control: no-store`.

## Database

- Run `pnpm db:migrate` before starting new backend versions.
- **Learning guides:** private-guide APIs ship with the learning schema migrations; there is **no** separate backend feature flag. Frontend visibility is controlled at build time via `VITE_LEARNING_GUIDES_ENABLED` ([LEARNING_6_PHASE_SIGNOFF.md](docs/learning/LEARNING_6_PHASE_SIGNOFF.md)).
- **Rollforward:** do not drop learning tables in production; fix schema forward with new migrations. App rollback = prior container + frontend flag off ([LEARNING_7D_RESULTS.md](docs/learning/LEARNING_7D_RESULTS.md)).
- **Learning beta (ops):** staging checklist, rate-limit env tuning, and probe/smoke steps — [LEARNING_7F_RESULTS.md](docs/learning/LEARNING_7F_RESULTS.md).
- **Learning beta (data rights):** export scope, account erasure API, and operator feedback env — [LEARNING_7G_RESULTS.md](docs/learning/LEARNING_7G_RESULTS.md).
- **Learning beta (rollout):** staging smoke, cohort widen, rollback — [LEARNING_BETA_RUNBOOK.md](docs/learning/LEARNING_BETA_RUNBOOK.md) ([LEARNING_7H_RESULTS.md](docs/learning/LEARNING_7H_RESULTS.md)).
- **Backups:** use logical dumps (`pg_dump`); restoring the database does not restore external media bytes. Rehearsal script: `node scripts/rehearse-learning-migration-upgrade.mjs` (see [scripts/README.md](scripts/README.md)).
- **User handles:** deploy **both** migrations `drizzle/20261118102214_add-user-handle` (nullable rollout) and `drizzle/20261118103421_backfill-user-handle-not-null` (backfill + `NOT NULL` + unique index) before starting an app build that expects `users.handle` on every row. Skipping the second migration leaves nullable handles and breaks register/session contracts. Details: [docs/USER_HANDLE_RESULTS.md](docs/USER_HANDLE_RESULTS.md).
- `pnpm db:seed` only inserts shared platform reference rows (idempotent); it does not create users.
- Use TLS in `DATABASE_URL` when the provider requires it.

## Public API host

Serve the frontend at `https://practice.aponika.com` and terminate TLS for
`https://practice-api.aponika.com` at the VPS edge. Forward the API virtual
host to `127.0.0.1:3101` with paths unchanged. Nest uses the exact
`FRONTEND_ORIGIN=https://practice.aponika.com` for CORS and CSRF validation.
Cookies are host-only on the API hostname. Keep authenticated API responses
out of shared caches. Owned guide images stay a `302` to Cloudinary unless the
request `Accept` header includes `application/json`, in which case the response
is `{ "url": "<https delivery url>" }` so the browser can load the asset
without reading a cross-origin redirect.

## Google OAuth

Production startup requires Google Cloud credentials and an HTTPS redirect URI. Full behavior: [docs/GOOGLE_OAUTH_RESULTS.md](docs/GOOGLE_OAUTH_RESULTS.md).

### Google Cloud Console

- Create an **OAuth 2.0 Web client**.
- **Authorized redirect URI** must match `GOOGLE_OAUTH_REDIRECT_URI` exactly, typically  
  `https://practice-api.aponika.com/auth/google/callback` (the API host forwards the path directly to Nest).

### Environment

| Variable | Production notes |
| --- | --- |
| `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` | Required runtime credentials from the secret store |
| `GOOGLE_OAUTH_REDIRECT_URI` | HTTPS API origin followed by `/auth/google/callback` |
| `FRONTEND_ORIGIN` | Public browser origin (no path); must match cookie `Secure` policy |
| `AUTH_COOKIE_SECURE` | Must be `true` in production |
| `SWAGGER_ENABLED` | `false` (OAuth redirect routes are not in OpenAPI either) |

Before rolling out a new image, run `pnpm auth:preflight` with the production
environment and verify a complete Google sign-in in staging. Google sign-in
and Discover ship with the frontend. Discover uses the existing sign-in,
sharing, and public-web access rules.

For application rollback, use the [release recovery procedure](deploy/recovery.md).

## Google RISC — Cross-Account Protection (optional)

Receiver is implemented in R4; **stream registration** is an ops task (R5). Full steps: [docs/GOOGLE_RISC_STREAM_SETUP.md](docs/GOOGLE_RISC_STREAM_SETUP.md).

### Delivery URL

Google POSTs a Security Event Token (JWT string) to:

`https://practice-api.aponika.com/auth/google/risc`

Google sends events directly to the API host. No CSRF headers; raw JWT body (8KB cap).

### Environment

| Variable | Production notes |
| --- | --- |
| `GOOGLE_RISC_ENABLED` | `true` only after staging `stream:verify` and sign-off ([GOOGLE_RISC_R5_RESULTS.md](docs/GOOGLE_RISC_R5_RESULTS.md)) |
| `GOOGLE_OAUTH_CLIENT_ID` | Primary SET `aud` |
| `GOOGLE_RISC_AUDIENCE` | Optional override if Google assigns a distinct receiver id |
| `GOOGLE_RISC_EVENT_TTL_SECONDS` | Optional receipt retention (default 30 days) |

### Preflight (no Google API)

```bash
RISC_PUBLIC_URL="https://practice-api.aponika.com/auth/google/risc" pnpm preflight:google-risc
```

Empty POST → **400** when RISC enabled; **404** when disabled.

### Rollback

1. `stream:update` with `status: disabled` in Google Cloud (stop delivery).
2. `GOOGLE_RISC_ENABLED=false` and redeploy (webhook **404**).

## Verification

```bash
cd solve-tracker-backend
pnpm verify:phase-9
```

This runs unit/e2e tests (including health), build, and OpenAPI drift check. It does not deploy or send email.