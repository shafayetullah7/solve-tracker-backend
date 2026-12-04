# Phase 6 — Production security and deployment review

This branch follows the completed Phase 5 resource-exhaustion work. These items are application/code safeguards, **not** proof of production infrastructure configuration.

## Safeguards implemented

- API responses (including anonymous health routes) send `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a restrictive `Permissions-Policy`.
- Production image uses a separate builder and runtime stage. Dev dependencies are removed in the builder; the final image does not inherit build layers. Only `dist`, production `node_modules`, and the package manifest are copied to the runtime, which uses the unprivileged `node` user.
- Docker build context excludes dotenv files, private keys, backup exports, node_modules, compiled output, logs, and git history.
- CI builds the actual production target and checks that the image has a non-root user and includes the compiled entrypoint.
- CI runs `pnpm audit --prod --audit-level high` against the pinned lockfile and fails on high/critical production dependency advisories. Multer, Cloudinary, and transitive cross-spawn were raised to patched releases during this phase; verify current audit output on each run.
- Production validation and the read-only preflight reject documented placeholder Cloudinary credentials without printing their values.
- Existing production validation requires HTTPS `FRONTEND_ORIGIN`, secure `__Host-` cookies, distinct JWT signing keys, Resend delivery, and disabled Swagger. The read-only production preflight rejects dummy email credentials.

## Before deploying (manual operator gates)

1. Set actual high-entropy JWT secrets and Cloudinary/Resend credentials only through deployment secrets (not source files or CI logs); rotate compromised keys.
2. Verify Resend sender domain (SPF/DKIM) and real inbox delivery, including reset and verification mail.
3. Terminate TLS at a trusted reverse proxy; enable HSTS after HTTPS is validated, set suitable connection and request timeouts, enforce proxy body limits, and configure edge rate limits for public endpoints including `/health/ready`.
4. Bind PostgreSQL/Redis to private interfaces, use strong database credentials, restrict firewall ingress, apply vendor security updates, and keep encrypted offsite backups with restore drills.
5. Verify environment and production preflight; keep `SWAGGER_ENABLED=false` and `AUTH_COOKIE_SECURE=true`.
6. Confirm the CI production-dependency audit is green for the final commit and review moderate/low findings separately; monitor for new advisories after release. A passing registry advisory scan is not proof that every vulnerability has been discovered.
7. Load-test under realistic concurrency. Existing in-memory rate limits are **per process** and need a shared store or trusted edge limiter for multiple backend replicas.
8. Confirm liveness and readiness probes work with the deployed reverse proxy, not only with the local container.

## Release verification

Require a successful full backend CI run for the latest commit on `security/phase-6-deployment-hardening`. Do not merge into `main` automatically.
