import { z } from 'zod';
import {
  LEARNING_BLOCK_TYPES,
  learningBlockType,
  type LearningBlockType,
} from '../../../database/schema/learning/learning-block-type.enum.js';
import { revisionSchema } from './learning-guides.schema.js';
import {
  checklistPayloadSchema,
  codePayloadSchema,
  assessmentPayloadSchema,
  problemPayloadSchema,
  linkPayloadSchema,
  normalizeBlockPayload,
  textPayloadSchema,
  calloutPayloadSchema,
} from '../blocks/learning-block-payload.js';
import { activityPayloadSchema } from '../blocks/learning-activity-payload.js';
import { diagramPayloadSchema } from '../blocks/learning-diagram-payload.js';
import { mathPayloadSchema } from '../blocks/learning-math-payload.js';
import { learningImageBlockPayloadSchema } from '../blocks/learning-image-block-payload.js';
import { problemResolutionSchema } from '../blocks/learning-problem-resolution.js';

const blockTypeSchema = z.enum(LEARNING_BLOCK_TYPES);

const blockInputSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal(learningBlockType.Text), payload: textPayloadSchema }),
  z.strictObject({ type: z.literal(learningBlockType.Code), payload: codePayloadSchema }),
  z.strictObject({ type: z.literal(learningBlockType.Callout), payload: calloutPayloadSchema }),
  z.strictObject({ type: z.literal(learningBlockType.Math), payload: mathPayloadSchema }),
  z.strictObject({ type: z.literal(learningBlockType.Diagram), payload: diagramPayloadSchema }),
  z.strictObject({ type: z.literal(learningBlockType.Activity), payload: activityPayloadSchema }),
  z.strictObject({ type: z.literal(learningBlockType.Image), payload: learningImageBlockPayloadSchema }),
  z.strictObject({
    type: z.literal(learningBlockType.Checklist),
    payload: checklistPayloadSchema,
  }),
  z.strictObject({ type: z.literal(learningBlockType.Link), payload: linkPayloadSchema }),
  z.strictObject({
    type: z.literal(learningBlockType.Assessment),
    payload: assessmentPayloadSchema,
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Problem),
    payload: problemPayloadSchema,
  }),
]);

export const replaceNodeContentSchema = z.strictObject({
  expectedContentRevision: revisionSchema,
  operationId: z.uuid(),
  blocks: z.array(blockInputSchema).max(200).superRefine((blocks, ctx) => {
    const seen = new Set<string>();
    const checklistIds = new Set<string>();
    for (const [index, block] of blocks.entries()) {
      if (block.type === learningBlockType.Checklist) {
        for (const [itemIndex, item] of block.payload.items.entries()) {
          const id = item.id.trim();
          if (checklistIds.has(id)) ctx.addIssue({
            code: 'custom',
            path: [index, 'payload', 'items', itemIndex, 'id'],
            message: 'Checklist item identities must be unique within a step.',
          });
          checklistIds.add(id);
        }
      }
      if (block.type !== learningBlockType.Activity || !block.payload.activityId) continue;
      if (seen.has(block.payload.activityId)) ctx.addIssue({
        code: 'custom',
        path: [index, 'payload', 'activityId'],
        message: 'An activity identity can appear only once within a step.',
      });
      seen.add(block.payload.activityId);
    }
  }),
});
export type ReplaceNodeContentInput = z.infer<typeof replaceNodeContentSchema>;

export const blockResponseSchema = z.strictObject({
  id: z.uuid(),
  position: z.number().int().nonnegative(),
  type: blockTypeSchema,
  payload: z.record(z.string(), z.unknown()),
  schemaVersion: z.number().int().positive(),
  problemResolution: problemResolutionSchema.optional(),
  problemId: z.uuid().optional(),
});
export type BlockResponse = z.infer<typeof blockResponseSchema>;

export const nodeContentResponseSchema = z.strictObject({
  contentRevision: revisionSchema,
  blocks: z.array(blockResponseSchema).max(200),
});
export type NodeContentResponse = z.infer<typeof nodeContentResponseSchema>;

export const nodeCompletionSchema = z.strictObject({
  operationId: z.uuid(),
  complete: z.boolean(),
});
export type NodeCompletionInput = z.infer<typeof nodeCompletionSchema>;

export const progressSummarySchema = z.strictObject({
  completedRequired: z.number().int().nonnegative(),
  totalRequired: z.number().int().nonnegative(),
  percent: z.number().int().min(0).max(100).nullable(),
});
export type ProgressSummary = z.infer<typeof progressSummarySchema>;

export function toBlockResponse(
  row: {
    id: string;
    position: number;
    type: LearningBlockType;
    payload: unknown;
    schemaVersion: number;
  },
): BlockResponse {
  const normalized = normalizeBlockPayload(row.type, row.payload);
  const payload =
    row.type === learningBlockType.Text
      ? { body: (normalized as { body: string }).body }
      : normalized;
  return {
    id: row.id,
    position: row.position,
    type: row.type,
    payload: payload as Record<string, unknown>,
    schemaVersion: row.schemaVersion,
  };
}

export function parseStoredPayload(
  type: typeof learningBlockType.Text | typeof learningBlockType.Code | typeof learningBlockType.Checklist | typeof learningBlockType.Callout | typeof learningBlockType.Math | typeof learningBlockType.Diagram | typeof learningBlockType.Activity | typeof learningBlockType.Image,
  payload: unknown,
) {
  return normalizeBlockPayload(type, payload);
}