# Backend scripts

`package.json` keeps **tooling only** (build, unit tests, lint, database, OpenAPI). Integration suites, phase exit gates, and feature verifiers live here as `.mjs` files — run them with `node`, not new `pnpm` aliases.

Working directory: `solve-tracker-backend/`. Most HTTP integration scripts need a fresh build and `TEST_DATABASE_URL` pointing at a database whose name ends in `_test`.

```bash
pnpm build
export TEST_DATABASE_URL=postgresql://practice:practice_dev@127.0.0.1:5437/practice_tracker_test
# optional: MIGRATION_REHEARSAL_DATABASE_URL (defaults to practice_tracker_rehearsal)
# LEARNING_MIGRATION_REHEARSAL_SKIP_RESTORE=1 skips pg_dump when client tools are installed
node scripts/test-auth-integration.mjs
```

## PostgreSQL integration (by feature)

| Script | Notes |
| --- | --- |
| `test-auth-integration.mjs` | Auth HTTP + transactions; mocked email |
| `test-topics-integration.mjs` | Topics CRUD and isolation |
| `test-problems-integration.mjs` | Problems, progress-related matrix |
| `test-profile-integration.mjs` | Profile / media linkage |
| `test-learning-integration.mjs` | Learning guides API |
| `test-learning-privacy-integration.mjs` | Learning data must not leak via Discover/profile/public/progress (`DISCOVER_MODE=full`) |
| `seed-learning-perf-fixture.ts` | Synthetic learning perf data (`--tier=ci\|large`; stress needs `LEARNING_PERF_STRESS=1`) |
| `benchmark-learning-reads.mjs` | `EXPLAIN` + warmed HTTP on list/tree/attempt reads; `--ci` for soft regression asserts |
| `seed-coding-only-rehearsal.ts` | Pre-learning coding fixture for migration rehearsal |
| `rehearse-learning-migration-upgrade.mjs` | Pre-learning → learning upgrade on `practice_tracker_rehearsal`; `--ci` skips dump/restore |
| `seed-learning-e2e.ts` | Optional manual staging fixture; emits `E2E_LEARNING_JSON` |
| `verify-learning-7e.mjs` | Phase 7E cumulative gates; `E2E_LIVE=1` for `verify-ssr-2` only |
| `audit-learning-safe-logging.mjs` | Phase 7F static log audit (learning + assessments) |
| `test-learning-ops-integration.mjs` | Phase 7F health probes, attempt DTO safety, import size |
| `verify-learning-7f.mjs` | Phase 7F exit gate (audit + 7E static + ops integration); `OPS_LIVE=1` optional probe |
| `test-learning-data-rights-integration.mjs` | Phase 7G export/delete/account erasure integration |
| `verify-learning-7g.mjs` | Phase 7G exit gate (7F + data-rights integration) |
| `verify-learning-7h.mjs` | Phase 7H exit gate (7G + optional `BETA_FLAG_BUILD=1` dual frontend build) |
| `test-discover-integration.mjs` | Discover core |
| `test-discover-people-integration.mjs` | Discover people |
| `test-discover-compare-integration.mjs` | Compare flows |
| `test-discover-events-integration.mjs` | Discover events |
| `test-auth-provider-identities.mjs` | Google identity rows |
| `test-google-oauth-auth.mjs` | OAuth auth paths |
| `test-google-oauth-integration.mjs` | OAuth + Postgres |
| `test-risc-receipts.mjs` | RISC receipt store |
| `test-google-risc-handle.mjs` | RISC handler |
| `test-google-risc-http.mjs` | RISC HTTP |
| `test-user-handle-schema.mjs` | Handle schema (no build) |
| `test-backend-restart-persistence.mjs` | Restart persistence |


## Learning images: release preflight (uploads remain disabled)

The normal `pnpm build`, `pnpm lint`, and `pnpm test` checks do **not** prove
that image migrations were applied to PostgreSQL or that the Sharp native
binary works on the deployment platform. Treat these as separate release gates.

1. **Dependency and source checks** (no database access):

   ```bash
   pnpm learning:images:check-migrations
   pnpm learning:images:readiness
   ```

   The first command only compares authored SQL and Drizzle schema source. It
   does not establish migration registration, generated snapshots, or database
   state. The second intentionally reports pending release prerequisites and
   must not be bypassed by setting certification flags speculatively. Pin
   `sharp` to an exact version in **both** `package.json` and the committed
   `pnpm-lock.yaml`; a local `pnpm add --save-exact sharp` is not shared until
   those files are committed. Reinstall with `pnpm install --frozen-lockfile`
   after pulling the dependency commit.

2. **Dedicated PostgreSQL test database** (operator action; migration may
   write to the explicitly selected database): configure and independently
   verify a disposable database with a name ending in `_test`. Do **not**
   point `DATABASE_URL` at a production or shared database for migration.
   Run migrations using the normal project workflow with `DATABASE_URL`
   deliberately set to that test database, and only then inspect its catalog:

   ```bash
   # After setting DATABASE_URL to the dedicated test database:
   pnpm db:check
   pnpm db:migrate
   # TEST_DATABASE_URL must point to the same dedicated test database:
   pnpm learning:images:inspect-schema
   ```

   `inspect-schema` is read-only and requires `TEST_DATABASE_URL` whose
   database name ends in `_test`. It checks image tables, columns, enum,
   indexes, constraints, and cleanup trigger. It cannot prove that historical
   migrations ran in order. Verify upgrade/rollback behavior separately on a
   disposable database before certifying migrations. This project uses
   corrective forward migrations rather than automatic down migrations.

3. **Native image checks** (local CPU/native binaries, no database):

   ```bash
   pnpm build
   pnpm learning:images:check-native
   ```

   The native smoke exercises PNG/JPEG/WebP decoding, re-encoding to WebP,
   metadata omission, and invalid-input rejection. Run it on the actual target
   architecture or equivalent deployment image, not only a developer laptop.

4. **Remaining operator checks:** verify authenticated multipart/CSRF/quotas
   and cross-account ownership using a test environment; verify the private
   image storage is persistent, backed up and cleanable; regenerate OpenAPI
   and frontend types and check compatibility. Only set the five
   `LEARNING_IMAGE_*_VERIFIED` certification variables after their respective
   checks have genuinely passed. Re-run `pnpm learning:images:readiness` with
   `LEARNING_IMAGE_UPLOAD_ENABLED` disabled and `LEARNING_IMAGE_DECODER`
   not set to `sharp`; the gate must be ready **before** enabling uploads.

**Current known release gap:** The branch's dependency manifest does not
currently declare `sharp`, even if it is installed on a developer machine.
The source check alone is not approval to enable uploads.

## Static / fast verifiers

| Script | Notes |
| --- | --- |
| `verify-google-oauth.mjs` | OAuth contract grep (run `pnpm build` first if code changed) |
| `verify-google-risc.mjs` | RISC contract |
| `verify-user-handle.mjs` | Handle contract |

## Exit orchestrators (optional regression umbrellas)

These chain builds, unit tests, integration scripts, and frontend checks. Use when replaying a historical gate; do not add `package.json` entries for them.

| Script | Purpose |
| --- | --- |
| `verify-phase-5-exit.mjs` … `verify-phase-9-exit.mjs` | MVP phase exit criteria |
| `verify-platform-p1.mjs` … `verify-platform-p4.mjs`, `verify-platform-cls.mjs` | Platform classification |
| `verify-discover-e1.mjs` … `verify-discover-e9.mjs`, `verify-discover.mjs` | Discover launch |
| `verify-google-oauth-exit.mjs`, `verify-google-risc-exit.mjs`, `verify-user-handle-exit.mjs` | Feature exit |

## Other utilities

| Script | Notes |
| --- | --- |
| `preflight-google-risc-endpoint.mjs` | RISC endpoint smoke |
| `sign-test-risc-set.mjs` | Sign test RISC payloads |
| `export-openapi.mjs` | OpenAPI snapshot (also via `pnpm api:export`) |
| `generate-api-types.mjs` | Types codegen (frontend calls via `pnpm api:generate`) |

Frontend smoke and contract scripts: `solve-tracker-frontend/scripts/README.md`.