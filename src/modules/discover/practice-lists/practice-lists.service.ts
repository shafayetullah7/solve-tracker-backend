import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import {
  practicePublications as publications,
  problems,
  problemTopics,
  topics,
  users,
  type PublishedProblem,
} from '../../../database/schema/index.js';
import { DiscoverSafetyService } from '../../discover-safety/discover-safety.service.js';
import { normalizeTopicName } from '../../topics/topic-name.js';
import { PeopleCopyService } from '../people/people-copy.service.js';
import { PeopleRepository } from '../people/people.repository.js';
import type {
  PracticeListQuery,
  PublishPracticeList,
} from '../schemas/practice-lists.schema.js';

const PAGE_SIZE = 20;
const PROBLEM_LIMIT = 500;
type Transaction = Parameters<
  Parameters<DatabaseService['db']['transaction']>[0]
>[0];

const cardColumns = {
  id: publications.id,
  title: publications.title,
  topicKey: publications.topicKey,
  description: publications.description,
  author: { name: users.name, handle: users.handle },
  problemCount: publications.problemCount,
  platforms: publications.platforms,
  // Keep PostgreSQL's microsecond precision in the page cursor.
  publishedAt: sql<string>`to_char(${publications.publishedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

function revision(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function canPublishLink({ url }: PublishedProblem) {
  const parsed = URL.parse(url);
  return (
    parsed &&
    (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
    !parsed.username &&
    !parsed.password
  );
}

function publicProblem({
  title,
  url,
  platformSlug,
  difficulty,
}: PublishedProblem) {
  return { title, url, platformSlug, difficulty };
}

@Injectable()
export class PracticeListsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly copyService: PeopleCopyService,
    private readonly people: PeopleRepository,
    private readonly safety: DiscoverSafetyService,
  ) {}

  async catalog(query: PracticeListQuery) {
    const [afterDate, afterId] = query.after?.split('~') ?? [];
    const db = this.database.db;
    const rows = await db
      .select(cardColumns)
      .from(publications)
      .innerJoin(users, eq(users.id, publications.authorId))
      .where(
        and(
          isNotNull(publications.publishedAt),
          query.topic
            ? eq(publications.topicKey, normalizeTopicName(query.topic))
            : undefined,
          query.author
            ? eq(users.handle, query.author.toLowerCase())
            : undefined,
          afterDate && afterId
            ? sql`(${publications.publishedAt}, ${publications.id}) < (${afterDate}::timestamptz, ${afterId}::uuid)`
            : undefined,
        ),
      )
      .orderBy(
        sql`${publications.publishedAt} desc nulls last`,
        sql`${publications.id} desc nulls last`,
      )
      .limit(PAGE_SIZE + 1);
    const items = rows.slice(0, PAGE_SIZE);
    const last = items.at(-1);
    const topicOptions = await db
      .selectDistinct({ topic: publications.topicKey })
      .from(publications)
      .where(isNotNull(publications.publishedAt))
      .orderBy(publications.topicKey)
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

  private async findPublished(id: string) {
    const [list] = await this.database.db
      .select({
        ...cardColumns,
        authorId: publications.authorId,
        problems: publications.problems,
      })
      .from(publications)
      .innerJoin(users, eq(users.id, publications.authorId))
      .where(and(eq(publications.id, id), isNotNull(publications.publishedAt)))
      .limit(1);
    if (!list)
      throw new NotFoundException('This practice list is unavailable.');
    const { authorId, problems: snapshot, ...card } = list;
    return {
      authorId,
      snapshot,
      card,
      revision: revision([card.title, card.description, snapshot]),
    };
  }

  async detail(id: string) {
    const list = await this.findPublished(id);
    return {
      ...list.card,
      problems: list.snapshot.map(publicProblem),
      revision: list.revision,
    };
  }

  async library(id: string, viewerId: string) {
    const list = await this.findPublished(id);
    await this.safety.assertNotBlocked(viewerId, list.authorId);
    const existing = await this.people.viewerNormalizedUrls(
      viewerId,
      list.snapshot.map((row) => row.normalizedUrl),
    );
    return {
      urls: list.snapshot
        .filter((row) => existing.has(row.normalizedUrl))
        .map((row) => row.url),
    };
  }

  async copy(id: string, viewerId: string, expectedRevision: string) {
    const list = await this.findPublished(id);
    await this.safety.assertNotBlocked(viewerId, list.authorId);
    if (list.revision !== expectedRevision) {
      throw new ConflictException(
        'This list changed. Reopen it before copying.',
      );
    }
    return {
      ...(await this.copyService.copyProblems(
        viewerId,
        {
          name: list.card.title,
          normalizedName: normalizeTopicName(list.card.title),
        },
        list.snapshot,
      )),
      topicName: list.card.title,
    };
  }

  private async draft(
    db: DatabaseService['db'] | Transaction,
    topicId: string,
    authorId: string,
  ) {
    const [source] = await db
      .select({
        name: topics.name,
        description: topics.description,
        topicKey: topics.normalizedName,
        author: { name: users.name, handle: users.handle },
        publishedId: publications.id,
        publishedAt: publications.publishedAt,
        publishedDescription: publications.description,
        publishedTopic: publications.topicKey,
      })
      .from(topics)
      .innerJoin(users, eq(topics.userId, users.id))
      .leftJoin(publications, eq(publications.topicId, topics.id))
      .where(and(eq(topics.id, topicId), eq(topics.userId, authorId)));
    if (!source) throw new NotFoundException('Topic not found.');

    const snapshot = await db
      .select({
        id: problems.id,
        title: problems.title,
        url: problems.url,
        normalizedUrl: problems.normalizedUrl,
        platformSlug: problems.platformSlug,
        platformProblemId: problems.platformProblemId,
        difficulty: problems.difficulty,
        rating: problems.rating,
      })
      .from(problemTopics)
      .innerJoin(problems, eq(problems.id, problemTopics.problemId))
      .where(
        and(eq(problemTopics.topicId, topicId), eq(problems.userId, authorId)),
      )
      .orderBy(problems.title, problems.id)
      .limit(PROBLEM_LIMIT + 1);
    return {
      source,
      snapshot,
      revision: revision([
        source.name,
        source.topicKey,
        source.author,
        snapshot,
      ]),
    };
  }

  async preview(topicId: string, authorId: string) {
    const draft = await this.draft(this.database.db, topicId, authorId);
    return {
      title: draft.source.name,
      description:
        draft.source.publishedDescription ?? draft.source.description,
      author: draft.source.author,
      topic: draft.source.publishedTopic ?? draft.source.name,
      problems: draft.snapshot.slice(0, PROBLEM_LIMIT).map(publicProblem),
      tooManyProblems: draft.snapshot.length > PROBLEM_LIMIT,
      hasInvalidLinks: draft.snapshot.some(
        (problem) => !canPublishLink(problem),
      ),
      revision: draft.revision,
      publishedId: draft.source.publishedAt ? draft.source.publishedId : null,
    };
  }

  async publish(topicId: string, authorId: string, input: PublishPracticeList) {
    return this.database.db.transaction(async (tx) => {
      const [owned] = await tx
        .select({ id: topics.id })
        .from(topics)
        .where(and(eq(topics.id, topicId), eq(topics.userId, authorId)))
        .for('update');
      if (!owned) throw new NotFoundException('Topic not found.');
      const {
        source,
        snapshot,
        revision: currentRevision,
      } = await this.draft(tx, topicId, authorId);
      if (input.revision !== currentRevision) {
        throw new ConflictException(
          'This topic changed. Refresh the preview before publishing.',
        );
      }
      if (snapshot.length > PROBLEM_LIMIT)
        throw new UnprocessableEntityException(
          `Practice lists can include up to ${PROBLEM_LIMIT} problems.`,
        );
      if (snapshot.some((problem) => !canPublishLink(problem))) {
        throw new UnprocessableEntityException(
          'Remove links containing credentials before publishing.',
        );
      }
      if (!snapshot.length)
        throw new UnprocessableEntityException(
          'Add a problem before publishing.',
        );
      const values = {
        title: source.name,
        topicKey: normalizeTopicName(input.topic),
        description: input.description,
        problems: snapshot,
        problemCount: snapshot.length,
        platforms: Array.from(
          new Set(snapshot.map(({ platformSlug }) => platformSlug)),
        ),
        publishedAt: source.publishedAt ?? new Date(),
      };
      const [publication] = await tx
        .insert(publications)
        .values({ topicId, authorId, ...values })
        .onConflictDoUpdate({ target: publications.topicId, set: values })
        .returning({ id: publications.id });
      if (!publication) throw new Error('Publication was not persisted.');
      return publication;
    });
  }

  async unpublish(topicId: string, authorId: string) {
    await this.database.db.transaction(async (tx) => {
      const [owned] = await tx
        .select({ id: topics.id })
        .from(topics)
        .where(and(eq(topics.id, topicId), eq(topics.userId, authorId)))
        .for('update');
      if (!owned) throw new NotFoundException('Topic not found.');
      await tx
        .update(publications)
        .set({ publishedAt: null })
        .where(
          and(
            eq(publications.topicId, topicId),
            eq(publications.authorId, authorId),
          ),
        );
    });
  }
}
