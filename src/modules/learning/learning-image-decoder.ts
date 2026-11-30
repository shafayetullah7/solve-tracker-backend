import type { LearningImageMimeType } from './learning-image-policy.js';

/** Decoder adapters must fully decode and re-encode the input as a safe
 * single-frame raster image. Do not pass untrusted bytes through unchanged.
 */
export type DecodedLearningImage = {
  bytes: Uint8Array;
  mimeType: LearningImageMimeType;
  width: number;
  height: number;
};

export interface LearningImageDecoder {
  decodeAndReencode(input: Uint8Array, declaredMime: string): Promise<DecodedLearningImage>;
}

/** Fail closed until a reviewed, resource-bounded image decoder is installed.
 * This provider prevents accidental exposure of an incomplete upload pipeline.
 */
export const LEARNING_IMAGE_DECODER = Symbol('LEARNING_IMAGE_DECODER');

export class DisabledLearningImageDecoder implements LearningImageDecoder {
  async decodeAndReencode(): Promise<never> {
    throw new Error('Learning image decoder is not configured.');
  }
}
