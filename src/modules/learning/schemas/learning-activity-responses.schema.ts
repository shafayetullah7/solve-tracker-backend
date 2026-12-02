import { z } from 'zod';
import { revisionSchema } from './learning-guides.schema.js';

export const activityResponseParamsSchema = z.strictObject({
  guideId: z.uuid(),
  blockId: z.uuid(),
});

export const saveActivityResponseSchema = z.strictObject({
  expectedRevision: z.union([z.literal('0'), revisionSchema]),
  body: z.string().max(16_000),
});

export const activityResponseSchema = z.strictObject({
  blockId: z.uuid(),
  body: z.string(),
  revision: z.union([z.literal('0'), revisionSchema]),
  updatedAt: z.iso.datetime().nullable(),
});

export type SaveActivityResponseInput = z.infer<typeof saveActivityResponseSchema>;

export const activityResponseHistorySchema = z.strictObject({
  items: z.array(z.strictObject({
    revision: revisionSchema,
    body: z.string(),
    savedAt: z.iso.datetime(),
  })),
});

export const deleteActivityResponseSchema = z.strictObject({
  expectedRevision: revisionSchema,
});
export const deletedActivityResponseSchema = z.strictObject({ deleted: z.literal(true) });
