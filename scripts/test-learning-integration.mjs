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
if (!target || !new URL(target).pathname.endsWith('_test'))
  throw new Error(
    'Provide a dedicated TEST_DATABASE_URL ending in _test; no application DATABASE_URL fallback is allowed.',
  );

Object.assign(process.env, authTestEnvironment, {
  NODE_ENV: 'test',
  DATABASE_URL: target,
  PORT: '3000',
  HOST: '127.0.0.1',
  SWAGGER_ENABLED: 'true',
  LEARNING_RATE_LIMIT_IMPORT_PER_HOUR: '3',
});

const pool = new pg.Pool({ connectionString: target });
const { AppModule } = await import('../dist/app.module.js');
const { configureApp, createApiDocument } = await import('../dist/configure-app.js');

const headers = {
  Origin: 'http://localhost:3001',
  'X-Requested-With': 'practice',
};

const emails = [];
let count = 0;
const check = (condition, message) => {
  assert.ok(condition, message);
  count++;
};

async function registerAndLogin(server, label) {
  const email = `learning-${label}-${randomUUID()}@example.test`.toLowerCase();
  const password = 'a long testing passphrase 🌱';
  emails.push(email);
  const registration = await request(server)
    .post('/auth/register')
    .set(headers)
    .send({ name: `User ${label}`, email, password })
    .expect(202);
  await activateTestRegistration(server, registration, headers);
  const login = await request(server)
    .post('/auth/login')
    .set(headers)
    .send({ email, password })
    .expect(200);
  const cookie = login.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
  return { email, cookie };
}

async function createGuide(server, cookie, title) {
  const op = randomUUID();
  const created = await request(server)
    .post('/learning/guides')
    .set(headers)
    .set('Cookie', cookie)
    .send({ title, description: '', operationId: op })
    .expect(201);
  const guide = await request(server)
    .get(`/learning/guides/${created.body.resourceId}`)
    .set(headers)
    .set('Cookie', cookie)
    .expect(200);
  return { guideId: created.body.resourceId, guide: guide.body };
}

async function createNode(server, cookie, guideId, structureRevision, title, parentId = null) {
  const body = {
    title,
    parentId,
    beforeNodeId: null,
    expectedStructureRevision: structureRevision,
    operationId: randomUUID(),
  };
  const res = await request(server)
    .post(`/learning/guides/${guideId}/nodes`)
    .set(headers)
    .set('Cookie', cookie)
    .send(body);
  return res;
}

const module = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(EmailService)
  .useValue(withVerificationEmailService())
  .compile();
const app = module.createNestApplication({ logger: false });
configureApp(app, true);

try {
  await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle' });
  await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle' });
  await app.init();
  const server = app.getHttpServer();

  const userA = await registerAndLogin(server, 'A');
  const userB = await registerAndLogin(server, 'B');

  const emptyList = await request(server)
    .get('/learning/guides')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(emptyList.body.meta.total === 0, 'Empty guide library');

  const { guideId, guide: guideMeta } = await createGuide(server, userA.cookie, 'Algorithms');
  check(guideMeta.structureRevision === '1', 'New guide structure revision');

  const emptyTree = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(emptyTree.body.nodes.length === 0, 'Empty guide tree');

  await request(server)
    .get(`/learning/guides/${guideId}`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .expect(404);

  const enrollCross = await request(server)
    .get(`/learning/guides/${guideId}/enrollment`)
    .set(headers)
    .set('Cookie', userB.cookie);
  check(enrollCross.status === 404, 'Other user cannot read enrollment');

  let structureRevision = emptyTree.body.structureRevision;
  const root = await createNode(server, userA.cookie, guideId, structureRevision, 'Introduction');
  check(root.status === 201, 'Create root node');
  structureRevision = String(BigInt(structureRevision) + 1n);

  const tree1 = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(tree1.body.nodes.length === 1, 'Tree has root');
  const rootId = tree1.body.nodes[0].id;

  const child = await createNode(server, userA.cookie, guideId, tree1.body.structureRevision, 'Arrays', rootId);
  check(child.status === 201, 'Create child node');
  const tree2 = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const childId = tree2.body.nodes.find((n) => n.parentId === rootId)?.id;
  check(Boolean(childId), 'Child exists in tree');

  const stale = await createNode(server, userA.cookie, guideId, '1', 'Stale');
  check(stale.status === 409 && stale.body.code === 'LEARNING_REVISION_CONFLICT', 'Stale structure revision → 409');

  const cycle = await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${rootId}/placement`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      parentId: childId,
      beforeNodeId: null,
      expectedStructureRevision: tree2.body.structureRevision,
      operationId: randomUUID(),
    });
  check(
    cycle.status === 409 && cycle.body.code === 'LEARNING_INVALID_PLACEMENT',
    'Move under descendant rejected',
  );

  const treeBeforeSibling = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const sibling = await createNode(
    server,
    userA.cookie,
    guideId,
    treeBeforeSibling.body.structureRevision,
    'Sibling',
    rootId,
  );
  check(sibling.status === 201, 'Create sibling node');
  const treeAfterSibling = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const siblingId = treeAfterSibling.body.nodes.find(
    (n) => n.parentId === rootId && n.title === 'Sibling',
  )?.id;
  check(Boolean(siblingId), 'Sibling listed in tree');

  const moveOp = randomUUID();
  const moveOk = await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}/placement`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      parentId: rootId,
      beforeNodeId: siblingId,
      expectedStructureRevision: treeAfterSibling.body.structureRevision,
      operationId: moveOp,
    });
  check(moveOk.status === 200, 'Successful node reorder/move');

  const moveReplay = await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}/placement`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      parentId: rootId,
      beforeNodeId: siblingId,
      expectedStructureRevision: treeAfterSibling.body.structureRevision,
      operationId: moveOp,
    });
  check(moveReplay.status === 200 && moveReplay.body.replayed === true, 'Operation replay idempotent');

  const staleMove = await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}/placement`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      parentId: rootId,
      beforeNodeId: null,
      expectedStructureRevision: '1',
      operationId: randomUUID(),
    });
  check(
    staleMove.status === 409 && staleMove.body.code === 'LEARNING_REVISION_CONFLICT',
    'Stale structure revision on placement → 409',
  );

  const treeBeforePatch = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const patched = await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      title: 'Dynamic arrays',
      expectedStructureRevision: treeBeforePatch.body.structureRevision,
      operationId: randomUUID(),
    })
    .expect(200);
  check(patched.body.resourceId === childId, 'Patch node metadata');

  const treeForContent = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const nodeRow = treeForContent.body.nodes.find((n) => n.id === childId);
  const contentSaveOp = randomUUID();
  const contentSaveBody = {
    expectedContentRevision: nodeRow.contentRevision,
    operationId: contentSaveOp,
    blocks: [
      { type: 'text', payload: { body: 'Hello <script>x</script>' } },
      { type: 'code', payload: { language: 'ts', body: 'const x = 1;' } },
    ],
  };
  const putContent = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send(contentSaveBody);
  check(putContent.status === 200, 'Replace node content');

  const contentReplay = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send(contentSaveBody);
  check(
    contentReplay.status === 200 && contentReplay.body.replayed === true,
    'Content save with identical operation and body can be safely replayed after response loss',
  );
  const contentChangedReplay = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      ...contentSaveBody,
      blocks: [
        { type: 'text', payload: { body: 'DIFFERENT CONTENT' } },
        contentSaveBody.blocks[1],
      ],
    });
  check(
    contentChangedReplay.status === 409 && contentChangedReplay.body.code === 'LEARNING_OPERATION_CONFLICT',
    'Content save rejects reusing operationId with different body but the same block count',
  );

  const staleContentSave = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: nodeRow.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'text', payload: { body: 'Stale browser tab must not win' } }],
    });
  check(
    staleContentSave.status === 409 && staleContentSave.body.code === 'LEARNING_REVISION_CONFLICT',
    'Concurrent editing with stale contentRevision cannot overwrite saved blocks',
  );

  const content = await request(server)
    .get(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(content.body.blocks.length === 2, 'Content blocks returned');
  check(
    content.body.blocks[0].payload.body === contentSaveBody.blocks[0].payload.body,
    'Text source is preserved exactly; renderer, not storage, ensures HTML is inert',
  );

  const crossContentGet = await request(server)
    .get(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userB.cookie);
  check(crossContentGet.status === 404, 'Other user cannot read node content');

  const crossPatchNode = await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({
      title: 'Hijack',
      expectedStructureRevision: structureRevision,
      operationId: randomUUID(),
    });
  check(crossPatchNode.status === 404, 'Other user cannot patch node');

  const crossPutContent = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({
      expectedContentRevision: content.body.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'text', payload: { body: 'Blocked' } }],
    });
  check(crossPutContent.status === 404, 'Other user cannot replace node content');

  const treeProblemBlock = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const problemContentRevision = treeProblemBlock.body.nodes.find(
    (n) => n.id === childId,
  ).contentRevision;

  const invalidProblemUrl = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: problemContentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'problem', payload: { url: 'not-a-url', label: 'Bad' } }],
    });
  check(
    invalidProblemUrl.status === 400 && invalidProblemUrl.body.code === 'PROBLEM_URL_INVALID',
    'Problem block rejects invalid URL',
  );

  const unsupportedProblem = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: problemContentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'problem', payload: { url: 'https://example.com/p', label: 'Other' } }],
    });
  check(
    unsupportedProblem.status === 400 &&
      unsupportedProblem.body.code === 'PROBLEM_PLATFORM_UNSUPPORTED',
    'Problem block rejects unsupported platform host',
  );

  const invalidLink = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: problemContentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'link', payload: { url: 'javascript:alert(1)', label: 'Bad' } }],
    });
  check(invalidLink.status === 400, 'Link block rejects non-http URL scheme');

  await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: problemContentRevision,
      operationId: randomUUID(),
      blocks: [
        {
          type: 'problem',
          payload: {
            url: 'https://leetcode.com/problems/two-sum/',
            label: 'Two Sum',
          },
        },
      ],
    })
    .expect(200);

  const problemContent = await request(server)
    .get(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(problemContent.body.blocks.length === 1, 'Problem block saved');
  check(problemContent.body.blocks[0].type === 'problem', 'Problem block type on read');
  check(
    problemContent.body.blocks[0].payload.normalizedUrl ===
      'https://leetcode.com/problems/two-sum/',
    'Problem block stores normalized URL',
  );
  check(
    problemContent.body.blocks[0].problemResolution === 'unresolved',
    'Problem block unresolved without library row',
  );
  check(
    problemContent.body.blocks[0].problemId === undefined,
    'No problemId when unresolved',
  );

  const treeWithProblem = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const childWithProblem = treeWithProblem.body.nodes.find((n) => n.id === childId);
  check(
    childWithProblem?.problemBlocks?.length === 1 &&
      childWithProblem.problemBlocks[0].problemResolution === 'unresolved',
    'Tree exposes unresolved problemBlocks summary',
  );

  const createdProblem = await request(server)
    .post('/problems')
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      title: 'Two Sum',
      url: 'https://leetcode.com/problems/two-sum/',
      topicIds: [],
    })
    .expect(201);
  const libraryProblemId = createdProblem.body.id;

  const linkedContent = await request(server)
    .get(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    linkedContent.body.blocks[0].problemResolution === 'linked_unsolved',
    'Problem block linked_unsolved after library create',
  );
  check(
    linkedContent.body.blocks[0].problemId === libraryProblemId,
    'Problem block returns owned problemId',
  );

  await request(server)
    .patch(`/problems/${libraryProblemId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ status: 'solved' })
    .expect(200);

  const solvedContent = await request(server)
    .get(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    solvedContent.body.blocks[0].problemResolution === 'solved',
    'Problem block solved after library update',
  );

  const treeDupSource = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const treeDupRevision = treeDupSource.body.nodes.find((n) => n.id === childId).contentRevision;
  await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: treeDupRevision,
      operationId: randomUUID(),
      blocks: [
        {
          type: 'problem',
          payload: {
            url: 'https://leetcode.com/problems/two-sum/',
            label: 'Two Sum A',
          },
        },
        {
          type: 'problem',
          payload: {
            url: 'https://leetcode.com/problems/two-sum/',
            label: 'Two Sum B',
          },
        },
      ],
    })
    .expect(200);

  const duplicateBlocksContent = await request(server)
    .get(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(duplicateBlocksContent.body.blocks.length === 2, 'Two problem blocks saved');
  check(
    duplicateBlocksContent.body.blocks.every((block) => block.problemResolution === 'solved'),
    'Duplicate URL blocks share solved resolution',
  );
  check(
    duplicateBlocksContent.body.blocks[0].problemId === libraryProblemId &&
      duplicateBlocksContent.body.blocks[1].problemId === libraryProblemId,
    'Duplicate URL blocks share problemId',
  );

  const guideB = await createGuide(server, userB.cookie, 'B Problem Guide');
  let treeB = await request(server)
    .get(`/learning/guides/${guideB.guideId}/tree`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .expect(200);
  const rootBRes = await createNode(
    server,
    userB.cookie,
    guideB.guideId,
    treeB.body.structureRevision,
    'Root B',
  );
  check(rootBRes.status === 201, 'Create root for user B guide');
  treeB = await request(server)
    .get(`/learning/guides/${guideB.guideId}/tree`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .expect(200);
  const rootB = treeB.body.nodes[0]?.id;
  if (!rootB) throw new Error('Guide B missing root node.');
  const nodeBRes = await createNode(
    server,
    userB.cookie,
    guideB.guideId,
    treeB.body.structureRevision,
    'Practice step',
    rootB,
  );
  check(nodeBRes.status === 201, 'Create node for user B guide');
  const nodeB = nodeBRes.body.resourceId;
  const treeB2 = await request(server)
    .get(`/learning/guides/${guideB.guideId}/tree`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .expect(200);
  const nodeBRow = treeB2.body.nodes.find((n) => n.id === nodeB);
  await request(server)
    .put(`/learning/guides/${guideB.guideId}/nodes/${nodeB}/content`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({
      expectedContentRevision: nodeBRow.contentRevision,
      operationId: randomUUID(),
      blocks: [
        {
          type: 'problem',
          payload: {
            url: 'https://leetcode.com/problems/two-sum/',
            label: 'Two Sum',
          },
        },
      ],
    })
    .expect(200);
  const problemB = await request(server)
    .post('/problems')
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({
      title: 'Two Sum B',
      url: 'https://leetcode.com/problems/two-sum/',
      topicIds: [],
      status: 'unsolved',
    })
    .expect(201);
  const contentB = await request(server)
    .get(`/learning/guides/${guideB.guideId}/nodes/${nodeB}/content`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .expect(200);
  check(
    contentB.body.blocks[0].problemResolution === 'linked_unsolved',
    'Learner B resolution is scoped to B library',
  );
  check(
    contentB.body.blocks[0].problemId === problemB.body.id,
    'Learner B problemId is not user A problem',
  );
  check(
    contentB.body.blocks[0].problemId !== libraryProblemId,
    'Cross-account problem ids differ',
  );

  const linkRows = await pool.query(
    'select block_id from learning_problem_links where guide_id = $1',
    [guideId],
  );
  check(linkRows.rowCount === 2, 'learning_problem_links rows for duplicate blocks');

  const treeClearProblem = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const clearRevision = treeClearProblem.body.nodes.find((n) => n.id === childId).contentRevision;

  await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: clearRevision,
      operationId: randomUUID(),
      blocks: [
        { type: 'text', payload: { body: 'Hello' } },
        { type: 'code', payload: { language: 'ts', body: 'const x = 1;' } },
      ],
    })
    .expect(200);

  const linksAfterClear = await pool.query(
    'select block_id from learning_problem_links where guide_id = $1',
    [guideId],
  );
  check(linksAfterClear.rowCount === 0, 'Problem link removed when block replaced');

  await request(server)
    .get(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .expect(404);

  const treeBeforeComplete = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      completionMode: 'manual',
      expectedStructureRevision: treeBeforeComplete.body.structureRevision,
      operationId: randomUUID(),
    })
    .expect(200);

  const completeOp = randomUUID();
  const completion = await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}/completion`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: completeOp, complete: true });
  check(completion.status === 200, 'Mark node complete');

  const treeProgress = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(treeProgress.body.progress.completedRequired >= 1, 'Progress summary reflects completion');
  check(
    treeProgress.body.nodes.find((n) => n.id === childId)?.completed === true,
    'Completed flag on tree node',
  );

  const enrollmentBefore = await request(server)
    .get(`/learning/guides/${guideId}/enrollment`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(enrollmentBefore.body.guideId === guideId, 'Owner enrollment exists');

  const tree3 = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);

  await request(server)
    .patch(`/learning/guides/${guideId}/enrollment/resume`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      nodeId: childId,
      expectedStructureRevision: tree3.body.structureRevision,
      operationId: randomUUID(),
    })
    .expect(200);

  const enrollmentAfter = await request(server)
    .get(`/learning/guides/${guideId}/enrollment`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(enrollmentAfter.body.resumeNodeId === childId, 'Resume position updated');

  const correctOptionId = randomUUID();
  const wrongOptionId = randomUUID();
  const createAssessmentOp = randomUUID();
  const assessmentCreate = await request(server)
    .post(`/learning/guides/${guideId}/assessments`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ title: 'Integration quiz', operationId: createAssessmentOp })
    .expect(201);
  const assessmentId = assessmentCreate.body.id;
  const createReplay = await request(server)
    .post(`/learning/guides/${guideId}/assessments`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ title: 'Integration quiz', operationId: createAssessmentOp });
  check(
    createReplay.status === 201 && createReplay.body.id === assessmentId,
    'Assessment create idempotent replay returns same resource',
  );
  const createConflict = await request(server)
    .post(`/learning/guides/${guideId}/assessments`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ title: 'Different title', operationId: createAssessmentOp });
  check(
    createConflict.status === 409 && createConflict.body.code === 'LEARNING_OPERATION_CONFLICT',
    'Assessment create rejects operationId reuse with different payload',
  );
  const addQuestionUrl = `/learning/guides/${guideId}/assessments/${assessmentId}/questions`;
  const questionBody = {
    kind: 'single_choice',
    prompt: {
      stem: 'Validation check',
      options: [
        { id: correctOptionId, label: 'Right' },
        { id: wrongOptionId, label: 'Wrong' },
      ],
    },
    gradingConfig: { correctOptionId },
    points: 1,
    operationId: randomUUID(),
  };
  const missingQuestionOperation = await request(server)
    .post(addQuestionUrl)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ ...questionBody, operationId: undefined });
  check(missingQuestionOperation.status === 400, 'Question creation requires operationId');
  const unexpectedQuestionField = await request(server)
    .post(addQuestionUrl)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ ...questionBody, unintended: 'must reject' });
  check(unexpectedQuestionField.status === 400, 'Question creation rejects unknown input fields');
  const foreignQuestionAuthor = await request(server)
    .post(addQuestionUrl)
    .set(headers)
    .set('Cookie', userB.cookie)
    .send(questionBody);
  check(foreignQuestionAuthor.status === 404, 'Foreign user cannot author guide assessment questions');

  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/questions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      kind: 'single_choice',
      prompt: {
        stem: 'Pick one',
        options: [
          { id: correctOptionId, label: 'Right' },
          { id: wrongOptionId, label: 'Wrong' },
        ],
      },
      gradingConfig: { correctOptionId },
      points: 1,
      operationId: randomUUID(),
    })
    .expect(201);
  const wrongOnlyId = randomUUID();
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/questions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      kind: 'single_choice',
      prompt: {
        stem: 'Pick two',
        options: [
          { id: wrongOnlyId, label: 'No' },
          { id: randomUUID(), label: 'Also no' },
        ],
      },
      gradingConfig: { correctOptionId: wrongOnlyId },
      points: 1,
      operationId: randomUUID(),
    })
    .expect(201);
  const publishOp = randomUUID();
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/revisions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ passingBasisPoints: 4000, operationId: publishOp })
    .expect(201);
  const publishReplay = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/publish`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ passingBasisPoints: 4000, operationId: publishOp });
  check(publishReplay.status === 201, 'Publish idempotent replay');

  const draftOnly = await request(server)
    .post(`/learning/guides/${guideId}/assessments`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ title: 'Draft gate quiz', operationId: randomUUID() })
    .expect(201);
  const draftAssessmentId = draftOnly.body.id;
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${draftAssessmentId}/questions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      kind: 'true_false',
      prompt: { stem: 'True?' },
      gradingConfig: { correctValue: true },
      points: 1,
      operationId: randomUUID(),
    })
    .expect(201);

  const treeForGate = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      completionMode: 'gated',
      expectedStructureRevision: treeForGate.body.structureRevision,
      operationId: randomUUID(),
    })
    .expect(200);

  const treeGateContent = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const gatedNode = treeGateContent.body.nodes.find((n) => n.id === childId);
  const bogusLink = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: gatedNode.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'assessment', payload: { assessmentId: randomUUID(), label: 'Bad' } }],
    });
  check(bogusLink.status === 404, 'Assessment block rejects unknown assessmentId');
  const unpublishedLink = await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: gatedNode.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'assessment', payload: { assessmentId: draftAssessmentId, label: 'Draft' } }],
    });
  check(
    unpublishedLink.status === 409 && unpublishedLink.body.code === 'ASSESSMENT_UNPUBLISHED',
    'Assessment block rejects unpublished assessment',
  );
  await request(server)
    .put(`/learning/guides/${guideId}/nodes/${childId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: gatedNode.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'assessment', payload: { assessmentId, label: 'Quiz' } }],
    })
    .expect(200);

  // Mark one non-quiz step as draft so the export/import round trip covers it.
  const draftTree = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const draftCandidate = draftTree.body.nodes.find(node => node.completionMode !== 'gated');
  await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${draftCandidate.id}`)
    .set(headers).set('Cookie', userA.cookie)
    .send({ draft: true, expectedStructureRevision: draftTree.body.structureRevision, operationId: randomUUID() })
    .expect(200);
  const portableQuizExport = await request(server)
    .get(`/learning/guides/${guideId}/export?format=json`)
    .set(headers)
    .set('Cookie', userA.cookie).expect(200);
  const exportedQuizBlock = portableQuizExport.body.nodes
    .flatMap(node => node.blocks).find(block => block.type === 'assessment');
  check(exportedQuizBlock?.payload.assessmentKey === assessmentId &&
    portableQuizExport.body.assessments.some(definition =>
      definition.localKey === assessmentId && definition.revisions.length >= 2),
    'Portable JSON contains assessment definitions and stable source-local block keys');
  check(!JSON.stringify(portableQuizExport.body).includes('enrollmentId') &&
    !JSON.stringify(portableQuizExport.body).includes('attemptId') &&
    !JSON.stringify(portableQuizExport.body).includes('learnerId'),
    'Portable JSON never includes personal assessment attempts or enrollment data');

  // Use a separate account for cross-account import so user-B rate-limit
  // and privacy assertions remain isolated.
  const portableRecipient = await registerAndLogin(server, 'Portable');
  const quizPreview = await request(server)
    .post('/learning/imports/preview')
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({ format: 'json', content: JSON.stringify(portableQuizExport.body) }).expect(201);
  const importedQuizGuide = await request(server)
    .post(`/learning/imports/${quizPreview.body.importId}/commit`)
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({ operationId: randomUUID() }).expect(201);
  const importedQuizId = importedQuizGuide.body.resourceId;
  const importedQuizTree = await request(server)
    .get(`/learning/guides/${importedQuizId}/tree`)
    .set(headers).set('Cookie', portableRecipient.cookie).expect(200);
  const importedQuizNode = importedQuizTree.body.nodes.find(node => node.completionMode === 'gated');
  check(Boolean(importedQuizNode) &&
    importedQuizTree.body.nodes.every(node => !node.completed),
    'Imported curriculum has no copied learner progress');
  const importedQuizContent = await request(server)
    .get(`/learning/guides/${importedQuizId}/nodes/${importedQuizNode.id}/content`)
    .set(headers).set('Cookie', portableRecipient.cookie).expect(200);
  const importedAssessmentId = importedQuizContent.body.blocks
    .find(block => block.type === 'assessment')?.payload.assessmentId;
  check(Boolean(importedAssessmentId) && importedAssessmentId !== assessmentId,
    'Imported quiz reference is remapped to a different owner-owned assessment ID');
  const importedQuizDraft = await request(server)
    .get(`/learning/guides/${importedQuizId}/assessments/${importedAssessmentId}/draft`)
    .set(headers).set('Cookie', portableRecipient.cookie).expect(200);
  check(importedQuizDraft.body.draftQuestions.length === 2,
    'Portable import restores editable assessment questions');
  const importedQuizAttempt = await request(server)
    .post(`/learning/guides/${importedQuizId}/assessments/${importedAssessmentId}/attempts`)
    .set(headers).set('Cookie', portableRecipient.cookie).expect(201);
  check(importedQuizAttempt.body.questions.length === 2 &&
    importedQuizAttempt.body.assessmentId === importedAssessmentId,
    'Portable import restores a usable published assessment');
  await request(server)
    .get(`/learning/guides/${importedQuizId}/tree`)
    .set(headers).set('Cookie', userA.cookie).expect(404);

  // Step JSON export/import: same block format as a guide's nodes[].blocks;
  // quizzes and images stay out and are added to a step manually.
  const stepUrl = (nodeId, suffix) => `/learning/guides/${importedQuizId}/nodes/${nodeId}${suffix}`;
  const quizStepExport = await request(server)
    .get(stepUrl(importedQuizNode.id, '/export'))
    .set(headers).set('Cookie', portableRecipient.cookie).expect(200);
  check(quizStepExport.body.schemaVersion === 1 &&
    quizStepExport.body.title === importedQuizNode.title &&
    Array.isArray(quizStepExport.body.blocks) &&
    quizStepExport.body.blocks.every(block => block.type !== 'assessment' && block.type !== 'image'),
    'Step export uses the portable block format without quiz or image blocks');
  await request(server)
    .get(stepUrl(importedQuizNode.id, '/export'))
    .set(headers).set('Cookie', userA.cookie).expect(404);
  const stepTarget = importedQuizTree.body.nodes.find(node => node.id !== importedQuizNode.id);
  const stepTargetContent = await request(server)
    .get(stepUrl(stepTarget.id, '/content'))
    .set(headers).set('Cookie', portableRecipient.cookie).expect(200);
  const stepDocument = {
    schemaVersion: 1,
    title: 'Ignored on import',
    blocks: [
      { type: 'assessment', payload: { assessmentKey: randomUUID(), label: 'Quiz from elsewhere' } },
      { type: 'text', payload: { body: 'Imported step reading.' } },
      { type: 'image', payload: { mediaId: randomUUID(), altText: 'Not carried' } },
      { type: 'checklist', payload: { items: [{ id: 'one', label: 'First' }] } },
    ],
  };
  const invalidStep = structuredClone(stepDocument);
  invalidStep.blocks[3].payload.items[0].label = 5;
  const invalidStepImport = await request(server)
    .put(stepUrl(stepTarget.id, '/content/import'))
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({ expectedContentRevision: stepTargetContent.body.contentRevision, operationId: randomUUID(), document: invalidStep });
  check(invalidStepImport.status === 400 &&
    invalidStepImport.body.details?.some(detail => detail.path.join('.') === 'blocks.3.payload.items.0.label'),
    'Step import reports errors at their path in the original document');
  const wholeGuideImport = await request(server)
    .put(stepUrl(stepTarget.id, '/content/import'))
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({ expectedContentRevision: stepTargetContent.body.contentRevision, operationId: randomUUID(), document: portableQuizExport.body });
  check(wholeGuideImport.status === 400 && /whole-guide/.test(wholeGuideImport.body.message),
    'Step import explains that a whole-guide export belongs in the guide library');
  const foreignStepImport = await request(server)
    .put(stepUrl(stepTarget.id, '/content/import'))
    .set(headers).set('Cookie', userA.cookie)
    .send({ expectedContentRevision: stepTargetContent.body.contentRevision, operationId: randomUUID(), document: stepDocument });
  check(foreignStepImport.status === 404, 'Another account cannot import into a private step');
  const stepImport = await request(server)
    .put(stepUrl(stepTarget.id, '/content/import'))
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({ expectedContentRevision: stepTargetContent.body.contentRevision, operationId: randomUUID(), document: stepDocument })
    .expect(200);
  check(stepImport.body.importedBlocks === 2 &&
    stepImport.body.skippedBlocks.assessment === 1 && stepImport.body.skippedBlocks.image === 1,
    'Step import skips quiz and image blocks without failing');
  const importedStep = await request(server)
    .get(stepUrl(stepTarget.id, '/content'))
    .set(headers).set('Cookie', portableRecipient.cookie).expect(200);
  check(importedStep.body.blocks.map(block => block.type).join(',') === 'text,checklist' &&
    importedStep.body.blocks[0].payload.body === 'Imported step reading.',
    'Step import replaces the step content with the document blocks');
  const staleStepImport = await request(server)
    .put(stepUrl(stepTarget.id, '/content/import'))
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({ expectedContentRevision: stepTargetContent.body.contentRevision, operationId: randomUUID(), document: stepDocument });
  check(staleStepImport.status === 409, 'Step import refuses to overwrite a newer revision');
  const bareStepImport = await request(server)
    .put(stepUrl(stepTarget.id, '/content/import'))
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({
      expectedContentRevision: importedStep.body.contentRevision, operationId: randomUUID(),
      document: [{ type: 'text', payload: { body: 'Bare list.' } }],
    }).expect(200);
  check(bareStepImport.body.importedBlocks === 1, 'Step import accepts a bare block list');
  const roundTrip = await request(server)
    .get(stepUrl(stepTarget.id, '/export'))
    .set(headers).set('Cookie', portableRecipient.cookie).expect(200);
  check(JSON.stringify(roundTrip.body.blocks) === JSON.stringify([{ type: 'text', payload: { body: 'Bare list.' } }]),
    'A step export round-trips through step import');
  const largeStepImport = await request(server)
    .put(stepUrl(stepTarget.id, '/content/import'))
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({
      expectedContentRevision: (BigInt(importedStep.body.contentRevision) + 1n).toString(), operationId: randomUUID(),
      document: { blocks: Array.from({ length: 3 }, () => ({ type: 'text', payload: { body: 'x'.repeat(60_000) } })) },
    });
  check(largeStepImport.status === 200 && largeStepImport.body.importedBlocks === 3,
    'Step import accepts a full step larger than the default 100 KiB body limit');

  // Guide JSON keeps per-step draft flags.
  check(portableQuizExport.body.nodes.every(node => typeof node.draft === 'boolean'),
    'Guide JSON export includes each step\'s draft flag');
  const draftSource = portableQuizExport.body.nodes.find(node => node.draft);
  check(Boolean(draftSource) &&
    importedQuizTree.body.nodes.some(node => node.draft && node.title === draftSource.title) &&
    importedQuizTree.body.nodes.filter(node => node.draft).length ===
      portableQuizExport.body.nodes.filter(node => node.draft).length,
    'Guide JSON import restores per-step draft flags');
  const tamperedPortableQuiz = structuredClone(portableQuizExport.body);
  tamperedPortableQuiz.nodes.find(node =>
    node.blocks.some(block => block.type === 'assessment')).blocks
    .find(block => block.type === 'assessment').payload.assessmentKey = randomUUID();
  const invalidPortablePreview = await request(server)
    .post('/learning/imports/preview')
    .set(headers).set('Cookie', portableRecipient.cookie)
    .send({ format: 'json', content: JSON.stringify(tamperedPortableQuiz) });
  check(invalidPortablePreview.status === 400,
    'Portable import rejects missing assessment definitions before creating a guide');
  const unsupportedMarkdown = await request(server)
    .get(`/learning/guides/${guideId}/export?format=markdown`)
    .set(headers)
    .set('Cookie', userA.cookie);
  check(
    unsupportedMarkdown.status === 409 && unsupportedMarkdown.body.code === 'LEARNING_PORTABILITY_UNSUPPORTED',
    'Lossy Markdown export cannot silently drop assessment references',
  );
  const assessmentCopyOp = randomUUID();
  const copiedAssessmentGuide = await request(server)
    .post(`/learning/guides/${guideId}/copies`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: assessmentCopyOp }).expect(201);
  const assessmentCopyReplay = await request(server)
    .post(`/learning/guides/${guideId}/copies`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: assessmentCopyOp }).expect(201);
  check(assessmentCopyReplay.body.replayed === true &&
    assessmentCopyReplay.body.resourceId === copiedAssessmentGuide.body.resourceId,
    'Copying a guide with assessments is idempotent');
  const assessmentCopyId = copiedAssessmentGuide.body.resourceId;
  const copiedQuizTree = await request(server)
    .get(`/learning/guides/${assessmentCopyId}/tree`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copiedQuizNode = copiedQuizTree.body.nodes.find((node) => node.completionMode === 'gated');
  check(Boolean(copiedQuizNode) && copiedQuizNode.id !== childId &&
    copiedQuizNode.completed === false,
    'Guide copy retains gated curriculum without copying private progress');
  const copiedQuizContent = await request(server)
    .get(`/learning/guides/${assessmentCopyId}/nodes/${copiedQuizNode.id}/content`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copiedAssessmentId = copiedQuizContent.body.blocks.find(block => block.type === 'assessment')
    ?.payload.assessmentId;
  check(Boolean(copiedAssessmentId) && copiedAssessmentId !== assessmentId,
    'Assessment blocks point to fresh guide-owned assessment IDs');
  const sourceQuizDraft = await request(server)
    .get(`/learning/guides/${guideId}/assessments/${assessmentId}/draft`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copiedQuizDraft = await request(server)
    .get(`/learning/guides/${assessmentCopyId}/assessments/${copiedAssessmentId}/draft`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(copiedQuizDraft.body.draftQuestions.length === 2 &&
    copiedQuizDraft.body.draftQuestions[0].id !== sourceQuizDraft.body.draftQuestions[0].id,
    'Duplicated assessment retains authored questions with independent database identities');
  const copiedQuizAttempt = await request(server)
    .post(`/learning/guides/${assessmentCopyId}/assessments/${copiedAssessmentId}/attempts`)
    .set(headers).set('Cookie', userA.cookie).expect(201);
  check(copiedQuizAttempt.body.questions.length === 2 &&
    copiedQuizAttempt.body.assessmentId === copiedAssessmentId,
    'Copied published assessment can start a new learner attempt');
  await request(server)
    .get(`/learning/guides/${assessmentCopyId}/tree`)
    .set(headers).set('Cookie', userB.cookie).expect(404);

  const treeBeforePass = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    treeBeforePass.body.nodes.find((n) => n.id === childId)?.completed === false,
    'Gated node incomplete before pass',
  );

  const attemptStart = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(201);
  const attemptId = attemptStart.body.id;
  const attemptResume = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(attemptResume.body.id === attemptId, 'Resume in-progress attempt returns 200');
  const questionId = attemptStart.body.questions[0].id;
  const saveOp = randomUUID();
  await request(server)
    .patch(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}/answers`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      questionId,
      response: { selectedOptionId: correctOptionId },
      operationId: saveOp,
    })
    .expect(200);
  const saveConflict = await request(server)
    .patch(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}/answers`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      questionId,
      response: { value: false },
      operationId: saveOp,
    });
  check(
    saveConflict.status === 409 && saveConflict.body.code === 'LEARNING_OPERATION_CONFLICT',
    'Save rejects operationId reuse with different payload',
  );
  const crossGet = await request(server)
    .get(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}`)
    .set(headers)
    .set('Cookie', userB.cookie);
  check(crossGet.status === 404, 'Other user cannot read attempt');
  const crossStartAttempt = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts`)
    .set(headers)
    .set('Cookie', userB.cookie);
  check(crossStartAttempt.status === 404, 'Other user cannot start attempt on foreign guide');
  const foreignAnswerWrite = await request(server)
    .patch(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}/answers`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({
      questionId,
      response: { selectedOptionId: wrongOptionId },
      operationId: randomUUID(),
    });
  check(foreignAnswerWrite.status === 404, 'Another account cannot modify learner attempt answers');
  const foreignSubmit = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}/submit`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({ operationId: randomUUID() });
  check(foreignSubmit.status === 404, 'Another account cannot finalize a learner attempt');
  const attemptAfterForeignWrites = await request(server)
    .get(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    attemptAfterForeignWrites.body.status === 'in_progress' &&
      attemptAfterForeignWrites.body.answers.length === 1 &&
      attemptAfterForeignWrites.body.answers[0].response.selectedOptionId === correctOptionId,
    'Unauthorized attempt writes do not alter the owner\'s saved answer or status',
  );
  const submitOp = randomUUID();
  const submit = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}/submissions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: submitOp })
    .expect(201);
  check(submit.body.scoreBasisPoints === 5000, 'Partial attempt scores half of basis points');
  check(submit.body.passed === true, 'Attempt passes threshold');
  const submitReplay = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/attempts/${attemptId}/submit`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: submitOp })
    .expect(201);
  check(
    submitReplay.body.scoreBasisPoints === submit.body.scoreBasisPoints,
    'Submit operation idempotent replay',
  );

  const treeAfterPass = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    treeAfterPass.body.nodes.find((n) => n.id === childId)?.completed === true,
    'Gated node complete after assessment pass',
  );

  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${assessmentId}/revisions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ passingBasisPoints: 6000, operationId: randomUUID() })
    .expect(201);
  const treeAfterHigherThreshold = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    treeAfterHigherThreshold.body.nodes.find((n) => n.id === childId)?.completed === false,
    'Gated node reopens when active revision threshold rises',
  );

  const gatedManual = await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${childId}/completion`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: randomUUID(), complete: false });
  check(
    gatedManual.status === 409 && gatedManual.body.code === 'GATED_COMPLETION',
    'Manual completion blocked on gated node',
  );

  const treeForComboGate = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const comboGateCreate = await createNode(
    server,
    userA.cookie,
    guideId,
    treeForComboGate.body.structureRevision,
    'Gate and problem',
    rootId,
  );
  check(comboGateCreate.status === 201, 'Create gated assessment+problem node');
  const treeComboGate = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const comboGateNodeId = treeComboGate.body.nodes.find(
    (n) => n.title === 'Gate and problem',
  )?.id;
  check(Boolean(comboGateNodeId), 'Combo gate node listed in tree');
  await request(server)
    .patch(`/learning/guides/${guideId}/nodes/${comboGateNodeId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      completionMode: 'gated',
      expectedStructureRevision: treeComboGate.body.structureRevision,
      operationId: randomUUID(),
    })
    .expect(200);
  const comboAssessmentCreate = await request(server)
    .post(`/learning/guides/${guideId}/assessments`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ title: 'Combo gate quiz', operationId: randomUUID() })
    .expect(201);
  const comboAssessmentId = comboAssessmentCreate.body.id;
  const comboCorrectId = randomUUID();
  const comboWrongId = randomUUID();
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${comboAssessmentId}/questions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      kind: 'single_choice',
      prompt: {
        stem: 'Pick one',
        options: [
          { id: comboCorrectId, label: 'Right' },
          { id: comboWrongId, label: 'Wrong' },
        ],
      },
      gradingConfig: { correctOptionId: comboCorrectId },
      points: 1,
      operationId: randomUUID(),
    })
    .expect(201);
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${comboAssessmentId}/revisions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ passingBasisPoints: 4000, operationId: randomUUID() })
    .expect(201);
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${comboAssessmentId}/publish`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ passingBasisPoints: 4000, operationId: randomUUID() })
    .expect(201);
  const treeComboContent = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const comboGateRow = treeComboContent.body.nodes.find((n) => n.id === comboGateNodeId);
  await request(server)
    .put(`/learning/guides/${guideId}/nodes/${comboGateNodeId}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: comboGateRow.contentRevision,
      operationId: randomUUID(),
      blocks: [
        {
          type: 'assessment',
          payload: { assessmentId: comboAssessmentId, label: 'Combo quiz' },
        },
        {
          type: 'problem',
          payload: {
            url: 'https://leetcode.com/problems/add-two-numbers/',
            label: 'Add Two Numbers',
          },
        },
      ],
    })
    .expect(200);
  const comboAttemptStart = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${comboAssessmentId}/attempts`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(201);
  const comboAttemptId = comboAttemptStart.body.id;
  const comboQuestion = comboAttemptStart.body.questions[0];
  await request(server)
    .patch(
      `/learning/guides/${guideId}/assessments/${comboAssessmentId}/attempts/${comboAttemptId}/answers`,
    )
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      questionId: comboQuestion.id,
      response: { selectedOptionId: comboCorrectId },
      operationId: randomUUID(),
    })
    .expect(200);
  const comboSubmit = await request(server)
    .post(
      `/learning/guides/${guideId}/assessments/${comboAssessmentId}/attempts/${comboAttemptId}/submissions`,
    )
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: randomUUID() })
    .expect(201);
  check(comboSubmit.body.passed === true, 'Combo gate assessment passes');
  const treeAssessmentOnly = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    treeAssessmentOnly.body.nodes.find((n) => n.id === comboGateNodeId)?.completed === false,
    'Gated node incomplete when assessment passes but problem unsolved',
  );
  const comboProblemCreate = await request(server)
    .post('/problems')
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      url: 'https://leetcode.com/problems/add-two-numbers/',
      title: 'Add Two Numbers',
    })
    .expect(201);
  const comboProblemId = comboProblemCreate.body.id;
  await request(server)
    .patch(`/problems/${comboProblemId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ status: 'solved' })
    .expect(200);
  const treeBothSatisfied = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    treeBothSatisfied.body.nodes.find((n) => n.id === comboGateNodeId)?.completed === true,
    'Gated node complete when assessment passes and problem solved',
  );
  await request(server)
    .patch(`/problems/${comboProblemId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ status: 'unsolved' })
    .expect(200);
  const treeReopenedProblem = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    treeReopenedProblem.body.nodes.find((n) => n.id === comboGateNodeId)?.completed === false,
    'Gated node reopens when linked problem marked unsolved',
  );
  await request(server)
    .patch(`/problems/${comboProblemId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ status: 'solved' })
    .expect(200);
  const treeResolvedAgain = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    treeResolvedAgain.body.nodes.find((n) => n.id === comboGateNodeId)?.completed === true,
    'Gated node completes again after problem re-solved',
  );

  const mcA = randomUUID();
  const mcB = randomUUID();
  const typesAssessmentCreate = await request(server)
    .post(`/learning/guides/${guideId}/assessments`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ title: 'Types quiz', operationId: randomUUID() })
    .expect(201);
  const typesAssessmentId = typesAssessmentCreate.body.id;
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${typesAssessmentId}/questions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      kind: 'multiple_choice',
      prompt: {
        stem: 'Select all',
        options: [
          { id: mcA, label: 'A' },
          { id: mcB, label: 'B' },
        ],
      },
      gradingConfig: { correctOptionIds: [mcA, mcB] },
      points: 1,
      operationId: randomUUID(),
    })
    .expect(201);
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${typesAssessmentId}/questions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      kind: 'numerical',
      prompt: { stem: 'Value', unit: 'units' },
      gradingConfig: { correctValueScaled: 1050, toleranceScaled: 50 },
      points: 1,
      operationId: randomUUID(),
    })
    .expect(201);
  await request(server)
    .post(`/learning/guides/${guideId}/assessments/${typesAssessmentId}/revisions`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ passingBasisPoints: 7000, operationId: randomUUID() })
    .expect(201);
  const typesStart = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${typesAssessmentId}/attempts`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(201);
  const typesAttemptId = typesStart.body.id;
  const mcQuestion = typesStart.body.questions.find((q) => q.kind === 'multiple_choice');
  const numQuestion = typesStart.body.questions.find((q) => q.kind === 'numerical');
  check(mcQuestion && numQuestion, 'MC and numerical questions on attempt');
  await request(server)
    .patch(
      `/learning/guides/${guideId}/assessments/${typesAssessmentId}/attempts/${typesAttemptId}/answers`,
    )
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      questionId: mcQuestion.id,
      response: { selectedOptionIds: [mcB, mcA] },
      operationId: randomUUID(),
    })
    .expect(200);
  await request(server)
    .patch(
      `/learning/guides/${guideId}/assessments/${typesAssessmentId}/attempts/${typesAttemptId}/answers`,
    )
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      questionId: numQuestion.id,
      response: { valueScaled: 1040 },
      operationId: randomUUID(),
    })
    .expect(200);
  const typesSubmit = await request(server)
    .post(
      `/learning/guides/${guideId}/assessments/${typesAssessmentId}/attempts/${typesAttemptId}/submit`,
    )
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: randomUUID() })
    .expect(201);
  check(typesSubmit.body.passed === true, 'MC and numerical attempt passes');
  check(typesSubmit.body.scoreBasisPoints === 10000, 'Full score on MC + numerical');
  const typesRetake = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${typesAssessmentId}/attempts`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(201);
  check(typesRetake.body.id !== typesAttemptId, 'Retake starts new attempt after finalize');

  // Draft replacement and republishing must never rewrite an in-progress
  // learner attempt or its immutable published question snapshot.
  const originalAttemptRevisionId = typesRetake.body.revisionId;
  check(
    originalAttemptRevisionId === typesStart.body.revisionId &&
      typesRetake.body.questions.length === 2,
    'Retake begins against the original published revision',
  );
  const typesDraftUrl = `/learning/guides/${guideId}/assessments/${typesAssessmentId}/draft`;
  const typesReplaceUrl = `/learning/guides/${guideId}/assessments/${typesAssessmentId}/draft/questions`;
  const typesRevisionUrl = `/learning/guides/${guideId}/assessments/${typesAssessmentId}/revisions`;
  const beforeReplacement = await request(server)
    .get(typesDraftUrl)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const staleFingerprint = beforeReplacement.body.draftFingerprint;
  const replacementQuestions = [{
    kind: 'true_false',
    prompt: { stem: 'A newly published question' },
    gradingConfig: { correctValue: true },
    points: 2,
  }];
  const foreignReplacement = await request(server)
    .put(typesReplaceUrl)
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({
      expectedFingerprint: staleFingerprint,
      questions: replacementQuestions,
      operationId: randomUUID(),
    });
  check(foreignReplacement.status === 404, 'Another account cannot replace private assessment drafts');

  const replaced = await request(server)
    .put(typesReplaceUrl)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedFingerprint: staleFingerprint,
      questions: replacementQuestions,
      operationId: randomUUID(),
    })
    .expect(200);
  check(
    replaced.body.draftQuestions.length === 1 &&
      replaced.body.draftQuestions[0].kind === 'true_false' &&
      replaced.body.draftFingerprint !== staleFingerprint,
    'Replacing a draft updates its questions and fingerprint',
  );

  const conflictingReplace = await request(server)
    .put(typesReplaceUrl)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedFingerprint: staleFingerprint,
      questions: replacementQuestions,
      operationId: randomUUID(),
    });
  check(
    conflictingReplace.status === 409 &&
      conflictingReplace.body.code === 'ASSESSMENT_DRAFT_CONFLICT',
    'Stale draft replacement is rejected without overwriting newer questions',
  );
  const conflictingPublish = await request(server)
    .post(typesRevisionUrl)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      passingBasisPoints: 6000,
      feedbackPolicy: 'after_submit',
      expectedFingerprint: staleFingerprint,
      operationId: randomUUID(),
    });
  check(
    conflictingPublish.status === 409 &&
      conflictingPublish.body.code === 'ASSESSMENT_DRAFT_CONFLICT',
    'Stale fingerprint cannot publish an outdated assessment draft',
  );
  const publishedUpdated = await request(server)
    .post(typesRevisionUrl)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      passingBasisPoints: 6000,
      feedbackPolicy: 'after_submit',
      expectedFingerprint: replaced.body.draftFingerprint,
      operationId: randomUUID(),
    })
    .expect(201);
  check(
    publishedUpdated.body.activeRevisionId !== originalAttemptRevisionId,
    'Republishing creates a new active revision rather than mutating the previous revision',
  );

  const oldAttemptAfterPublish = await request(server)
    .get(`/learning/guides/${guideId}/assessments/${typesAssessmentId}/attempts/${typesRetake.body.id}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    oldAttemptAfterPublish.body.revisionId === originalAttemptRevisionId &&
      oldAttemptAfterPublish.body.questions.length === 2 &&
      oldAttemptAfterPublish.body.questions.some(q => q.kind === 'multiple_choice') &&
      oldAttemptAfterPublish.body.questions.some(q => q.kind === 'numerical'),
    'An in-progress attempt retains the original revision and original question types after republish',
  );

  const finalizedOriginalAttempt = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${typesAssessmentId}/attempts/${typesRetake.body.id}/submit`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: randomUUID() })
    .expect(201);
  check(
    finalizedOriginalAttempt.body.revisionId === originalAttemptRevisionId &&
      finalizedOriginalAttempt.body.possiblePoints === 2 &&
      finalizedOriginalAttempt.body.scoreBasisPoints === 0 &&
      finalizedOriginalAttempt.body.passed === false,
    'Finalizing an old attempt after republish grades against its original questions and threshold',
  );
  const newRevisionAttempt = await request(server)
    .post(`/learning/guides/${guideId}/assessments/${typesAssessmentId}/attempts`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(201);
  check(
    newRevisionAttempt.body.revisionId === publishedUpdated.body.activeRevisionId &&
      newRevisionAttempt.body.id !== typesRetake.body.id &&
      newRevisionAttempt.body.questions.length === 1 &&
      newRevisionAttempt.body.questions[0].kind === 'true_false',
    'A new attempt after republish uses only the new active revision',
  );
  check(
    newRevisionAttempt.body.passingBasisPoints === 6000,
    'New attempts use the passing threshold of the newly published revision',
  );
  const latestDraft = await request(server)
    .get(typesDraftUrl)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    latestDraft.body.draftFingerprint === replaced.body.draftFingerprint &&
      latestDraft.body.draftQuestions.length === 1 &&
      latestDraft.body.draftQuestions[0].kind === 'true_false',
    'Rejected concurrent writes and publication leave the saved draft intact',
  );

  const guideDetail = await request(server)
    .get(`/learning/guides/${guideId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);

  await request(server)
    .patch(`/learning/guides/${guideId}/lifecycle`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      action: 'archive',
      expectedMetadataRevision: guideDetail.body.metadataRevision,
      operationId: randomUUID(),
    })
    .expect(200);

  const listArchived = await request(server)
    .get('/learning/guides?status=archived')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    listArchived.body.items.some((g) => g.id === guideId),
    'Archived guide appears in archived library list',
  );
  const listSearchArchived = await request(server)
    .get('/learning/guides?search=algo&status=archived')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    listSearchArchived.body.items.some((g) => g.id === guideId),
    'Guide list search matches archived guide title',
  );
  const listSearchActive = await request(server)
    .get('/learning/guides?search=algo&status=active')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    !listSearchActive.body.items.some((g) => g.id === guideId),
    'Archived guide excluded from active search',
  );

  const archivedCreate = await createNode(
    server,
    userA.cookie,
    guideId,
    tree3.body.structureRevision,
    'Blocked',
  );
  check(
    archivedCreate.status === 409 && archivedCreate.body.code === 'LEARNING_LIFECYCLE_CONFLICT',
    'Archived guide rejects node create',
  );

  await request(server)
    .patch(`/learning/guides/${guideId}/lifecycle`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      action: 'unarchive',
      expectedMetadataRevision: String(BigInt(guideDetail.body.metadataRevision) + 1n),
      operationId: randomUUID(),
    })
    .expect(200);

  const treeBeforeDelete = await request(server)
    .get(`/learning/guides/${guideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);

  await request(server)
    .delete(`/learning/guides/${guideId}/nodes/${childId}`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .set('X-Expected-Revision', treeBeforeDelete.body.structureRevision)
    .set('X-Operation-Id', randomUUID())
    .expect(204);

  const recovery = await request(server)
    .get(`/learning/guides/${guideId}/recovery`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(recovery.body.items.some((item) => item.id === childId), 'Deleted subtree appears in recovery');

  const backlinkGuide = await createGuide(server, userA.cookie, 'Backlink guide');
  const backlinkGuideId = backlinkGuide.guideId;
  const treeBacklink0 = await request(server)
    .get(`/learning/guides/${backlinkGuideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    (await createNode(
      server,
      userA.cookie,
      backlinkGuideId,
      treeBacklink0.body.structureRevision,
      'Backlink root',
    )).status === 201,
    'Create backlink guide root',
  );
  const treeBacklinkRoot = await request(server)
    .get(`/learning/guides/${backlinkGuideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const backlinkRootId = treeBacklinkRoot.body.nodes[0]?.id;
  check(Boolean(backlinkRootId), 'Backlink guide has root node');
  const backlinkStepATitle = 'Backlink step A';
  const backlinkStepBTitle = 'Backlink step B';
  check(
    (await createNode(
      server,
      userA.cookie,
      backlinkGuideId,
      treeBacklinkRoot.body.structureRevision,
      backlinkStepATitle,
      backlinkRootId,
    )).status === 201,
    'Create backlink test node A',
  );
  const treeBacklink1 = await request(server)
    .get(`/learning/guides/${backlinkGuideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    (await createNode(
      server,
      userA.cookie,
      backlinkGuideId,
      treeBacklink1.body.structureRevision,
      backlinkStepBTitle,
      backlinkRootId,
    )).status === 201,
    'Create backlink test node B',
  );
  const treeBacklink2 = await request(server)
    .get(`/learning/guides/${backlinkGuideId}/tree`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const backlinkNodeA = treeBacklink2.body.nodes.find((n) => n.title === backlinkStepATitle);
  const backlinkNodeB = treeBacklink2.body.nodes.find((n) => n.title === backlinkStepBTitle);
  check(Boolean(backlinkNodeA?.id && backlinkNodeB?.id), 'Backlink test nodes listed');
  const backlinkUrl = 'https://leetcode.com/problems/reverse-linked-list/';
  await request(server)
    .put(`/learning/guides/${backlinkGuideId}/nodes/${backlinkNodeA.id}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: backlinkNodeA.contentRevision,
      operationId: randomUUID(),
      blocks: [
        {
          type: 'problem',
          payload: { url: backlinkUrl, label: 'Reverse list' },
        },
      ],
    })
    .expect(200);
  await request(server)
    .put(`/learning/guides/${backlinkGuideId}/nodes/${backlinkNodeB.id}/content`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: backlinkNodeB.contentRevision,
      operationId: randomUUID(),
      blocks: [
        {
          type: 'problem',
          payload: { url: backlinkUrl, label: 'Reverse list B' },
        },
      ],
    })
    .expect(200);
  const backlinkProblem = await request(server)
    .post('/problems')
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      url: backlinkUrl,
      title: 'Reverse Linked List',
    })
    .expect(201);
  const backlinkProblemId = backlinkProblem.body.id;
  const refsA = await request(server)
    .get(`/problems/${backlinkProblemId}/learning-references`)
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    refsA.body.items.length === 2 &&
      refsA.body.items.some((row) => row.nodeTitle === backlinkStepATitle) &&
      refsA.body.items.some((row) => row.nodeTitle === backlinkStepBTitle),
    'Problem learning references list two owning guide steps',
  );
  const refsCross = await request(server)
    .get(`/problems/${backlinkProblemId}/learning-references`)
    .set(headers)
    .set('Cookie', userB.cookie);
  check(refsCross.status === 404, 'Other user cannot read learning references for foreign problem');
  const backlinkProblemB = await request(server)
    .post('/problems')
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({
      url: backlinkUrl,
      title: 'Reverse Linked List B copy',
    })
    .expect(201);
  const refsB = await request(server)
    .get(`/problems/${backlinkProblemB.body.id}/learning-references`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .expect(200);
  check(refsB.body.items.length === 0, 'Owner with no guide links sees empty learning references');

  await request(server)
    .get('/learning/guides')
    .set(headers)
    .expect(401);
  count++;

  const csrfCreateGuide = await request(server)
    .post('/learning/guides')
    .set('Origin', headers.Origin)
    .set('Cookie', userA.cookie)
    .send({ title: 'CSRF', description: '', operationId: randomUUID() });
  check(csrfCreateGuide.status === 403, 'Guide create requires X-Requested-With');

  const csrfImportPreview = await request(server)
    .post('/learning/imports/preview')
    .set('Origin', headers.Origin)
    .set('Cookie', userA.cookie)
    .send({ format: 'json', content: '{"schemaVersion":1,"title":"CSRF","nodes":[]}' });
  check(csrfImportPreview.status === 403, 'Import preview requires X-Requested-With');

  // Validate malformed imported graphs at the portability service boundary
  // without exhausting the HTTP import rate limiter for subsequent fixtures.
  const { LearningPortabilityService } = await import(
    '../dist/modules/learning/portability/learning-portability.service.js'
  );
  const portabilityService = app.get(LearningPortabilityService);
  const portableStep = (localKey, parentLocalKey = null) => ({
    localKey, parentLocalKey, title: localKey, required: true,
    completionMode: 'manual', blocks: [],
  });
  const portableGraph = (nodes) => ({
    schemaVersion: 1, title: 'Broken import', description: '',
    nodes, mediaManifest: [],
  });
  const ownerForInvalidPreview = await pool.query(
    'select id from users where email = $1',
    [userA.email],
  );
  const invalidPreviewOwner = ownerForInvalidPreview.rows[0]?.id;
  check(Boolean(invalidPreviewOwner), 'Valid owner for import boundary regression');
  for (const invalidGuide of [
    portableGraph([portableStep('same'), portableStep('same')]),
    portableGraph([portableStep('orphan', 'missing')]),
    portableGraph([portableStep('self', 'self')]),
    portableGraph([portableStep('a', 'b'), portableStep('b', 'a')]),
  ]) {
    let rejected = false;
    try {
      await portabilityService.previewImport(invalidPreviewOwner, {
        format: 'json', content: JSON.stringify(invalidGuide),
      });
    } catch (error) {
      rejected = typeof error?.getResponse === 'function' &&
        error.getResponse()?.code === 'VALIDATION_ERROR';
    }
    check(rejected, 'Invalid portable parent/key graph rejected before preview persistence');
  }

  // Unsupported asset entries must fail before a preview can be stored.
  for (const mediaManifest of [
    [{ localKey: 'cover.png', missing: true }],
    [{ localKey: 'figure-1', missing: false }],
  ]) {
    let rejected = false;
    try {
      await portabilityService.previewImport(invalidPreviewOwner, {
        format: 'json',
        content: JSON.stringify({
          ...portableGraph([portableStep('safe')]), mediaManifest,
        }),
      });
    } catch (error) {
      rejected = typeof error?.getResponse === 'function' &&
        error.getResponse()?.code === 'VALIDATION_ERROR';
    }
    check(rejected, 'Non-empty media manifest rejected before import preview persistence');
  }

  const previewForCross = await request(server)
    .post('/learning/imports/preview')
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ format: 'json', content: JSON.stringify(portableGraph([portableStep('different-root'), portableStep('different-child', 'different-root')])) })
    .expect(201);
  const crossImportCommit = await request(server)
    .post(`/learning/imports/${previewForCross.body.importId}/commit`)
    .set(headers)
    .set('Cookie', userB.cookie)
    .send({ operationId: randomUUID() });
  check(crossImportCommit.status === 404, 'Other user cannot commit foreign import preview');

  const lessonGuide = {
    schemaVersion: 1,
    title: 'Rust foundations',
    description: '',
    nodes: [
      {
        ...portableStep('root'),
        title: 'Rust foundations',
        blocks: [
          { type: 'text', payload: { body: 'Understand ownership.' } },
          { type: 'code', payload: { language: 'rust', body: '# not a curriculum heading\nfn main() {}' } },
        ],
      },
      {
        ...portableStep('child', 'root'),
        title: 'Borrowing',
        blocks: [{ type: 'text', payload: { body: 'Practice reading borrowed references.' } }],
      },
    ],
    mediaManifest: [],
  };
  const lessonPreview = await request(server)
    .post('/learning/imports/preview')
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ format: 'json', content: JSON.stringify(lessonGuide) })
    .expect(201);
  check(lessonPreview.body.guidePreview.nodeCount === 2, 'JSON preview returns nested curriculum steps');
  const lessonImportOperation = randomUUID();
  const importedLesson = await request(server)
    .post('/learning/imports/' + lessonPreview.body.importId + '/commit')
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({ operationId: lessonImportOperation })
    .expect(201);
  const importedTree = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/tree')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(importedTree.body.nodes.length === 2, 'JSON import creates the authored steps');
  const importedRoot = importedTree.body.nodes.find((node) => node.title === 'Rust foundations');
  const importedChild = importedTree.body.nodes.find((node) => node.title === 'Borrowing');
  check(Boolean(importedRoot && importedChild), 'JSON import preserves step titles');
  const importedRootContent = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/nodes/' + importedRoot.id + '/content')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(importedRootContent.body.blocks.length === 2, 'JSON import keeps lesson text and code');
  check(
    importedRootContent.body.blocks[0].payload.body === 'Understand ownership.',
    'JSON import stores reading content',
  );
  check(
    importedRootContent.body.blocks[1].type === 'code' &&
      importedRootContent.body.blocks[1].payload.body === '# not a curriculum heading\nfn main() {}',
    'JSON import stores code without altering the hierarchy',
  );
  const importedChildContent = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/nodes/' + importedChild.id + '/content')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    importedChildContent.body.blocks[0]?.payload.body === 'Practice reading borrowed references.',
    'JSON import retains nested lesson content',
  );

  // Concurrent attempts against one preview must claim it at most once.
  // Exercise the service directly to avoid the unrelated HTTP hourly throttle.
  const concurrentTitle = `Concurrent import ${randomUUID()}`;
  const concurrentPreview = await portabilityService.previewImport(invalidPreviewOwner, {
    format: 'json',
    content: JSON.stringify({
      ...portableGraph([portableStep('concurrent-root')]),
      title: concurrentTitle,
    }),
  });
  const concurrentCommits = await Promise.allSettled([
    portabilityService.commitImport(invalidPreviewOwner, concurrentPreview.importId, {
      operationId: randomUUID(),
    }),
    portabilityService.commitImport(invalidPreviewOwner, concurrentPreview.importId, {
      operationId: randomUUID(),
    }),
  ]);
  const concurrentSuccesses = concurrentCommits.filter((result) => result.status === 'fulfilled');
  const concurrentFailures = concurrentCommits.filter((result) => result.status === 'rejected');
  check(concurrentSuccesses.length === 1 && concurrentFailures.length === 1,
    'Concurrent commits of one preview produce exactly one successful import');
  const concurrentFailure = concurrentFailures[0]?.reason;
  check(
    concurrentFailure?.getStatus?.() === 404 &&
      concurrentFailure?.getResponse?.()?.code === 'NOT_FOUND',
    'Concurrent loser cannot reuse consumed preview',
  );

  // A late mutation failure occurs after the guide insert, but must roll
  // back the created guide and leave the preview available to its owner.
  const rollbackTitle = `Rolled back import ${randomUUID()}`;
  const rollbackPreview = await portabilityService.previewImport(invalidPreviewOwner, {
    format: 'json',
    content: JSON.stringify({
      ...portableGraph([{
        ...portableStep('rollback-root'),
        blocks: [{ type: 'problem', payload: { url: 'javascript:alert(1)' } }],
      }]),
      title: rollbackTitle,
    }),
  });
  const { learningGuides, learningImportPreviews } = await import('../dist/database/schema/index.js');
  const { and, eq } = await import('drizzle-orm');
  const regressionDb = drizzle({ client: pool });
  let rollbackFailed = false;
  try {
    await portabilityService.commitImport(invalidPreviewOwner, rollbackPreview.importId, {
      operationId: randomUUID(),
    });
  } catch (error) {
    rollbackFailed = error?.getStatus?.() !== 404;
  }
  check(rollbackFailed, 'Invalid problem URL rejects import during mutation');
  const partialGuides = await regressionDb.select({ id: learningGuides.id })
    .from(learningGuides)
    .where(and(eq(learningGuides.ownerId, invalidPreviewOwner), eq(learningGuides.title, rollbackTitle)));
  check(partialGuides.length === 0, 'Failed import rolls back the newly inserted guide');
  const preservedPreviews = await regressionDb.select({ id: learningImportPreviews.id })
    .from(learningImportPreviews)
    .where(and(
      eq(learningImportPreviews.ownerId, invalidPreviewOwner),
      eq(learningImportPreviews.id, rollbackPreview.importId),
    ));
  check(preservedPreviews.length === 1, 'Failed import preserves the unconsumed preview');
  const completedConcurrentGuides = await regressionDb.select({ id: learningGuides.id })
    .from(learningGuides)
    .where(and(eq(learningGuides.ownerId, invalidPreviewOwner), eq(learningGuides.title, concurrentTitle)));
  check(completedConcurrentGuides.length === 1,
    'Concurrent import attempts persist exactly one guide');

  const calloutSource = {
    tone: 'warning',
    title: 'Rust ownership reminder',
    body: 'Protect `Option<T>` and **never** create dangling references.',
  };
  const saveCallout = await request(server)
    .put('/learning/guides/' + importedLesson.body.resourceId + '/nodes/' + importedRoot.id + '/content')
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: importedRootContent.body.contentRevision,
      operationId: randomUUID(),
      blocks: [
        { type: 'text', payload: { body: importedRootContent.body.blocks[0].payload.body } },
        { type: 'code', payload: { ...importedRootContent.body.blocks[1].payload } },
        { type: 'callout', payload: calloutSource },
      ],
    });
  check(saveCallout.status === 200, 'Native callout saves beside existing reading and code');
  const readCallout = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/nodes/' + importedRoot.id + '/content')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    readCallout.body.blocks.length === 3 &&
    readCallout.body.blocks[2].type === 'callout' &&
    JSON.stringify(readCallout.body.blocks[2].payload) === JSON.stringify(calloutSource),
    'Callout survives PostgreSQL write and API readback without altering its Markdown',
  );
  const invalidCallout = await request(server)
    .put('/learning/guides/' + importedLesson.body.resourceId + '/nodes/' + importedRoot.id + '/content')
    .set(headers)
    .set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: readCallout.body.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'callout', payload: { ...calloutSource, tone: 'critical' } }],
    });
  check(invalidCallout.status === 400, 'Invalid callout tones cannot be stored');
  const portableWithCallout = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=json')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  const exportedCalloutNode = portableWithCallout.body.nodes.find((n) => n.title === 'Rust foundations');
  check(
    exportedCalloutNode?.blocks?.[2]?.type === 'callout' &&
    JSON.stringify(exportedCalloutNode.blocks[2].payload) === JSON.stringify(calloutSource),
    'Portable JSON export retains the typed callout and its source exactly',
  );
  const markdownWithCallout = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=markdown')
    .set(headers)
    .set('Cookie', userA.cookie)
    .expect(200);
  check(
    markdownWithCallout.text.includes('> [!WARNING] Rust ownership reminder') &&
    markdownWithCallout.text.includes('> Protect `Option<T>` and **never** create dangling references.'),
    'Lossy Markdown export retains a readable admonition instead of dropping callout content',
  );

  // Phase 2C2: exercise the enum migration, revision-aware writes,
  // readback and portability against disposable PostgreSQL.
  const mathEnum = await pool.query(
    "select enumlabel from pg_enum where enumtypid = 'learning_block_type'::regtype order by enumsortorder",
  );
  check(mathEnum.rows.some((row) => row.enumlabel === 'math'), 'Math PostgreSQL enum migration applied');

  const mathSource = {
    mode: 'display',
    source: '\\frac{\\alpha_1}{\\sqrt{x^2}}',
    caption: 'Safe mathematical example',
  };
  const mathPath = '/learning/guides/' + importedLesson.body.resourceId +
    '/nodes/' + importedRoot.id + '/content';
  const mathBlocks = [
    { type: 'text', payload: { body: importedRootContent.body.blocks[0].payload.body } },
    { type: 'code', payload: { ...importedRootContent.body.blocks[1].payload } },
    { type: 'callout', payload: calloutSource },
    { type: 'math', payload: mathSource },
  ];
  const mathSaveInput = {
    expectedContentRevision: readCallout.body.contentRevision,
    operationId: randomUUID(),
    blocks: mathBlocks,
  };
  const mathSave = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie).send(mathSaveInput);
  check(mathSave.status === 200, 'Math block saves alongside existing content');

  const mathSaveReplay = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie).send(mathSaveInput);
  check(mathSaveReplay.status === 200 && mathSaveReplay.body.replayed === true,
    'Math block save is idempotently replayable');

  const mathRead = await request(server).get(mathPath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(mathRead.body.blocks.length === 4, 'Math save preserves existing content blocks');
  check(mathRead.body.blocks[3]?.type === 'math' &&
    mathRead.body.blocks[3]?.schemaVersion === 1 &&
    JSON.stringify(mathRead.body.blocks[3].payload) === JSON.stringify(mathSource),
    'PostgreSQL round trip preserves exact TeX source, caption and schema version');

  const staleMathSave = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie)
    .send({ ...mathSaveInput, operationId: randomUUID() });
  check(staleMathSave.status === 409 && staleMathSave.body.code === 'LEARNING_REVISION_CONFLICT',
    'Stale math edit cannot overwrite the latest revision');

  for (const badPayload of [
    { mode: 'display', source: '   ' },
    { mode: 'block', source: 'x' },
    { ...mathSource, markup: '<svg onload=alert(1) />' },
    { mode: 'inline', source: 'x'.repeat(8_001) },
  ]) {
    const rejected = await request(server).put(mathPath)
      .set(headers).set('Cookie', userA.cookie)
      .send({
        expectedContentRevision: mathRead.body.contentRevision,
        operationId: randomUUID(),
        blocks: [{ type: 'math', payload: badPayload }],
      });
    check(rejected.status === 400, 'Invalid mathematical payload rejected before persistence');
  }
  const mathAfterRejections = await request(server).get(mathPath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(mathAfterRejections.body.contentRevision === mathRead.body.contentRevision &&
    JSON.stringify(mathAfterRejections.body.blocks[3].payload) === JSON.stringify(mathSource),
    'Invalid math edits preserve stored revision and original source');

  const mathExport = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const mathExportNode = mathExport.body.nodes.find((node) => node.title === 'Rust foundations');
  check(mathExportNode?.blocks[3]?.type === 'math' &&
    JSON.stringify(mathExportNode.blocks[3].payload) === JSON.stringify(mathSource),
    'Portable JSON retains typed mathematical payload exactly');

  const mathMarkdown = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=markdown')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(mathMarkdown.text.includes('Equation: Safe mathematical example') &&
    mathMarkdown.text.includes(mathSource.source) &&
    mathMarkdown.text.includes(String.fromCharCode(96).repeat(3) + 'tex'),
    'Lossy Markdown export retains readable TeX source and caption');

  const mathCopy = await request(server)
    .post('/learning/guides/' + importedLesson.body.resourceId + '/copies')
    .set(headers).set('Cookie', userA.cookie)
    .send({ operationId: randomUUID() }).expect(201);
  const copyExport = await request(server)
    .get('/learning/guides/' + mathCopy.body.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copiedMathNode = copyExport.body.nodes.find((node) => node.title === 'Rust foundations');
  check(copiedMathNode?.blocks[3]?.type === 'math' &&
    JSON.stringify(copiedMathNode.blocks[3].payload) === JSON.stringify(mathSource),
    'Guide duplication preserves mathematical payload without changing original');


  // Phase 2C3E: structured diagram blocks must survive revision-aware
  // PostgreSQL writes, portable JSON and guide duplication without losing IDs.
  const diagramPayload = {
    title: 'Request lifecycle',
    nodes: [
      { id: 'request', label: 'Receive request', shape: 'terminal', x: 220, y: 140 },
      { id: 'authorized', label: 'Authorized?', shape: 'decision', x: 490, y: 430 },
      { id: 'response', label: 'Return response', shape: 'box', x: 770, y: 740 },
    ],
    edges: [
      { from: 'request', to: 'authorized' },
      { from: 'authorized', to: 'response', label: 'Yes' },
    ],
  };
  const diagramBlocks = [...mathBlocks, { type: 'diagram', payload: diagramPayload }];
  const saveDiagramInput = {
    expectedContentRevision: mathRead.body.contentRevision,
    operationId: randomUUID(),
    blocks: diagramBlocks,
  };
  const saveDiagram = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie).send(saveDiagramInput);
  check(saveDiagram.status === 200, 'Diagram saves with existing reading, callout and math blocks');
  const diagramReplay = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie).send(saveDiagramInput);
  check(diagramReplay.status === 200 && diagramReplay.body.replayed === true,
    'Diagram save replays idempotently without rewriting the graph');

  const diagramRead = await request(server).get(mathPath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(diagramRead.body.blocks[4]?.type === 'diagram' &&
    diagramRead.body.blocks[4]?.schemaVersion === 1 &&
    JSON.stringify(diagramRead.body.blocks[4]?.payload) === JSON.stringify(diagramPayload),
    'Readback retains diagram node identities, shapes, coordinates and ordered edges');
  const staleDiagram = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie)
    .send({ ...saveDiagramInput, operationId: randomUUID() });
  check(staleDiagram.status === 409 && staleDiagram.body.code === 'LEARNING_REVISION_CONFLICT',
    'Stale diagram revision cannot replace the saved graph');

  for (const malformed of [
    { ...diagramPayload, nodes: [diagramPayload.nodes[0], diagramPayload.nodes[0]] },
    { ...diagramPayload, edges: [{ from: 'request', to: 'unknown' }] },
    { ...diagramPayload, edges: [{ from: 'request', to: 'request' }] },
    { ...diagramPayload, svg: '<svg onload=alert(1) />' },
    { ...diagramPayload, nodes: [{ ...diagramPayload.nodes[0], x: 9999 }] },
  ]) {
    const invalid = await request(server).put(mathPath)
      .set(headers).set('Cookie', userA.cookie)
      .send({
        expectedContentRevision: diagramRead.body.contentRevision,
        operationId: randomUUID(),
        blocks: [{ type: 'diagram', payload: malformed }],
      });
    check(invalid.status === 400, 'Malformed diagram rejected at the HTTP boundary');
  }
  const afterInvalidDiagram = await request(server).get(mathPath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(afterInvalidDiagram.body.contentRevision === diagramRead.body.contentRevision &&
    JSON.stringify(afterInvalidDiagram.body.blocks[4]?.payload) === JSON.stringify(diagramPayload),
    'Rejected diagram writes do not mutate persisted content or revision');

  const exportedDiagramGuide = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const exportedDiagramNode = exportedDiagramGuide.body.nodes.find((node) => node.title === 'Rust foundations');
  check(exportedDiagramNode?.blocks[4]?.type === 'diagram' &&
    JSON.stringify(exportedDiagramNode.blocks[4]?.payload) === JSON.stringify(diagramPayload),
    'Portable JSON export retains all diagram relationships and positions');

  const diagramMarkdown = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=markdown')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(diagramMarkdown.text.includes('Diagram: Request lifecycle') &&
    diagramMarkdown.text.includes('- Node request: Receive request') &&
    diagramMarkdown.text.includes('- Connection: authorized -> response (Yes)'),
    'Markdown export describes diagram nodes and edges without silently dropping them');

  const copiedDiagram = await request(server)
    .post('/learning/guides/' + importedLesson.body.resourceId + '/copies')
    .set(headers).set('Cookie', userA.cookie)
    .send({ operationId: randomUUID() }).expect(201);
  const copiedDiagramExport = await request(server)
    .get('/learning/guides/' + copiedDiagram.body.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copiedDiagramNode = copiedDiagramExport.body.nodes.find((node) => node.title === 'Rust foundations');
  check(copiedDiagram.body.resourceId !== importedLesson.body.resourceId &&
    copiedDiagramNode?.blocks[4]?.type === 'diagram' &&
    JSON.stringify(copiedDiagramNode.blocks[4]?.payload) === JSON.stringify(diagramPayload),
    'Guide copy creates a distinct guide while preserving the exact structured diagram');

  // Phase 2C4B: activity lifecycle, exact portable contents and safe revisions.
  const activityPayload = {
    activityId: randomUUID(),
    title: 'Build a sensor driver',
    instructions: '1. Read the register.\\n2. Explain the result.',
    expectedOutcome: 'The driver returns the expected value.',
    estimatedMinutes: 35,
  };
  const activityBlocks = [...diagramBlocks, { type: 'activity', payload: activityPayload }];
  const activitySaveRequest = {
    expectedContentRevision: diagramRead.body.contentRevision,
    operationId: randomUUID(),
    blocks: activityBlocks,
  };
  const activitySaved = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie).send(activitySaveRequest);
  check(activitySaved.status === 200, 'Activity saves alongside existing block types');
  const activityReplay = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie).send(activitySaveRequest);
  check(activityReplay.status === 200 && activityReplay.body.replayed === true,
    'Activity save can be replayed idempotently');

  const activityRead = await request(server).get(mathPath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(activityRead.body.blocks.length === 6 &&
    activityRead.body.blocks[5]?.type === 'activity' &&
    activityRead.body.blocks[5]?.schemaVersion === 1 &&
    JSON.stringify(activityRead.body.blocks[5]?.payload) === JSON.stringify(activityPayload),
    'Activity survives PostgreSQL readback with instructions and time intact');

  const staleActivity = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie)
    .send({ ...activitySaveRequest, operationId: randomUUID() });
  check(staleActivity.status === 409 && staleActivity.body.code === 'LEARNING_REVISION_CONFLICT',
    'Stale activity revision cannot overwrite saved content');

  for (const invalidPayload of [
    { ...activityPayload, title: ' ' },
    { ...activityPayload, instructions: ' ' },
    { ...activityPayload, estimatedMinutes: 0 },
    { ...activityPayload, estimatedMinutes: 481 },
    { ...activityPayload, estimatedMinutes: 1.2 },
    { ...activityPayload, html: '<iframe></iframe>' },
  ]) {
    const response = await request(server).put(mathPath)
      .set(headers).set('Cookie', userA.cookie)
      .send({
        expectedContentRevision: activityRead.body.contentRevision,
        operationId: randomUUID(),
        blocks: [{ type: 'activity', payload: invalidPayload }],
      });
    check(response.status === 400, 'Invalid activity payload rejected before persistence');
  }
  const activityAfterReject = await request(server).get(mathPath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(activityAfterReject.body.contentRevision === activityRead.body.contentRevision &&
    JSON.stringify(activityAfterReject.body.blocks[5]?.payload) === JSON.stringify(activityPayload),
    'Rejected activity edits preserve the previous revision and content');

  const activityExport = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const activityExportStep = activityExport.body.nodes.find((node) => node.title === 'Rust foundations');
  check(activityExportStep?.blocks[5]?.type === 'activity' &&
    JSON.stringify(activityExportStep.blocks[5].payload) === JSON.stringify(activityPayload),
    'Portable JSON export retains the full typed activity');

  const activityMarkdown = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=markdown')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(activityMarkdown.text.includes('Activity: Build a sensor driver') &&
    activityMarkdown.text.includes('> 1. Read the register.') &&
    activityMarkdown.text.includes('Expected outcome:') &&
    activityMarkdown.text.includes('Estimated time: 35 minutes'),
    'Markdown export preserves a readable activity description');

  const copiedActivity = await request(server)
    .post('/learning/guides/' + importedLesson.body.resourceId + '/copies')
    .set(headers).set('Cookie', userA.cookie)
    .send({ operationId: randomUUID() }).expect(201);
  const copiedActivityExport = await request(server)
    .get('/learning/guides/' + copiedActivity.body.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copiedActivityStep = copiedActivityExport.body.nodes.find((node) => node.title === 'Rust foundations');
  check(copiedActivity.body.resourceId !== importedLesson.body.resourceId &&
    copiedActivityStep?.blocks[5]?.type === 'activity' &&
    copiedActivityStep.blocks[5].payload.activityId !== activityPayload.activityId &&
    JSON.stringify({ ...copiedActivityStep.blocks[5].payload, activityId: activityPayload.activityId }) ===
      JSON.stringify(activityPayload),
    'Guide copy retains activity instructions with a new authored identity');

  const activityResponsePath = (id) =>
    '/learning/guides/' + importedLesson.body.resourceId + '/activities/' + id + '/response';
  const firstActivityBlockId = activityRead.body.blocks[5].id;
  const initialResponse = await request(server).get(activityResponsePath(firstActivityBlockId))
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(initialResponse.body.revision === '0' && initialResponse.body.body === '',
    'Activity response begins empty with revision zero');

  const foreignResponse = await request(server).get(activityResponsePath(firstActivityBlockId))
    .set(headers).set('Cookie', userB.cookie);
  check(foreignResponse.status === 404, 'Another learner cannot read a private activity draft');
  const wrongTypeResponse = await request(server).get(activityResponsePath(activityRead.body.blocks[0].id))
    .set(headers).set('Cookie', userA.cookie);
  check(wrongTypeResponse.status === 404, 'Non-activity blocks cannot receive activity drafts');

  const firstResponse = await request(server).put(activityResponsePath(firstActivityBlockId))
    .set(headers).set('Cookie', userA.cookie)
    .send({ expectedRevision: '0', body: 'Read 0x10 and verified the bit mask.' }).expect(200);
  check(firstResponse.body.revision === '1', 'First private activity draft saved');
  const conflictingResponse = await request(server).put(activityResponsePath(firstActivityBlockId))
    .set(headers).set('Cookie', userA.cookie)
    .send({ expectedRevision: '0', body: 'Stale overwrite' });
  check(conflictingResponse.status === 409, 'Concurrent activity draft creation is rejected');

  const refreshedResponse = await request(server).put(activityResponsePath(firstActivityBlockId))
    .set(headers).set('Cookie', userA.cookie)
    .send({ expectedRevision: '1', body: 'Updated private exercise notes.' }).expect(200);
  check(refreshedResponse.body.revision === '2', 'Activity response supports revision-aware updates');

  const responseHistory = await request(server)
    .get(activityResponsePath(firstActivityBlockId) + '/history')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(responseHistory.body.items.length === 2 &&
    responseHistory.body.items[0]?.revision === '2' &&
    responseHistory.body.items[0]?.body === 'Updated private exercise notes.' &&
    responseHistory.body.items[1]?.revision === '1' &&
    responseHistory.body.items[1]?.body === 'Read 0x10 and verified the bit mask.',
    'Successful response saves create immutable ordered history');

  const deniedHistory = await request(server)
    .get(activityResponsePath(firstActivityBlockId) + '/history')
    .set(headers).set('Cookie', userB.cookie);
  check(deniedHistory.status === 404, 'Private response history cannot be accessed by another user');

  const restoredHistoryResponse = await request(server)
    .put(activityResponsePath(firstActivityBlockId))
    .set(headers).set('Cookie', userA.cookie)
    .send({ expectedRevision: '2', body: responseHistory.body.items[1].body }).expect(200);
  check(restoredHistoryResponse.body.revision === '3' &&
    restoredHistoryResponse.body.body === 'Read 0x10 and verified the bit mask.',
    'Restoring an earlier version creates a new revision without erasing history');
  const restoredHistory = await request(server)
    .get(activityResponsePath(firstActivityBlockId) + '/history')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(restoredHistory.body.items.map((item) => item.revision).join(',') === '3,2,1',
    'Restoration leaves all prior versions available');

  // Content saves currently recreate learning block rows. A response must
  // remain attached to authored activityId, not the deleted block UUID.
  const replaceWithStableId = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie).send({
      expectedContentRevision: activityRead.body.contentRevision,
      operationId: randomUUID(),
      blocks: activityBlocks,
    });
  check(replaceWithStableId.status === 200, 'Activity content save can replace block rows');
  const refreshedContent = await request(server).get(mathPath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const replacementActivityBlockId = refreshedContent.body.blocks[5]?.id;
  check(replacementActivityBlockId !== firstActivityBlockId,
    'Activity content replacement recreated the database block ID');
  const persistedResponse = await request(server).get(activityResponsePath(replacementActivityBlockId))
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(persistedResponse.body.body === 'Read 0x10 and verified the bit mask.' &&
    persistedResponse.body.revision === '3',
    'Learner draft survives author content replacement through stable activityId');

  const privateDraftNotExported = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(!JSON.stringify(privateDraftNotExported.body).includes('Updated private exercise notes.'),
    'Portable guide export cannot leak a learner private activity response');

  const duplicateAfterResponse = await request(server)
    .post('/learning/guides/' + importedLesson.body.resourceId + '/copies')
    .set(headers).set('Cookie', userA.cookie)
    .send({ operationId: randomUUID() }).expect(201);
  const duplicateContentTree = await request(server)
    .get('/learning/guides/' + duplicateAfterResponse.body.resourceId + '/tree')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const duplicatedStep = duplicateContentTree.body.nodes.find((node) => node.title === 'Rust foundations');
  const duplicatedContent = await request(server)
    .get('/learning/guides/' + duplicateAfterResponse.body.resourceId + '/nodes/' + duplicatedStep.id + '/content')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const duplicatedActivityId = duplicatedContent.body.blocks[5]?.id;
  const privateCopyResponse = await request(server)
    .get('/learning/guides/' + duplicateAfterResponse.body.resourceId + '/activities/' + duplicatedActivityId + '/response')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(privateCopyResponse.body.revision === '0' && privateCopyResponse.body.body === '',
    'Duplicating a guide copies activity instructions but never private learner drafts');

  // Copy a curriculum subtree with its authored content, never learner data.
  const treeBeforeSubtreeCopy = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/tree')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copySubtreeRequest = {
    expectedStructureRevision: treeBeforeSubtreeCopy.body.structureRevision,
    parentId: null,
    beforeNodeId: null,
    operationId: randomUUID(),
  };
  const copiedSubtree = await request(server)
    .post('/learning/guides/' + importedLesson.body.resourceId + '/nodes/' + importedRoot.id + '/copy')
    .set(headers).set('Cookie', userA.cookie).send(copySubtreeRequest).expect(201);
  const copiedSubtreeReplay = await request(server)
    .post('/learning/guides/' + importedLesson.body.resourceId + '/nodes/' + importedRoot.id + '/copy')
    .set(headers).set('Cookie', userA.cookie).send(copySubtreeRequest).expect(201);
  check(copiedSubtreeReplay.body.replayed === true &&
    copiedSubtreeReplay.body.resourceId === copiedSubtree.body.resourceId,
    'Subtree copy replays idempotently');

  const subtreeAfterCopy = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId + '/tree')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copiedSubtreeRoot = subtreeAfterCopy.body.nodes.find(
    (node) => node.id === copiedSubtree.body.resourceId,
  );
  const copiedSubtreeChild = subtreeAfterCopy.body.nodes.find(
    (node) => node.parentId === copiedSubtree.body.resourceId,
  );
  check(copiedSubtreeRoot && copiedSubtreeChild && copiedSubtreeChild.id !== importedChild.id,
    'Subtree copy creates independent parent and child nodes');

  const copiedRootContent = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId +
      '/nodes/' + copiedSubtreeRoot.id + '/content')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(copiedRootContent.body.blocks.length === activityBlocks.length &&
    copiedRootContent.body.blocks.map((block) => block.type).join(',') ===
      activityBlocks.map((block) => block.type).join(','),
    'Subtree copy preserves every authored block type and ordering');
  const originalActivityId = activityPayload.activityId;
  const copiedSubtreeActivity = copiedRootContent.body.blocks.find((block) => block.type === 'activity');
  check(copiedSubtreeActivity?.payload.title === activityPayload.title &&
    copiedSubtreeActivity.payload.activityId !== originalActivityId &&
    copiedSubtreeActivity.id !== replacementActivityBlockId,
    'Copied activity retains instructions but receives fresh authored and database identities');
  const copiedChildContent = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId +
      '/nodes/' + copiedSubtreeChild.id + '/content')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(copiedChildContent.body.blocks.length === importedChildContent.body.blocks.length,
    'Descendant authored blocks are copied as well');

  const copiedNodePrivateDraft = await request(server)
    .get('/learning/guides/' + importedLesson.body.resourceId +
      '/activities/' + copiedSubtreeActivity.id + '/response')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(copiedNodePrivateDraft.body.revision === '0' &&
    copiedNodePrivateDraft.body.body === '',
    'Subtree copy does not carry over private learner responses');

  // Shared Cloudinary media: authored blocks reference owned media rows by
  // mediaId. The old guide-scoped filesystem asset model is retired.
  const [{ id: mediaOwnerA }] = (await pool.query(
    'SELECT id FROM users WHERE email = $1', [userA.email],
  )).rows;
  const [{ id: mediaOwnerB }] = (await pool.query(
    'SELECT id FROM users WHERE email = $1', [userB.email],
  )).rows;
  const ownedMediaId = randomUUID();
  const foreignMediaId = randomUUID();
  for (const [id, ownerId] of [
    [ownedMediaId, mediaOwnerA],
    [foreignMediaId, mediaOwnerB],
  ]) {
    await pool.query(
      `INSERT INTO media (id, user_id, public_id, resource_type, extension, meta)
       VALUES ($1, $2, $3, 'image', 'webp', $4::jsonb)`,
      [id, ownerId, `users/${ownerId}/learning-${id}`,
        JSON.stringify({ bytes: 12, width: 1, height: 1 })],
    );
  }
  const imageGuide = await createGuide(server, userA.cookie, 'Cloudinary image references');
  const imageTree = await request(server)
    .get(`/learning/guides/${imageGuide.guideId}/tree`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  await createNode(server, userA.cookie, imageGuide.guideId,
    imageTree.body.structureRevision, 'Media references');
  const imageTreeWithNode = await request(server)
    .get(`/learning/guides/${imageGuide.guideId}/tree`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const imageNodeId = imageTreeWithNode.body.nodes[0].id;
  const imagePath = `/learning/guides/${imageGuide.guideId}/nodes/${imageNodeId}/content`;
  const initialImageContent = await request(server).get(imagePath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const rejectedMissingImage = await request(server).put(imagePath)
    .set(headers).set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: initialImageContent.body.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'image', payload: {
        mediaId: randomUUID(), altText: 'Microcontroller pin diagram',
      } }],
    });
  check(rejectedMissingImage.status === 404 &&
    rejectedMissingImage.body.code === 'LEARNING_IMAGE_NOT_FOUND',
    'Unknown mediaId cannot be linked to a guide');

  const rejectedForeignImage = await request(server).put(imagePath)
    .set(headers).set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: initialImageContent.body.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'image', payload: {
        mediaId: foreignMediaId, altText: 'Foreign media',
      } }],
    });
  check(rejectedForeignImage.status === 404 &&
    rejectedForeignImage.body.code === 'LEARNING_IMAGE_NOT_FOUND',
    'A guide cannot reference media belonging to another account');

  const afterRejectedImages = await request(server).get(imagePath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(afterRejectedImages.body.contentRevision === initialImageContent.body.contentRevision,
    'Rejected image links do not change the authored content revision');

  await request(server).put(imagePath)
    .set(headers).set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: initialImageContent.body.contentRevision,
      operationId: randomUUID(),
      blocks: [{ type: 'image', payload: {
        mediaId: ownedMediaId, altText: 'Circuit diagram',
      } }],
    }).expect(200);
  const savedImage = await request(server).get(imagePath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(savedImage.body.blocks[0]?.payload.mediaId === ownedMediaId,
    'Saved image blocks retain only their mediaId reference');

  const linkCount = async () => Number((await pool.query(
    'SELECT count(*)::int AS total FROM learning_media_links WHERE media_id = $1',
    [ownedMediaId],
  )).rows[0].total);
  check(await linkCount() === 1, 'Saving a lesson creates a durable shared media link');

  const imageCopyOp = randomUUID();
  const copiedImageGuide = await request(server)
    .post(`/learning/guides/${imageGuide.guideId}/copies`)
    .set(headers).set('Cookie', userA.cookie)
    .send({ operationId: imageCopyOp }).expect(201);
  const replayImageCopy = await request(server)
    .post(`/learning/guides/${imageGuide.guideId}/copies`)
    .set(headers).set('Cookie', userA.cookie)
    .send({ operationId: imageCopyOp }).expect(201);
  check(replayImageCopy.body.replayed === true &&
    replayImageCopy.body.resourceId === copiedImageGuide.body.resourceId,
    'Guide copy with image references replays idempotently');
  const copiedImageTree = await request(server)
    .get(`/learning/guides/${copiedImageGuide.body.resourceId}/tree`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const copiedImageNodeId = copiedImageTree.body.nodes[0]?.id;
  check(copiedImageTree.body.nodes.length === 1 &&
    copiedImageNodeId !== imageNodeId &&
    copiedImageTree.body.nodes[0].title === 'Media references',
    'Guide duplication creates a separate curriculum with the same authored step');
  const copiedImageContent = await request(server)
    .get(`/learning/guides/${copiedImageGuide.body.resourceId}/nodes/${copiedImageNodeId}/content`)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(copiedImageContent.body.blocks[0]?.type === 'image' &&
    copiedImageContent.body.blocks[0].payload.mediaId === ownedMediaId &&
    copiedImageContent.body.blocks[0].id !== savedImage.body.blocks[0].id,
    'Duplicated image block has its own identity while safely sharing owned Cloudinary media');
  check(await linkCount() === 2,
    'Original and copied guides both hold independent media reference rows');
  await request(server)
    .get(`/learning/guides/${copiedImageGuide.body.resourceId}/tree`)
    .set(headers).set('Cookie', userB.cookie).expect(404);
  const unsupportedImageExport = await request(server)
    .get(`/learning/guides/${copiedImageGuide.body.resourceId}/export?format=json`)
    .set(headers).set('Cookie', userA.cookie);
  check(unsupportedImageExport.status === 409 &&
    unsupportedImageExport.body.code === 'LEARNING_PORTABILITY_UNSUPPORTED',
    'Image guides reject portable export instead of silently losing images');

  const unsupportedImageMarkdown = await request(server)
    .get(`/learning/guides/${copiedImageGuide.body.resourceId}/export?format=markdown`)
    .set(headers).set('Cookie', userA.cookie);
  check(unsupportedImageMarkdown.status === 409 &&
    unsupportedImageMarkdown.body.code === 'LEARNING_PORTABILITY_UNSUPPORTED',
    'Image guides reject lossy Markdown export');

  const imageDelivery = await request(server)
    .get(`/learning/guides/${imageGuide.guideId}/images/${ownedMediaId}`)
    .set(headers).set('Cookie', userA.cookie);
  check(imageDelivery.status === 302 &&
    imageDelivery.headers.location?.startsWith('https://res.cloudinary.com/'),
    'Guide-owned referenced image redirects to the normal Cloudinary URL');
  await request(server)
    .get(`/learning/guides/${imageGuide.guideId}/images/${ownedMediaId}`)
    .set(headers).set('Cookie', userB.cookie).expect(404);
  await request(server).get(`/media/${ownedMediaId}`)
    .set(headers).set('Cookie', userB.cookie).expect(404);

  const deletionClient = await pool.connect();
  let protectedFromDeletion = false;
  try {
    await deletionClient.query('BEGIN');
    try {
      await deletionClient.query('DELETE FROM media WHERE id = $1', [ownedMediaId]);
    } catch (error) {
      protectedFromDeletion = error?.code === '23503';
    }
    await deletionClient.query('ROLLBACK');
  } finally {
    deletionClient.release();
  }
  check(protectedFromDeletion, 'Referenced shared media cannot be deleted');

  await request(server)
    .delete(`/learning/guides/${imageGuide.guideId}/nodes/${imageNodeId}`)
    .set(headers).set('Cookie', userA.cookie)
    .set('X-Expected-Revision', imageTreeWithNode.body.structureRevision)
    .set('X-Operation-Id', randomUUID()).expect(204);
  check(await linkCount() === 2,
    'Soft-deleted original nodes retain media references alongside copied guides');

  await pool.query('DELETE FROM learning_nodes WHERE id = $1', [imageNodeId]);
  check(await linkCount() === 1,
    'Permanently deleting the original keeps image media referenced by the copied guide');
  await request(server)
    .delete(`/learning/guides/${copiedImageGuide.body.resourceId}/nodes/${copiedImageNodeId}`)
    .set(headers).set('Cookie', userA.cookie)
    .set('X-Expected-Revision', copiedImageTree.body.structureRevision)
    .set('X-Operation-Id', randomUUID()).expect(204);
  await pool.query('DELETE FROM learning_nodes WHERE id = $1', [copiedImageNodeId]);
  check(await linkCount() === 0,
    'Removing the final copied node releases the last shared image media reference');

  // A content edit cannot silently orphan a saved private draft.
  const removeWithDraft = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: refreshedContent.body.contentRevision,
      operationId: randomUUID(),
      blocks: diagramBlocks,
    });
  check(removeWithDraft.status === 409 &&
    removeWithDraft.body.code === 'LEARNING_ACTIVITY_RESPONSE_EXISTS',
    'Cannot remove an activity while a saved private response remains');
  const reidentifiedActivity = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: refreshedContent.body.contentRevision,
      operationId: randomUUID(),
      blocks: [...diagramBlocks, { type: 'activity', payload: {
        ...activityPayload, activityId: randomUUID(),
      } }],
    });
  check(reidentifiedActivity.status === 409 &&
    reidentifiedActivity.body.code === 'LEARNING_ACTIVITY_RESPONSE_EXISTS',
    'Changing an activity identity cannot detach existing learner drafts');

  const afterProtectedRemoval = await request(server).get(mathPath)
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(afterProtectedRemoval.body.contentRevision === refreshedContent.body.contentRevision &&
    afterProtectedRemoval.body.blocks[5]?.payload.activityId === activityPayload.activityId,
    'Rejected activity removal leaves its content and revision intact');

  const staleDraftDeletion = await request(server).delete(activityResponsePath(replacementActivityBlockId))
    .set(headers).set('Cookie', userA.cookie)
    .send({ expectedRevision: '2' });
  check(staleDraftDeletion.status === 409, 'Stale revision cannot erase private response history');

  const foreignDraftDeletion = await request(server).delete(activityResponsePath(replacementActivityBlockId))
    .set(headers).set('Cookie', userB.cookie)
    .send({ expectedRevision: '3' });
  check(foreignDraftDeletion.status === 404, 'Another user cannot delete private activity history');

  const deletedDraft = await request(server).delete(activityResponsePath(replacementActivityBlockId))
    .set(headers).set('Cookie', userA.cookie)
    .send({ expectedRevision: '3' }).expect(200);
  check(deletedDraft.body.deleted === true, 'Owner explicitly deletes saved response and history');
  const historyAfterDeletion = await request(server)
    .get(activityResponsePath(replacementActivityBlockId) + '/history')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  check(historyAfterDeletion.body.items.length === 0, 'Private response versions cascade on deletion');

  const removedActivity = await request(server).put(mathPath)
    .set(headers).set('Cookie', userA.cookie)
    .send({
      expectedContentRevision: refreshedContent.body.contentRevision,
      operationId: randomUUID(),
      blocks: diagramBlocks,
    });
  check(removedActivity.status === 200,
    'Activity can be removed safely after response and history are explicitly deleted');

  // This regression exercises the mutation repository directly because
  // the public import endpoint intentionally rate-limits both previews and commits.
  const { LearningGuideMutationsRepository } = await import(
    '../dist/modules/learning/guides/learning-guide-mutations.repository.js'
  );
  const ownerRow = await pool.query(
    'select owner_id from learning_guides where id = $1::uuid',
    [importedLesson.body.resourceId],
  );
  const ownerId = ownerRow.rows[0]?.owner_id;
  check(Boolean(ownerId), 'Imported guide owner exists for conflict test');
  const importedMathReceipt = await app.get(LearningGuideMutationsRepository)
    .importPortableGuide(ownerId, randomUUID(), mathExport.body);
  const importedMathExport = await request(server)
    .get('/learning/guides/' + importedMathReceipt.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const importedMathNode = importedMathExport.body.nodes.find((node) => node.title === 'Rust foundations');
  check(importedMathNode?.blocks[3]?.type === 'math' &&
    JSON.stringify(importedMathNode.blocks[3].payload) === JSON.stringify(mathSource),
    'Portable JSON math export and import round trip preserves the equation');



  const importedDiagramReceipt = await app.get(LearningGuideMutationsRepository)
    .importPortableGuide(ownerId, randomUUID(), exportedDiagramGuide.body);
  const importedDiagramExport = await request(server)
    .get('/learning/guides/' + importedDiagramReceipt.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const importedDiagramNode = importedDiagramExport.body.nodes.find((node) => node.title === 'Rust foundations');
  check(importedDiagramNode?.blocks[4]?.type === 'diagram' &&
    JSON.stringify(importedDiagramNode.blocks[4]?.payload) === JSON.stringify(diagramPayload),
    'Portable JSON import recreates the same diagram graph in a distinct guide');

  const importedDiagramTree = await request(server)
    .get('/learning/guides/' + importedDiagramReceipt.resourceId + '/tree')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const importedDiagramStep = importedDiagramTree.body.nodes.find((node) => node.title === 'Rust foundations');
  check(importedDiagramStep && importedDiagramStep.id !== importedRoot.id,
    'Import remaps guide step IDs without rewriting the embedded diagram node IDs');

  const importedActivityReceipt = await app.get(LearningGuideMutationsRepository)
    .importPortableGuide(ownerId, randomUUID(), activityExport.body);
  const importedActivityExport = await request(server)
    .get('/learning/guides/' + importedActivityReceipt.resourceId + '/export?format=json')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const importedActivityStep = importedActivityExport.body.nodes.find((node) => node.title === 'Rust foundations');
  check(importedActivityReceipt.resourceId !== importedLesson.body.resourceId &&
    importedActivityStep?.blocks[5]?.type === 'activity' &&
    JSON.stringify(importedActivityStep.blocks[5].payload) === JSON.stringify(activityPayload),
    'Portable JSON import reconstructs the activity in a new guide');

  const activityImportTree = await request(server)
    .get('/learning/guides/' + importedActivityReceipt.resourceId + '/tree')
    .set(headers).set('Cookie', userA.cookie).expect(200);
  const activityImportedNode = activityImportTree.body.nodes.find((node) => node.title === 'Rust foundations');
  check(activityImportedNode && activityImportedNode.id !== importedRoot.id,
    'Activity portability remaps guide step IDs, not authored lesson content');

  const changedGuide = structuredClone(lessonGuide);
  changedGuide.nodes[0].blocks[0].payload.body = 'A different body';
  check(changedGuide.nodes.length === 2, 'Changed import fixture retains the original title and node count');
  let differentImportRejected = false;
  try {
    await app.get(LearningGuideMutationsRepository).importPortableGuide(
      ownerId, lessonImportOperation, changedGuide,
    );
  } catch (cause) {
    const body = typeof cause?.getResponse === 'function' ? cause.getResponse() : undefined;
    differentImportRejected =
      (typeof cause?.getStatus === 'function' && cause.getStatus() === 409) &&
      body?.code === 'LEARNING_OPERATION_CONFLICT';
  }
  check(
    differentImportRejected,
    'Import rejects operationId reuse with changed content but identical title and node count',
  );

  let importRateLimited = false;
  for (let i = 0; i < 5; i++) {
    const previewRes = await request(server)
      .post('/learning/imports/preview')
      .set(headers)
      .set('Cookie', userB.cookie)
      .send({ format: 'json', content: JSON.stringify(portableGraph([portableStep(`limit-${i}`)])) });
    if (previewRes.status === 429) {
      importRateLimited = true;
      check(previewRes.body.code === 'RATE_LIMITED', 'Import rate limit uses RATE_LIMITED code');
      break;
    }
    check(previewRes.status === 201, 'Import preview allowed under rate limit');
  }
  check(importRateLimited, 'Import preview returns 429 after hourly threshold');

  const doc = createApiDocument(app);
  check(
    [
      '/learning/guides',
      '/learning/guides/{guideId}/tree',
      '/problems/{problemId}/learning-references',
    ].every((path) => path in doc.paths),
    'Swagger documents learning and problem backlink routes',
  );

  console.log(
    `Passed ${count} PostgreSQL/HTTP learning assertions. Users: ${emails.length}.`,
  );
} finally {
  if (emails.length)
    await pool
      .query('delete from users where email=ANY($1::text[])', [emails])
      .catch(() => {});
  await app.close();
  await pool.end();
}