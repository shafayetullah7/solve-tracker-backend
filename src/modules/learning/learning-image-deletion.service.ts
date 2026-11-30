import { Injectable } from '@nestjs/common';
import { and, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { UserLockRepository } from '../../database/user-lock.repository.js';
import { learningBlocks, learningGuides, learningImageAssets } from '../../database/schema/index.js';
import { learningBlockType } from '../../database/schema/learning/learning-block-type.enum.js';
import { learningError } from './learning.errors.js';
import { LearningPrivateImageStore } from './learning-private-image-store.js';

/**
 * Explicit deletion is a two-stage operation:
 * 1. Under the owner's row lock, ensure no authored block references the asset
 *    (including soft-deleted/recoverable nodes), then mark pending deletion.
 * 2. Remove the private object and finalize the DB row removal.
 *
 * If storage fails, the pending row and storage key remain available for retry.
 */
@Injectable()
export class LearningImageDeletionService {
  constructor(
    private readonly owners: UserLockRepository,
    private readonly storage: LearningPrivateImageStore,
  ) {}

  async deleteOwned(ownerId: string, guideId: string, assetId: string): Promise<{ deleted: true }> {
    const pending = await this.owners.withLockedUser(ownerId, async (tx) => {
      const [guide] = await tx.select({ id: learningGuides.id })
        .from(learningGuides).where(and(
          eq(learningGuides.id, guideId),
          eq(learningGuides.ownerId, ownerId),
        )).limit(1);
      if (!guide) throw learningError(404, 'NOT_FOUND', 'Image was not found.');

      const [asset] = await tx.select({
        id: learningImageAssets.id,
        storageKey: learningImageAssets.storageKey,
        deletingAt: learningImageAssets.deletingAt,
      }).from(learningImageAssets).where(and(
        eq(learningImageAssets.id, assetId),
        eq(learningImageAssets.guideId, guideId),
      )).limit(1);
      if (!asset) throw learningError(404, 'NOT_FOUND', 'Image was not found.');

      if (!asset.deletingAt) {
        // Include content in soft-deleted nodes: it can still be restored.
        // Content replacement and node copy use the same owner lock.
        const [usage] = await tx.select({ total: count() }).from(learningBlocks)
          .where(and(
            eq(learningBlocks.guideId, guideId),
            eq(learningBlocks.type, learningBlockType.Image),
            sql`${learningBlocks.payload}->>'assetId' = ${assetId}`,
          ));
        if ((usage?.total ?? 0) > 0)
          throw learningError(409, 'LEARNING_IMAGE_IN_USE',
            'Remove this image from all steps, including recoverable steps, before deleting it.');
        await tx.update(learningImageAssets).set({ deletingAt: new Date() })
          .where(and(
            eq(learningImageAssets.id, assetId),
            eq(learningImageAssets.guideId, guideId),
            isNull(learningImageAssets.deletingAt),
          ));
      }
      return { storageKey: asset.storageKey };
    });
    if (!pending) throw learningError(404, 'NOT_FOUND', 'Image was not found.');

    try {
      await this.storage.delete(pending.storageKey);
    } catch (error) {
      // A previous attempt may have removed the file but failed to finalize.
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'))
        throw learningError(503, 'LEARNING_IMAGE_UNAVAILABLE', 'Image cleanup is temporarily unavailable.');
    }
    // Preserve the pending row if this transaction fails so cleanup can retry.
    const finalized = await this.owners.withLockedUser(ownerId, async (tx) => {
      await tx.delete(learningImageAssets).where(and(
        eq(learningImageAssets.id, assetId),
        eq(learningImageAssets.guideId, guideId),
        isNotNull(learningImageAssets.deletingAt),
      ));
      return true;
    });
    if (!finalized)
      throw learningError(503, 'LEARNING_IMAGE_UNAVAILABLE', 'Image cleanup is temporarily unavailable.');
    return { deleted: true };
  }
}
