# Phase 7 — Final OWASP Top 10:2025 evidence and release assessment

**Scope:** Practice (solve-tracker-backend + solve-tracker-frontend), cumulative security branches, against [OWASP Top 10:2025](https://top10.owasp.org/). This is a source-control review plus automated CI/integration/browser verification, **not** a production penetration test or certification.

## Code-level evidence by OWASP 2025 category

| Category | Controls and evidence inspected | Outstanding boundary / verification |
| --- | --- | --- |
| **A01 Broken Access Control** | `src/modules/auth/http/access.guard.ts` authenticates sessions; ownership checks and cross-user privacy regressions in `scripts/test-learning-privacy-integration.mjs`, `test-learning-data-rights-integration.mjs`, `test-profile-integration.mjs`, and public discovery integration tests; learning media access is scoped to owners. Author-supplied external guide URLs are never fetched by backend (SSRF boundary). | Retest object-level permissions and SSR proxy routing against staging with realistic accounts; no blanket assertion for uninspected endpoints. |
| **A02 Security Misconfiguration** | Production schema requires secure host-only cookies, HTTPS frontend origin, Resend mode and Swagger disabled. `src/configure-app.ts` sets baseline response security headers. `Dockerfile` uses a separate unprivileged runtime. `.dockerignore` excludes dotenv/key/backup artifacts. | HSTS, TLS, firewall, proxy/body limits, database access and private networking require deployed configuration review. |
| **A03 Software Supply Chain Failures** | Production `pnpm audit --prod --audit-level high` gate; pinned lockfile; patched `multer`, `cloudinary` and transitive `cross-spawn`. Production Docker image is built and checked in CI. | Monitor newly published advisories; implement a documented update/release process and review base-image security after deployment. |
| **A04 Cryptographic Failures** | Distinct JWT signing secrets, bounded access/session lifetimes, HttpOnly/Secure/SameSite cookies in `auth.cookies.ts`, password hashing policy enforced in config. | Key provisioning, storage, rotation, TLS and database/backups encryption cannot be proven from repository review. |
| **A05 Injection** | Zod request schemas; bounded JSON import complexity in `learning-json-resource-budget.ts`; external learning URLs accept only explicit HTTP(S) navigation. Frontend `ReadingMarkup`, diagram/math blocks render typed elements/text rather than user HTML. | Manual adversarial verification of query construction, template sinks and all external data paths remains necessary; CI cannot establish zero injection defects. |
| **A06 Insecure Design** | Per-user rate-limit controls, source/body/page limits, PostgreSQL query/pool timeouts, transactional guide imports and replay/idempotency checks. | Distributed rate limits and edge DDoS protection are not provided by in-process limiters; capacity load-test is out of scope. |
| **A07 Authentication Failures** | Session rotation, replay revocation, multi-device invalidation, password-change revoking outstanding reset links, verified-email ownership and safe OAuth account linking. `scripts/test-auth-integration.mjs`, `scripts/test-email-ownership-integration.mjs`, `scripts/test-google-oauth-integration.mjs`. | Verify actual production email delivery and OAuth provider configuration. |
| **A08 Software or Data Integrity Failures** | JSON-only import preview/commit schema checks, transactional persistence, operation receipts and regression tests; trusted CI lockfile install and generated API contract checks. | CI/CD permissions, deployment artifact provenance and backup restore/rollback remain operational controls. |
| **A09 Security Logging and Alerting Failures** | Current CI provides test evidence and workflow failure notifications. | **Not closed:** code review does not establish centralized security event collection or actionable production alert routing; define monitoring and incident ownership before production. |
| **A10 Mishandling of Exceptional Conditions** | Structured auth errors, invalid-user and cross-user access denial tests, failed import rollback and consumed-preview concurrency tests. | Exercise infrastructure failures (timeouts, database disconnects, partial external-provider failures) under staging fault injection. |

## Phase 7 cross-repository acceptance

The frontend Phase 7 workflow must test against **backend `security/phase-7-final-owasp-audit`**, not the obsolete Phase 3 branch. Required verification on exact branch heads:

- Backend: audit, production Docker build, type-aware lint, compilation, unit/e2e, migration, auth/privacy/import/discovery integrations, generated OpenAPI contract.
- Frontend: typecheck, lint, unit tests, production build, same-origin live acceptance with PostgreSQL, real Chromium browser acceptance, API generated-type contract using the same backend revision.
- Review results and repair failures without bypassing any gate. A passing previous commit does not sign off a changed branch head.

## Release disposition

**Code and automated-test sign-off:** only after **all** backend and cross-repository CI jobs pass on final heads. **Production release sign-off:** not granted here. Requires manual verification of operations, reverse proxy, secrets/rotation, SPF/DKIM mail, backup restoration, monitoring/alerting, and authorized staging security tests. Do not merge into `main` automatically.
