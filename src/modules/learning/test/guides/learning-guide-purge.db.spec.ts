/**
 * Real-database checks for guide hard delete: cascades and media orphaning
 * cannot be proven with mocks.
 *
 * Opt-in: runs only when LEARNING_DB_TEST_URL points at a migrated database.
 *   LEARNING_DB_TEST_URL=postgresql://... pnpm vitest run learning-guide-purge.db
 * Each test creates its own throwaway user; the user is deleted afterward.
 */
import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, count, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../../../../database/database.service.js';
import { UserLockRepository } from '../../../../database/user-lock.repository.js';
import {
  learningBlocks,
  learningEnrollments,
  learningGuides,
  learningMediaLinks,
  learningNodeProgress,
  learningNodes,
  learningNotes,
  learningOperations,
  learningProblemLinks,
  media,
  users,
} from '../../../../database/schema/index.js';
import { LearningGuideMutationsRepository } from '../../guides/learning-guide-mutations.repository.js';

const url = process.env.LEARNING_DB_TEST_URL;

async function status(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
    return 0;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    return (error as HttpException).getStatus();
  }
}

describe.skipIf(!url)('LearningGuideMutationsRepository.purge (database)', () => {
  let database: DatabaseService;
  let repo: LearningGuideMutationsRepository;
  const createdUsers: string[] = [];

  beforeAll(async () => {
    database = new DatabaseService(new ConfigService({ DATABASE_URL: url }) as never);
    await database.onModuleInit();
    repo = new LearningGuideMutationsRepository(new UserLockRepository(database));
  });

  afterAll(async () => {
    for (const id of createdUsers) {
      // Release media links first, as account erasure does (RESTRICT FK).
      await database.db.delete(learningGuides).where(eq(learningGuides.ownerId, id));
      await database.db.delete(users).where(eq(users.id, id));
    }
    await database.onModuleDestroy();
  });

  let ownerId: string;
  let mediaId: string;

  beforeEach(async () => {
    const tag = randomUUID().slice(0, 8);
    const [user] = await database.db.insert(users)
      .values({ name: 'Purge Test', email: `purge-${tag}@example.test`, handle: `purge${tag}` })
      .returning({ id: users.id });
    ownerId = user!.id;
    createdUsers.push(ownerId);
    const [row] = await database.db.insert(media).values({
      userId: ownerId, publicId: `purge-test/${tag}`, extension: 'png', meta: {},
    }).returning({ id: media.id });
    mediaId = row!.id;
  });

  async function guideRow(id: string) {
    const [row] = await database.db.select().from(learningGuides).where(eq(learningGuides.id, id));
    return row;
  }

  /** A guide with a nested tree, image/problem/text blocks, a note and progress. */
  async function seedGuide(): Promise<string> {
    const { resourceId: guideId } = await repo.create(ownerId, {
      title: 'Purge me', description: '', operationId: randomUUID(),
    });
    const parent = await repo.createNode(ownerId, guideId, {
      parentId: null, beforeNodeId: null, expectedStructureRevision: '1', operationId: randomUUID(),
      title: 'Parent', required: true, completionMode: 'structural',
    } as never);
    const child = await repo.createNode(ownerId, guideId, {
      parentId: parent.resourceId, beforeNodeId: null, expectedStructureRevision: '2', operationId: randomUUID(),
      title: 'Child', required: true, completionMode: 'structural',
    } as never);
    const grandchild = await repo.createNode(ownerId, guideId, {
      parentId: child.resourceId, beforeNodeId: null, expectedStructureRevision: '3', operationId: randomUUID(),
      title: 'Grandchild', required: true, completionMode: 'structural',
    } as never);
    await repo.replaceNodeContent(ownerId, guideId, grandchild.resourceId, {
      expectedContentRevision: '1', operationId: randomUUID(),
      blocks: [
        { type: 'text', payload: { body: 'Hello' } },
        { type: 'image', payload: { mediaId, altText: 'diagram' } },
        { type: 'problem', payload: { url: 'https://codeforces.com/problemset/problem/1/A' } },
      ],
    } as never);
    const [enrollment] = await database.db.select({ id: learningEnrollments.id })
      .from(learningEnrollments).where(eq(learningEnrollments.guideId, guideId));
    await database.db.insert(learningNotes).values({
      guideId, nodeId: grandchild.resourceId, enrollmentId: enrollment!.id, body: 'note',
    });
    await database.db.insert(learningNodeProgress).values({
      guideId, nodeId: grandchild.resourceId, enrollmentId: enrollment!.id,
    });
    // Resume pointer exercises learning_enrollments_resume_fk (NO ACTION).
    await database.db.update(learningEnrollments).set({ resumeNodeId: grandchild.resourceId })
      .where(eq(learningEnrollments.id, enrollment!.id));
    return guideId;
  }

  async function trash(guideId: string): Promise<string> {
    const row = await guideRow(guideId);
    await repo.lifecycle(ownerId, guideId, 'delete', row!.metadataRevision.toString(), randomUUID());
    return (await guideRow(guideId))!.metadataRevision.toString();
  }

  async function remaining(guideId: string) {
    const tables = [learningNodes, learningBlocks, learningEnrollments, learningNotes,
      learningNodeProgress, learningMediaLinks, learningProblemLinks] as const;
    const totals = [];
    for (const table of tables) {
      const [row] = await database.db.select({ total: count() }).from(table).where(eq(table.guideId, guideId));
      totals.push(row?.total ?? 0);
    }
    return totals;
  }

  it('erases the guide and all learning data but keeps its media as an orphan', async () => {
    const guideId = await seedGuide();
    expect((await remaining(guideId)).every(total => total > 0)).toBe(true);
    const revision = await trash(guideId);

    await repo.purge(ownerId, guideId, revision, randomUUID());

    expect(await guideRow(guideId)).toBeUndefined();
    expect(await remaining(guideId)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    const [image] = await database.db.select().from(media).where(eq(media.id, mediaId));
    expect(image).toBeDefined();
    const [orphan] = await database.db.select({ id: media.id }).from(media).where(and(
      eq(media.id, mediaId), eq(media.usageCount, 0),
      sql`not exists (select 1 from ${learningMediaLinks} where ${learningMediaLinks.mediaId} = ${media.id})`,
    ));
    expect(orphan?.id).toBe(mediaId);
  });

  it('refuses a guide that is not in Trash', async () => {
    const guideId = await seedGuide();
    const row = await guideRow(guideId);
    expect(await status(repo.purge(ownerId, guideId, row!.metadataRevision.toString(), randomUUID()))).toBe(409);
    expect(await guideRow(guideId)).toBeDefined();
  });

  it('refuses a stale revision', async () => {
    const guideId = await seedGuide();
    const revision = await trash(guideId);
    expect(await status(repo.purge(ownerId, guideId, String(BigInt(revision) - 1n), randomUUID()))).toBe(409);
    expect(await guideRow(guideId)).toBeDefined();
  });

  it("hides another user's guide as not found", async () => {
    const guideId = await seedGuide();
    const revision = await trash(guideId);
    const victimOwner = ownerId;
    const tag = randomUUID().slice(0, 8);
    const [other] = await database.db.insert(users)
      .values({ name: 'Other', email: `purge-other-${tag}@example.test`, handle: `other${tag}` })
      .returning({ id: users.id });
    createdUsers.push(other!.id);
    expect(await status(repo.purge(other!.id, guideId, revision, randomUUID()))).toBe(404);
    expect((await guideRow(guideId))?.ownerId).toBe(victimOwner);
  });

  it('purges guides past the 30-day restore window', async () => {
    const guideId = await seedGuide();
    const revision = await trash(guideId);
    await database.db.update(learningGuides)
      .set({ deletedAt: new Date(Date.now() - 45 * 86400000) })
      .where(eq(learningGuides.id, guideId));
    await repo.purge(ownerId, guideId, revision, randomUUID());
    expect(await guideRow(guideId)).toBeUndefined();
  });

  it('replays the same operation id without a 404', async () => {
    const guideId = await seedGuide();
    const revision = await trash(guideId);
    const operationId = randomUUID();
    await repo.purge(ownerId, guideId, revision, operationId);
    const replay = await repo.purge(ownerId, guideId, revision, operationId);
    expect(replay).toEqual({ resourceId: guideId, replayed: true });
    const [receipt] = await database.db.select().from(learningOperations).where(and(
      eq(learningOperations.actorId, ownerId), eq(learningOperations.operationId, operationId),
    ));
    expect(receipt?.resourceId).toBe(guideId);
  });

  it('returns 404 for a guide that does not exist', async () => {
    expect(await status(repo.purge(ownerId, randomUUID(), '1', randomUUID()))).toBe(404);
  });
});
