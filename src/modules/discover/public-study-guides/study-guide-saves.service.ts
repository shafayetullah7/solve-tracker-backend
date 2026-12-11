import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import {
  studyGuidePublications as publications,
  studyGuidePublicationLessons as lessons,
  studyGuideSaves as saves,
  users,
  type PublicCurriculumNode,
} from '../../../database/schema/index.js';
import type { StudyGuideProgressInput } from '../schemas/study-guide-saves.schema.js';

type Db = DatabaseService['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Progress = Pick<typeof saves.$inferSelect, 'completedLessonIds' | 'resumeLessonId'>;

const pageSize = 20;

function progressFor(curriculum: PublicCurriculumNode[], row?: Progress) {
  const currentIds = new Set(curriculum.map((lesson) => lesson.id));
  const resume = row?.resumeLessonId ?? null;
  return {
    saved: Boolean(row),
    completedLessonIds: row?.completedLessonIds.filter((id) => currentIds.has(id)) ?? [],
    resumeLessonId: resume && currentIds.has(resume) ? resume : null,
  };
}

@Injectable()
export class StudyGuideSavesService {
  constructor(private readonly database: DatabaseService) {}

  private ownedSave(userId: string, publicationId: string) {
    return and(eq(saves.userId, userId), eq(saves.publicationId, publicationId));
  }

  private async lockPublication(tx: Tx, publicationId: string) {
    const [publication] = await tx.select({ curriculum: publications.curriculum }).from(publications)
      .where(and(eq(publications.id, publicationId), isNotNull(publications.publishedAt)))
      .for('share');
    if (!publication) throw new NotFoundException('Published guide was not found.');
    return publication;
  }

  async status(userId: string, publicationId: string) {
    const [row] = await this.database.db.select({
      curriculum: publications.curriculum,
      progress: { userId: saves.userId, completedLessonIds: saves.completedLessonIds, resumeLessonId: saves.resumeLessonId },
    }).from(publications)
      .leftJoin(saves, this.ownedSave(userId, publicationId))
      .where(and(eq(publications.id, publicationId), isNotNull(publications.publishedAt)));
    if (!row) throw new NotFoundException('Published guide was not found.');
    return progressFor(row.curriculum, row.progress ?? undefined);
  }

  async save(userId: string, publicationId: string) {
    return this.database.db.transaction(async (tx) => {
      const { curriculum } = await this.lockPublication(tx, publicationId);
      const [row] = await tx.insert(saves).values({ userId, publicationId })
        .onConflictDoUpdate({ target: [saves.userId, saves.publicationId], set: { publicationId } })
        .returning();
      return progressFor(curriculum, row);
    });
  }

  async remove(userId: string, publicationId: string) {
    await this.database.db.delete(saves).where(this.ownedSave(userId, publicationId));
  }

  async progress(userId: string, publicationId: string, input: StudyGuideProgressInput) {
    return this.database.db.transaction(async (tx) => {
      const { curriculum } = await this.lockPublication(tx, publicationId);
      const lessonId = input.lessonId.toLowerCase();
      if (!curriculum.some((lesson) => lesson.id === lessonId)) {
        throw new NotFoundException('Published lesson was not found.');
      }
      const [saved] = await tx.select().from(saves).where(this.ownedSave(userId, publicationId)).for('update');
      if (!saved) throw new ConflictException('Save this guide to track your progress.');
      const completed = new Set(progressFor(curriculum, saved).completedLessonIds);
      if (input.complete === true) completed.add(lessonId);
      if (input.complete === false) completed.delete(lessonId);
      const [updated] = await tx.update(saves)
        .set({ completedLessonIds: [...completed], resumeLessonId: lessonId })
        .where(this.ownedSave(userId, publicationId)).returning();
      return progressFor(curriculum, updated);
    });
  }

  async list(userId: string, cursor?: string) {
    const [date, id] = cursor?.split('~') ?? [];
    const rows = await this.database.db.select({
      id: saves.publicationId,
      savedAt: sql<string>`to_char(${saves.savedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      title: publications.title,
      author: sql<string | null>`coalesce(${users.name}, ${users.handle})`,
      total: sql<number>`coalesce(jsonb_array_length(${publications.curriculum}), 0)`,
      completed: sql<number>`(
        select count(*)::int from ${lessons}
        where ${lessons.publicationId} = ${publications.id}
          and ${lessons.lessonId} = any(${saves.completedLessonIds})
      )`,
      resumeLessonId: sql<string | null>`(
        select ${lessons.lessonId} from ${lessons}
        where ${lessons.publicationId} = ${publications.id}
          and ${lessons.lessonId} = ${saves.resumeLessonId}
      )`,
    }).from(saves)
      .leftJoin(publications, and(eq(publications.id, saves.publicationId), isNotNull(publications.publishedAt)))
      .leftJoin(users, eq(users.id, publications.authorId))
      .where(and(
        eq(saves.userId, userId),
        date && id ? sql`(${saves.savedAt}, ${saves.publicationId}) < (${date}::timestamptz, ${id}::uuid)` : undefined,
      ))
      .orderBy(desc(saves.savedAt), desc(saves.publicationId))
      .limit(pageSize + 1);
    const page = rows.slice(0, pageSize);
    const last = page.at(-1);
    return {
      items: page.map(({ id, title, author, resumeLessonId, completed, total }) =>
        ({ id, title, author, resumeLessonId, completed, total })),
      next: rows.length > pageSize && last ? `${last.savedAt}~${last.id}` : null,
    };
  }
}
