import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../../config/environment.js';
import {
  AVATAR_ALLOWED_MIME_TYPES,
  AVATAR_MAX_BYTES,
  extensionFromMime,
} from './avatar-upload-limits.js';
import { CloudinaryService } from './cloudinary.service.js';
import { buildCloudinaryImageUrl } from './media-delivery.js';
import { mediaError } from './media.errors.js';
import { MediaRepository } from './media.repository.js';
import { mimeMatchesBuffer } from './image-sniff.js';
import { SharpLearningImageDecoder } from '../learning/learning-sharp-image-decoder.js';
import { validateLearningImageHeader, LEARNING_IMAGE_MAX_BYTES } from '../learning/learning-image-policy.js';
import { newImageMediaInsert } from './schemas/media-meta.schema.js';
import type { MediaUploadResponse } from './schemas/media.schema.js';

@Injectable()
export class MediaService {
  constructor(
    private readonly repo: MediaRepository,
    private readonly cloudinary: CloudinaryService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  deliveryUrl(publicId: string, extension: string): string {
    return buildCloudinaryImageUrl(
      this.config.getOrThrow('CLOUDINARY_CLOUD_NAME', { infer: true }),
      publicId,
      extension,
    );
  }

  authenticatedDownloadUrl(publicId: string, extension: string): string {
    return this.cloudinary.authenticatedDownloadUrl(publicId, extension);
  }

  async findOwnedRecord(userId: string, mediaId: string) {
    return this.repo.findOwned(userId, mediaId);
  }

  /**
   * Private shared-media uploads. The API is gated until deployment verifies
   * the new media schema and native Sharp binaries. No unprocessed source
   * pixels, EXIF or original file are sent to Cloudinary.
   */
  async uploadAuthenticatedImage(
    userId: string,
    file: Express.Multer.File | undefined,
  ): Promise<{ id: string }> {
    if (!file?.buffer?.length || file.buffer.byteLength > LEARNING_IMAGE_MAX_BYTES)
      throw mediaError(400, 'VALIDATION_ERROR', 'Image must be between 1 byte and 5 MiB.');
    try {
      validateLearningImageHeader(file.buffer, file.mimetype);
    } catch {
      throw mediaError(400, 'VALIDATION_ERROR', 'Use a PNG, JPEG or WebP image.');
    }

    // This is the existing bounded, metadata-stripping image decoder.
    // It fails closed until Sharp is installed and the native smoke test passes.
    let normalized: Awaited<ReturnType<SharpLearningImageDecoder['decodeAndReencode']>>;
    try {
      normalized = await new SharpLearningImageDecoder()
        .decodeAndReencode(file.buffer, file.mimetype);
    } catch {
      throw mediaError(400, 'VALIDATION_ERROR', 'Image could not be decoded safely.');
    }

    let uploaded: Awaited<ReturnType<CloudinaryService['uploadImage']>> | undefined;
    try {
      uploaded = await this.cloudinary.uploadImage(
        Buffer.from(normalized.bytes),
        `users/${userId}/learning`,
        'authenticated',
      );
      // The normalized image is always WebP; ensure the provider has not
      // unexpectedly delivered a different format.
      if (uploaded.format !== 'webp')
        throw new Error('Unexpected Cloudinary image format.');
      const inserted = newImageMediaInsert({
        userId,
        publicId: uploaded.publicId,
        extension: uploaded.format,
        deliveryType: 'authenticated',
        usageCount: 0,
        meta: { bytes: uploaded.bytes, width: uploaded.width, height: uploaded.height },
      });
      const row = await this.repo.insert(inserted);
      return { id: row.id };
    } catch (error) {
      if (uploaded?.publicId) {
        try {
          await this.cloudinary.destroyImage(uploaded.publicId, 'authenticated');
        } catch {
          // Recordless Cloudinary objects require reconciliation. Do not
          // return successful uploads after the DB transaction fails.
        }
      }
      throw error;
    }
  }

  async uploadUserImage(
    userId: string,
    file: Express.Multer.File | undefined,
  ): Promise<MediaUploadResponse> {
    if (!file?.buffer?.length) {
      throw mediaError(400, 'VALIDATION_ERROR', 'Image file is required.', {
        file: 'Choose an image file.',
      });
    }
    if (!AVATAR_ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw mediaError(400, 'VALIDATION_ERROR', 'Invalid input.', {
        file: 'Use a PNG, JPG, WebP, or GIF image.',
      });
    }
    if (file.size > AVATAR_MAX_BYTES) {
      throw mediaError(400, 'VALIDATION_ERROR', 'Invalid input.', {
        file: 'Image must be 5 MB or smaller.',
      });
    }
    if (!mimeMatchesBuffer(file.mimetype, file.buffer)) {
      throw mediaError(400, 'VALIDATION_ERROR', 'Invalid input.', {
        file: 'File content does not match its image type.',
      });
    }
    const extension =
      extensionFromMime(file.mimetype) ?? file.mimetype.split('/')[1];
    if (!extension) {
      throw mediaError(400, 'VALIDATION_ERROR', 'Invalid input.', {
        file: 'Unsupported image type.',
      });
    }

    let uploaded: Awaited<
      ReturnType<CloudinaryService['uploadImage']>
    > | undefined;
    try {
      uploaded = await this.cloudinary.uploadImage(
        file.buffer,
        `users/${userId}`,
      );
      const normalizedExtension = uploaded.format || extension;
      const insert = newImageMediaInsert({
        userId,
        publicId: uploaded.publicId,
        extension: normalizedExtension,
        meta: {
          bytes: uploaded.bytes,
          width: uploaded.width,
          height: uploaded.height,
        },
        usageCount: 0,
      });
      const row = await this.repo.insert(insert);
      return {
        id: row.id,
        url: this.deliveryUrl(row.publicId, row.extension),
      };
    } catch (error) {
      if (uploaded?.publicId) {
        try {
          await this.cloudinary.destroyImage(uploaded.publicId);
        } catch {
          /* Best-effort; orphan cleanup job may reclaim DB-less objects. */
        }
      }
      throw error;
    }
  }
}