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


## Drizzle learning migration consolidation — decision gate

**Do not delete SQL-only migrations based on their missing snapshots alone.**
The installed Drizzle Kit migration journal in PostgreSQL is the source of
truth for what has been applied; GitHub timestamps are not proof.

The following command reads the journal and schema objects in a PostgreSQL
`READ ONLY` transaction. It does not execute migrations, DDL, DML, cleanup
or any provider operations:

```bash
MIGRATION_INSPECT_DATABASE_URL="$DATABASE_URL" \
  node scripts/inspect-learning-migration-history.mjs
```

If `DATABASE_URL` is not loaded into your interactive shell, set
`MIGRATION_INSPECT_DATABASE_URL` directly to the connection URL of your
existing development database; the inspection is still read-only. Do not
paste connection URLs, passwords, or journal hashes into public tickets.

Compare the journal count/order and schema-object inventory with the last
registered Drizzle migration at
`20261130190000_learning_activity`. **An absent table alone is not proof
that no later migration was applied**: verify the journal as well.

- **All later SQL-only folders confirmed unapplied:** preserve a Git
  backup/branch, retire the unused local-filesystem schema and runtime code,
  remove *only* those unapplied migration folders, then generate one
  reviewed migration using the pinned `pnpm db:generate` command. Review the
  SQL and generated snapshot together; apply only on a disposable `*_test`
  PostgreSQL database first.
- **Any later folder already applied, or journal cannot be reconciled:**
  preserve that folder and applied migration history. Generate forward
  corrective migrations, not a replacement of history. Never delete legacy
  image records until their count and every `assetId` reference are known
  and any necessary Cloudinary backfill is verified.

The inspector **does not automatically authorize consolidation**. Empty
`learning_image_assets` and zero legacy `assetId` blocks reduce the
backfill scope, but do not establish migration application history.
The rollback-only `test-learning-media-references.mjs` remains the
required PostgreSQL relationship regression gate.

## Learning images: Cloudinary/shared-media integration

Study-guide images reuse the existing `POST /media` Cloudinary upload
endpoint and `media` table. Image blocks store `mediaId` and references
are recorded in `learning_media_links`. No dedicated private filesystem
or Sharp decoder is part of the active upload path.

**Do not run `pnpm db:migrate:docker` on your current database until
migration history is reconciled.** Timestamped migration folders after
`20261130190000_learning_activity` were authored with SQL but are
missing their required Drizzle Kit 1.0 RC `snapshot.json` files.
A successful SQL-source inspection alone is insufficient.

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