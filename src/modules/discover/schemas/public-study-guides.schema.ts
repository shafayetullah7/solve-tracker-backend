import { z } from 'zod';
import { LEARNING_BLOCK_TYPES } from '../../../database/schema/learning/learning-block-type.enum.js';

const metadata = {
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000),
  topic: z.string().trim().min(1).max(80),
};
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);

export const studyGuidePreviewInputSchema = z.strictObject({
  ...metadata,
  lessonId: z.uuid().optional(),
});
export type StudyGuidePreviewInput = z.infer<typeof studyGuidePreviewInputSchema>;

export const studyGuidePublishInputSchema = z.strictObject({ ...metadata, fingerprint });
export type StudyGuidePublishInput = z.infer<typeof studyGuidePublishInputSchema>;

const curriculum = z.array(z.strictObject({
  id: z.uuid(),
  parentId: z.uuid().nullable(),
  title: z.string(),
}));

export const studyGuideLessonSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  blocks: z.array(z.strictObject({
    id: z.uuid(),
    type: z.enum(LEARNING_BLOCK_TYPES),
    payload: z.record(z.string(), z.unknown()),
  })),
});

export const studyGuidePreviewSchema = z.strictObject({
  fingerprint,
  curriculum,
  lesson: studyGuideLessonSchema.nullable(),
  previewImages: z.array(z.strictObject({ blockId: z.uuid(), mediaId: z.uuid() })),
});

const publicationStatus = {
  id: z.uuid(),
  edition: z.number().int().positive(),
  publishedAt: z.iso.datetime().nullable(),
};

export const studyGuidePublicationStatusSchema = z.strictObject(publicationStatus);
export const studyGuidePublicationEditorSchema = z.strictObject({
  ...metadata,
  publication: studyGuidePublicationStatusSchema.nullable(),
});

const publicGuideCardSchema = z.strictObject({
  ...metadata,
  ...publicationStatus,
  publishedAt: z.iso.datetime(),
  author: z.strictObject({ name: z.string().nullable(), handle: z.string() }),
});

export const publicStudyGuideCatalogSchema = z.strictObject({
  items: z.array(publicGuideCardSchema.extend({
    topicKey: z.string(),
    lessonCount: z.number().int().nonnegative(),
  }).omit({ topic: true, edition: true })),
  next: z.string().nullable(),
  topics: z.array(z.string()),
});

export const publicStudyGuideSchema = publicGuideCardSchema.extend({ curriculum });
