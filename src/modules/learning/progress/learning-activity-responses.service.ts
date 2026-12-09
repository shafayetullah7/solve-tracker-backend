import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import { UserLockRepository } from '../../../database/user-lock.repository.js';
import { learningActivityResponseVersions, learningActivityResponses, learningBlocks, learningEnrollments, learningGuides, learningNodes } from '../../../database/schema/index.js';
import { learningError } from '../learning.errors.js';
import type { SaveActivityResponseInput } from '../schemas/learning-activity-responses.schema.js';

@Injectable()
export class LearningActivityResponsesService {
  constructor(private readonly database: DatabaseService, private readonly accounts: UserLockRepository) {}

  private async ownedActivity(ownerId: string, guideId: string, blockId: string) {
    const [row] = await this.database.db
      .select({ blockId: learningBlocks.id, nodeId: learningBlocks.nodeId, payload: learningBlocks.payload, enrollmentId: learningEnrollments.id })
      .from(learningBlocks)
      .innerJoin(learningGuides, and(
        eq(learningGuides.id, learningBlocks.guideId),
        eq(learningGuides.ownerId, ownerId),
        isNull(learningGuides.deletedAt),
      ))
      .innerJoin(learningNodes, and(
        eq(learningNodes.id, learningBlocks.nodeId),
        eq(learningNodes.guideId, learningBlocks.guideId),
        isNull(learningNodes.deletedAt),
      ))
      .innerJoin(learningEnrollments, and(
        eq(learningEnrollments.guideId, learningBlocks.guideId),
        eq(learningEnrollments.learnerId, ownerId),
      ))
      .where(and(
        eq(learningBlocks.guideId, guideId),
        eq(learningBlocks.id, blockId),
        eq(learningBlocks.type, 'activity'),
      ));
    if (!row) throw learningError(404, 'NOT_FOUND', 'Activity was not found.');
    const payload = row.payload as Record<string, unknown>;
    if (typeof payload.activityId !== 'string')
      throw learningError(409, 'LEARNING_ACTIVITY_ID_REQUIRED', 'This activity must be assigned a stable identity before responses can be saved.');
    return { nodeId: row.nodeId, activityId: payload.activityId, enrollmentId: row.enrollmentId };
  }

  async read(ownerId: string, guideId: string, blockId: string) {
    const activity = await this.ownedActivity(ownerId, guideId, blockId);
    const [row] = await this.database.db.select()
      .from(learningActivityResponses)
      .where(and(eq(learningActivityResponses.guideId, guideId),
        eq(learningActivityResponses.nodeId, activity.nodeId),
        eq(learningActivityResponses.activityId, activity.activityId),
        eq(learningActivityResponses.enrollmentId, activity.enrollmentId)));
    return {
      blockId,
      body: row?.body ?? '',
      revision: row?.revision.toString() ?? '0',
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  async history(ownerId: string, guideId: string, blockId: string) {
    const activity = await this.ownedActivity(ownerId, guideId, blockId);
    const [response] = await this.database.db.select({ id: learningActivityResponses.id })
      .from(learningActivityResponses)
      .where(and(
        eq(learningActivityResponses.guideId, guideId),
        eq(learningActivityResponses.nodeId, activity.nodeId),
        eq(learningActivityResponses.activityId, activity.activityId),
        eq(learningActivityResponses.enrollmentId, activity.enrollmentId),
      ));
    if (!response) return { items: [] };
    const rows = await this.database.db.select({
      revision: learningActivityResponseVersions.revision,
      body: learningActivityResponseVersions.body,
      savedAt: learningActivityResponseVersions.savedAt,
    }).from(learningActivityResponseVersions)
      .where(eq(learningActivityResponseVersions.responseId, response.id))
      .orderBy(desc(learningActivityResponseVersions.revision))
      .limit(50);
    return { items: rows.map((row) => ({
      revision: row.revision.toString(),
      body: row.body,
      savedAt: row.savedAt.toISOString(),
    })) };
  }

  async save(ownerId: string, guideId: string, blockId: string, input: SaveActivityResponseInput) {
    const expected = BigInt(input.expectedRevision);
    // Share the same user-row lock as learning content replacements so an
    // authored activity cannot be removed concurrently with a new draft.
    const record = await this.accounts.withLockedUser(ownerId, async (tx) => {
      const activity = await this.ownedActivity(ownerId, guideId, blockId);
      if (expected === 0n) {
        const [inserted] = await tx.insert(learningActivityResponses)
          .values({ guideId, nodeId: activity.nodeId, activityId: activity.activityId, enrollmentId: activity.enrollmentId, body: input.body })
          .onConflictDoNothing({
            target: [learningActivityResponses.enrollmentId, learningActivityResponses.nodeId, learningActivityResponses.activityId],
          }).returning();
        if (inserted) await tx.insert(learningActivityResponseVersions).values({
          responseId: inserted.id, revision: inserted.revision, body: inserted.body,
          savedAt: inserted.updatedAt,
        });
        return inserted;
      }
      const [updated] = await tx.update(learningActivityResponses)
        .set({ body: input.body, revision: sql`${learningActivityResponses.revision} + 1`, updatedAt: new Date() })
        .where(and(
          eq(learningActivityResponses.guideId, guideId),
          eq(learningActivityResponses.nodeId, activity.nodeId),
          eq(learningActivityResponses.activityId, activity.activityId),
          eq(learningActivityResponses.enrollmentId, activity.enrollmentId),
          eq(learningActivityResponses.revision, expected),
        )).returning();
      if (updated) await tx.insert(learningActivityResponseVersions).values({
        responseId: updated.id, revision: updated.revision, body: updated.body,
        savedAt: updated.updatedAt,
      });
      return updated;
    });
    if (!record) throw learningError(409, 'LEARNING_REVISION_CONFLICT',
      'The activity response has changed. Reload before replacing it.');
    return {
      blockId,
      body: record.body,
      revision: record.revision.toString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }
  async delete(ownerId: string, guideId: string, blockId: string, expectedRevision: string) {
    const expected = BigInt(expectedRevision);
    const removed = await this.accounts.withLockedUser(ownerId, async (tx) => {
      const activity = await this.ownedActivity(ownerId, guideId, blockId);
      return tx.delete(learningActivityResponses)
        .where(and(
        eq(learningActivityResponses.guideId, guideId),
        eq(learningActivityResponses.nodeId, activity.nodeId),
        eq(learningActivityResponses.activityId, activity.activityId),
        eq(learningActivityResponses.enrollmentId, activity.enrollmentId),
        eq(learningActivityResponses.revision, expected),
      ))
      .returning({ id: learningActivityResponses.id });
    });
    if (!removed?.length) throw learningError(409, 'LEARNING_REVISION_CONFLICT',
      'The activity response has changed or was already deleted.');
    // Response-version rows cascade from the deleted parent.
    return { deleted: true };
  }

}
