import { z } from 'zod';
import { LEARNING_BLOCK_TYPES } from '../../../database/schema/learning/learning-block-type.enum.js';

const cursorSchema = z.string().max(80).refine((value) => {
  const [date, id, extra] = value.split('~');
  return extra === undefined && z.iso.datetime().safeParse(date).success && z.uuid().safeParse(id).success;
}, 'Invalid cursor.');

export const publicGuideCatalogQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(100).optional(),
  author: z.string().trim().min(1).max(64).optional(),
  after: cursorSchema.optional(),
});
export type PublicGuideCatalogQuery = z.infer<typeof publicGuideCatalogQuerySchema>;

export const publicGuideAuthorSchema = z.strictObject({
  name: z.string(),
  handle: z.string(),
  /** Whether `/u/:handle` is viewable; link to it only when true. */
  profileVisible: z.boolean(),
});

const guideCard = {
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  publishedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  author: publicGuideAuthorSchema,
  lessonCount: z.number().int().nonnegative(),
};

export const publicGuideCatalogSchema = z.strictObject({
  items: z.array(z.strictObject(guideCard)),
  /** Pass as `after` to load the next page; null on the last page. */
  next: z.string().nullable(),
});

export const publicCurriculumNodeSchema = z.strictObject({
  id: z.uuid(),
  parentId: z.uuid().nullable(),
  title: z.string(),
  /** False for a section heading whose readable content lives in its children. */
  hasContent: z.boolean(),
});
export type PublicCurriculumNode = z.infer<typeof publicCurriculumNodeSchema>;

export const publicGuideSchema = z.strictObject({
  ...guideCard,
  curriculum: z.array(publicCurriculumNodeSchema),
});

export const publicLessonBlockSchema = z.strictObject({
  id: z.uuid(),
  type: z.enum(LEARNING_BLOCK_TYPES),
  payload: z.record(z.string(), z.unknown()),
});
export type PublicLessonBlock = z.infer<typeof publicLessonBlockSchema>;

export const publicLessonSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  blocks: z.array(publicLessonBlockSchema),
});
