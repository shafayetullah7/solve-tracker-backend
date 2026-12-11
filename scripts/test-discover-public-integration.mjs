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

  const guide = await request(server).post('/learning/guides').set(author)
    .send({ title: 'Private guide title', description: 'Private guide description', operationId: randomUUID() })
    .expect(201);
  const guidePath = `/learning/guides/${guide.body.resourceId}`;
  const outlineEditor = `${guidePath}/outline-publication`;
  await request(server).get(outlineEditor).expect(401);
  await request(server).get(outlineEditor).set(viewer).expect(404);
  const editor = await request(server).get(outlineEditor).set(author).expect(200);
  assert.equal(editor.body.author.handle, 'demo-topics');
  assert.equal(editor.body.publishedId, null);
  assert.equal(editor.body.previous, null);

  const createStep = async (name, parentId = null) => {
    const tree = await request(server).get(`${guidePath}/tree`).set(author).expect(200);
    const step = await request(server).post(`${guidePath}/nodes`).set(author).send({
      title: name, parentId, beforeNodeId: null,
      expectedStructureRevision: tree.body.structureRevision, operationId: randomUUID(),
    }).expect(201);
    return step.body.resourceId;
  };
  const selectedStep = await createStep('First public milestone');
  const nestedStep = await createStep('Full guide lesson', selectedStep);
  const tree = await request(server).get(`${guidePath}/tree`).set(author).expect(200);
  const outlineInput = {
    title: 'Public practice plan',
    goal: 'Build a small project.',
    topic: 'Rust',
    milestoneIds: [selectedStep],
    resources: ['https://www.rust-lang.org/learn'],
    expectedStructureRevision: tree.body.structureRevision,
  };
  await request(server).put(outlineEditor).set(viewer).send(outlineInput).expect(404);
  await request(server).put(outlineEditor).set(author)
    .send({ ...outlineInput, resources: ['https://name:password@example.test'] }).expect(400);
  await request(server).put(outlineEditor).set(author)
    .send({ ...outlineInput, milestoneIds: [randomUUID()] }).expect(409);
  const createdOutline = await request(server).put(outlineEditor).set(author).send(outlineInput).expect(200);
  const publicOutline = `/public/learning-outlines/${createdOutline.body.id}`;
  const publicDetail = await request(server).get(publicOutline).expect(200).expect('Cache-Control', 'no-store');
  assert.deepEqual(Object.keys(publicDetail.body).sort(),
    ['author', 'goal', 'id', 'milestones', 'publishedAt', 'resources', 'title', 'topicKey']);
  assert.deepEqual(publicDetail.body.milestones, ['First public milestone']);
  assert.deepEqual(publicDetail.body.resources, outlineInput.resources);
  assert.equal(publicDetail.body.author.handle, 'demo-topics');
  const outlineFeed = await request(server).get('/public/learning-outlines')
    .query({ topic: 'rust', author: 'demo-topics' }).expect(200);
  const outlineCard = outlineFeed.body.items.find(item => item.id === createdOutline.body.id);
  assert.deepEqual(outlineCard.milestonePreview, ['First public milestone']);
  assert.equal('resources' in outlineCard, false);

  await request(server).patch(`${guidePath}/nodes/${selectedStep}`).set(author).send({
    title: 'Updated milestone', expectedStructureRevision: tree.body.structureRevision, operationId: randomUUID(),
  }).expect(200);
  await request(server).put(outlineEditor).set(author).send(outlineInput).expect(409);
  const unchanged = await request(server).get(publicOutline).expect(200);
  assert.deepEqual(unchanged.body, publicDetail.body);
  const updatedTree = await request(server).get(`${guidePath}/tree`).set(author).expect(200);
  const latestInput = { ...outlineInput, expectedStructureRevision: updatedTree.body.structureRevision };
  const updatedOutline = await request(server).put(outlineEditor).set(author).send(latestInput).expect(200);
  assert.equal(updatedOutline.body.id, createdOutline.body.id);
  const latest = await request(server).get(publicOutline).expect(200);
  assert.deepEqual(latest.body.milestones, ['Updated milestone']);
  assert.equal(latest.body.publishedAt, publicDetail.body.publishedAt);
  await request(server).delete(outlineEditor).set(viewer).expect(404);
  await request(server).delete(outlineEditor).set(author).expect(204);
  await request(server).get(publicOutline).expect(404);
  const withdrawnOutlines = await request(server).get('/public/learning-outlines').query({ topic: 'rust' }).expect(200);
  assert.ok(!withdrawnOutlines.body.items.some(item => item.id === createdOutline.body.id));
  await request(server).put(outlineEditor).set(author).send(latestInput).expect(200);
  const publicationPath = `${guidePath}/publication`;
  const contentPath = `${guidePath}/nodes/${nestedStep}/content`;
  const content = await request(server).get(contentPath).set(author).expect(200);
  const guideId = guide.body.resourceId;
  const assessmentId = randomUUID();
  const revisionId = randomUUID();
  const mediaId = randomUUID();
  await pool.query(
    'INSERT INTO learning_assessments (id, guide_id, title) VALUES ($1, $2, $3)',
    [assessmentId, guideId, 'A public knowledge check'],
  );
  await pool.query(
    'INSERT INTO learning_assessment_revisions (id, guide_id, assessment_id, revision_number) VALUES ($1, $2, $3, 1)',
    [revisionId, guideId, assessmentId],
  );
  await pool.query(
    `INSERT INTO learning_questions (guide_id, assessment_id, revision_id, position, kind, prompt, grading_config)
      VALUES ($1, $2, $3, 0, 'true_false', '{"stem":"Is Rust memory safe?"}', '{"correctValue":true}')`,
    [guideId, assessmentId, revisionId],
  );
  await pool.query(
    `INSERT INTO media (id, user_id, public_id, extension, meta)
      SELECT $1, owner_id, 'publication-test-fixture', 'png', '{"bytes":68,"width":1,"height":1}' FROM learning_guides WHERE id = $2`,
    [mediaId, guideId],
  );
  await pool.query('UPDATE learning_assessments SET active_revision_id = $1 WHERE id = $2', [revisionId, assessmentId]);
  await request(server).put(contentPath).set(author).send({
    expectedContentRevision: content.body.contentRevision,
    operationId: randomUUID(),
    blocks: [
      { type: 'text', payload: { body: 'The full lesson, including **formatting**.' } },
      { type: 'assessment', payload: { assessmentId } },
      { type: 'image', payload: { mediaId, altText: 'One pixel' } },
    ],
  }).expect(200);

  const publicInput = { title: 'Full Rust guide', topic: 'Rust', description: 'Build a project.' };
  await request(server).get(publicationPath).expect(401);
  await request(server).post(`${publicationPath}/preview`).set(viewer).send(publicInput).expect(404);
  await pool.query('UPDATE learning_assessments SET active_revision_id = NULL WHERE id = $1', [assessmentId]);
  await request(server).post(`${publicationPath}/preview`).set(author).send(publicInput).expect(409);
  await pool.query('UPDATE learning_assessments SET active_revision_id = $1 WHERE id = $2', [revisionId, assessmentId]);

  const guidePreview = await request(server).post(`${publicationPath}/preview`).set(author)
    .send({ ...publicInput, lessonId: nestedStep }).expect(200);
  assert.equal(guidePreview.body.curriculum.length, 2);
  assert.equal(guidePreview.body.curriculum[1].parentId, selectedStep);
  assert.equal(guidePreview.body.lesson.id, nestedStep);
  assert.deepEqual(guidePreview.body.lesson.blocks[1].payload.questions, [
    { kind: 'true_false', prompt: { stem: 'Is Rust memory safe?' }, points: 1 },
  ]);
  await request(server).get(`/public/study-guides/${guideId}`).expect(404);
  const publishInput = { ...publicInput, fingerprint: guidePreview.body.fingerprint };
  await request(server).put(publicationPath).set(viewer).send(publishInput).expect(404);
  const fullPublication = await request(server).put(publicationPath).set(author).send(publishInput).expect(200);
  const repeatedPublication = await request(server).put(publicationPath).set(author).send(publishInput).expect(200);
  assert.deepEqual(repeatedPublication.body, fullPublication.body);
  const fullGuidePath = `/public/study-guides/${fullPublication.body.id}`;
  const fullLessonPath = `${fullGuidePath}/lessons/${nestedStep}`;
  const fullImagePath = `${fullGuidePath}/images/${guidePreview.body.lesson.blocks[2].id}`;
  const savedGuidesPath = '/learning/saved-guides';
  const enrollment = `${savedGuidesPath}/${fullPublication.body.id}`;
  await request(server).get(enrollment).expect(401);
  await request(server).put(enrollment).set(headers).expect(401);
  const initialProgress = await request(server).get(enrollment).set(viewer).expect(200).expect('Cache-Control', 'private, no-store');
  assert.deepEqual(initialProgress.body, { saved: false, completedLessonIds: [], resumeLessonId: null });
  await request(server).patch(enrollment).set(viewer).send({ lessonId: nestedStep }).expect(409);
  await request(server).put(enrollment).set(viewer).expect(200);
  await request(server).put(enrollment).set(viewer).expect(200);
  await request(server).patch(enrollment).set(viewer).send({ lessonId: randomUUID() }).expect(404);
  await Promise.all([nestedStep, selectedStep].map((lessonId) =>
    request(server).patch(enrollment).set(viewer).send({ lessonId, complete: true }).expect(200)));
  const learner = await request(server).get(enrollment).set(viewer).expect(200);
  assert.deepEqual(new Set(learner.body.completedLessonIds), new Set([nestedStep, selectedStep]));
  const anotherLearner = await request(server).get(enrollment).set(author).expect(200);
  assert.deepEqual(anotherLearner.body, initialProgress.body);
  await request(server).patch(enrollment).set(viewer).send({ lessonId: nestedStep, complete: false }).expect(200);
  const savedLibrary = await request(server).get(savedGuidesPath).set(viewer).expect(200);
  const fullGuide = await request(server).get(fullGuidePath).expect(200).expect('Cache-Control', 'no-store');
  assert.equal(fullGuide.body.author.handle, 'demo-topics');
  assert.deepEqual(savedLibrary.body.items[0], { id: fullPublication.body.id, title: publicInput.title,
    author: fullGuide.body.author.name ?? fullGuide.body.author.handle, resumeLessonId: nestedStep, completed: 1, total: 2 });
  assert.deepEqual(fullGuide.body.curriculum, guidePreview.body.curriculum);
  const guideFeed = '/public/study-guides';
  const feed = await request(server).get(guideFeed).query({ topic: 'RUST', author: 'demo-topics' })
    .expect(200).expect('Cache-Control', 'no-store');
  const card = feed.body.items.find((item) => item.id === fullPublication.body.id);
  assert.equal(card.author.handle, 'demo-topics');
  assert.equal(card.lessonCount, 2);
  assert.deepEqual(Object.keys(card).sort(),
    ['author', 'description', 'id', 'lessonCount', 'publishedAt', 'title', 'topicKey']);
  assert.ok(feed.body.topics.includes('rust'));

  const pagingGuideTopic = `guide-paging-${randomUUID()}`;
  const { rows: pagingGuides } = await pool.query(
    `INSERT INTO learning_guides (owner_id, title)
      SELECT owner_id, $2 FROM learning_guides CROSS JOIN generate_series(1, 21) WHERE id = $1
      RETURNING id, owner_id`, [guideId, pagingGuideTopic],
  );
  try {
    await pool.query(
      `INSERT INTO study_guide_publications
        (guide_id, author_id, title, description, topic, curriculum, edition, fingerprint, published_at)
        SELECT id, owner_id, title, '', $2, '[]', 1, 'fixture', '2026-01-01T01:02:03.123456Z'
        FROM learning_guides WHERE id = ANY($1::uuid[])`,
      [pagingGuides.map(({ id }) => id), pagingGuideTopic],
    );
    const first = await request(server).get(guideFeed).query({ topic: pagingGuideTopic }).expect(200);
    assert.equal(first.body.items.length, 20);
    assert.match(first.body.next, /^2026-01-01T01:02:03\.123456Z~/);
    const second = await request(server).get(guideFeed).query({ topic: pagingGuideTopic, after: first.body.next }).expect(200);
    assert.equal(second.body.items.length, 1);
    assert.equal(second.body.next, null);
    assert.equal(new Set([...first.body.items, ...second.body.items].map(({ id }) => id)).size, 21);
  } finally {
    await pool.query('DELETE FROM learning_guides WHERE id = ANY($1::uuid[])', [pagingGuides.map(({ id }) => id)]);
  }

  const lessonResult = await request(server).get(fullLessonPath).expect(200).expect('Cache-Control', 'no-store');
  assert.deepEqual(lessonResult.body, guidePreview.body.lesson);
  assert.ok(!JSON.stringify(lessonResult.body).includes(mediaId));
  assert.ok(!JSON.stringify(lessonResult.body).includes('correctValue'));

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /^https:\/\/res\.cloudinary\.com\//);
    assert.equal(init.redirect, 'error');
    return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ9kAAAAASUVORK5CYII=', 'base64'),
      { headers: { 'Content-Type': 'image/png' } });
  };
  try {
    await request(server).get(fullImagePath).expect(200).expect('Content-Type', 'image/png').expect('Cache-Control', 'no-store');
  } finally {
    globalThis.fetch = originalFetch;
  }

  const renameTree = await request(server).get(`${guidePath}/tree`).set(author).expect(200);
  await request(server).patch(`${guidePath}/nodes/${nestedStep}`).set(author).send({
    title: 'Revised full lesson', expectedStructureRevision: renameTree.body.structureRevision, operationId: randomUUID(),
  }).expect(200);
  await request(server).put(publicationPath).set(author).send(publishInput).expect(409);
  const stillLive = await request(server).get(fullLessonPath).expect(200);
  assert.equal(stillLive.body.title, 'Full guide lesson');
  const newPreview = await request(server).post(`${publicationPath}/preview`).set(author).send(publicInput).expect(200);
  const editionInput = { ...publicInput, fingerprint: newPreview.body.fingerprint };
  const updatedPublication = await request(server).put(publicationPath).set(author).send(editionInput).expect(200);
  assert.equal(updatedPublication.body.id, fullPublication.body.id);
  assert.equal(updatedPublication.body.edition, fullPublication.body.edition + 1);
  const updatedLesson = await request(server).get(fullLessonPath).expect(200);
  assert.equal(updatedLesson.body.title, 'Revised full lesson');
  await request(server).delete(publicationPath).set(viewer).expect(404);
  await request(server).delete(publicationPath).set(author).expect(204);
  await request(server).get(fullGuidePath).expect(404);
  await request(server).get(fullLessonPath).expect(404);
  await request(server).get(fullImagePath).expect(404);
  const afterWithdrawal = await request(server).get(guideFeed).query({ topic: 'rust', author: 'demo-topics' }).expect(200);
  assert.ok(!afterWithdrawal.body.items.some(({ id }) => id === fullPublication.body.id));
  await request(server).patch(enrollment).set(viewer).send({ lessonId: nestedStep }).expect(404);
  const unavailableSaved = await request(server).get(savedGuidesPath).set(viewer).expect(200);
  assert.deepEqual(unavailableSaved.body.items[0], { id: fullPublication.body.id, title: null,
    author: null, resumeLessonId: null, completed: 0, total: 0 });
  const republished = await request(server).put(publicationPath).set(author).send(editionInput).expect(200);
  assert.equal(republished.body.id, fullPublication.body.id);

  const restoredProgress = await request(server).get(enrollment).set(viewer).expect(200);
  assert.deepEqual(restoredProgress.body, { saved: true, resumeLessonId: nestedStep, completedLessonIds: [selectedStep] });
  await request(server).delete(enrollment).set(author).expect(204);
  assert.deepEqual((await request(server).get(enrollment).set(viewer).expect(200)).body, restoredProgress.body);
  await request(server).delete(enrollment).set(viewer).expect(204);
  assert.deepEqual((await request(server).get(enrollment).set(viewer).expect(200)).body, initialProgress.body);

  const guideMetadata = await request(server).get(guidePath).set(author).expect(200);
  await request(server).delete(guidePath).set({
    ...author, 'X-Expected-Revision': guideMetadata.body.metadataRevision, 'X-Operation-Id': randomUUID(),
  }).expect(204);
  await request(server).get(publicOutline).expect(404);
  await request(server).patch(`${guidePath}/lifecycle`).set(author).send({
    action: 'restore', expectedMetadataRevision: (BigInt(guideMetadata.body.metadataRevision) + 1n).toString(),
    operationId: randomUUID(),
  }).expect(200);
  await request(server).get(publicOutline).expect(404);

  await request(server).get(fullGuidePath).expect(404);
  await request(server).get(fullLessonPath).expect(404);
  await request(server).get(fullImagePath).expect(404);

  console.log('test-discover-public-integration OK');
} finally {
  await app.close();
  await pool.end();
}