import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import { authTestEnvironment } from '../test/auth-env.ts';
import { users } from '../dist/database/schema/index.js';

const target = process.env.TEST_DATABASE_URL;
if (!target || !new URL(target).pathname.endsWith('_test')) {
  throw new Error('Provide TEST_DATABASE_URL ending in _test.');
}

const headers = {
  Origin: 'http://localhost:3001',
  'X-Requested-With': 'practice',
};

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function check(condition, label) {
  assert.ok(condition, label);
}

async function login(server, email, password) {
  const res = await request(server)
    .post('/auth/login')
    .set(headers)
    .send({ email, password })
    .expect(200);
  return res.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
}

async function bootstrap() {
  Object.assign(process.env, authTestEnvironment, {
    NODE_ENV: 'test',
    DATABASE_URL: target,
    PORT: '3000',
    HOST: '127.0.0.1',
    SWAGGER_ENABLED: 'true',
  });

  const pool = new pg.Pool({ connectionString: target });
  await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle' });

  for (const cmd of ['db:seed:discover-demo', 'db:seed']) {
    const seed = spawnSync('pnpm', [cmd], {
      cwd: backendRoot,
      env: process.env,
      stdio: 'inherit',
    });
    if (seed.status !== 0) throw new Error(`${cmd} failed`);
  }

  const { AppModule } = await import('../dist/app.module.js');
  const { configureApp } = await import('../dist/configure-app.js');
  const { EmailService } = await import('../dist/modules/email/email.service.js');

  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailService)
    .useValue({ sendReset: async () => {} })
    .compile();

  const app = module.createNestApplication();
  configureApp(app);
  await app.init();
  return { app, server: app.getHttpServer(), pool };
}

const { server, app, pool } = await bootstrap();
const db = drizzle({ client: pool });

try {
  const catalogPath = '/public/discover/lists';
  const detailPath = `${catalogPath}/binary-search`;
  const actionsPath = '/discover/starter-lists/binary-search';
  const catalog = await request(server).get(catalogPath).expect(200);
  assert.equal(catalog.body.items.length, 8);
  await request(server).get(`${catalogPath}/not-a-curated-list`).expect(404);
  const detail = await request(server).get(detailPath).expect(200);
  assert.equal(detail.body.total, detail.body.problems.length);
  assert.ok(detail.body.total > 0);
  assert.deepEqual(Object.keys(detail.body.problems[0]).sort(), ['difficulty', 'platformSlug', 'title', 'url']);
  await request(server).get(`${actionsPath}/library`).expect(401);
  await request(server).post(`${actionsPath}/copy`).set(headers).expect(401);

  await request(server).get('/public/people/demo-summary').expect(404);

  await db
    .update(users)
    .set({ publicWeb: true })
    .where(eq(users.handle, 'demo-summary'));

  const pub = await request(server)
    .get('/public/people/demo-summary')
    .expect(200);
  check(pub.body.handle === 'demo-summary', 'public profile when opted in');
  const body = JSON.stringify(pub.body);
  check(!body.includes('viewerFollows'), 'no viewerFollows');
  check(!body.toLowerCase().includes('discover.test'), 'no email in public payload');

  // Anonymous sharing is independent of the authenticated viewer's block list.
  await request(server).get('/public/people/demo-topics/topics').expect(404);
  await db.update(users).set({ publicWeb: true })
    .where(eq(users.handle, 'demo-topics'));
  const anonymousTopics = await request(server)
    .get('/public/people/demo-topics/topics').expect(200);
  check(anonymousTopics.body.items.every(item => item.isPublic && item.id),
    'Anonymous topic board contains only explicitly shared topics');
  check(!anonymousTopics.body.items.some(item => item.name === 'Strings'),
    'Private topic name is absent from anonymous topic board');
  const privateTopicRow = await pool.query(
    "SELECT id FROM topics WHERE user_id = (SELECT id FROM users WHERE handle = 'demo-topics') AND is_public = false LIMIT 1"
  );
  const privateTopicId = privateTopicRow.rows[0]?.id;
  assert.ok(privateTopicId, 'Seed contains a private topic to probe by real identifier');
  await request(server)
    .get(`/public/people/demo-topics/topics/${privateTopicId}`).expect(404);
  await request(server)
    .get(`/public/people/demo-topics/topics/${privateTopicId}/problems`).expect(404);
  // Even an is_public topic disappears when the owner downgrades to summary.
  const sharedTopicId = anonymousTopics.body.items[0]?.id;
  assert.ok(sharedTopicId);
  await db.update(users).set({ practiceVisibility: 'summary' })
    .where(eq(users.handle, 'demo-topics'));
  await request(server).get('/public/people/demo-topics/topics').expect(404);
  await request(server)
    .get(`/public/people/demo-topics/topics/${sharedTopicId}`).expect(404);
  await db.update(users).set({ practiceVisibility: 'topics' })
    .where(eq(users.handle, 'demo-topics'));


  const cookie = await login(
    server,
    'demo-viewer@discover.test',
    'demo-password-1',
  );

  const anonymousDetailWithCookie = await request(server).get(detailPath).set('Cookie', cookie).expect(200);
  assert.deepEqual(anonymousDetailWithCookie.body, detail.body);
  const beforeCopy = await request(server).get(`${actionsPath}/library`).set('Cookie', cookie).expect(200);
  const copies = await Promise.all(Array.from({ length: 2 }, () => request(server)
    .post(`${actionsPath}/copy`).set(headers).set('Cookie', cookie).expect(201)));
  assert.equal(copies[0].body.topicId, copies[1].body.topicId);
  assert.equal(copies.reduce((sum, copy) => sum + copy.body.added, 0), detail.body.total - beforeCopy.body.urls.length);
  const library = await request(server).get(`${actionsPath}/library`).set('Cookie', cookie)
    .expect(200).expect('Cache-Control', 'private, no-store');
  assert.deepEqual(new Set(library.body.urls), new Set(detail.body.problems.map((problem) => problem.url)));

  await pool.query("UPDATE topics SET is_public = false WHERE normalized_name = 'binary search' AND user_id = (SELECT id FROM users WHERE handle = 'starter')");
  await request(server).get(detailPath).expect(404);
  await request(server).post(`${actionsPath}/copy`).set(headers).set('Cookie', cookie).expect(404);
  await pool.query("UPDATE topics SET is_public = true WHERE normalized_name = 'binary search' AND user_id = (SELECT id FROM users WHERE handle = 'starter')");


  const { getDiscoverVersion } = await import('../dist/modules/discover/discover-cache.js');
  const beforeBlockVersion = getDiscoverVersion();
  await request(server).get('/discover/for-you')
    .set({ ...headers, Cookie: cookie }).expect(200);

  await request(server)
    .put('/people/demo-summary/block')
    .set({ ...headers, Cookie: cookie })
    .expect(204);

  await request(server)
    .get('/people/demo-summary')
    .set({ ...headers, Cookie: cookie })
    .expect(404);
  check(getDiscoverVersion() > beforeBlockVersion,
    'Blocking invalidates cached discovery recommendations');
  for (const url of [
    '/people/demo-summary/activity?weeks=4',
    '/people/demo-summary/compare',
  ]) {
    await request(server).get(url).set({ ...headers, Cookie: cookie })
      .expect(404);
  }
  // The public-web endpoint is intentionally controlled by opt-in visibility,
  // not by a session-specific block. It remains public for anonymous visitors.
  await request(server).get('/public/people/demo-summary').expect(200);

  const topicBoard = await request(server)
    .get('/people/demo-topics/topics')
    .set({ ...headers, Cookie: cookie }).expect(200);
  const publicTopicId = topicBoard.body.items.find(item => item.isPublic)?.id;
  assert.ok(publicTopicId, 'seed must expose a shareable topic for block tests');
  await request(server)
    .put('/people/demo-topics/block')
    .set({ ...headers, Cookie: cookie }).expect(204);
  const blockedReads = [
    '/people/demo-topics',
    '/people/demo-topics/activity?weeks=4',
    '/people/demo-topics/topics',
    `/people/demo-topics/topics/${publicTopicId}`,
    `/people/demo-topics/topics/${publicTopicId}/problems?page=1&pageSize=10`,
    '/people/demo-topics/compare',
  ];
  for (const url of blockedReads) {
    const response = await request(server).get(url)
      .set({ ...headers, Cookie: cookie }).expect(404);
    check(response.body.code === 'PROFILE_NOT_FOUND',
      `Blocked direct discovery route hides the subject: ${url}`);
  }
  await request(server)
    .post(`/people/demo-topics/topics/${publicTopicId}/copy`)
    .set({ ...headers, Cookie: cookie }).expect(404);
  // Unblocking restores the route without changing owner sharing preferences.
  const preUnblockVersion = getDiscoverVersion();
  await request(server)
    .delete('/people/demo-topics/block')
    .set({ ...headers, Cookie: cookie }).expect(204);
  check(getDiscoverVersion() > preUnblockVersion,
    'Unblocking refreshes cached discovery recommendations');
  await request(server).get('/people/demo-topics/topics')
    .set({ ...headers, Cookie: cookie }).expect(200);


  const search = await request(server)
    .get('/discover/search?q=demo-summary&limit=10')
    .set({ ...headers, Cookie: cookie })
    .expect(200);
  check(
    !search.body.items?.some((i) => i.handle === 'demo-summary'),
    'blocked user omitted from search',
  );

  await request(server)
    .post('/discover/reports')
    .set({ ...headers, Cookie: cookie })
    .send({ handle: 'demo-topics', reason: 'test report integration' })
    .expect(201);

  const ownerEmail = 'demo-topics@discover.test';
  const authorCookie = await login(server, ownerEmail, 'demo-password-1');
  const author = { ...headers, Cookie: authorCookie };
  const viewer = { ...headers, Cookie: cookie };
  const title = `Publication ${randomUUID()}`;
  const topic = await request(server).post('/topics').set(author).send({ name: title }).expect(201);
  const topicId = topic.body.id;
  const publication = `/topics/${topicId}/practice-publication`;
  const url = `https://leetcode.com/problems/publication-${randomUUID()}/`;
  const laterUrl = `https://leetcode.com/problems/publication-${randomUUID()}/`;
  await request(server).post('/problems').set(author)
      .send({ title: 'First public problem', url, topicIds: [topicId], notes: 'private' }).expect(201);
  await request(server).get(publication).expect(401);
  await request(server).get(publication).set(viewer).expect(404);
  const preview = await request(server).get(publication).set(author).expect(200);
  assert.equal(preview.body.author.handle, 'demo-topics');
  assert.deepEqual(preview.body.problems.map((problem) => problem.url), [url]);
  assert.ok(!JSON.stringify(preview.body).includes('"notes"'));
  const published = await request(server).put(publication).set(author)
    .send({ revision: preview.body.revision, description: 'Practice in public', topic: 'Binary Search' }).expect(200);
  const id = published.body.id;
  const detailUrl = `/public/practice-lists/${id}`;
  const actionUrl = `/practice-lists/${id}`;
  await request(server).post(`${actionUrl}/copy`).set(headers).expect(401);
  await request(server).get(detailUrl).expect(200).expect('Cache-Control', 'no-store');

  await request(server).post('/problems').set(author)
    .send({ title: 'Later private problem', url: laterUrl, topicIds: [topicId] }).expect(201);
  await request(server).put(publication).set(author)
    .send({ revision: preview.body.revision, description: 'Old preview', topic: 'Binary Search' }).expect(409);

  const publishedDetail = await request(server).get(detailUrl).expect(200);
  assert.deepEqual(publishedDetail.body.problems.map((problem) => problem.url), [url]);
  assert.equal(publishedDetail.body.author.handle, 'demo-topics');
  const sharedFeed = await request(server).get('/public/practice-lists')
    .query({ author: 'demo-topics', topic: 'binary search' }).expect(200);
  assert.ok(sharedFeed.body.items.some((item) => item.id === id));
  assert.equal('problems' in sharedFeed.body.items[0], false);

  const copy = await request(server).post(`${actionUrl}/copy`).set(viewer)
    .send({ revision: publishedDetail.body.revision }).expect(201);
  assert.equal(copy.body.added + copy.body.linked, 1);
  assert.equal(copy.body.topicName, title);
  const membership = await request(server).get(`${actionUrl}/library`).set(viewer).expect(200);
  assert.deepEqual(membership.body.urls, [url]);

  const refreshed = await request(server).get(publication).set(author).expect(200);
  const updated = await request(server).put(publication).set(author)
    .send({ revision: refreshed.body.revision, description: 'Updated version', topic: 'Binary Search' }).expect(200);
  assert.equal(updated.body.id, id);
  await request(server).post(`${actionUrl}/copy`).set(viewer)
    .send({ revision: publishedDetail.body.revision }).expect(409);
  const newer = await request(server).get(detailUrl).expect(200);
  assert.equal(newer.body.publishedAt, publishedDetail.body.publishedAt);
  assert.deepEqual(new Set(newer.body.problems.map((problem) => problem.url)), new Set([url, laterUrl]));

  await request(server).delete(publication).set(author).expect(204);
  await request(server).get(detailUrl).expect(404);
  const withdrawn = await request(server).get('/public/practice-lists')
    .query({ topic: 'binary search' }).expect(200);
  assert.ok(!withdrawn.body.items.some((item) => item.id === id));
  await request(server).post(`${actionUrl}/copy`).set(viewer)
    .send({ revision: newer.body.revision }).expect(404);
  const reissued = await request(server).put(publication).set(author)
    .send({ revision: refreshed.body.revision, description: 'Republished', topic: 'Binary Search' }).expect(200);
  assert.equal(reissued.body.id, id);
  await request(server).delete(`/topics/${topicId}`).set(author).expect(204);
  await request(server).get(detailUrl).expect(404);

  const pagingTopic = `cursor-${randomUUID()}`;
  try {
    await pool.query(`
      WITH new_topics AS (
        INSERT INTO topics (user_id, name, normalized_name)
        SELECT u.id, $1 || n, $1 || n FROM users u CROSS JOIN generate_series(1,23) n
        WHERE u.handle = 'demo-topics'
        RETURNING id, user_id, name
      )
      INSERT INTO practice_publications
        (topic_id, author_id, title, topic_key, description, problems, problem_count, platforms, published_at)
      SELECT id, user_id, name, $1, '', '[]'::jsonb, 0, '[]'::jsonb, now() FROM new_topics
    `, [pagingTopic]);
    const first = await request(server).get('/public/practice-lists').query({ topic: pagingTopic }).expect(200);
    const second = await request(server).get('/public/practice-lists')
      .query({ topic: pagingTopic, after: first.body.next }).expect(200);
    assert.equal(first.body.items.length, 20);
    assert.equal(second.body.items.length, 3);
    assert.equal(second.body.next, null);
    assert.equal(new Set([...first.body.items, ...second.body.items].map((item) => item.id)).size, 23);
  } finally {
    await pool.query("DELETE FROM topics WHERE normalized_name LIKE $1", [pagingTopic + '%']);
  }

  console.log('test-discover-public-integration OK');
} finally {
  await app.close();
  await pool.end();
}