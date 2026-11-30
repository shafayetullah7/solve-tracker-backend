import { z } from 'zod';

export const mediaUploadResponseSchema = z.strictObject({
  id: z.uuid(),
  url: z.url(),
});

// Private assets deliberately do not return a public provider URL.
// The owner must link the media to a guide before requesting delivery.
export const privateMediaUploadResponseSchema = z.strictObject({
  id: z.uuid(),
});
export type PrivateMediaUploadResponse = z.infer<typeof privateMediaUploadResponseSchema>;

export const errorSchema = z.object({
  statusCode: z.number(),
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export type MediaUploadResponse = z.infer<typeof mediaUploadResponseSchema>;