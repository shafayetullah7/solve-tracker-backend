import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';

/**
 * Read-only migration/source + test-DB audit for the transition from guide
 * filesystem assets to shared Cloudinary media. No DDL, DML, uploads, or
 * deletions. This intentionally does not attempt migration registration.
 */
const root = resolve(import.meta.dirname, '..');
const drizzleDir = resolve(root, 'drizzle');
const migrations = (await readdir(drizzleDir, { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && /^\d{14}_/.test(entry.name))
  .map(entry => entry.name)
  .sort();

const newer = migrations.filter(name => name > '20261130190000_learning_activity');
const files = [];
for (const name of newer) {
  let sql = false;
  let snapshot = false;
  try { sql = (await stat(resolve(drizzleDir, name, 'migration.sql'))).isFile(); } catch {}
  try { snapshot = (await stat(resolve(drizzleDir, name, 'snapshot.json'))).isFile(); } catch {}
  files.push({ name, sql, snapshot });
}
const sqlBodies = await Promise.all(files.filter(file => file.sql)
  .map(file => readFile(resolve(drizzleDir, file.name, 'migration.sql'), 'utf8')));
const consolidatedSql = sqlBodies.join('\n');
const missingRequiredChanges = [
  [/CREATE TABLE\s+(?:"public"\.)?"learning_activity_responses"/i, 'learning_activity_responses'],
  [/CREATE TABLE\s+(?:"public"\.)?"learning_activity_response_versions"/i, 'learning_activity_response_versions'],
  [/CREATE TABLE\s+(?:"public"\.)?"learning_media_links"/i, 'learning_media_links'],
  [/ADD VALUE(?: IF NOT EXISTS)? 'image'/i, 'learning block image enum'],
].filter(([pattern]) => !pattern.test(consolidatedSql)).map(([, name]) => name);


const report = {
  source: {
    laterMigrations: files,
    missingSnapshots: files.filter(file => !file.snapshot).map(file => file.name),
    missingRequiredChanges,
  },
  database: null,
};
const url = process.env.TEST_DATABASE_URL;
if (url) {
  const databaseName = (() => {
    try { return decodeURIComponent(new URL(url).pathname.slice(1)); }
    catch { throw new Error('TEST_DATABASE_URL must be a valid PostgreSQL URL.'); }
  })();
  if (!databaseName.endsWith('_test'))
    throw new Error('Refusing to audit a non-test database: TEST_DATABASE_URL must end in _test.');

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    const client = await pool.connect();
    try {
      // PostgreSQL prevents writes in this session, including accidental
      // changes added to this script during later maintenance.
      await client.query('BEGIN READ ONLY');
      const tables = await client.query(`
        SELECT to_regclass('public.media') IS NOT NULL AS media,
               to_regclass('public.learning_blocks') IS NOT NULL AS blocks,
               to_regclass('public.learning_image_assets') IS NOT NULL AS legacy_assets,
               to_regclass('public.learning_media_links') IS NOT NULL AS media_links
      `);
      const t = tables.rows[0];
      const data = { tables: t };
      if (t.legacy_assets) {
        const legacy = await client.query(
          'SELECT count(*)::int AS total FROM public.learning_image_assets');
        data.legacyAssetRows = legacy.rows[0].total;
      }
      if (t.blocks) {
        const references = await client.query(`
          SELECT
            count(*) FILTER (WHERE type::text = 'image'
              AND payload ? 'assetId')::int AS legacy_image_blocks,
            count(*) FILTER (WHERE type::text = 'image'
              AND payload ? 'mediaId')::int AS shared_media_blocks
          FROM public.learning_blocks
        `);
        data.blockReferences = references.rows[0];
      }
      if (t.media_links) {
        const links = await client.query(
          'SELECT count(*)::int AS total FROM public.learning_media_links');
        data.mediaLinks = links.rows[0].total;
        if (t.blocks && t.media) {
          // A valid mediaId payload without a link would render as 404; a
          // linked row pointing at another mediaId would serve the wrong image.
          // Neither case is repaired automatically by this read-only audit.
          const integrity = await client.query(`
            SELECT
              count(*) FILTER (
                WHERE b.type::text = 'image'
                  AND b.payload ? 'mediaId'
                  AND l.block_id IS NULL
              )::int AS missing_links,
              count(*) FILTER (
                WHERE b.type::text = 'image'
                  AND b.payload ? 'mediaId'
                  AND l.block_id IS NOT NULL
                  AND l.media_id::text IS DISTINCT FROM b.payload->>'mediaId'
              )::int AS mismatched_links,
              count(*) FILTER (
                WHERE b.type::text <> 'image'
                  AND l.block_id IS NOT NULL
              )::int AS non_image_links
            FROM public.learning_blocks b
            LEFT JOIN public.learning_media_links l
              ON l.block_id = b.id AND l.guide_id = b.guide_id
          `);
          data.referenceIntegrity = integrity.rows[0];
          const foreign = await client.query(`
            SELECT count(*)::int AS total
            FROM public.learning_media_links l
            JOIN public.media m ON m.id = l.media_id
            JOIN public.learning_guides g ON g.id = l.guide_id
            WHERE m.user_id <> g.owner_id
          `);
          data.crossOwnerLinks = foreign.rows[0].total;
        }
      }
      report.database = data;
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}
console.log(JSON.stringify(report, null, 2));
if (report.source.missingSnapshots.length > 0 ||
    report.source.missingRequiredChanges.length > 0)
  process.exitCode = 1;
if (report.database?.blockReferences?.legacy_image_blocks > 0)
  process.exitCode = 1;
if (report.database?.referenceIntegrity &&
    Object.values(report.database.referenceIntegrity).some(value => value > 0))
  process.exitCode = 1;
if (report.database?.crossOwnerLinks > 0)
  process.exitCode = 1;
