import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import { UserLockRepository, type DbTx } from '../../../database/user-lock.repository.js';
import { learningEnrollments, learningGuides, learningNodes, learningNotes } from '../../../database/schema/index.js';
import { learningError } from '../learning.errors.js';
import type { SaveLearningNoteInput } from '../schemas/learning-notes.schema.js';

@Injectable()
export class LearningNotesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly accounts: UserLockRepository,
  ) {}

  private async ownedEnrollment(db: DbTx | DatabaseService['db'], ownerId: string, guideId: string, nodeId: string) {
    const [row] = await db.select({ enrollmentId: learningEnrollments.id })
      .from(learningNodes)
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
    return row.enrollmentId;
  }

  async read(ownerId: string, guideId: string, nodeId: string) {
    const enrollmentId = await this.ownedEnrollment(this.database.db, ownerId, guideId, nodeId);
    const [note] = await this.database.db.select({
      body: learningNotes.body,
      revision: learningNotes.revision,
      updatedAt: learningNotes.updatedAt,
    }).from(learningNotes).where(and(
      eq(learningNotes.guideId, guideId),
      eq(learningNotes.nodeId, nodeId),
      eq(learningNotes.enrollmentId, enrollmentId),
    )).limit(1);
    return {
      nodeId,
      body: note?.body ?? '',
      revision: note?.revision.toString() ?? '0',
      updatedAt: note?.updatedAt.toISOString() ?? null,
    };
  }

  async save(ownerId: string, guideId: string, nodeId: string, input: SaveLearningNoteInput) {
    const expected = BigInt(input.expectedRevision);
    const note = await this.accounts.withLockedUser(ownerId, async tx => {
      const enrollmentId = await this.ownedEnrollment(tx, ownerId, guideId, nodeId);
      if (expected === 0n) {
        const [inserted] = await tx.insert(learningNotes)
          .values({ guideId, nodeId, enrollmentId, body: input.body })
          .onConflictDoNothing({ target: [learningNotes.enrollmentId, learningNotes.nodeId] })
          .returning();
        return inserted;
      }
      const [updated] = await tx.update(learningNotes)
        .set({
          body: input.body,
          revision: sql`${learningNotes.revision} + 1`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(learningNotes.guideId, guideId),
          eq(learningNotes.nodeId, nodeId),
          eq(learningNotes.enrollmentId, enrollmentId),
          eq(learningNotes.revision, expected),
        )).returning();
      return updated;
    });
    if (!note) throw learningError(409, 'LEARNING_REVISION_CONFLICT',
      'These notes changed in another session. Copy your draft and reload before replacing it.');
    return {
      nodeId,
      body: note.body,
      revision: note.revision.toString(),
      updatedAt: note.updatedAt.toISOString(),
    };
  }

  async delete(ownerId: string, guideId: string, nodeId: string, expectedRevision: string) {
    const removed = await this.accounts.withLockedUser(ownerId, async tx => {
      const enrollmentId = await this.ownedEnrollment(tx, ownerId, guideId, nodeId);
      return tx.delete(learningNotes).where(and(
        eq(learningNotes.guideId, guideId),
        eq(learningNotes.nodeId, nodeId),
        eq(learningNotes.enrollmentId, enrollmentId),
        eq(learningNotes.revision, BigInt(expectedRevision)),
      )).returning({ id: learningNotes.id });
    });
    if (!removed?.length) throw learningError(409, 'LEARNING_REVISION_CONFLICT',
      'These notes changed or were already deleted. Reload before deleting.');
    return { deleted: true as const };
  }
}
