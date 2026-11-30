# Learning image storage: Cloudinary/shared media migration

Status: implementation in progress. **Do not enable legacy learning-image uploads**.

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
