import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import {
  problemTopics,
  problems,
  topics,
} from '../../../database/schema/index.js';
import { DiscoverCountersService } from '../services/discover-counters.service.js';
import { profileNotFound } from '../discover.errors.js';
import { DiscoverSubjectRepository } from '../discover-subject.repository.js';
import {
  PeopleRepository,
  type PublicTopicProblemRow,
} from './people.repository.js';
import { DiscoverSafetyService } from '../../discover-safety/discover-safety.service.js';
@Injectable()
export class PeopleCopyService {
  constructor(
    private readonly database: DatabaseService,
    private readonly subjects: DiscoverSubjectRepository,
    private readonly people: PeopleRepository,
    private readonly counters: DiscoverCountersService,
    private readonly safety: DiscoverSafetyService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async copyPublicTopic(
    handle: string,
    sourceTopicId: string,
    viewerId: string,
  ): Promise<{
    topicId: string;
    topicName: string;
    added: number;
    linked: number;
  }> {
    const subject = await this.subjects.findByHandle(handle);
    if (!subject || subject.visibility !== 'topics') throw profileNotFound();
    await this.safety.assertNotBlocked(viewerId, subject.userId);

    const source = await this.people.findPublicTopic(
      subject.userId,
      sourceTopicId,
    );
    if (!source) throw profileNotFound();

    const { items } = await this.people.listPublicTopicProblems({
      subjectUserId: subject.userId,
      topicId: sourceTopicId,
      page: 1,
      pageSize: 500,
    });

    const result = await this.copyProblems(viewerId, source, items);

    await this.counters.recordTopicCopy(
      viewerId,
      subject.userId,
      sourceTopicId,
    );

    return {
      ...result,
      topicName: source.name,
    };
  }

  async copyProblems(
    viewerId: string,
    source: { name: string; normalizedName: string },
    items: Omit<PublicTopicProblemRow, 'status'>[],
  ) {
    return this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(topics)
        .values({
          userId: viewerId,
          name: source.name,
          normalizedName: source.normalizedName,
        })
        .onConflictDoNothing({ target: [topics.userId, topics.normalizedName] })
        .returning({ id: topics.id });
      const target =
        created ??
        (
          await tx
            .select({ id: topics.id })
            .from(topics)
            .where(
              and(
                eq(topics.userId, viewerId),
                eq(topics.normalizedName, source.normalizedName),
              ),
            )
            .for('key share')
            .limit(1)
        )[0];
      if (!target) throw profileNotFound();
      if (!items.length) return { topicId: target.id, added: 0, linked: 0 };

      // Use a consistent URL order when copies of overlapping lists race.
      const ordered = [...items].sort((left, right) =>
        left.normalizedUrl.localeCompare(right.normalizedUrl),
      );
      const inserted = await tx
        .insert(problems)
        .values(
          ordered.map(
            ({
              title,
              url,
              normalizedUrl,
              platformSlug,
              platformProblemId,
              difficulty,
              rating,
            }) => ({
              title,
              url,
              normalizedUrl,
              platformSlug,
              platformProblemId,
              difficulty,
              rating,
              userId: viewerId,
            }),
          ),
        )
        .onConflictDoNothing({
          target: [problems.userId, problems.normalizedUrl],
        })
        .returning({ id: problems.id });
      const library = await tx
        .select({ id: problems.id })
        .from(problems)
        .where(
          and(
            eq(problems.userId, viewerId),
            inArray(
              problems.normalizedUrl,
              ordered.map((row) => row.normalizedUrl),
            ),
          ),
        )
        .orderBy(problems.normalizedUrl)
        .for('key share');
      if (library.length !== ordered.length) throw profileNotFound();

      await tx
        .insert(problemTopics)
        .values(
          library.map(({ id }) => ({ problemId: id, topicId: target.id })),
        )
        .onConflictDoNothing();
      return {
        topicId: target.id,
        added: inserted.length,
        linked: library.length - inserted.length,
      };
    });
  }
}
