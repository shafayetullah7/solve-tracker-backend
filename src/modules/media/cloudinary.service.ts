import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import type { Environment } from '../../config/environment.js';
import type { UploadApiResponse } from 'cloudinary';
import { buildCloudinaryImageUrl } from './media-delivery.js';

export type CloudinaryUploadResult = {
  publicId: string;
  bytes: number;
  width: number;
  height: number;
  format: string;
};

@Injectable()
export class CloudinaryService {
  private configured = false;

  constructor(
    private readonly config: ConfigService<Environment, true>,
  ) {}

  private ensureConfigured(): void {
    if (this.configured) return;
    cloudinary.config({
      cloud_name: this.config.getOrThrow('CLOUDINARY_CLOUD_NAME', {
        infer: true,
      }),
      api_key: this.config.getOrThrow('CLOUDINARY_API_KEY', { infer: true }),
      api_secret: this.config.getOrThrow('CLOUDINARY_API_SECRET', {
        infer: true,
      }),
      secure: true,
    });
    this.configured = true;
  }

  async uploadImage(
    buffer: Buffer,
    folder: string,
  ): Promise<CloudinaryUploadResult> {
    this.ensureConfigured();
    return new Promise((resolve, reject) => {
      const upload = cloudinary.uploader.upload_stream(
        {
          folder,
          resource_type: 'image',
          overwrite: false,
        },
        (error, result: UploadApiResponse | undefined) => {
          if (error || !result) {
            reject(error ?? new Error('Cloudinary upload failed.'));
            return;
          }
          resolve({
            publicId: result.public_id,
            bytes: result.bytes,
            width: result.width,
            height: result.height,
            format: result.format,
          });
        },
      );
      upload.end(buffer);
    });
  }

  /**
   * Download only a Cloudinary asset from the configured cloud. The URL is
   * built from a previously ownership-checked database record; imported JSON
   * URLs are never accepted. Reject redirects and enforce a streaming cap.
   */
  async downloadImage(publicId: string, extension: string, maxBytes: number): Promise<Buffer> {
    const cloudName = this.config.getOrThrow('CLOUDINARY_CLOUD_NAME', { infer: true });
    const url = buildCloudinaryImageUrl(cloudName, publicId, extension);
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { Accept: 'image/png, image/jpeg, image/webp, image/gif' },
    });
    if (!response.ok || !response.body) throw new Error('Cloudinary image download failed.');
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > maxBytes)
      throw new Error('Cloudinary image exceeds portable export limit.');
    const parts: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of response.body) {
        const bytes = Buffer.from(chunk);
        total += bytes.length;
        if (total > maxBytes) throw new Error('Cloudinary image exceeds portable export limit.');
        parts.push(bytes);
      }
    } finally {
      await response.body.cancel().catch(() => {});
    }
    return Buffer.concat(parts, total);
  }

  async destroyImage(publicId: string): Promise<void> {
    this.ensureConfigured();
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
  }
}