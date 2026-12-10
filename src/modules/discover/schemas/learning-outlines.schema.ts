import { z } from 'zod';
import { learningExternalLinkUrlSchema } from '../../learning/blocks/learning-external-url.js';

const outlineDraft = z.strictObject({
  title: z.string().trim().min(1).max(200),
  topic: z.string().trim().min(1).max(100),
  goal: z.string().trim().min(1).max(600),
  milestoneIds: z
    .array(z.uuid())
    .min(1)
    .max(8)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'Choose each milestone once.',
    ),
  resources: z.array(learningExternalLinkUrlSchema).max(6),
});

export const publishLearningOutlineSchema = outlineDraft.extend({
  expectedStructureRevision: z.string().regex(/^[1-9][0-9]{0,18}$/),
});
export type PublishLearningOutline = z.infer<
  typeof publishLearningOutlineSchema
>;

const author = z.strictObject({ name: z.string(), handle: z.string() });

export const learningOutlineEditorSchema = z.strictObject({
  author,
  publishedId: z.uuid().nullable(),
  previous: outlineDraft.nullable(),
});

const card = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  topicKey: z.string(),
  goal: z.string(),
  author,
  publishedAt: z.iso.datetime(),
});

export const learningOutlineCatalogSchema = z.strictObject({
  items: z.array(card.extend({ milestonePreview: z.array(z.string()) })),
  topics: z.array(z.string()),
  next: z.string().nullable(),
});

export const learningOutlineDetailSchema = card.extend({
  milestones: z.array(z.string()),
  resources: z.array(learningExternalLinkUrlSchema),
});
