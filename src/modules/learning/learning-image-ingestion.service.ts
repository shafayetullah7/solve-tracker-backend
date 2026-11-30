import { z } from 'zod';
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, count, eq, isNull } from 'drizzle-orm';
import { UserLockRepository } from '../../database/user-lock.repository.js';
import { learningGuides, learningImageAssets } from '../../database/schema/index.js';
import { learningError } from './learning.errors.js';
import {
  LEARNING_IMAGE_MAX_BYTES,
  learningImageMetadataSchema,
  validateLearningImageHeader,
} from './learning-image-policy.js';
import {
  LEARNING_IMAGE_DECODER, type LearningImageDecoder,
} from './learning-image-decoder.js';
import { LearningPrivateImageStore } from './learning-private-image-store.js';

const MAX_IMAGES_PER_GUIDE = 100;

@Injectable()
export class LearningImageIngestionService {
  constructor(
    private readonly accounts: UserLockRepository,
    private readonly storage: LearningPrivateImageStore,
    @Inject(LEARNING_IMAGE_DECODER) private readonly decoder: LearningImageDecoder,
  ) {}

  /**
   * Internal ingestion orchestration. Deliberately NOT attached to an HTTP
   * endpoint until a vetted resource-bounded decoder is configured.
   *
   * Storage writes occur inside the guide owner's transaction lock; if the
   * database insert fails, remove the newly written file before releasing it.
   * Provider cleanup failure remains an operational reconciliation concern.
   */
  async ingestOwned(
    ownerId: string, guideId: string,
    input: Uint8Array, declaredMime: string, altText: string, requestId: string,
  ) {
    if (input.byteLength === 0 || input.byteLength > LEARNING_IMAGE_MAX_BYTES)
      throw learningError(400, 'VALIDATION_ERROR', 'Image is empty or exceeds 5 MiB.');
    if (!z.uuid().safeParse(requestId).success)
      throw learningError(400, 'VALIDATION_ERROR', 'Upload request ID must be a UUID.');
    const trimmedAlt = altText.trim();
    if (!trimmedAlt || trimmedAlt.length > 500)
      throw learningError(400, 'VALIDATION_ERROR', 'Image needs descriptive alternative text.');

    // Fingerprint the exact source bytes, declared MIME and canonical alt text.
    // A reused request ID with a different upload must never return an
    // unrelated asset receipt.
    const requestHash = createHash('sha256')
      .update(String(input.byteLength)).update(':')
      .update(input).update(':')
      .update(declaredMime).update(':')
      .update(trimmedAlt).digest('hex');

    // Decode before acquiring the user lock; reject malformed or oversized
    // images before any provider storage or database mutation.
    let decoded: Awaited<ReturnType<LearningImageDecoder['decodeAndReencode']>>;
    try {
      validateLearningImageHeader(input, declaredMime);
      decoded = await this.decoder.decodeAndReencode(input, declaredMime);
      // The configured image pipeline must output only sanitized WebP.
      // Do not allow an alternate decoder or an accidentally replaced provider
      // to store unprocessed source bytes under a trusted image receipt.
      if (decoded.mimeType !== 'image/webp')
        throw new Error('Image decoder must produce normalized WebP.');
      validateLearningImageHeader(decoded.bytes, decoded.mimeType);
      // A trusted decoder intentionally normalizes PNG/JPEG/WebP inputs to
      // fresh, metadata-free WebP output. Its output MIME need not match input.
      if (!Number.isInteger(decoded.width) || !Number.isInteger(decoded.height) ||
        decoded.width < 1 || decoded.height < 1 ||
        decoded.width > 8192 || decoded.height > 8192 ||
        decoded.width * decoded.height > 16_777_216)
        throw new Error('Unsupported decoded dimensions');
    } catch {
      throw learningError(400, 'VALIDATION_ERROR', 'Invalid or unsupported image data.');
    }

    let pendingStorageKey: string | undefined;
    let receipt;
    try {
      receipt = await this.accounts.withLockedUser(ownerId, async (tx) => {
      const [guide] = await tx.select({ id: learningGuides.id })
        .from(learningGuides).where(and(
          eq(learningGuides.id, guideId),
          eq(learningGuides.ownerId, ownerId),
          isNull(learningGuides.deletedAt),
          isNull(learningGuides.archivedAt),
        )).limit(1);
      if (!guide) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');

      const [existing] = await tx.select({
        id: learningImageAssets.id,
        uploadRequestHash: learningImageAssets.uploadRequestHash,
        deletingAt: learningImageAssets.deletingAt,
        mimeType: learningImageAssets.mimeType,
        byteSize: learningImageAssets.byteSize,
        width: learningImageAssets.width,
        height: learningImageAssets.height,
        altText: learningImageAssets.altText,
      }).from(learningImageAssets).where(and(
        eq(learningImageAssets.guideId, guideId),
        eq(learningImageAssets.uploadRequestId, requestId),
      )).limit(1);
      if (existing) {
        if (existing.uploadRequestHash !== requestHash)
          throw learningError(409, 'LEARNING_IMAGE_RETRY_CONFLICT',
            'Upload request ID was already used for different image data.');
        if (existing.deletingAt)
          throw learningError(409, 'LEARNING_IMAGE_RETRY_CONFLICT',
            'Previously uploaded image is being deleted.');
        return {
          assetId: existing.id,
          guideId,
          mimeType: existing.mimeType as 'image/webp',
          byteSize: existing.byteSize,
          width: existing.width,
          height: existing.height,
          altText: existing.altText,
        };
      }

      const [usage] = await tx.select({ total: count() })
        .from(learningImageAssets).where(eq(learningImageAssets.guideId, guideId));
      if ((usage?.total ?? 0) >= MAX_IMAGES_PER_GUIDE)
        throw learningError(409, 'LEARNING_IMAGE_LIMIT', 'Guide image limit reached.');

      const stored = await this.storage.putVerified(decoded.bytes, decoded.mimeType);
      pendingStorageKey = stored.storageKey;
        const metadata = learningImageMetadataSchema.parse({
          mimeType: decoded.mimeType,
          byteSize: stored.byteSize,
          sha256: stored.sha256,
          width: decoded.width,
          height: decoded.height,
          altText: trimmedAlt,
        });
        const [created] = await tx.insert(learningImageAssets).values({
          guideId,
          storageKey: stored.storageKey,
          uploadRequestId: requestId,
          uploadRequestHash: requestHash,
          ...metadata,
        }).returning({ id: learningImageAssets.id });
        if (!created) throw new Error('Image metadata insert failed.');
        return {
          assetId: created.id,
          guideId,
          mimeType: metadata.mimeType,
          byteSize: metadata.byteSize,
          width: metadata.width,
          height: metadata.height,
          altText: metadata.altText,
        };
      });
    } catch (error) {
      // Includes commit-time failures after the callback resolves.
      if (pendingStorageKey)
        await this.storage.delete(pendingStorageKey).catch(() => undefined);
      throw error;
    }
    if (!receipt) throw learningError(404, 'NOT_FOUND', 'Owner was not found.');
    return receipt;
  }
}
