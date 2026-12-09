import { Injectable } from '@nestjs/common';
import { and, eq, isNull, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import { UserLockRepository, type DbTx } from '../../../database/user-lock.repository.js';
import { learningBlocks, learningChecklistProgress, learningEnrollments, learningGuides, learningNodes } from '../../../database/schema/index.js';
import { learningError } from '../learning.errors.js';
import type { SetChecklistItemInput } from '../schemas/learning-checklist-progress.schema.js';

function collectItems(blocks: readonly { payload: unknown }[]) {
  const ids = new Set<string>();
  for (const block of blocks) {
    const payload = block.payload as { items?: unknown };
    if (!Array.isArray(payload?.items)) continue;
    for (const value of payload.items) {
      if (!value || typeof value !== 'object') continue;
      const id = (value as { id?: unknown }).id;
      if (typeof id === 'string' && id.length > 0 && id.length <= 64) ids.add(id);
    }
  }
  return ids;
}

@Injectable()
export class LearningChecklistProgressService {
  constructor(private readonly database: DatabaseService, private readonly users: UserLockRepository) {}

  private async context(db: DbTx | DatabaseService['db'], ownerId: string, guideId: string, nodeId: string) {
    const [row] = await db.select({
      enrollmentId: learningEnrollments.id,
      contentRevision: learningNodes.contentRevision,
    }).from(learningNodes)
      .innerJoin(learningGuides, and(
        eq(learningGuides.id, learningNodes.guideId),
        eq(learningGuides.ownerId, ownerId),
        isNull(learningGuides.deletedAt),
      ))
      .innerJoin(learningEnrollments, and(
        eq(learningEnrollments.guideId, learningNodes.guideId),
        eq(learningEnrollments.learnerId, ownerId),
      ))
      .where(and(
        eq(learningNodes.guideId, guideId),
        eq(learningNodes.id, nodeId),
        isNull(learningNodes.deletedAt),
      )).limit(1);
    if (!row) throw learningError(404, 'NOT_FOUND', 'Step was not found.');
    return row;
  }

  private async currentItems(guideId: string, nodeId: string) {
    const blocks = await this.database.db.select({ payload: learningBlocks.payload })
      .from(learningBlocks).where(and(
        eq(learningBlocks.guideId, guideId),
        eq(learningBlocks.nodeId, nodeId),
        eq(learningBlocks.type, 'checklist'),
      ));
    return collectItems(blocks);
  }

  async read(ownerId: string, guideId: string, nodeId: string) {
    const context = await this.context(this.database.db, ownerId, guideId, nodeId);
    const ids = await this.currentItems(guideId, nodeId);
    if (ids.size === 0) return { nodeId, completedItemIds: [] };
    const rows = await this.database.db.select({ itemId: learningChecklistProgress.itemId })
      .from(learningChecklistProgress).where(and(
        eq(learningChecklistProgress.guideId, guideId),
        eq(learningChecklistProgress.nodeId, nodeId),
        eq(learningChecklistProgress.enrollmentId, context.enrollmentId),
        inArray(learningChecklistProgress.itemId, [...ids]),
      ));
    return { nodeId, completedItemIds: rows.map(row => row.itemId) };
  }

  async update(ownerId: string, guideId: string, nodeId: string, input: SetChecklistItemInput) {
    return this.users.withLockedUser(ownerId, async tx => {
      const context = await this.context(tx, ownerId, guideId, nodeId);
      if (context.contentRevision.toString() !== input.expectedContentRevision)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Lesson content changed; reload checklist before continuing.');
      const current = await tx.select({ payload: learningBlocks.payload }).from(learningBlocks)
        .where(and(eq(learningBlocks.guideId, guideId), eq(learningBlocks.nodeId, nodeId),
          eq(learningBlocks.type, 'checklist')));
      if (!collectItems(current).has(input.itemId))
        throw learningError(404, 'NOT_FOUND', 'Checklist item was not found.');
      if (input.complete) {
        await tx.insert(learningChecklistProgress).values({
          guideId, nodeId, enrollmentId: context.enrollmentId, itemId: input.itemId,
        }).onConflictDoNothing({
          target: [learningChecklistProgress.enrollmentId, learningChecklistProgress.nodeId, learningChecklistProgress.itemId],
        });
      } else {
        await tx.delete(learningChecklistProgress).where(and(
          eq(learningChecklistProgress.guideId, guideId),
          eq(learningChecklistProgress.nodeId, nodeId),
          eq(learningChecklistProgress.enrollmentId, context.enrollmentId),
          eq(learningChecklistProgress.itemId, input.itemId),
        ));
      }
      return { itemId: input.itemId, complete: input.complete };
    });
  }
}
