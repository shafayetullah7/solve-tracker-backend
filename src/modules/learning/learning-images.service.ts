import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { learningGuides, learningImageAssets } from '../../database/schema/index.js';
import { learningError } from './learning.errors.js';
import { LEARNING_IMAGE_MIME_TYPES, type LearningImageMimeType } from './learning-image-policy.js';
import { LearningPrivateImageStore } from './learning-private-image-store.js';

@Injectable()
export class LearningImagesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly storage: LearningPrivateImageStore,
  ) {}

  async readOwned(ownerId: string, guideId: string, assetId: string): Promise<{
    bytes: Buffer;
    mimeType: LearningImageMimeType;
  }> {
    const [record] = await this.database.db.select({
      storageKey: learningImageAssets.storageKey,
      byteSize: learningImageAssets.byteSize,
      sha256: learningImageAssets.sha256,
      mimeType: learningImageAssets.mimeType,
    }).from(learningImageAssets)
      .innerJoin(learningGuides, and(
        eq(learningGuides.id, learningImageAssets.guideId),
        eq(learningGuides.ownerId, ownerId),
        isNull(learningGuides.deletedAt),
      ))
      .where(and(
        eq(learningImageAssets.guideId, guideId),
        eq(learningImageAssets.id, assetId),
        isNull(learningImageAssets.deletingAt),
      )).limit(1);
    if (!record || !LEARNING_IMAGE_MIME_TYPES.some(mime => mime === record.mimeType))
      throw learningError(404, 'NOT_FOUND', 'Image was not found.');
    try {
      const mimeType = record.mimeType as LearningImageMimeType;
      const bytes = await this.storage.getVerified(record.storageKey, {
        mimeType, byteSize: record.byteSize, sha256: record.sha256,
      });
      return { bytes, mimeType };
    } catch {
      // Never reveal storage paths or private provider details.
      throw learningError(503, 'LEARNING_IMAGE_UNAVAILABLE', 'Image is temporarily unavailable.');
    }
  }
}
