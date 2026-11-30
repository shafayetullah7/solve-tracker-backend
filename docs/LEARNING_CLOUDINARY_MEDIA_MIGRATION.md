# Learning image storage: Cloudinary/shared media migration

Status: shared-media block schema, ownership-checked transactional link writes,
and non-destructive migration SQL authored; database migration registration,
backfill and API integration are still pending. **Do not enable legacy learning-image uploads**.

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

## Cloudinary delivery implementation

`GET /learning/guides/:guideId/images/:mediaId` now performs an
owner-scoped join through `learning_media_links` and shared `media`, then
responds with HTTP 302 to the Cloudinary URL derived by `MediaService`.
The former guide-specific DELETE route was removed; media deletion must be
implemented using the shared media lifecycle with reference-aware cleanup.

**Privacy caveat:** the existing `MediaService.deliveryUrl` uses Cloudinary
public delivery URLs. The backend checks ownership *before issuing the
redirect*, but the resulting CDN URL is not access-controlled. Do not treat
this endpoint as private image delivery. Before enabling this flow for private
study guides, introduce authenticated proxy streaming or Cloudinary's private
asset/signed URL mechanism, and confirm the provider account settings.

The new table SQL is authored but is not yet established as a registered
migration. Until it is applied, this lookup must not be advertised as working
end to end. Historical `assetId` content also needs a verified backfill.

## Authenticated delivery phase

The shared `media` table now has an authored `delivery_type` column
(default `upload` to preserve the public avatar/gallery behavior) and an
authored forward SQL migration at
`drizzle/20261130290000_media_delivery_type/migration.sql`.
Only `delivery_type='authenticated'` image records are eligible for private
guide linking or delivery; existing publicly uploaded media is **not**
automatically promoted to private.

An authorized learning-image lookup now calls Cloudinary
`private_download_url` with `type='authenticated'` and a 60-second
`expires_at`, rather than exposing a public Cloudinary CDN address. The
resulting URL is a short-lived bearer URL: anyone holding it can download
until expiry, so avoid logging/referring/sharing it and keep response caching
disabled. These downloads use the Cloudinary API rather than cached CDN
delivery, with potential additional bandwidth charges.

**This does not yet enable uploads.** The shared media uploader currently
creates regular `upload` delivery-type assets. The next phase must provide a
validated, authenticated Cloudinary upload path that sets the corresponding
`media.delivery_type` on insert, with failure cleanup using the correct
Cloudinary delivery type. The route must remain disabled until the migration
is registered and applied to the intended test database, then validated
end-to-end. Never change an existing public media row to `authenticated`
without actually changing its Cloudinary object delivery type.
