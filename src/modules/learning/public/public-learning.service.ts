import { Injectable } from '@nestjs/common';
import { learningBlockType } from '../../../database/schema/learning/learning-block-type.enum.js';
import { learningError } from '../learning.errors.js';
import type { PublicGuideCatalogQuery, PublicLessonBlock } from '../schemas/public-learning.schema.js';
import { projectPublicBlock, projectQuestion, type VisibleAssessment } from './public-block-projection.js';
import { buildPublicCurriculum, isReadableLesson } from './public-curriculum.js';
import { PublicLearningRepository } from './public-learning.repository.js';

const PAGE_SIZE = 20;

type GuideCardRow = NonNullable<Awaited<ReturnType<PublicLearningRepository['findGuide']>>>;

function toCard(row: GuideCardRow, lessonCount: number) {
  if (!row.publishedAt) throw new Error('Public guide is missing its publication time.');
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    publishedAt: row.publishedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    author: row.author,
    lessonCount,
  };
}

const notFound = () => learningError(404, 'NOT_FOUND', 'This guide is not public.');

@Injectable()
export class PublicLearningService {
  constructor(private readonly repository: PublicLearningRepository) {}

  async catalog(query: PublicGuideCatalogQuery) {
    const rows = await this.repository.listGuides(query, PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    const lessons = await this.repository.countLessons(page.map((row) => row.id));
    const items = page.map((row) => toCard(row, lessons.get(row.id) ?? 0));
    const last = items.at(-1);
    return { items, next: rows.length > PAGE_SIZE && last ? `${last.publishedAt}~${last.id}` : null };
  }

  async guide(guideId: string) {
    const row = await this.repository.findGuide(guideId);
    if (!row) throw notFound();
    const curriculum = await this.curriculum(guideId);
    return { ...toCard(row, curriculum.filter((node) => node.hasContent).length), curriculum };
  }

  async lesson(guideId: string, nodeId: string) {
    if (!await this.repository.findGuide(guideId)) throw notFound();
    const curriculum = await this.curriculum(guideId);
    if (!isReadableLesson(curriculum, nodeId))
      throw learningError(404, 'NOT_FOUND', 'This lesson is not available.');
    const title = curriculum.find((node) => node.id === nodeId)?.title ?? '';
    const rows = await this.repository.findBlocks(guideId, nodeId);
    const assessmentIds = [...new Set(rows.flatMap((row) => {
      const id = (row.payload as { assessmentId?: unknown } | null)?.assessmentId;
      return row.type === learningBlockType.Assessment && typeof id === 'string' ? [id] : [];
    }))];
    const imageBlockIds = rows.filter((row) => row.type === learningBlockType.Image).map((row) => row.id);
    const [questions, images] = await Promise.all([
      this.repository.findPublishedQuestions(guideId, assessmentIds),
      this.repository.findImages(guideId, imageBlockIds),
    ]);
    const assessments = new Map<string, VisibleAssessment>();
    for (const question of questions) {
      const entry = assessments.get(question.assessmentId) ?? { title: question.title, questions: [] };
      entry.questions.push(projectQuestion(question));
      assessments.set(question.assessmentId, entry);
    }
    const context = { assessments, images: new Map(images.map((image) => [image.blockId, image.mediaId])) };
    const blocks = rows.flatMap((row): PublicLessonBlock[] => {
      const block = projectPublicBlock(row, context);
      return block ? [block] : [];
    });
    return { id: nodeId, title, blocks };
  }

  /** The Cloudinary asset behind a readable lesson's image block. */
  async image(guideId: string, blockId: string) {
    if (!await this.repository.findGuide(guideId)) throw notFound();
    const [image] = await this.repository.findImages(guideId, [blockId]);
    if (!image || !isReadableLesson(await this.curriculum(guideId), image.nodeId))
      throw learningError(404, 'NOT_FOUND', 'This image is not available.');
    return { publicId: image.publicId, extension: image.extension };
  }

  private async curriculum(guideId: string) {
    return buildPublicCurriculum(await this.repository.findNodes(guideId));
  }
}
