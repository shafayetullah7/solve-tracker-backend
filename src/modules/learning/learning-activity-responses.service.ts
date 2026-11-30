import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { learningActivityResponses, learningBlocks, learningEnrollments, learningGuides, learningNodes } from '../../database/schema/index.js';
import { learningError } from './learning.errors.js';
import type { SaveActivityResponseInput } from './schemas/learning-activity-responses.schema.js';

@Injectable()
export class LearningActivityResponsesService {
  constructor(private readonly database: DatabaseService) {}

  private async ownedActivity(ownerId: string, guideId: string, blockId: string) {
    const [row] = await this.database.db
      .select({ blockId: learningBlocks.id, enrollmentId: learningEnrollments.id })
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
    return row;
  }

  async read(ownerId: string, guideId: string, blockId: string) {
    const activity = await this.ownedActivity(ownerId, guideId, blockId);
    const [row] = await this.database.db.select()
      .from(learningActivityResponses)
      .where(and(eq(learningActivityResponses.guideId, guideId),
        eq(learningActivityResponses.blockId, blockId),
        eq(learningActivityResponses.enrollmentId, activity.enrollmentId)));
    return {
      blockId,
      body: row?.body ?? '',
      revision: row?.revision.toString() ?? '0',
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  async save(ownerId: string, guideId: string, blockId: string, input: SaveActivityResponseInput) {
    const activity = await this.ownedActivity(ownerId, guideId, blockId);
    const expected = BigInt(input.expectedRevision);
    const record = await this.database.db.transaction(async (tx) => {
      if (expected === 0n) {
        const [inserted] = await tx.insert(learningActivityResponses)
          .values({ guideId, blockId, enrollmentId: activity.enrollmentId, body: input.body })
          .onConflictDoNothing({
            target: [learningActivityResponses.enrollmentId, learningActivityResponses.blockId],
          }).returning();
        return inserted;
      }
      const [updated] = await tx.update(learningActivityResponses)
        .set({ body: input.body, revision: sql`${learningActivityResponses.revision} + 1`, updatedAt: new Date() })
        .where(and(
          eq(learningActivityResponses.guideId, guideId),
          eq(learningActivityResponses.blockId, blockId),
          eq(learningActivityResponses.enrollmentId, activity.enrollmentId),
          eq(learningActivityResponses.revision, expected),
        )).returning();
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
}
