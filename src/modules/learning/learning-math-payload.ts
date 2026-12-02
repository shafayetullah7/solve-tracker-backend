import { z } from 'zod';

/**
 * Phase 2C2 strict math-source contract, shared by persisted blocks
 * and portable JSON. The frontend must independently validate stored blocks
 * before permitting a read-modify-write save.
 *
 * Only source text is stored. No HTML, generated SVG, or executable content
 * should be accepted from the author as a replacement for this source.
 */
export const mathPayloadSchema = z.strictObject({
  mode: z.enum(['inline', 'display']),
  source: z.string().min(1).max(8_000).refine(
    (value) => value.trim().length > 0,
    'Equation source cannot be empty.',
  ).refine(
    (value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),
    'Equation source contains forbidden control characters.',
  ),
  caption: z.string().max(240).optional(),
});

export type MathPayload = z.infer<typeof mathPayloadSchema>;
