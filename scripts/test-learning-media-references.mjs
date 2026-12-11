import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

/**
 * PostgreSQL reference integrity test with a single rolled-back transaction.
 * Requires a disposable *_test database with registered migrations applied.
 * Never contacts Cloudinary or modifies an application's live database.
 */
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test'))
  throw new Error('TEST_DATABASE_URL must point to a disposable database ending in _test.');

const pool = new pg.Pool({ connectionString: url, max: 1 });
const client = await pool.connect();
const owner = randomUUID();
const guideId = randomUUID();
const nodeId = randomUUID();
const mediaId = randomUUID();
const blockA = randomUUID();
const blockB = randomUUID();
let checked = 0;
const verify = (value, message) => { assert.ok(value, message); checked++; };

try {
  await client.query('BEGIN');
  const { rows: exists } = await client.query(
    "SELECT to_regclass('public.learning_media_links') IS NOT NULL AS ready",
  );
  verify(exists[0]?.ready, 'learning_media_links migration must be applied first');

  await client.query(
    'INSERT INTO users (id, name, email, handle) VALUES ($1, $2, $3, $4)',
    [owner, 'Media test', `media-${owner}@example.test`, `media-${owner.slice(0, 8)}`],
  );
  await client.query(
    'INSERT INTO learning_guides (id, owner_id, title) VALUES ($1, $2, $3)',
    [guideId, owner, 'Learning media test'],
  );
  await client.query(
    'INSERT INTO learning_nodes (id, guide_id, title, position) VALUES ($1, $2, $3, $4)',
    [nodeId, guideId, 'Images', 0],
  );
  await client.query(
    `INSERT INTO media
      (id, user_id, usage_count, provider, public_id, resource_type, extension, meta)
     VALUES ($1, $2, 0, 'cloudinary', $3, 'image', 'webp', $4::jsonb)`,
    [mediaId, owner, `users/${owner}/sample`, JSON.stringify({ bytes: 12, width: 1, height: 1 })],
  );
  for (const [id, position] of [[blockA, 0], [blockB, 1]]) {
    await client.query(
      `INSERT INTO learning_blocks (id, guide_id, node_id, position, type, payload)
       VALUES ($1, $2, $3, $4, 'image', $5::jsonb)`,
      [id, guideId, nodeId, position, JSON.stringify({ mediaId, altText: 'Test image' })],
    );
    await client.query(
      'INSERT INTO learning_media_links (block_id, guide_id, media_id) VALUES ($1, $2, $3)',
      [id, guideId, mediaId],
    );
  }

  const getLinks = async () => {
    const result = await client.query(
      'SELECT count(*)::int AS total FROM learning_media_links WHERE media_id = $1',
      [mediaId],
    );
    return result.rows[0].total;
  };
  verify(await getLinks() === 2, 'An image may be referenced by multiple blocks');
  async function verifyMediaProtected(expectedTable, message) {
    await client.query('SAVEPOINT protect_media');
    try {
      await assert.rejects(
        client.query('DELETE FROM media WHERE id = $1', [mediaId]),
        // PostgreSQL 18 reports RESTRICT separately from a foreign key violation.
        (error) => ['23503', '23001'].includes(error?.code) && error?.table === expectedTable,
        message,
      );
      checked++;
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT protect_media');
    }
  }
  await verifyMediaProtected('learning_media_links', 'An image in a private guide must not be deleted');

  await client.query('DELETE FROM learning_blocks WHERE id = $1', [blockA]);
  verify(await getLinks() === 1, 'Removing a block cascades only its own media link');

  await client.query(
    'UPDATE learning_nodes SET deleted_at = now(), deletion_batch_id = $1 WHERE id = $2',
    [randomUUID(), nodeId],
  );
  verify(await getLinks() === 1, 'Recoverable nodes retain their media references');

  await client.query('DELETE FROM learning_nodes WHERE id = $1', [nodeId]);
  verify(await getLinks() === 0, 'Hard deletion cascades remaining block media references');

  const { rows: [publication] } = await client.query(
    `INSERT INTO study_guide_publications
      (guide_id, author_id, title, description, topic, curriculum, edition, fingerprint, published_at)
      VALUES ($1, $2, 'Media test', '', 'testing', '[]', 1, 'fixture', now()) RETURNING id`,
    [guideId, owner],
  );
  await client.query(
    'INSERT INTO study_guide_publication_images (publication_id, block_id, media_id) VALUES ($1, $2, $3)',
    [publication.id, blockA, mediaId],
  );
  await verifyMediaProtected('study_guide_publication_images', 'A publication keeps the image after private content is removed');
  await client.query('DELETE FROM study_guide_publication_images WHERE publication_id = $1', [publication.id]);

  const result = await client.query(
    'DELETE FROM media WHERE id = $1 RETURNING id', [mediaId],
  );
  verify(result.rowCount === 1, 'Previously referenced media is removable after hard deletion');

  // Account erasure must detach guide media links before cascading media
  // removal. The auth service explicitly deletes learning guides first.
  const accountMedia = randomUUID();
  const accountNode = randomUUID();
  const accountBlock = randomUUID();
  await client.query(
    'INSERT INTO learning_nodes (id, guide_id, title, position) VALUES ($1, $2, $3, 0)',
    [accountNode, guideId, 'Account erase image'],
  );
  await client.query(
    `INSERT INTO media
      (id, user_id, usage_count, provider, public_id, resource_type, extension, meta)
     VALUES ($1, $2, 0, 'cloudinary', $3, 'image', 'webp', $4::jsonb)`,
    [accountMedia, owner, `users/${owner}/erase`, JSON.stringify({ bytes: 12, width: 1, height: 1 })],
  );
  await client.query(
    `INSERT INTO learning_blocks (id, guide_id, node_id, position, type, payload)
     VALUES ($1, $2, $3, 0, 'image', $4::jsonb)`,
    [accountBlock, guideId, accountNode, JSON.stringify({ mediaId: accountMedia, altText: 'Erase image' })],
  );
  await client.query(
    'INSERT INTO learning_media_links (block_id, guide_id, media_id) VALUES ($1, $2, $3)',
    [accountBlock, guideId, accountMedia],
  );
  await client.query(
    'INSERT INTO study_guide_publication_images (publication_id, block_id, media_id) VALUES ($1, $2, $3)',
    [publication.id, accountBlock, accountMedia],
  );
  await client.query('DELETE FROM learning_guides WHERE owner_id = $1', [owner]);
  await client.query('DELETE FROM users WHERE id = $1', [owner]);
  const { rows: erased } = await client.query(
    'SELECT count(*)::int AS total FROM media WHERE id = $1', [accountMedia],
  );
  verify(erased[0].total === 0, 'Account erasure clears linked media without FK conflict');

  console.log(JSON.stringify({ passed: true, checks: checked, database: 'dedicated _test (rolled back)' }));
} finally {
  await client.query('ROLLBACK').catch(() => undefined);
  client.release();
  await pool.end();
}
