import 'dotenv/config';
import pg from 'pg';

/**
 * Read-only database catalog inspection. Does not migrate or modify schema.
 * Use against a disposable test database first; do not interpret success as
 * proof of correct historical migration execution.
 */
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test'))
  throw new Error('Provide TEST_DATABASE_URL for a dedicated database ending _test.');

const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
const findings = [];
const missing = (condition, reason) => { if (!condition) findings.push(reason); };
const expectedColumns = {
  learning_image_assets: [
    'id', 'guide_id', 'storage_key', 'mime_type', 'byte_size', 'sha256',
    'width', 'height', 'alt_text', 'created_at', 'deleting_at',
    'upload_request_id', 'upload_request_hash',
  ],
  learning_image_cleanup_outbox: [
    'id', 'storage_key', 'queued_at', 'attempts', 'last_error_at',
  ],
};

try {
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const columns = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = ANY($1::text[])`,
    [Object.keys(expectedColumns)],
  );
  const found = new Set(columns.rows.map(row => `${row.table_name}.${row.column_name}`));
  for (const [table, names] of Object.entries(expectedColumns))
    for (const column of names)
      missing(found.has(`${table}.${column}`), `Missing column ${table}.${column}`);

  const enumRows = await client.query(
    `SELECT e.enumlabel FROM pg_enum e
     JOIN pg_type t ON t.oid = e.enumtypid
     JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = current_schema() AND t.typname = 'learning_block_type'`,
  );
  missing(enumRows.rows.some(row => row.enumlabel === 'image'),
    'Missing image value in learning_block_type');

  const indexes = await client.query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = current_schema()
       AND tablename IN ('learning_image_assets', 'learning_image_cleanup_outbox')`,
  );
  const indexNames = new Set(indexes.rows.map(row => row.indexname));
  for (const name of [
    'learning_image_assets_guide_id_uniq',
    'learning_image_assets_storage_key_uniq',
    'learning_image_assets_request_uniq',
    'learning_image_cleanup_outbox_queued_idx',
  ]) missing(indexNames.has(name), `Missing index ${name}`);

  const triggers = await client.query(
    `SELECT tg.tgname, pg_get_triggerdef(tg.oid) AS definition
     FROM pg_trigger tg
     JOIN pg_class rel ON rel.oid = tg.tgrelid
     JOIN pg_namespace n ON n.oid = rel.relnamespace
     WHERE n.nspname = current_schema()
       AND rel.relname = 'learning_image_assets'
       AND NOT tg.tgisinternal`,
  );
  const trigger = triggers.rows.find(row =>
    row.tgname === 'learning_image_assets_enqueue_cleanup');
  missing(Boolean(trigger && /AFTER DELETE/i.test(trigger.definition) &&
    /learning_enqueue_deleted_image_object/i.test(trigger.definition)),
  'Missing AFTER DELETE image cleanup outbox trigger');

  const constraints = await client.query(
    `SELECT c.conname FROM pg_constraint c
     JOIN pg_class rel ON rel.oid = c.conrelid
     JOIN pg_namespace n ON n.oid = rel.relnamespace
     WHERE n.nspname = current_schema()
       AND rel.relname IN ('learning_image_assets', 'learning_image_cleanup_outbox')`,
  );
  const constraintNames = new Set(constraints.rows.map(row => row.conname));
  for (const name of [
    'learning_image_assets_request_pair_check',
    'learning_image_assets_request_hash_check',
    'learning_image_cleanup_outbox_key_check',
    'learning_image_cleanup_outbox_attempts_check',
  ]) missing(constraintNames.has(name), `Missing constraint ${name}`);

  await client.query('ROLLBACK');
  console.log(JSON.stringify({ ready: findings.length === 0, findings }, null, 2));
  if (findings.length) process.exitCode = 1;
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
