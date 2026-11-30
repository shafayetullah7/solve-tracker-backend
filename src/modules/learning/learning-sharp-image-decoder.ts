import { createRequire } from 'node:module';
import { Injectable } from '@nestjs/common';
import {
  LEARNING_IMAGE_MAX_BYTES,
  validateLearningImageHeader,
  type LearningImageMimeType,
} from './learning-image-policy.js';
import type { DecodedLearningImage, LearningImageDecoder } from './learning-image-decoder.js';

// Keep the decoder optional until Sharp and its native binaries have been
// installed and locked for every target platform. This module never loads Sharp
// merely because the Nest application starts.
type SharpMetadata = {
  format?: string;
  width?: number;
  height?: number;
  pages?: number;
};
type SharpOutput = {
  data: Buffer;
  info: { width: number; height: number; format: string };
};
type SharpPipeline = {
  metadata(): Promise<SharpMetadata>;
  rotate(): SharpPipeline;
  webp(options: { quality: number; effort: number }): SharpPipeline;
  toBuffer(options: { resolveWithObject: true }): Promise<SharpOutput>;
};
type SharpFactory = (
  data: Buffer,
  options: {
    animated: false;
    pages: 1;
    failOn: 'warning';
    limitInputPixels: number;
    limitInputChannels: number;
  },
) => SharpPipeline;

const MAX_DECODED_PIXELS = 16_777_216;
const MAX_DIMENSION = 8192;
const require = createRequire(import.meta.url);

function loadSharp(): SharpFactory {
  // Dynamic loading avoids introducing a broken frozen install. Do not enable
  // the decoder provider until sharp is pinned in package.json + pnpm-lock.yaml.
  const module = require('sharp') as { default?: SharpFactory } | SharpFactory;
  const factory = typeof module === 'function' ? module : module.default;
  if (!factory) throw new Error('Sharp image decoder is unavailable.');
  return factory;
}

const expectedFormat: Record<LearningImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
};

@Injectable()
export class SharpLearningImageDecoder implements LearningImageDecoder {
  constructor(private readonly factory?: SharpFactory) {}

  /** Fail at application startup when explicitly enabled without Sharp installed. */
  static assertAvailable(): void {
    loadSharp();
  }

  async decodeAndReencode(
    input: Uint8Array,
    declaredMime: string,
  ): Promise<DecodedLearningImage> {
    const sourceMime = validateLearningImageHeader(input, declaredMime);
    // Both input passes use a strict pixel cap; the metadata pass is not
    // treated as proof of valid image content.
    const options = {
      animated: false as const,
      pages: 1 as const,
      failOn: 'warning' as const,
      limitInputPixels: MAX_DECODED_PIXELS,
      limitInputChannels: 4,
    };
    const bytes = Buffer.from(input);
    const sharp = this.factory ?? loadSharp();
    const metadata = await sharp(bytes, options).metadata();

    if (metadata.format !== expectedFormat[sourceMime] ||
      !Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) ||
      !metadata.width || !metadata.height ||
      metadata.width > MAX_DIMENSION || metadata.height > MAX_DIMENSION ||
      metadata.width * metadata.height > MAX_DECODED_PIXELS ||
      (metadata.pages ?? 1) !== 1) {
      throw new Error('Invalid or unsupported raster image.');
    }

    // Always generate a fresh WebP. No withMetadata call: EXIF, XMP and ICC
    // input metadata are intentionally not copied into the stored output.
    const output = await sharp(bytes, options)
      .rotate()
      .webp({ quality: 85, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    if (output.info.format !== 'webp' ||
      !Number.isInteger(output.info.width) ||
      !Number.isInteger(output.info.height) ||
      output.info.width < 1 || output.info.height < 1 ||
      output.info.width > MAX_DIMENSION || output.info.height > MAX_DIMENSION ||
      output.info.width * output.info.height > MAX_DECODED_PIXELS ||
      output.data.byteLength === 0 ||
      output.data.byteLength > LEARNING_IMAGE_MAX_BYTES) {
      throw new Error('Encoded image exceeds safe output limits.');
    }
    validateLearningImageHeader(output.data, 'image/webp');
    return {
      bytes: output.data,
      mimeType: 'image/webp',
      width: output.info.width,
      height: output.info.height,
    };
  }
}
