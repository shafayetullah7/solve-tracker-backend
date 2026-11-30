import { Injectable } from '@nestjs/common';
import { and, eq, isNull, lte, notExists, sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { learningBlocks, learningGuides, learningImageAssets } from '../../database/schema/index.js';
import { learningBlockType } from '../../database/schema/learning/learning-block-type.enum.js';
import { LearningImageDeletionService } from './learning-image-deletion.service.js';

export const ABANDONED_IMAGE_RETENTION_DAYS = 30;
const RETENTION_MS = ABANDONED_IMAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const MAX_CANDIDATES = 50;

/**
 * Explicit maintenance only. Do not schedule automatically without operations
 * approval. A draft uploaded but not yet saved must not be prematurely removed.
 *
 * Both normal and soft-deleted/recoverable lessons are included in the
 * reference check. The owner-locked deletion service checks again immediately
 * before marking the asset, so a newly attached image cannot be collected.
 */
@Injectable()
export class LearningAbandonedImageService {
  constructor(
    private readonly database: DatabaseService,
    private readonly deletion: LearningImageDeletionService,
  ) {}

  private candidates(now: Date) {
    const cutoff = new Date(now.getTime() - RETENTION_MS);
    return this.database.db.select({
      assetId: learningImageAssets.id,
      guideId: learningImageAssets.guideId,
      ownerId: learningGuides.ownerId,
    }).from(learningImageAssets)
      .innerJoin(learningGuides, eq(learningGuides.id, learningImageAssets.guideId))
      .where(and(
        isNull(learningImageAssets.deletingAt),
        lte(learningImageAssets.createdAt, cutoff),
        notExists(
          this.database.db.select({ id: learningBlocks.id })
            .from(learningBlocks).where(and(
              eq(learningBlocks.guideId, learningImageAssets.guideId),
              eq(learningBlocks.type, learningBlockType.Image),
              sql`${learningBlocks.payload}->>'assetId' = ${learningImageAssets.id}::text`,
            )),
        ),
      ))
      .orderBy(learningImageAssets.createdAt, learningImageAssets.id)
      .limit(MAX_CANDIDATES);
  }

  /** Read-only candidate count for the currently bounded maintenance batch. */
  async preview(now = new Date()): Promise<{ eligibleInBatch: number; retentionDays: number }> {
    const candidates = await this.candidates(now);
    return {
      eligibleInBatch: candidates.length,
      retentionDays: ABANDONED_IMAGE_RETENTION_DAYS,
    };
  }

  /**
   * Delete at most 50 candidates, safely rechecking ownership and references.
   * No unregistered filesystem objects are touched.
   */
  async collect(now = new Date()): Promise<{
    examined: number; removed: number; skipped: number; failed: number;
  }> {
    const candidates = await this.candidates(now);
    let removed = 0;
    let skipped = 0;
    let failed = 0;
    for (const candidate of candidates) {
      try {
        await this.deletion.deleteOwned(candidate.ownerId, candidate.guideId, candidate.assetId);
        removed++;
      } catch (error) {
        // Referenced, concurrent-deleted, or ownership-invalid entries must
        // not make the batch unsafe; storage problems remain retryable.
        if (error && typeof error === 'object' && 'getStatus' in error &&
          typeof error.getStatus === 'function') {
          const status = error.getStatus();
          if (status === 404 || status === 409) {
            skipped++;
            continue;
          }
        }
        failed++;
      }
    }
    return { examined: candidates.length, removed, skipped, failed };
  }
}
