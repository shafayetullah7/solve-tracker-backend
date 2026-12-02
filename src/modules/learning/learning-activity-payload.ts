import { z } from 'zod';

/** Safe, purely instructional activity; no executable code or remote content. */
export const activityPayloadSchema = z.strictObject({
  activityId: z.uuid().optional(),
  title: z.string().trim().min(1).max(160),
  instructions: z.string().trim().min(1).max(16_000),
  expectedOutcome: z.string().trim().max(4_000).optional(),
  estimatedMinutes: z.number().int().min(1).max(480).optional(),
});

export type ActivityPayload = z.infer<typeof activityPayloadSchema>;
