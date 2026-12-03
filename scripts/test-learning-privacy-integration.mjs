import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { authTestEnvironment } from '../test/auth-env.ts';
import { EmailService } from '../dist/modules/email/email.service.js';
import { withVerificationEmailService, activateTestRegistration } from './lib/verification-test-outbox.mjs';

const target = process.env.TEST_DATABASE_URL;
if (!target || !new URL(target).pathname.endsWith('_test')) {
  throw new Error('Provide TEST_DATABASE_URL ending in _test.');
}

Object.assign(process.env, authTestEnvironment, {
  NODE_ENV: 'test',
  DATABASE_URL: target,
  PORT: '3000',
  HOST: '127.0.0.1',
  SWAGGER_ENABLED: 'true',
  DISCOVER_MODE: 'full',
});

const headers = {
  Origin: 'http://localhost:3001',
  'X-Requested-With': 'practice',
};

const MARKER_TITLE = 'PRIVACY_MARKER_GUIDE_TITLE';
const MARKER_BODY = 'PRIVACY_MARKER_NODE_BODY_PHRASE';

const FORBIDDEN_KEY_PATTERN =
  /^(guideId|nodeId|enrollmentId|attemptId|assessmentId|importId|structureRevision|contentRevision|answerKey|grading|resumeNodeId)$/i;

let count = 0;
const check = (condition, message) => {
  assert.ok(condition, message);
  count++;
};

function collectKeys(value, prefix = '') {
  const keys = [];
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      keys.push(path);
      keys.push(...collectKeys(child, path));
    }
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      keys.push(...collectKeys(item, `${prefix}[${index}]`));
    });
  }
  return keys;
}

function assertNoForbiddenKeys(body, label) {
  for (const path of collectKeys(body)) {
    const leaf = path.split('.').pop()?.replace(/\[\d+\]$/, '') ?? path;
    assert.ok(
      !FORBIDDEN_KEY_PATTERN.test(leaf),
      `${label}: forbidden key ${path}`,
    );
  }
}

function assertNoNeedles(body, needles, label) {
  const text = JSON.stringify(body ?? {});
  for (const needle of needles) {
    if (needle && text.includes(needle)) {
      throw new Error(`${label}: leaked needle ${needle}`);
    }
  }
}

function scanResponse(body, needles, label) {
  assertNoForbiddenKeys(body, label);
  assertNoNeedles(body, needles, label);
}

function scanAndCheck(body, needles, label) {
  scanResponse(body, needles, label);
  check(true, `${label}: no learning needles or forbidden keys`);
}

async function register(server, label, handle) {
  const email = `privacy-${label}-${randomUUID()}@example.test`;
  const password = 'a long testing passphrase 🌱';
  const registration = await request(server)
    .post('/auth/register')
    .set(headers)
    .send({ name: `Privacy ${label}`, email, password, handle })
    .expect(202);
  await activateTestRegistration(server, registration, headers);
  const login = await request(server)
    .post('/auth/login')
    .set(headers)
    .send({ email, password })
    .expect(200);
  const cookie = login.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
  return { email, cookie, handle };
}

const pool = new pg.Pool({ connectionString: target });
const { AppModule } = await import('../dist/app.module.js');
const { configureApp } = await import('../dist/configure-app.js');

const module = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(EmailService)
  .useValue(withVerificationEmailService())
  .compile();
const app = module.createNestApplication({ logger: false });
configureApp(app, true);

const emails = [];

try {
  await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle' });
  await app.init();
  const server = app.getHttpServer();

  const ownerHandle = `privacy_own_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const owner = await register(server, 'owner', ownerHandle);
  emails.push(owner.email);
  const viewer = await register(server, 'viewer', `privacy_view_${randomUUID().replace(/-/g, '').slice(0, 10)}`);
  emails.push(viewer.email);

  const publicProfile = await request(server)
    .patch('/users/me/profile')
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({ practiceVisibility: 'summary', publicWeb: true })
    .expect(200);
  check(publicProfile.body.publicWeb === true, 'Owner enables public web');
  check(publicProfile.body.practiceVisibility === 'summary', 'Owner sharing summary visibility');

  const needles = [MARKER_TITLE, MARKER_BODY];
  let guideId;
  let nodeId;
  let assessmentId;
  let attemptId;
  let resumeNodeId;
  let backlinkProblemId;

  const guideOp = randomUUID();
  const guideRes = await request(server)
    .post('/learning/guides')
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({ title: MARKER_TITLE, description: 'Privacy seed', operationId: guideOp })
    .expect(201);
  guideId = guideRes.body.resourceId;
  needles.push(guideId);
  check(!!guideId, 'Guide seeded with marker title');

  // Phase 3.2: SQL metacharacters are data, not guide-search syntax.
  // A true expression such as OR 1=1 must never bypass the owner's scope.
  const injectionQueries = [
    "' OR 1=1 --",
    "'; DROP TABLE learning_guides; --",
    "' UNION SELECT * FROM users --",
  ];
  for (const injectedSearch of injectionQueries) {
    const ownerSearch = await request(server)
      .get('/learning/guides')
      .query({ search: injectedSearch })
      .set(headers).set('Cookie', owner.cookie).expect(200);
    check(ownerSearch.body.meta.total === 0 &&
      !ownerSearch.body.items.some(item => item.id === guideId),
    'SQL-looking search terms cannot alter query logic');
    const viewerSearch = await request(server)
      .get('/learning/guides')
      .query({ search: injectedSearch })
      .set(headers).set('Cookie', viewer.cookie).expect(200);
    check(viewerSearch.body.meta.total === 0,
      'SQL-looking search terms cannot reveal a different user guide');
  }
  const literalGuideSearch = await request(server)
    .get('/learning/guides').query({ search: MARKER_TITLE.toLowerCase() })
    .set(headers).set('Cookie', owner.cookie).expect(200);
  check(literalGuideSearch.body.items.some(item => item.id === guideId),
    'Ordinary literal search still finds the owner guide');

  const tree = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .expect(200);
  const structureRevision = tree.body.structureRevision;

  const nodeRes = await request(server)
    .post(`/learning/guides/${guideId}/nodes`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({
      title: 'Privacy step',
      parentId: null,
      beforeNodeId: null,
      expectedStructureRevision: structureRevision,
      operationId: randomUUID(),
    })
    .expect(201);
  nodeId = nodeRes.body.resourceId;
  needles.push(nodeId);
  check(!!nodeId, 'Guide node seeded');

  const tree2 = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .expect(200);
  const nodeRow = tree2.body.nodes.find((n) => n.id === nodeId);

  await request(server)
    .put(`/learning/guides/${guideId}/nodes/${nodeId}/content`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({
      expectedContentRevision: nodeRow.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'text', payload: { body: MARKER_BODY } }],
    })
    .expect(200);

  const enrollment = await request(server)
    .get(`/learning/guides/${guideId}/enrollment`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .expect(200);
  resumeNodeId = enrollment.body.resumeNodeId;
  if (resumeNodeId) needles.push(resumeNodeId);
  check(enrollment.body.guideId === guideId, 'Enrollment scoped to seeded guide (owner only)');

  const correctOptionId = randomUUID();
  const assessRes = await request(server)
    .post(`/learning/guides/${guideId}/assessments`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({ title: 'Privacy quiz', operationId: randomUUID() })
    .expect(201);
  assessmentId = assessRes.body.id;
  needles.push(assessmentId);
  check(!!assessmentId, 'Assessment seeded on guide');

  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/questions`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({
      kind: 'single_choice',
      prompt: {
        stem: 'One',
        options: [
          { id: correctOptionId, label: 'Yes' },
          { id: randomUUID(), label: 'No' },
        ],
      },
      gradingConfig: { correctOptionId },
      points: 1,
      operationId: randomUUID(),
    })
    .expect(201);

  const publishOp = randomUUID();
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/revisions`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({ passingBasisPoints: 5000, operationId: publishOp })
    .expect(201);
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/publish`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({ passingBasisPoints: 5000, operationId: publishOp })
    .expect(201);

  const attemptRes = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .expect(201);
  attemptId = attemptRes.body.id;
  needles.push(attemptId);
  check(!!attemptId, 'Assessment attempt started');

  const questionId = attemptRes.body.questions[0].id;
  await request(server)
    .patch(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}/answers`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({
      questionId,
      response: { selectedOptionId: correctOptionId },
      operationId: randomUUID(),
    })
    .expect(200);
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}/submissions`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({ operationId: randomUUID() })
    .expect(201);

  const tree3 = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .expect(200);
  const rev = tree3.body.nodes.find((n) => n.id === nodeId).contentRevision;
  const problemUrl = 'https://leetcode.com/problems/privacy-marker-two-sum/';
  await request(server)
    .put(`/learning/guides/${guideId}/nodes/${nodeId}/content`)
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({
      expectedContentRevision: rev,
      operationId: randomUUID(),
      blocks: [
        {
          type: 'problem',
          payload: { url: problemUrl, label: 'Privacy marker problem' },
        },
      ],
    })
    .expect(200);

  const problem = await request(server)
    .post('/problems')
    .set(headers)
    .set('Cookie', owner.cookie)
    .send({ url: problemUrl, title: 'Privacy marker problem' })
    .expect(201);
  backlinkProblemId = problem.body.id;
  needles.push(backlinkProblemId);
  for (let i = 0; i < 4; i += 1) {
    await request(server)
      .post('/problems')
      .set(headers)
      .set('Cookie', owner.cookie)
      .send({
        url: `https://leetcode.com/problems/privacy-seed-${randomUUID()}/`,
        title: `Privacy filler ${i}`,
      })
      .expect(201);
  }

  await request(server).get('/learning/guides').expect(401);
  check(true, 'Unauthenticated guide list rejected');

  await request(server).get(`/learning/guides/${guideId}`).expect(401);
  check(true, 'Unauthenticated guide detail rejected');

  const pub = await request(server).get(`/public/people/${ownerHandle}`).expect(200);
  check(pub.body.handle === ownerHandle, 'Public profile returns owner handle');
  scanAndCheck(pub.body, needles, 'public profile');

  const people = await request(server)
    .get(`/people/${ownerHandle}`)
    .set(headers)
    .set('Cookie', viewer.cookie);
  check(people.status === 200, 'Discover people returns owner');
  scanAndCheck(people.body, needles, 'discover people');

  const search = await request(server)
    .get(`/discover/search?q=${encodeURIComponent(ownerHandle)}&limit=10`)
    .set(headers)
    .set('Cookie', viewer.cookie)
    .expect(200);
  check(Array.isArray(search.body.items), 'Discover search returns person cards');
  const searchHit = search.body.items.some((row) => row.handle === ownerHandle);
  check(searchHit, 'Discover search lists owner after discovery eligibility');
  scanAndCheck(search.body, needles, 'discover search');

  const forYou = await request(server)
    .get('/discover/for-you')
    .set(headers)
    .set('Cookie', viewer.cookie)
    .expect(200);
  scanAndCheck(forYou.body, needles, 'discover for-you');

  const shareStats = await request(server)
    .get('/users/me/share-stats?days=30')
    .set(headers)
    .set('Cookie', owner.cookie)
    .expect(200);
  check(typeof shareStats.body.profileViews === 'number', 'Share stats shape');
  scanAndCheck(shareStats.body, needles, 'share stats');

  const activity = await request(server)
    .get('/progress/activity?weeks=4')
    .set(headers)
    .set('Cookie', owner.cookie)
    .expect(200);
  scanAndCheck(activity.body, needles, 'progress activity');

  const summaries = await request(server)
    .get('/progress')
    .set(headers)
    .set('Cookie', owner.cookie)
    .expect(200);
  scanAndCheck(summaries.body, needles, 'progress summaries');

  const refsCross = await request(server)
    .get(`/problems/${backlinkProblemId}/learning-references`)
    .set(headers)
    .set('Cookie', viewer.cookie);
  check(refsCross.status === 404, 'Viewer cannot read owner problem learning references');

  // Phase 2: all nested identifiers belong to a guide that the viewer cannot own.
  // Use real seeded IDs, not random unknown IDs, to detect IDOR/BOLA regressions.
  const ownerOnlyReads = [
    `/learning/guides/${guideId}`,
    `/learning/guides/${guideId}/tree`,
    `/learning/guides/${guideId}/enrollment`,
    `/learning/guides/${guideId}/recovery`,
    `/learning/guides/${guideId}/export?format=json`,
    `/learning/guides/${guideId}/nodes/${nodeId}/content`,
    `/learning/guides/${guideId}/nodes/${nodeId}/notes`,
    `/learning/guides/${guideId}/nodes/${nodeId}/checklist`,
    `/learning/guides/${guideId}/assessments`,
    `/learning/guides/${guideId}/assessments/${assessmentId}`,
    `/learning/guides/${guideId}/assessments/${assessmentId}/draft`,
    `/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}`,
  ];
  for (const path of ownerOnlyReads) {
    const result = await request(server).get(path)
      .set(headers).set('Cookie', viewer.cookie);
    check(result.status === 404, `Cross-user read denied: ${path}`);
    assertNoNeedles(result.body, needles, `Cross-user read ${path}`);
  }
  const crossCreate = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts`)
    .set(headers).set('Cookie', viewer.cookie);
  check(crossCreate.status === 404, 'Cross-user assessment attempt creation denied');
  const crossCopy = await request(server)
    .post(`/learning/guides/${guideId}/copies`)
    .set(headers).set('Cookie', viewer.cookie)
    .send({ operationId: randomUUID() });
  check(crossCopy.status === 404, 'Cross-user guide duplication denied');
  const crossNoteMutation = await request(server)
    .delete(`/learning/guides/${guideId}/nodes/${nodeId}/notes`)
    .set(headers).set('Cookie', viewer.cookie)
    .send({ expectedRevision: '1' });
  check(crossNoteMutation.status === 404,
    'Cross-user note deletion is denied by ownership check');
  // Repeat a private owner read after attack attempts; no adverse mutation.
  const intact = await request(server)
    .get(`/learning/guides/${guideId}`)
    .set(headers).set('Cookie', owner.cookie)
    .expect(200);
  check(intact.body.id === guideId, 'Owner guide remains accessible after cross-user mutations');

  // Phase 2.3: mixed parent/child IDs must never join different owned guides.
  const independentGuide = await request(server)
    .post('/learning/guides').set(headers).set('Cookie', owner.cookie)
    .send({ title: 'Independent boundary guide', description: '', operationId: randomUUID() })
    .expect(201);
  const independentId = independentGuide.body.resourceId;
  const independentTree = await request(server)
    .get(`/learning/guides/${independentId}/tree`)
    .set(headers).set('Cookie', owner.cookie).expect(200);
  const mismatchedParent = await request(server)
    .post(`/learning/guides/${independentId}/nodes`)
    .set(headers).set('Cookie', owner.cookie)
    .send({
      title: 'Cross-guide parent rejected', parentId: nodeId,
      beforeNodeId: null, expectedStructureRevision: independentTree.body.structureRevision,
      operationId: randomUUID(),
    });
  check(mismatchedParent.status === 409, 'Cross-guide parent ID cannot be attached to owned guide');
  await request(server)
    .get(`/learning/guides/${independentId}/nodes/${nodeId}/content`)
    .set(headers).set('Cookie', owner.cookie).expect(404);
  check(true, 'Node owned under another parent guide cannot be read under a different guide');
  await request(server)
    .get(`/learning/guides/${independentId}/assessments/${assessmentId}/attempts/${attemptId}`)
    .set(headers).set('Cookie', owner.cookie).expect(404);
  check(true, 'Assessment/attempt IDs cannot be transplanted across owned guides');

  // Concurrent writes using the same revision must not both mutate the tree.
  const racingNodes = await Promise.all(
    ['Concurrent A', 'Concurrent B'].map(title => request(server)
      .post(`/learning/guides/${independentId}/nodes`)
      .set(headers).set('Cookie', owner.cookie)
      .send({
        title, parentId: null, beforeNodeId: null,
        expectedStructureRevision: independentTree.body.structureRevision,
        operationId: randomUUID(),
      })),
  );
  check(
    racingNodes.map(r => r.status).sort().join(',') === '201,409',
    'Only one concurrent tree mutation may commit against the same revision',
  );
  const independentAfterRace = await request(server)
    .get(`/learning/guides/${independentId}/tree`)
    .set(headers).set('Cookie', owner.cookie).expect(200);
  check(independentAfterRace.body.nodes.length === 1,
    'Concurrent failed node creation has no partial write');
  const temporaryNode = independentAfterRace.body.nodes[0].id;
  await request(server)
    .delete(`/learning/guides/${independentId}/nodes/${temporaryNode}`)
    .set(headers).set('Cookie', owner.cookie)
    .set('X-Expected-Revision', independentAfterRace.body.structureRevision)
    .set('X-Operation-Id', randomUUID()).expect(204);
  await request(server)
    .get(`/learning/guides/${independentId}/nodes/${temporaryNode}/content`)
    .set(headers).set('Cookie', owner.cookie).expect(404);
  const recovery = await request(server)
    .get(`/learning/guides/${independentId}/recovery`)
    .set(headers).set('Cookie', owner.cookie).expect(200);
  check(recovery.body.items.some(x => x.id === temporaryNode),
    'Soft-deleted node remains recoverable only to its owner');
  await request(server)
    .get(`/learning/guides/${independentId}/recovery`)
    .set(headers).set('Cookie', viewer.cookie).expect(404);
  const restoreRevision = (await request(server)
    .get(`/learning/guides/${independentId}/tree`)
    .set(headers).set('Cookie', owner.cookie).expect(200)).body.structureRevision;
  await request(server)
    .post(`/learning/guides/${independentId}/nodes/${temporaryNode}/restore`)
    .set(headers).set('Cookie', viewer.cookie)
    .send({
      parentId: null, beforeNodeId: null,
      expectedStructureRevision: restoreRevision, operationId: randomUUID(),
    }).expect(404);
  await request(server)
    .post(`/learning/guides/${independentId}/nodes/${temporaryNode}/restore`)
    .set(headers).set('Cookie', owner.cookie)
    .send({
      parentId: null, beforeNodeId: null,
      expectedStructureRevision: restoreRevision, operationId: randomUUID(),
    }).expect(200);
  check(true, 'Only owner can restore a deleted subtree');

  // Import previews are one-shot: two different operation IDs must never
  // create duplicate guides from one preview, even under concurrent requests.
  const importBefore = await request(server)
    .get('/learning/guides').set(headers).set('Cookie', owner.cookie).expect(200);
  const preview = await request(server)
    .post('/learning/imports/preview').set(headers).set('Cookie', owner.cookie)
    .send({ format: 'json', content: JSON.stringify({
      schemaVersion: 1, title: 'Race-proof guide', description: '',
      nodes: [{
        localKey: 'root', parentLocalKey: null, title: 'Single root',
        required: true, completionMode: 'manual',
        blocks: [{ type: 'text', payload: { body: 'A single portable guide.' } }],
      }], mediaManifest: [],
    }) })
    .expect(201);
  await request(server)
    .post(`/learning/imports/${preview.body.importId}/commit`)
    .set(headers).set('Cookie', viewer.cookie)
    .send({ operationId: randomUUID() }).expect(404);
  const commitResults = await Promise.all([randomUUID(), randomUUID()].map(operationId =>
    request(server).post(`/learning/imports/${preview.body.importId}/commit`)
      .set(headers).set('Cookie', owner.cookie).send({ operationId }),
  ));
  check(commitResults.map(r => r.status).sort().join(',') === '201,404',
    'One import preview cannot create two guides in a commit race');
  const importAfter = await request(server)
    .get('/learning/guides').set(headers).set('Cookie', owner.cookie).expect(200);
  check(importAfter.body.meta.total === importBefore.body.meta.total + 1,
    'Exactly one guide is persisted from concurrent import commit requests');

  console.log(`Passed ${count} PostgreSQL/HTTP learning privacy assertions.`);
} finally {
  if (emails.length) {
    await pool.query('delete from users where email=ANY($1::text[])', [emails]).catch(() => {});
  }
  await app.close();
  await pool.end();
}