# Study-guide images: Cloudinary/shared-media migration

**Implementation status (November 30, 2026): Code refactor and generated
contracts completed on `feature/learning-experience`.**

- NestJS reuses the existing authenticated `POST /media` and Cloudinary
  provider; `GET /media/:mediaId` resolves owner-scoped upload receipts.
- Image blocks persist `{ mediaId, altText, caption? }` and reference
  `learning_media_links` transactionally. The guide image route checks
  ownership before redirecting to the ordinary public Cloudinary URL.
- The old private-filesystem image implementation, its active Drizzle tables,
  and its management scripts were removed from the feature branch.
- The canonical migration was generated using pinned
  `drizzle-kit@1.0.0-rc.5` as
  `20261130190001_learning-shared-media/migration.sql` plus
  `snapshot.json` (format 9). `pnpm db:check` passed during generation.
- NestJS-generated `openapi.json` and frontend-generated
  `backend.d.ts` are committed. Neither contains `assetId`.
- Temporary generation workflows were removed after committing the outputs.

**Verification is separate:** This note reports committed code, not
production/database acceptance. The user deferred testing. Migration
application to a real PostgreSQL database has not been performed here.
Because no application data need be preserved, there is no legacy-asset
backfill in scope. If an old migration journal exists despite empty tables,
reconcile it before applying migrations.

## Historical implementation decisions (superseded where noted)

## Contract and current discrepancy

`MEDIA_CONVENTIONS.md` is the established contract for uploaded user images:
Cloudinary stores bytes; the `media` table owns provider identifiers and owner
identity; the authenticated `POST /media` API is the shared upload pipeline.

The learning-image prototype diverged from it by introducing
`learning_image_assets`, `LearningPrivateImageStore`, and a separate
`POST /learning/guides/:guideId/images` flow. The legacy guard now fails
closed even when the old environment flags are enabled, to prevent newly
uploaded objects being written to an unsupported local store.

The shared `media.usage_count` is currently a 0–2 slot count strictly for
gallery and avatar. **Do not increment it for learning content.** A learning
block can be copied and referenced by multiple nodes, so learning references
need their own typed association and lifecycle rules.

## Empty-database consolidation decision

The owner confirmed that the database has no application data to preserve.
The eight invalid SQL-only migrations after
`20261130190000_learning_activity` were removed from the feature branch.
The active schema has only activity responses/history, the image enum value,
and shared Cloudinary `learning_media_links`; legacy local-image tables are
excluded. A GitHub Actions workflow and corresponding local commands are
configured to generate the new migration **and its snapshot** with the exact
pinned `drizzle-kit@1.0.0-rc.5`. A second workflow regenerates frontend
OpenAPI types from the current NestJS application. Neither generated output
is assumed complete until its files appear in the branch.

The historical notes below describe earlier source states, not remaining
requirements to implement local filesystem storage.

## Implementation phases

1. **Schema and data compatibility.** Inventory existing rows and whether any
   `learning_image_assets` have persisted objects in development/staging.
   Investigate Drizzle migration registration first: the observed
   `db:check` output identifies `20261130190000_learning_activity` as the
   latest recognized migration while newer SQL files exist. Do not delete,
   rewrite, regenerate or mark the newer SQL files as applied until their
   registry and actual DB state are reconciled.
2. **Learning-media references.** Introduce an explicit FK-backed link from
   each authored image block to `media.id`, scoped to the owning guide.
   Validate `media.user_id === guide.owner_id` inside the same transaction as
   content replacement and copy. Soft-deleted/recoverable nodes continue
   holding a reference. Preserve existing block identity and idempotent
   operation receipts; enforce that deletion and orphan cleanup do not remove
   referenced Cloudinary objects. Decide if the reference table is canonical
   or derived in order to avoid stale links on block replacement.
3. **Use the existing uploader.** Learning image uploads must enter through
   `POST /media` and the shared `CloudinaryService` and `MediaService`.
   Keep server-side MIME/size and decoded image safety checks, and avoid a
   second provider adapter. Do not persist Cloudinary delivery URLs in block
   payloads. Resolve delivery hints from an authorized `media` record.
4. **Backfill / retire prototype.** If prototype assets exist, export them
   from private storage, upload to Cloudinary, insert owned `media` rows,
   rewrite authored references transactionally, and verify checksums and
   referential integrity. Do not destroy the old storage until recovery and
   rollback plans are proven. Retire the local-store services, image-specific
   lifecycle and database objects only by *forward* migrations after the
   backfill and validation; do not edit applied historical migrations.
5. **End-to-end checks.** In a dedicated Docker-hosted `*_test` database,
   cover cross-user ownership (404), same-media reuse across blocks, copy,
   replace, recover, delete, and account erasure. Test concurrent updates,
   Cloudinary upload failure after validation, database failure after provider
   upload, and idempotent cleanup. Regenerate backend OpenAPI and frontend
   types; verify integration in the app before enabling the new flow.

## Release safety

- The existing `POST /learning/guides/:guideId/images` legacy endpoint must
  remain unavailable; enabling `LEARNING_IMAGE_UPLOAD_ENABLED` does not
  activate it.
- Do not set image-readiness certification variables until they cover the new
  Cloudinary/media design. The old local-filesystem readiness script is
  obsolete as a release authorization mechanism and must be revised.
- Do not run migration experiments against the active development database
  containing important data; use a separate test database in the existing
  PostgreSQL container.
- Do not expose Cloudinary credentials or directly trust client-provided URLs.

## Changes authored in this phase

- Image blocks now accept `{ mediaId, altText, caption? }` instead of `assetId`.
- Content replacement and subtree copy validate the shared `media` record is
  owned by the same user as the guide and is Cloudinary-backed, then insert
  a `learning_media_links` row in the same transaction as the authored block.
- `learning_media_links.media_id` has an FK that restricts deleting referenced
  `media` rows. Blocks deleted by content replacement cascade their links.
  Recovered/soft-deleted nodes keep their original links until hard deletion.
- SQL is authored in
  `drizzle/20261130280000_learning_media_links/migration.sql` but **must not
  be assumed applied or registered**. Existing images with `assetId` are not
  automatically migrated; they require a deliberate backfill before this is
  ready to serve existing content.
- The existing `POST /media` already creates Cloudinary-backed media records.
  The guide-specific upload route remains disabled. Backend image-read delivery
  and the frontend consumer still need migration from legacy asset semantics.

Before running `pnpm db:migrate:docker`, reconcile the migration history;
Drizzle previously reported a newer authored migration than its latest
recognized migration. Do not run `db:generate` or `db:migrate` on your
active development database simply to clear that warning.

## Simplified shared-media delivery decision

Study-guide images use the ordinary authenticated `POST /media` upload
endpoint and Cloudinary's standard public image URLs. The canonical image
identity is `media.id`, stored in an image block as `mediaId`. The explicit
`learning_media_links` table protects references independently of the
gallery/avatar `usage_count` convention.

`GET /learning/guides/:guideId/images/:mediaId` verifies guide ownership
and the media relationship before redirecting to the ordinary Cloudinary URL.
**A Cloudinary public URL can be accessed by anyone who has the URL**, even
after logging out of Practice; this is an accepted privacy tradeoff for the
current release. Do not describe this as truly private image delivery.

No `delivery_type` field, authenticated Cloudinary uploads, temporary signed
URLs, or separate private upload API are used. Existing Cloudinary user-media
uploads are intentionally reused. The legacy guide-filesystem upload endpoint
remains disabled.

The `learning_media_links` migration is authored but migration registration
and DB integration must be verified. Existing older `assetId` payloads and
local `learning_image_assets` need an explicit non-destructive migration or
compatibility path before production use.

## Shared upload preview (implemented)

The existing `POST /media` returns `{ id, url }`. The new authenticated
`GET /media/:mediaId` checks `media.user_id` against the authenticated
user and returns the same `{ id, url }` shape for an image. An unlinked
upload can therefore be previewed in the study-guide editor without adding
it to the gallery or creating a second upload endpoint.

The editor should upload through `POST /media`, retain `id`, show its
returned `url`, and save image block payload `{ mediaId: id, altText, caption? }`.
On reopening the editor, it can resolve a previously uploaded image through
`GET /media/:mediaId`. Final published lesson image delivery may use the
existing `GET /learning/guides/:guideId/images/:mediaId` link check.

Unlinked uploads remain eligible for the existing orphan cleanup convention;
referenced images must be excluded from cleanup by the
`learning_media_links` FK/usage check. Do not delete provider objects first
while the corresponding media row is still referenced.

**This is normal public Cloudinary delivery.** The authenticated lookup
prevents cross-account metadata access, but the returned Cloudinary URL is
public to anyone who knows it. This is intentional for the current scope.

## Refactor completion check (pending environment verification)

- Backend feature-branch CI source checks are defined in
  `.github/workflows/learning-refactor-check.yml`. A workflow file is not
  proof of a passing build; inspect the actual GitHub Actions run.
- Frontend `createMediaApi` now exposes `uploadImage` (same `POST /media`
  implementation used by `uploadAvatar`) and `resolveOwnedImage` (the
  authenticated `GET /media/:mediaId` endpoint), with contract tests.
- Account erasure deletes owned `learning_guides` first, in the existing
  account-erasure database transaction, so their media links cascade before
  user-owned `media` rows cascade. A rollback-only PostgreSQL test in
  `scripts/test-learning-media-references.mjs` exercises this ordering.
- Source-level repairs and tests have been committed, but the repository
  connector cannot run local Docker/PostgreSQL tests. No destructive
  migration, historical asset deletion, or provider cleanup was performed.

**Release blocker:** the migration chain after
`20261130190000_learning_activity` includes SQL-only folders without
required Drizzle `snapshot.json` metadata. Reconstruct this history with
pinned Drizzle Kit against an inspected migration journal and disposable
`*_test` database. Do not fabricate snapshots, run migrations against the
active database, or delete legacy filesystem assets until legacy data is
measured and backfilled.
