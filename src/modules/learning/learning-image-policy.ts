import { z } from 'zod';

/**
 * Supported raster uploads only. SVG is intentionally excluded: uploaded SVG
 * may contain active content, external resources, and unsafe XML features.
 */
export const LEARNING_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const LEARNING_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export const learningImageMetadataSchema = z.strictObject({
  mimeType: z.enum(LEARNING_IMAGE_MIME_TYPES),
  byteSize: z.number().int().min(1).max(LEARNING_IMAGE_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  width: z.number().int().min(1).max(8192),
  height: z.number().int().min(1).max(8192),
  altText: z.string().trim().min(1).max(500),
});

export type LearningImageMimeType = (typeof LEARNING_IMAGE_MIME_TYPES)[number];

export function detectLearningImageMime(bytes: Uint8Array): LearningImageMimeType | null {
  if (bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
    bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a &&
    bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 &&
    bytes[2] === 0xff && bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9) return 'image/jpeg';
  if (bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

/** First-pass rejection before any untrusted image decoding or object storage. */
export function validateLearningImageHeader(
  bytes: Uint8Array, declaredMime: string,
): LearningImageMimeType {
  if (bytes.byteLength === 0 || bytes.byteLength > LEARNING_IMAGE_MAX_BYTES)
    throw new Error('Image size must be between 1 byte and 5 MiB.');
  const detected = detectLearningImageMime(bytes);
  if (!detected || detected !== declaredMime)
    throw new Error('Image must be PNG, JPEG or WebP with matching file signature.');
  return detected;
}
