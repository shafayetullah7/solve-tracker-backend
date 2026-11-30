import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Read-only source consistency preflight for legacy image and shared-media migrations.
 * Checks are intentionally narrow; they are not a substitute for drizzle-kit
 * snapshot generation, applying the migrations, or querying database catalogs.
 */
const root = resolve(import.meta.dirname, '..');
const read = (path) => readFile(resolve(root, path), 'utf8');
const failures = [];
function requireSource(source, pattern, description) {
  if (!pattern.test(source)) failures.push(description);
}

const migrations = [
  '20261130230000_learning_image_assets',
  '20261130240000_learning_image_blocks',
  '20261130250000_learning_image_deletion',
  '20261130260000_learning_image_cleanup_outbox',
  '20261130270000_learning_image_upload_idempotency',
  '20261130280000_learning_media_links',
];
const contents = await Promise.all(migrations.map(name =>
  read(`drizzle/${name}/migration.sql`)));
const [assets, blockEnum, deletion, outbox, idempotency, links] = contents;

requireSource(assets, /CREATE TABLE "learning_image_assets"/i, 'Image assets table is missing');
requireSource(assets, /ON DELETE CASCADE/i, 'Image assets must cascade on hard guide deletion');
requireSource(assets, /learning_image_assets_storage_key_uniq/i, 'Storage keys must be unique');
requireSource(blockEnum, /ALTER TYPE "learning_block_type" ADD VALUE IF NOT EXISTS 'image'/i,
  'Image content enum migration is missing');
requireSource(deletion, /ADD COLUMN "deleting_at"/i,
  'Pending deletion marker migration is missing');
requireSource(outbox, /CREATE TABLE "learning_image_cleanup_outbox"/i,
  'Independent cleanup outbox is missing');
requireSource(outbox, /CREATE TRIGGER learning_image_assets_enqueue_cleanup/i,
  'Cleanup trigger is missing');
requireSource(outbox, /AFTER DELETE ON learning_image_assets/i,
  'Cleanup trigger must run after metadata deletion');
requireSource(outbox, /ON CONFLICT \("storage_key"\) DO NOTHING/i,
  'Cleanup trigger must be duplicate-safe');
requireSource(idempotency, /CREATE UNIQUE INDEX "learning_image_assets_request_uniq"/i,
  'Guide-scoped upload request uniqueness is missing');
requireSource(idempotency, /learning_image_assets_request_pair_check/i,
  'Upload request ID/fingerprint pair constraint missing');
requireSource(idempotency, /learning_image_assets_request_hash_check/i,
  'Upload request fingerprint format constraint missing');
requireSource(links, /CREATE TABLE "learning_media_links"/i,
  'Shared media reference table migration is missing');
requireSource(links, /ON DELETE RESTRICT/i,
  'Shared media link must restrict media deletion while referenced');

// Drizzle Kit 1.0 RC requires a snapshot.json for each timestamped folder.
// SQL-only folders can be silently missed by the generator/migrator workflow.
for (const name of migrations) {
  try {
    const entry = await stat(resolve(root, `drizzle/${name}/snapshot.json`));
    if (!entry.isFile() || entry.size === 0)
      failures.push(`Missing nonempty Drizzle snapshot: ${name}`);
  } catch {
    failures.push(`Missing Drizzle snapshot: ${name}`);
  }
}

const [outboxTable, assetTable] = await Promise.all([
  read('src/database/schema/learning/learning-image-cleanup-outbox.table.ts'),
  read('src/database/schema/learning/learning-image-assets.table.ts'),
]);
requireSource(outboxTable, /learning_image_cleanup_outbox_key_check/,
  'Drizzle outbox table has drifted from SQL storage-key constraint');
requireSource(assetTable, /learning_image_assets_request_hash_check/,
  'Drizzle image table has drifted from SQL request-fingerprint constraint');
requireSource(assetTable, /learning_image_assets_request_uniq/,
  'Drizzle image table has drifted from SQL request uniqueness');

console.log(JSON.stringify({
  consistent: failures.length === 0,
  checkedMigrations: migrations.length,
  findings: failures,
  warning: 'Static source inspection only; migration registration, Drizzle snapshots and live database require independent verification.',
}, null, 2));
if (failures.length) process.exitCode = 1;
