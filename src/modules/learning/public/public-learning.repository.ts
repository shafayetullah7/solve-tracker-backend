import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, ilike, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { escapeIlikePattern } from '../../../common/ilike-escape.js';
import { DatabaseService } from '../../../database/database.service.js';
import {
  learningAssessments, learningBlocks, learningGuides, learningMediaLinks, learningNodes,
  learningQuestions, media, users,
} from '../../../database/schema/index.js';
import { mediaResourceType } from '../../../database/schema/media/media-resource-type.enum.js';
import { practiceVisibility } from '../../../database/schema/users/practice-visibility.enum.js';
import { MAX_NODES } from '../guides/learning-hierarchy.js';
import type { PublicGuideCatalogQuery } from '../schemas/public-learning.schema.js';

/** Published and still active; the table check keeps the three in step. */
const isPublic = and(
  isNotNull(learningGuides.publishedAt),
  isNull(learningGuides.archivedAt),
  isNull(learningGuides.deletedAt),
);

const guideCard = {
  id: learningGuides.id,
  title: learningGuides.title,
  description: learningGuides.description,
  publishedAt: learningGuides.publishedAt,
  updatedAt: learningGuides.updatedAt,
  author: {
    name: users.name,
    handle: users.handle,
    // Same rule as the public profile page (/public/people/:handle), so a
    // reader is only offered a profile link that opens.
    profileVisible: sql<boolean>`(${users.publicWeb} and ${users.practiceVisibility} <> ${practiceVisibility.Private})`.mapWith(Boolean),
  },
};

@Injectable()
export class PublicLearningRepository {
  constructor(private readonly database: DatabaseService) {}

  async listGuides(query: PublicGuideCatalogQuery, limit: number) {
    const [date, id] = query.after?.split('~') ?? [];
    const pattern = query.q ? escapeIlikePattern(query.q) : undefined;
    return this.database.db.select(guideCard).from(learningGuides)
      .innerJoin(users, eq(users.id, learningGuides.ownerId))
      .where(and(
        isPublic,
        query.author ? eq(sql`lower(${users.handle})`, query.author.toLowerCase()) : undefined,
        pattern ? or(ilike(learningGuides.title, pattern), ilike(learningGuides.description, pattern)) : undefined,
        date && id
          ? sql`(${learningGuides.publishedAt}, ${learningGuides.id}) < (${date}::timestamptz, ${id}::uuid)`
          : undefined,
      ))
      // Matches learning_guides_public_catalog_idx (DESC NULLS LAST).
      .orderBy(sql`${learningGuides.publishedAt} desc nulls last`, sql`${learningGuides.id} desc nulls last`)
      .limit(limit);
  }

  /**
   * Readable lessons per guide: steps with content and no draft or deleted
   * ancestor. Walks each guide's tree from its roots in one statement.
   */
  async countLessons(guideIds: readonly string[]): Promise<Map<string, number>> {
    if (!guideIds.length) return new Map();
    const ids = sql.join(guideIds.map((id) => sql`${id}::uuid`), sql`, `);
    const result = await this.database.db.execute<{ guide_id: string; lessons: number }>(sql`
      with recursive visible as (
        select n.id, n.guide_id from learning_nodes n
        where n.guide_id in (${ids}) and n.parent_id is null and n.deleted_at is null and not n.draft
        union all
        select c.id, c.guide_id from learning_nodes c
        join visible v on c.guide_id = v.guide_id and c.parent_id = v.id
        where c.deleted_at is null and not c.draft
      )
      select v.guide_id, count(*)::int as lessons from visible v
      where exists (select 1 from learning_blocks b where b.guide_id = v.guide_id and b.node_id = v.id)
      group by v.guide_id`);
    return new Map(result.rows.map((row) => [row.guide_id, Number(row.lessons)]));
  }

  async findGuide(guideId: string) {
    const [row] = await this.database.db.select(guideCard).from(learningGuides)
      .innerJoin(users, eq(users.id, learningGuides.ownerId))
      .where(and(eq(learningGuides.id, guideId), isPublic));
    return row;
  }

  async findNodes(guideId: string) {
    return this.database.db.select({
      id: learningNodes.id,
      parentId: learningNodes.parentId,
      position: learningNodes.position,
      title: learningNodes.title,
      draft: learningNodes.draft,
      blockCount: count(learningBlocks.id),
    }).from(learningNodes)
      .leftJoin(learningBlocks, and(
        eq(learningBlocks.guideId, learningNodes.guideId),
        eq(learningBlocks.nodeId, learningNodes.id),
      ))
      .where(and(eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt)))
      .groupBy(learningNodes.id)
      .limit(MAX_NODES + 1);
  }

  async findBlocks(guideId: string, nodeId: string) {
    return this.database.db.select({
      id: learningBlocks.id, type: learningBlocks.type, payload: learningBlocks.payload,
    }).from(learningBlocks)
      .where(and(eq(learningBlocks.guideId, guideId), eq(learningBlocks.nodeId, nodeId)))
      .orderBy(asc(learningBlocks.position));
  }

  /** Active questions of published, unarchived assessments only. */
  async findPublishedQuestions(guideId: string, assessmentIds: readonly string[]) {
    if (!assessmentIds.length) return [];
    return this.database.db.select({
      assessmentId: learningAssessments.id,
      title: learningAssessments.title,
      kind: learningQuestions.kind,
      prompt: learningQuestions.prompt,
      points: learningQuestions.points,
    }).from(learningAssessments)
      .innerJoin(learningQuestions, and(
        eq(learningQuestions.assessmentId, learningAssessments.id),
        eq(learningQuestions.revisionId, learningAssessments.activeRevisionId),
      ))
      .where(and(
        eq(learningAssessments.guideId, guideId),
        inArray(learningAssessments.id, [...assessmentIds]),
        isNull(learningAssessments.archivedAt),
      ))
      .orderBy(learningAssessments.id, learningQuestions.position);
  }

  /** Image links whose media still belongs to the guide author. */
  async findImages(guideId: string, blockIds: readonly string[]) {
    if (!blockIds.length) return [];
    return this.database.db.select({
      blockId: learningMediaLinks.blockId,
      nodeId: learningBlocks.nodeId,
      mediaId: media.id,
      publicId: media.publicId,
      extension: media.extension,
    }).from(learningMediaLinks)
      .innerJoin(learningBlocks, and(
        eq(learningBlocks.guideId, learningMediaLinks.guideId),
        eq(learningBlocks.id, learningMediaLinks.blockId),
      ))
      .innerJoin(learningGuides, eq(learningGuides.id, learningMediaLinks.guideId))
      .innerJoin(media, and(eq(media.id, learningMediaLinks.mediaId), eq(media.userId, learningGuides.ownerId)))
      .where(and(
        eq(learningMediaLinks.guideId, guideId),
        inArray(learningMediaLinks.blockId, [...blockIds]),
        eq(media.provider, 'cloudinary'),
        eq(media.resourceType, mediaResourceType.Image),
      ));
  }
}
