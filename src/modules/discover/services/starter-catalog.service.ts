import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import { practiceVisibility, users } from '../../../database/schema/index.js';
import {
  STARTER_EMAIL,
  STARTER_HANDLE,
  STARTER_LISTS,
} from '../../../database/seed/starter-lists.data.js';
import { DiscoverSafetyService } from '../../discover-safety/discover-safety.service.js';
import { normalizeTopicName } from '../../topics/topic-name.js';
import { discoverError } from '../discover.errors.js';
import { PeopleCopyService } from '../people/people-copy.service.js';
import { PeopleRepository } from '../people/people.repository.js';

@Injectable()
export class StarterCatalogService {
  constructor(
    private readonly database: DatabaseService,
    private readonly people: PeopleRepository,
    private readonly copyService: PeopleCopyService,
    private readonly safety: DiscoverSafetyService,
  ) {}

  private async publishedLists() {
    const [owner] = await this.database.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.email, STARTER_EMAIL),
          eq(users.handle, STARTER_HANDLE),
          eq(users.practiceVisibility, practiceVisibility.Topics),
        ),
      )
      .limit(1);
    if (!owner) return [];

    const board = await this.people.loadTopicBoard(owner.id);
    return STARTER_LISTS.flatMap(({ slug, name }) => {
      const topic = board.find(
        (row) => row.normalizedName === normalizeTopicName(name),
      );
      if (!topic?.isPublic || !topic.total || topic.total > 500) return [];
      return [
        {
          ownerId: owner.id,
          topicId: topic.id,
          summary: {
            slug,
            name: topic.name,
            description: topic.description,
            total: topic.total,
          },
        },
      ];
    });
  }

  private async resolve(slug: string) {
    const list = (await this.publishedLists()).find(
      ({ summary }) => summary.slug === slug,
    );
    if (!list)
      throw discoverError(
        404,
        'STARTER_LIST_NOT_FOUND',
        'This starter list is unavailable.',
      );
    return list;
  }

  private async loadProblems(
    list: Awaited<ReturnType<StarterCatalogService['resolve']>>,
  ) {
    const { items, total } = await this.people.listPublicTopicProblems({
      subjectUserId: list.ownerId,
      topicId: list.topicId,
      page: 1,
      pageSize: 500,
    });
    if (!items.length || items.length !== total)
      throw discoverError(
        404,
        'STARTER_LIST_NOT_FOUND',
        'This starter list is unavailable.',
      );
    return items;
  }

  async catalog() {
    return {
      items: (await this.publishedLists()).map(({ summary }) => summary),
    };
  }

  async detail(slug: string) {
    const list = await this.resolve(slug);
    const rows = await this.loadProblems(list);
    return {
      ...list.summary,
      total: rows.length,
      problems: rows.map(({ title, url, platformSlug, difficulty }) => ({
        title,
        url,
        platformSlug,
        difficulty,
      })),
    };
  }

  async library(slug: string, viewerId: string) {
    const list = await this.resolve(slug);
    await this.safety.assertNotBlocked(viewerId, list.ownerId);
    const rows = await this.loadProblems(list);
    const existing = await this.people.viewerNormalizedUrls(
      viewerId,
      rows.map((row) => row.normalizedUrl),
    );
    return {
      urls: rows
        .filter((row) => existing.has(row.normalizedUrl))
        .map((row) => row.url),
    };
  }

  async copy(slug: string, viewerId: string) {
    const list = await this.resolve(slug);
    return this.copyService.copyPublicTopic(
      STARTER_HANDLE,
      list.topicId,
      viewerId,
    );
  }
}
