import { Injectable } from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { learningMediaLinks, media, studyGuidePublicationImages } from '../../database/schema/index.js';
import type { MediaRecord, NewMediaRecord } from '../../database/schema/media/media.table.js';

@Injectable()
export class MediaRepository {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async insert(values: NewMediaRecord): Promise<MediaRecord> {
    const now = new Date();
    return (
      await this.db
        .insert(media)
        .values({
          ...values,
          createdAt: values.createdAt ?? now,
          updatedAt: values.updatedAt ?? now,
        })
        .returning()
    )[0]!;
  }

  /**
   * Read-only discovery for future orphan cleanup. A media row with
   * usage_count=0 is NOT necessarily an orphan: study-guide references are
   * tracked separately and do not increment the gallery/avatar slot count.
   *
   * The NOT EXISTS condition is evaluated by PostgreSQL; callers must
   * recheck references under a lock before any actual deletion. This method
   * deliberately performs no Cloudinary calls or destructive operations.
   */
  async listUnreferencedCandidates(olderThan: Date, limit = 100): Promise<MediaRecord[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new RangeError('Orphan candidate limit must be between 1 and 100.');
    return this.db.select().from(media).where(and(
      eq(media.usageCount, 0),
      lt(media.createdAt, olderThan),
      sql`not exists (
        select 1 from ${learningMediaLinks}
        where ${learningMediaLinks.mediaId} = ${media.id}
      )`,
      sql`not exists (
        select 1 from ${studyGuidePublicationImages}
        where ${studyGuidePublicationImages.mediaId} = ${media.id}
      )`,
    )).orderBy(media.createdAt, media.id).limit(limit);
  }

  async findOwned(userId: string, mediaId: string): Promise<MediaRecord | undefined> {
    return (
      await this.db
        .select()
        .from(media)
        .where(and(eq(media.id, mediaId), eq(media.userId, userId)))
        .limit(1)
    )[0];
  }
}