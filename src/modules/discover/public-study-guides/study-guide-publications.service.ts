import { createHash } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import {
  learningAssessments, learningBlocks, learningGuides, learningMediaLinks,
  learningNodes, learningQuestions, media, studyGuidePublicationImages as images,
  studyGuidePublicationLessons as lessons, studyGuidePublications as publications, users,
} from '../../../database/schema/index.js';
import { buildHierarchy } from '../../learning/guides/learning-hierarchy.js';
import { normalizeTopicName } from '../../topics/topic-name.js';
import type { StudyGuidePreviewInput, StudyGuidePublishInput } from '../schemas/public-study-guides.schema.js';
import type { PracticeListQuery } from '../schemas/practice-lists.schema.js';
import { projectBlock, projectQuestion, type VisibleAssessment } from './study-guide-snapshot.js';

type Db = DatabaseService['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const status = { id: publications.id, edition: publications.edition, publishedAt: publications.publishedAt };
const isPublic = and(isNotNull(publications.publishedAt), isNull(learningGuides.deletedAt));
const pageSize = 20;
const maxEditionBytes = 48 * 1024 * 1024;

@Injectable()
export class StudyGuidePublicationsService {
  constructor(private readonly database: DatabaseService) {}

  private async ownedGuide(db: Db | Tx, guideId: string, ownerId: string, lock: boolean) {
    const query = db.select({ title: learningGuides.title, description: learningGuides.description })
      .from(learningGuides).where(and(
        eq(learningGuides.id, guideId),
        eq(learningGuides.ownerId, ownerId),
        isNull(learningGuides.deletedAt),
      ));
    const [guide] = await (lock ? query.for('update') : query);
    if (!guide) throw new NotFoundException('Guide was not found.');
    return guide;
  }

  async editor(guideId: string, ownerId: string) {
    const db = this.database.db;
    const guide = await this.ownedGuide(db, guideId, ownerId, false);
    const [entry] = await db.select({
      ...status, title: publications.title, description: publications.description, topic: publications.topic,
    }).from(publications).where(eq(publications.guideId, guideId));
    return {
      title: entry?.title ?? guide.title,
      description: entry?.description ?? guide.description ?? '',
      topic: entry?.topic ?? '',
      publication: entry ? { id: entry.id, edition: entry.edition, publishedAt: entry.publishedAt?.toISOString() ?? null } : null,
    };
  }

  private async snapshot(tx: Tx, guideId: string, input: StudyGuidePreviewInput) {
    const nodes = await tx.select({
      id: learningNodes.id, parentId: learningNodes.parentId,
      title: learningNodes.title, position: learningNodes.position,
    }).from(learningNodes).where(and(eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt)));
    if (!nodes.length) throw new ConflictException('Add a curriculum step before publishing this guide.');
    const curriculum = buildHierarchy(nodes).preorder.map(({ id, parentId, title }) => ({ id, parentId, title }));
    const blockFilter = and(eq(learningBlocks.guideId, guideId), isNull(learningNodes.deletedAt));
    const activeNode = and(eq(learningBlocks.nodeId, learningNodes.id), eq(learningBlocks.guideId, learningNodes.guideId));
    const [size] = await tx.select({
      bytes: sql<number>`coalesce(sum(octet_length(${learningBlocks.payload}::text)), 0)`.mapWith(Number),
    }).from(learningBlocks).innerJoin(learningNodes, activeNode).where(blockFilter);
    if (size && size.bytes > maxEditionBytes) {
      throw new ConflictException('This guide exceeds the 48 MB limit for a published edition.');
    }
    const blocks = await tx.select({
      id: learningBlocks.id, nodeId: learningBlocks.nodeId,
      type: learningBlocks.type, payload: learningBlocks.payload,
    }).from(learningBlocks).innerJoin(learningNodes, activeNode).where(blockFilter)
      .orderBy(asc(learningBlocks.nodeId), asc(learningBlocks.position));
    const imageRows = await tx.select({ blockId: learningMediaLinks.blockId, mediaId: media.id })
      .from(learningMediaLinks)
      .innerJoin(learningBlocks, eq(learningMediaLinks.blockId, learningBlocks.id))
      .innerJoin(learningNodes, activeNode)
      .innerJoin(media, eq(learningMediaLinks.mediaId, media.id))
      .innerJoin(learningGuides, and(eq(learningMediaLinks.guideId, learningGuides.id), eq(media.userId, learningGuides.ownerId)))
      .where(blockFilter).orderBy(learningMediaLinks.blockId);
    const assessments = await tx.select({
      id: learningAssessments.id, title: learningAssessments.title,
      kind: learningQuestions.kind, prompt: learningQuestions.prompt, points: learningQuestions.points,
    }).from(learningAssessments)
      .innerJoin(learningQuestions, and(
        eq(learningAssessments.id, learningQuestions.assessmentId),
        eq(learningAssessments.activeRevisionId, learningQuestions.revisionId),
      ))
      .where(and(eq(learningAssessments.guideId, guideId), isNull(learningAssessments.archivedAt)))
      .orderBy(learningAssessments.id, learningQuestions.position);
    const publicAssessments = new Map<string, VisibleAssessment>();
    for (const row of assessments) {
      const assessment = publicAssessments.get(row.id) ?? { title: row.title, questions: [] };
      assessment.questions.push(projectQuestion(row));
      publicAssessments.set(row.id, assessment);
    }
    const imageIds = new Map(imageRows.map(({ blockId, mediaId }) => [blockId, mediaId]));
    const publicLessons = new Map(curriculum.map(({ id, title }) => [id, {
      id, title, blocks: [] as ReturnType<typeof projectBlock>[],
    }]));
    for (const block of blocks) {
      const lesson = publicLessons.get(block.nodeId)!;
      lesson.blocks.push(projectBlock(block, lesson.title, publicAssessments, imageIds));
    }
    const metadata = { title: input.title, description: input.description, topic: normalizeTopicName(input.topic) };
    const hash = createHash('sha256').update(JSON.stringify([metadata, curriculum, imageRows]));
    let bytes = 0;
    for (const lesson of publicLessons.values()) {
      const serialized = JSON.stringify(lesson);
      bytes += Buffer.byteLength(serialized);
      if (bytes > maxEditionBytes) throw new ConflictException('This guide exceeds the 48 MB limit for a published edition.');
      hash.update(serialized);
    }
    return { metadata, fingerprint: hash.digest('hex'), curriculum, imageRows, publicLessons };
  }

  async preview(guideId: string, ownerId: string, input: StudyGuidePreviewInput) {
    return this.database.db.transaction(async (tx) => {
      await this.ownedGuide(tx, guideId, ownerId, true);
      const snapshot = await this.snapshot(tx, guideId, input);
      const lesson = input.lessonId ? snapshot.publicLessons.get(input.lessonId)
        : [...snapshot.publicLessons.values()].find((entry) => entry.blocks.length) ?? snapshot.publicLessons.values().next().value;
      if (!lesson && input.lessonId) throw new NotFoundException('Lesson was not found.');
      const selectedBlocks = new Set(lesson?.blocks.map((block) => block.id));
      const previewImages = snapshot.imageRows.filter((row) => selectedBlocks.has(row.blockId));
      return { fingerprint: snapshot.fingerprint, curriculum: snapshot.curriculum, lesson: lesson ?? null, previewImages };
    });
  }

  async publish(guideId: string, ownerId: string, input: StudyGuidePublishInput) {
    return this.database.db.transaction(async (tx) => {
      await this.ownedGuide(tx, guideId, ownerId, true);
      const snapshot = await this.snapshot(tx, guideId, input);
      if (input.fingerprint !== snapshot.fingerprint) {
        throw new ConflictException('The guide changed. Preview the current edition before publishing.');
      }
      const [existing] = await tx.select({ ...status, fingerprint: publications.fingerprint })
        .from(publications).where(eq(publications.guideId, guideId));
      if (existing?.publishedAt && existing.fingerprint === snapshot.fingerprint) {
        return { id: existing.id, edition: existing.edition, publishedAt: existing.publishedAt.toISOString() };
      }
      const fields = {
        ...snapshot.metadata, curriculum: snapshot.curriculum, fingerprint: snapshot.fingerprint,
        edition: (existing?.edition ?? 0) + 1, publishedAt: new Date(),
      };
      const [published] = await tx.insert(publications).values({ guideId, authorId: ownerId, ...fields })
        .onConflictDoUpdate({ target: publications.guideId, set: fields }).returning({ id: publications.id });
      const publicationId = published!.id;
      await this.removeContent(tx, publicationId);
      const rows = [...snapshot.publicLessons.values()].map(({ id, title, blocks }) =>
        ({ publicationId, lessonId: id, title, blocks }));
      for (let offset = 0; offset < rows.length; offset += 50) {
        await tx.insert(lessons).values(rows.slice(offset, offset + 50));
      }
      if (snapshot.imageRows.length) {
        const references = snapshot.imageRows.map((row) => ({ ...row, publicationId }));
        for (let offset = 0; offset < references.length; offset += 500) {
          await tx.insert(images).values(references.slice(offset, offset + 500));
        }
      }
      return { id: publicationId, edition: fields.edition, publishedAt: fields.publishedAt.toISOString() };
    });
  }

  private async removeContent(tx: Tx, id: string) {
    await tx.delete(images).where(eq(images.publicationId, id));
    await tx.delete(lessons).where(eq(lessons.publicationId, id));
  }

  async unpublish(guideId: string, ownerId: string) {
    await this.database.db.transaction(async (tx) => {
      await this.ownedGuide(tx, guideId, ownerId, true);
      const [entry] = await tx.update(publications).set({ publishedAt: null })
        .where(and(eq(publications.guideId, guideId), isNotNull(publications.publishedAt)))
        .returning({ id: publications.id });
      if (entry) await this.removeContent(tx, entry.id);
    });
  }

  async catalog(query: PracticeListQuery) {
    const [date, id] = query.after?.split('~') ?? [];
    const db = this.database.db;
    const author = query.author ? eq(users.handle, query.author.toLowerCase()) : undefined;
    const filtered = and(isPublic, author);
    const [rows, topics] = await Promise.all([
      db.select({
        id: publications.id, title: publications.title, description: publications.description,
        topicKey: publications.topic,
        author: { name: users.name, handle: users.handle },
        lessonCount: sql<number>`jsonb_array_length(${publications.curriculum})`,
        publishedAt: sql<string>
          `to_char(${publications.publishedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      }).from(publications)
        .innerJoin(learningGuides, eq(learningGuides.id, publications.guideId))
        .innerJoin(users, eq(users.id, publications.authorId))
        .where(and(
          filtered,
          query.topic ? eq(publications.topic, normalizeTopicName(query.topic)) : undefined,
          date && id ? sql`(${publications.publishedAt}, ${publications.id}) < (${date}::timestamptz, ${id}::uuid)` : undefined,
        ))
        .orderBy(sql`${publications.publishedAt} desc nulls last`, sql`${publications.id} desc nulls last`)
        .limit(pageSize + 1),
      db.selectDistinct({ topic: publications.topic }).from(publications)
        .innerJoin(learningGuides, eq(learningGuides.id, publications.guideId))
        .innerJoin(users, eq(users.id, publications.authorId))
        .where(filtered)
        .orderBy(publications.topic)
        .limit(40),
    ]);
    const items = rows.slice(0, pageSize);
    const last = items.at(-1);
    return {
      items,
      next: rows.length > pageSize && last ? `${last.publishedAt}~${last.id}` : null,
      topics: topics.map(({ topic }) => topic),
    };
  }

  async detail(id: string) {
    const [entry] = await this.database.db.select({
      ...status, title: publications.title, description: publications.description, topic: publications.topic,
      author: { name: users.name, handle: users.handle }, curriculum: publications.curriculum,
    }).from(publications)
      .innerJoin(learningGuides, eq(learningGuides.id, publications.guideId))
      .innerJoin(users, eq(users.id, publications.authorId))
      .where(and(eq(publications.id, id), isPublic));
    if (!entry?.publishedAt) throw new NotFoundException('Published guide was not found.');
    return { ...entry, publishedAt: entry.publishedAt.toISOString() };
  }

  async lesson(id: string, lessonId: string) {
    const [entry] = await this.database.db.select({
      id: lessons.lessonId, title: lessons.title, blocks: lessons.blocks,
    }).from(lessons)
      .innerJoin(publications, eq(lessons.publicationId, publications.id))
      .innerJoin(learningGuides, eq(learningGuides.id, publications.guideId))
      .where(and(eq(lessons.publicationId, id), eq(lessons.lessonId, lessonId), isPublic));
    if (!entry) throw new NotFoundException('Published lesson was not found.');
    return entry;
  }

  async image(id: string, blockId: string) {
    const [image] = await this.database.db.select({ publicId: media.publicId, extension: media.extension })
      .from(images)
      .innerJoin(media, eq(images.mediaId, media.id))
      .innerJoin(publications, eq(images.publicationId, publications.id))
      .innerJoin(learningGuides, eq(learningGuides.id, publications.guideId))
      .where(and(eq(images.publicationId, id), eq(images.blockId, blockId), isPublic));
    if (!image) throw new NotFoundException('Published image was not found.');
    return image;
  }
}
