import { createHash } from 'node:crypto';
import { sniffImageMime } from '../media/image-sniff.js';
import { MAX_PORTABLE_IMAGE_BYTES } from './schemas/learning-portable.schema.js';
import type { PortableGuide } from './schemas/learning-portable.schema.js';
import { learningError } from './learning.errors.js';

export type PortableImage = PortableGuide['mediaManifest'][number];

export function imageDigest(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Never trust a client-provided MIME type, digest, or encoded byte length. */
export function decodePortableImage(item: PortableImage): Buffer {
  const bytes = Buffer.from(item.dataBase64, 'base64');
  if (!bytes.length || bytes.length > MAX_PORTABLE_IMAGE_BYTES ||
      bytes.toString('base64') !== item.dataBase64 ||
      sniffImageMime(bytes) !== item.mimeType || imageDigest(bytes) !== item.sha256) {
    throw learningError(400, 'VALIDATION_ERROR',
      'Portable image bytes, MIME type, or checksum did not validate.');
  }
  return bytes;
}

export function encodePortableImage(localKey: string, buffer: Buffer): PortableImage {
  const mime = sniffImageMime(buffer);
  if (!mime || !buffer.length || buffer.length > MAX_PORTABLE_IMAGE_BYTES)
    throw learningError(409, 'LEARNING_PORTABILITY_UNSUPPORTED',
      'Portable images must be PNG, JPEG, WebP, or GIF and no larger than 2 MiB each.');
  return {
    localKey,
    mimeType: mime as PortableImage['mimeType'],
    sha256: imageDigest(buffer),
    dataBase64: buffer.toString('base64'),
  };
}
