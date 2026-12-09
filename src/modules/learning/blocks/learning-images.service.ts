import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import { learningGuides, learningMediaLinks, media } from '../../../database/schema/index.js';
import { MediaService } from '../../media/services/media.service.js';
import { learningError } from '../learning.errors.js';

/** Resolve only Cloudinary media currently referenced by an owned guide. */
@Injectable()
export class LearningImagesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sharedMedia: MediaService,
  ) {}

  async deliveryUrlOwned(ownerId: string, guideId: string, mediaId: string): Promise<string> {
    const [record] = await this.database.db.select({
      publicId: media.publicId,
      extension: media.extension,
    }).from(learningMediaLinks)
      .innerJoin(learningGuides, and(
        eq(learningGuides.id, learningMediaLinks.guideId),
        eq(learningGuides.ownerId, ownerId),
        isNull(learningGuides.deletedAt),
      ))
      .innerJoin(media, and(
        eq(media.id, learningMediaLinks.mediaId),
        eq(media.userId, ownerId),
        eq(media.provider, 'cloudinary'),
        eq(media.resourceType, 'image'),
      ))
      .where(and(
        eq(learningMediaLinks.guideId, guideId),
        eq(learningMediaLinks.mediaId, mediaId),
      )).limit(1);
    if (!record) throw learningError(404, 'NOT_FOUND', 'Image was not found.');
    return this.sharedMedia.deliveryUrl(record.publicId, record.extension);
  }
}
