import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import {
  learningGuides as guides,
  learningNodes as nodes,
  learningOutlinePublications as outlines,
  users,
} from '../../../database/schema/index.js';
import { normalizeTopicName } from '../../topics/topic-name.js';
import type { PublishLearningOutline } from '../schemas/learning-outlines.schema.js';
import type { PracticeListQuery } from '../schemas/practice-lists.schema.js';

const PAGE_SIZE = 20;
const publicOutline = and(
  isNotNull(outlines.publishedAt),
  isNull(guides.deletedAt),
);
const cardColumns = {
  id: outlines.id,
  title: outlines.title,
  topicKey: outlines.topicKey,
  goal: outlines.goal,
  author: { name: users.name, handle: users.handle },
  publishedAt: sql<string>`to_char(${outlines.publishedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

@Injectable()
export class LearningOutlinesService {
  constructor(private readonly database: DatabaseService) {}

  async catalog(query: PracticeListQuery) {
    const [date, id] = query.after?.split('~') ?? [];
    const db = this.database.db;
    const rows = await db
      .select({
        ...cardColumns,
        milestonePreview: sql<
          string[]
        >`jsonb_path_query_array(${outlines.milestones}, '$[0 to 1]')`,
      })
      .from(outlines)
      .innerJoin(guides, eq(outlines.guideId, guides.id))
      .innerJoin(users, eq(outlines.authorId, users.id))
      .where(
        and(
          publicOutline,
          query.topic
            ? eq(outlines.topicKey, normalizeTopicName(query.topic))
            : undefined,
          query.author
            ? eq(users.handle, query.author.toLowerCase())
            : undefined,
          date && id
            ? sql`(${outlines.publishedAt}, ${outlines.id}) < (${date}::timestamptz, ${id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(
        sql`${outlines.publishedAt} desc nulls last`,
        sql`${outlines.id} desc nulls last`,
      )
      .limit(PAGE_SIZE + 1);
    const items = rows.slice(0, PAGE_SIZE);
    const last = items.at(-1);
    const topicOptions = await db
      .selectDistinct({ topic: outlines.topicKey })
      .from(outlines)
      .innerJoin(guides, eq(outlines.guideId, guides.id))
      .where(publicOutline)
      .orderBy(outlines.topicKey)
      .limit(40);
    return {
      items,
      next:
        rows.length > PAGE_SIZE && last
          ? `${last.publishedAt}~${last.id}`
          : null,
      topics: topicOptions.map(({ topic }) => topic),
    };
  }

  async detail(id: string) {
    const [outline] = await this.database.db
      .select({
        ...cardColumns,
        milestones: outlines.milestones,
        resources: outlines.resources,
      })
      .from(outlines)
      .innerJoin(guides, eq(outlines.guideId, guides.id))
      .innerJoin(users, eq(outlines.authorId, users.id))
      .where(and(eq(outlines.id, id), publicOutline))
      .limit(1);
    if (!outline)
      throw new NotFoundException('This learning outline is unavailable.');
    return outline;
  }

  async editor(guideId: string, ownerId: string) {
    const [row] = await this.database.db
      .select({
        author: { name: users.name, handle: users.handle },
        outline: {
          id: outlines.id,
          title: outlines.title,
          goal: outlines.goal,
          topic: outlines.topicKey,
          milestoneIds: outlines.milestoneIds,
          resources: outlines.resources,
          publishedAt: outlines.publishedAt,
        },
      })
      .from(guides)
      .innerJoin(users, eq(guides.ownerId, users.id))
      .leftJoin(outlines, eq(outlines.guideId, guides.id))
      .where(
        and(
          eq(guides.id, guideId),
          eq(guides.ownerId, ownerId),
          isNull(guides.deletedAt),
        ),
      );
    if (!row) throw new NotFoundException('Guide not found.');
    const saved = row.outline;
    return {
      author: row.author,
      publishedId: saved?.publishedAt ? saved.id : null,
      previous: saved
        ? {
            title: saved.title,
            goal: saved.goal,
            topic: saved.topic,
            milestoneIds: saved.milestoneIds,
            resources: saved.resources,
          }
        : null,
    };
  }

  async publish(
    guideId: string,
    ownerId: string,
    input: PublishLearningOutline,
  ) {
    return this.database.db.transaction(async (tx) => {
      const [guide] = await tx
        .select({ revision: guides.structureRevision })
        .from(guides)
        .where(
          and(
            eq(guides.id, guideId),
            eq(guides.ownerId, ownerId),
            isNull(guides.deletedAt),
          ),
        )
        .for('update');
      if (!guide) throw new NotFoundException('Guide not found.');
      if (guide.revision.toString() !== input.expectedStructureRevision)
        throw new ConflictException(
          'The guide changed. Reload it and review the outline again.',
        );
      const steps = await tx
        .select({ id: nodes.id, title: nodes.title })
        .from(nodes)
        .where(
          and(
            eq(nodes.guideId, guideId),
            isNull(nodes.deletedAt),
            inArray(nodes.id, input.milestoneIds),
          ),
        );
      const titles = new Map(steps.map((step) => [step.id, step.title]));
      const milestones = input.milestoneIds.map((id) => {
        const title = titles.get(id);
        if (title === undefined)
          throw new ConflictException(
            'A selected milestone is no longer available.',
          );
        return title;
      });
      const [existing] = await tx
        .select({ publishedAt: outlines.publishedAt })
        .from(outlines)
        .where(eq(outlines.guideId, guideId));
      const snapshot = {
        title: input.title,
        goal: input.goal,
        topicKey: normalizeTopicName(input.topic),
        milestoneIds: input.milestoneIds,
        milestones,
        resources: input.resources,
        publishedAt: existing?.publishedAt ?? new Date(),
      };
      const [saved] = await tx
        .insert(outlines)
        .values({ guideId, authorId: ownerId, ...snapshot })
        .onConflictDoUpdate({ target: outlines.guideId, set: snapshot })
        .returning({ id: outlines.id });
      if (!saved) throw new Error('The learning outline was not saved.');
      return saved;
    });
  }

  async unpublish(guideId: string, ownerId: string) {
    await this.database.db.transaction(async (tx) => {
      const [guide] = await tx
        .select({ id: guides.id })
        .from(guides)
        .where(
          and(
            eq(guides.id, guideId),
            eq(guides.ownerId, ownerId),
            isNull(guides.deletedAt),
          ),
        )
        .for('update');
      if (!guide) throw new NotFoundException('Guide not found.');
      await tx
        .update(outlines)
        .set({ publishedAt: null })
        .where(
          and(eq(outlines.guideId, guideId), eq(outlines.authorId, ownerId)),
        );
    });
  }
}
