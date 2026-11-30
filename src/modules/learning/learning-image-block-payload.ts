import { z } from 'zod';

/** An authored image references only a private asset owned by the same guide.
 * No URL, path or provider storage key is accepted in lesson JSON.
 */
export const learningImageBlockPayloadSchema = z.strictObject({
  assetId: z.uuid(),
  altText: z.string().trim().min(1).max(500),
  caption: z.string().trim().max(500).optional(),
});
