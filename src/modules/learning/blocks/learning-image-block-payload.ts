import { z } from 'zod';

/** An authored image references a user-owned Cloudinary media record.
 * No URL, path or provider storage key is accepted in lesson JSON.
 */
export const learningImageBlockPayloadSchema = z.strictObject({
  mediaId: z.uuid(),
  altText: z.string().trim().min(1).max(500),
  caption: z.string().trim().max(500).optional(),
});
