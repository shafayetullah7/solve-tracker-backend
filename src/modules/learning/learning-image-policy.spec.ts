import { describe, expect, it } from 'vitest';
import {
  detectLearningImageMime,
  LEARNING_IMAGE_MAX_BYTES,
  learningImageMetadataSchema,
  validateLearningImageHeader,
} from './learning-image-policy.js';

const png = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
const jpeg = Uint8Array.from([0xff,0xd8,0xff,0xe0,0x00,0x00,0xff,0xd9]);
const webp = Uint8Array.from([82,73,70,70,4,0,0,0,87,69,66,80]);
const svg = new TextEncoder().encode('<svg onload="alert(1)"></svg>');

describe('learning image admission policy', () => {
  it('recognizes supported raster signatures', () => {
    expect(detectLearningImageMime(png)).toBe('image/png');
    expect(detectLearningImageMime(jpeg)).toBe('image/jpeg');
    expect(detectLearningImageMime(webp)).toBe('image/webp');
  });
  it('rejects SVG and declared MIME mismatches', () => {
    expect(detectLearningImageMime(svg)).toBeNull();
    expect(() => validateLearningImageHeader(svg, 'image/png')).toThrow();
    expect(() => validateLearningImageHeader(png, 'image/jpeg')).toThrow();
    expect(() => validateLearningImageHeader(new Uint8Array(), 'image/png')).toThrow();
  });
  it('caps compressed bytes before attempting image decoding', () => {
    const tooLarge = new Uint8Array(LEARNING_IMAGE_MAX_BYTES + 1);
    tooLarge.set(png);
    expect(() => validateLearningImageHeader(tooLarge, 'image/png')).toThrow(/size/);
  });
  it('bounds dimensions, alt text, MIME and SHA metadata', () => {
    const valid = {
      mimeType: 'image/webp', byteSize: 12000, sha256: 'a'.repeat(64),
      width: 800, height: 600, altText: 'A microcontroller board',
    };
    expect(learningImageMetadataSchema.parse(valid)).toEqual(valid);
    for (const bad of [
      { ...valid, mimeType: 'image/svg+xml' },
      { ...valid, width: 0 },
      { ...valid, height: 10000 },
      { ...valid, byteSize: LEARNING_IMAGE_MAX_BYTES + 1 },
      { ...valid, altText: '   ' },
      { ...valid, sha256: 'wrong' },
    ]) expect(learningImageMetadataSchema.safeParse(bad).success).toBe(false);
  });
});
