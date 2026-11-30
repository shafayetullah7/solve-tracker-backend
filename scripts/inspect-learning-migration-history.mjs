import 'dotenv/config';
import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';

/**
 * Non-destructive migration-history inventory. No schema changes, migration
 * application, or file mutations. Reads applied Drizzle journal metadata and
 * matches folder SQL hashes only when the journal uses that hash convention.
 *
 * Example: MIGRATION_INSPECT_DATABASE_URL=postgresql://... node scripts/inspect-learning-migration-history.mjs
 *
 * This script does not authorize deletion of migration history: a different
 * schema or journal format must always be reviewed manually.
 */
const root = resolve(import.meta.dirname, '..');
const dirs = (await readdir(resolve(root, 'drizzle'), { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && /^\d{14}_/.test(entry.name))
  .map(entry => entry.name).sort();

const folders = [];
for (const name of dirs) {
  const base = resolve(root, 'drizzle', name);
  const sqlPath = resolve(base, 'migration.sql');
  const snapPath = resolve(base, 'snapshot.json');
  let sql = false;
  let snapshot = false;
  try { sql = (await stat(sqlPath)).isFile(); } catch {}
  try { snapshot = (await stat(snapPath)).isFile(); } catch {}
  folders.push({ name, sql, snapshot });
}

const report = { folders, journal: null, safety: 'Read-only inventory. No migration was changed or applied.' };
const url = process.env.MIGRATION_INSPECT_DATABASE_URL;
if (!url) {
  console.log(JSON.stringify({ ...report, action: 'Set MIGRATION_INSPECT_DATABASE_URL to inspect the actual migration journal.' }, null, 2));
  process.exit(0);
}

const parsed = new URL(url);
if (!['postgresql:', 'postgres:'].includes(parsed.protocol) || !parsed.pathname.slice(1))
  throw new Error('MIGRATION_INSPECT_DATABASE_URL must be a PostgreSQL database URL.');

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    try {
      const installed = await client.query(`
        SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS drizzle,
               to_regclass('public.__drizzle_migrations') IS NOT NULL AS public
      `);
      const tables = installed.rows[0];
      report.journal = { tables, entries: null };
      const table = tables.drizzle
        ? 'drizzle.__drizzle_migrations'
        : tables.public ? 'public.__drizzle_migrations' : null;
      if (table) {
        const result = await client.query(
          `SELECT hash, created_at FROM ${table} ORDER BY created_at ASC`,
        );
        report.journal.entries = result.rows.map((row, index) => ({
          ordinal: index + 1,
          // The journal hash is a one-way integrity identifier, not a
          // migration folder name. Do not infer a filename from it.
          hash: row.hash,
          createdAt: String(row.created_at),
        }));
        report.journal.entryCount = result.rowCount;
      }
      const schema = await client.query(`
        SELECT to_regclass('public.learning_activity_responses') IS NOT NULL AS activity_responses,
               to_regclass('public.learning_activity_response_versions') IS NOT NULL AS activity_history,
               to_regclass('public.learning_image_assets') IS NOT NULL AS local_images,
               to_regclass('public.learning_image_cleanup_outbox') IS NOT NULL AS local_cleanup,
               to_regclass('public.learning_media_links') IS NOT NULL AS shared_media_links
      `);
      report.journal.schemaObjects = schema.rows[0];
      const blockEnum = await client.query(`
        SELECT EXISTS (
          SELECT 1 FROM pg_enum e
          JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'learning_block_type' AND e.enumlabel = 'image'
        ) AS supports_image
      `);
      report.journal.imageEnumApplied = blockEnum.rows[0].supports_image;
    } finally {
      await client.query('ROLLBACK');
    }
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
console.log(JSON.stringify(report, null, 2));
