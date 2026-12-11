import { BadGatewayException } from '@nestjs/common';
import { AVATAR_ALLOWED_MIME_TYPES, AVATAR_MAX_BYTES } from '../../media/avatar-upload-limits.js';
import { mimeMatchesBuffer } from '../../media/utils/image-sniff.js';

const unavailable = () => new BadGatewayException('Lesson image is temporarily unavailable.');

/**
 * Fetches a lesson image server-side so the storage URL never reaches the
 * reader and unpublishing withdraws access. Only size-checked, sniffed
 * images are returned.
 */
export async function fetchLessonImage(url: string): Promise<{ type: string; buffer: Buffer }> {
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8_000) });
    const type = response.headers.get('content-type') ?? '';
    const length = Number(response.headers.get('content-length'));
    if (!response.ok || !response.body || !AVATAR_ALLOWED_MIME_TYPES.has(type) || length > AVATAR_MAX_BYTES) {
      await response.body?.cancel();
      throw unavailable();
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > AVATAR_MAX_BYTES) throw unavailable();
      chunks.push(Buffer.from(chunk));
    }
    const buffer = Buffer.concat(chunks, bytes);
    if (!mimeMatchesBuffer(type, buffer)) throw unavailable();
    return { type, buffer };
  } catch {
    throw unavailable();
  }
}
