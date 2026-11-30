import { z } from 'zod';
import { revisionSchema } from './learning-guides.schema.js';

export const learningNoteSchema = z.strictObject({
  nodeId: z.uuid(),
  body: z.string().max(16_000),
  revision: z.union([z.literal('0'), revisionSchema]),
  updatedAt: z.iso.datetime().nullable(),
});

export const saveLearningNoteSchema = z.strictObject({
  expectedRevision: z.union([z.literal('0'), revisionSchema]),
  body: z.string().max(16_000),
});

export const deleteLearningNoteSchema = z.strictObject({
  expectedRevision: revisionSchema,
});

export const deletedLearningNoteSchema = z.strictObject({ deleted: z.literal(true) });

export type SaveLearningNoteInput = z.infer<typeof saveLearningNoteSchema>;
