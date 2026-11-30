import { Injectable } from '@nestjs/common';
import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { learningGuides, learningImageAssets } from '../../database/schema/index.js';
import { LearningImageDeletionService } from './learning-image-deletion.service.js';
import { LearningPrivateImageStore } from './learning-private-image-store.js';

const MIN_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_PER_RUN = 100;

/**
 * Manual/maintenance-only audit and pending-deletion retry. Does not start a
 * timer, expose a public endpoint, or delete any untracked filesystem object.
 *
 * A storage object absent from DB may be from an in-flight transaction or a
 * purged guide. Report it for review; never guess which one.
 */
@Injectable()
export class LearningImageReconciliationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly storage: LearningPrivateImageStore,
    private readonly deletion: LearningImageDeletionService,
  ) {}

  async audit(now = new Date()): Promise<{
    registered: number;
    storageFiles: number;
    untrackedKeys: string[];
    missingKeys: string[];
    staleUntrackedKeys: string[];
    pendingDeletions: number;
  }> {
    const [rows, files] = await Promise.all([
      this.database.db.select({
        storageKey: learningImageAssets.storageKey,
        deletingAt: learningImageAssets.deletingAt,
      }).from(learningImageAssets),
      this.storage.inventory(),
    ]);
    const registered = new Set(rows.map(row => row.storageKey));
    const onDisk = new Set(files.map(file => file.storageKey));
    const cutoff = now.getTime() - MIN_AGE_MS;
    return {
      registered: rows.length,
      storageFiles: files.length,
      untrackedKeys: files.filter(file => !registered.has(file.storageKey))
        .map(file => file.storageKey),
      missingKeys: rows.filter(row => !onDisk.has(row.storageKey))
        .map(row => row.storageKey),
      staleUntrackedKeys: files.filter(file =>
        !registered.has(file.storageKey) && file.modifiedAt.getTime() <= cutoff,
      ).map(file => file.storageKey),
      pendingDeletions: rows.filter(row => row.deletingAt !== null).length,
    };
  }

  /**
   * Retry only deletion records already marked by the owner-locked deletion
   * transaction. All other files, including old untracked objects, remain
   * untouched until a separate reviewed hard-purge procedure exists.
   */
  async retryPending(now = new Date()): Promise<{
    examined: number;
    removed: number;
    failed: number;
  }> {
    const cutoff = new Date(now.getTime() - MIN_AGE_MS);
    const pending = await this.database.db.select({
      assetId: learningImageAssets.id,
      guideId: learningImageAssets.guideId,
      ownerId: learningGuides.ownerId,
    }).from(learningImageAssets).innerJoin(learningGuides,
      eq(learningGuides.id, learningImageAssets.guideId))
      .where(and(
        isNotNull(learningImageAssets.deletingAt),
        lte(learningImageAssets.deletingAt, cutoff),
      )).limit(MAX_PENDING_PER_RUN);
    let removed = 0;
    let failed = 0;
    for (const asset of pending) {
      try {
        await this.deletion.deleteOwned(asset.ownerId, asset.guideId, asset.assetId);
        removed++;
      } catch {
        failed++;
      }
    }
    return { examined: pending.length, removed, failed };
  }
}
