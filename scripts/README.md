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


## Local Drizzle reset and fresh migration regeneration

**Drizzle Kit `1.0.0-rc.5` does not provide a single "redo everything"
command.** `generate` creates migration SQL and snapshots from the schema;
`migrate` applies missing migrations tracked in the database journal;
`push` synchronizes schema without rebuilding the migration journal; and
`drizzle-kit drop` was removed in v1.

The following project scripts wrap these standard commands for a disposable
**Docker development database**. They are intentionally destructive and
require an explicit confirmation value.

```bash
# Generate a new, single initial migration from current TypeScript schema.
# Does NOT touch PostgreSQL. Backs up the existing drizzle/ folder under
# .temp/drizzle-rebuild-backups/, which is ignored by Git.
pnpm db:generate:fresh --confirm=REPLACE_MIGRATION_HISTORY

# Reset only POSTGRES_DB in the Compose postgres service (public + drizzle
# schemas) and apply the currently committed drizzle/ migration chain.
# DOES NOT rewrite migration files.
pnpm db:reset:docker --confirm=RESET_DEV_DATABASE

# BOTH: backup old drizzle/ migration history, regenerate a fresh initial
# migration with Drizzle Kit, reset the configured Docker database, and migrate.
pnpm db:redo:docker --confirm=REBUILD_DEV_DATABASE_AND_MIGRATIONS
```

The reset tool verifies `POSTGRES_DB` matches the database in
`DOCKER_DATABASE_URL`, targets the `postgres` Compose service, refuses
PostgreSQL maintenance databases and production/CI, and requires confirmation.
It never calls `docker compose down -v`, which could remove other volumes.

**These commands erase all tables and migration journal entries in the
selected development database**; do not use for shared/staging/production
databases, or any database containing data to preserve. The fresh-history
command rewrites the version-controlled migration chain; only use it if no
other deployment depends on existing migration IDs. Review `git status`
and `git diff` afterward, and do not commit the backup from `.temp/`.
If a database reset fails after file generation, the old migration folders
are preserved in the printed backup directory for manual recovery.

For routine schema changes, continue to use `pnpm db:generate` followed by
`pnpm db:migrate:docker`. Do not use these reset commands in ordinary
development.

## Finalized schema target (empty database decision)

The owner has confirmed that there is **no application data** to preserve for
this refactor. The eight unfinished SQL-only learning migration folders after
`20261130190000_learning_activity` were removed from the feature branch.
They were never a valid Drizzle 1.0.0-rc.5 migration chain because they lacked
`snapshot.json`. The preceding complete snapshot remains the generation base.

The active Drizzle schema is the source of truth and includes only these
new learning changes:

- `learning_activity_responses`
- `learning_activity_response_versions`
- `learning_media_links`
- `image` in `learning_block_type`

Obsolete `learning_image_assets` and filesystem cleanup tables are *not*
part of the desired schema. Do not restore them or manually author snapshots.

The consolidated migration has now been generated and committed using the
pinned `drizzle-kit@1.0.0-rc.5`:

- `drizzle/20261130190001_learning-shared-media/migration.sql`
- `drizzle/20261130190001_learning-shared-media/snapshot.json` (format 9)

The NestJS-generated `openapi.json` and matching frontend
`src/lib/api/generated/backend.d.ts` are also committed. Temporary
auto-commit workflows used to create these outputs were removed after
generation; future schema changes should use the normal explicit codegen
process, not automated rewriting of migrations.

To regenerate *after* subsequent schema or API changes:

```bash
# Backend checkout, with DATABASE_URL available for drizzle.config.ts
pnpm db:generate --name=description-of-next-change
pnpm api:export
pnpm api:types
```

`pnpm api:types` writes to the adjacent frontend checkout. Commit and review
both repositories' generated changes. Never edit generated Drizzle snapshots
or OpenAPI TypeScript by hand. Generation does not apply migrations; use
`pnpm db:migrate` against the intended database when deploying. A database
with old migration records may need explicit journal reconciliation even if
its application tables are empty.

## Learning images: Cloudinary/shared-media integration

Study-guide images reuse the existing `POST /media` Cloudinary upload
endpoint and `media` table. Image blocks store `mediaId` and references
are recorded in `learning_media_links`. No dedicated private filesystem
or Sharp decoder is part of the active upload path.

The consolidated migration and matching Drizzle snapshot are committed.
Apply migrations only to the intended database. Previously applied migration
histories still require reconciliation, even if their tables are empty.

### Read-only checks (safe before DB changes)

```bash
pnpm build
pnpm lint
pnpm test
node scripts/audit-learning-media-transition.mjs
pnpm learning:images:check-migrations
```

The audit reports exactly which timestamped folders lack snapshots and
exits nonzero until the metadata is complete. It does not repair or
register migrations. The retired local-filesystem readiness and
native-decoder scripts are not release criteria for shared Cloudinary
media; do not set historical `LEARNING_IMAGE_*_VERIFIED` flags.

### Test-database inventory and integration

Use the existing Docker PostgreSQL container but create a **separate,
disposable database whose name ends in `_test`**. Set
`TEST_DATABASE_URL` to that database explicitly. The audit opens a
read-only transaction and reports any legacy `assetId` blocks and the
number of retained `learning_image_assets` records:

```bash
node scripts/audit-learning-media-transition.mjs
```

The following test intentionally writes fixtures and rolls them back.
**Run it only after a reviewed, registered migration history has been
applied to that test database**, not on the regular development database:

```bash
node scripts/test-learning-media-references.mjs
```

It checks that multiple image blocks can refer to one media row, that
media deletion is blocked while referenced, that soft-deleted nodes
retain links, and that hard deletion releases the references.

### Final acceptance sequence (not yet certified)

1. Reconcile the actual database migration journal and legacy image rows.
   Regenerate missing Drizzle snapshots using the installed pinned
   `drizzle-kit` and reviewed schema history. Do not fabricate snapshots,
   delete applied migration folders, or blindly regenerate the whole
   historical schema.
2. Apply and check migrations on the disposable test database; rerun
   the audit and the media reference integration test.
3. Decide whether legacy filesystem assets exist. If so, migrate them
   to Cloudinary and rewrite `assetId` payloads to `mediaId` with
   a verified data-preserving backfill. Retain the old files until
   checksums and references match.
4. Check the shared media API (`POST /media`, `GET /media/:mediaId`),
   guide image linking and retrieval, duplicate/copy/recovery behavior,
   and owner isolation end to end.
5. Regenerate OpenAPI and frontend types, then verify the frontend reader
   and editor against the backend. Run the full backend and frontend
   exit checks before retiring legacy maintenance code and SQL tables.

The ordinary Cloudinary delivery URL is public to anyone who knows it.
This is the current intentional product tradeoff; it does not make the
study guide's other data public.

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