import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decodePortableImage, encodePortableImage } from './learning-portable-image.js';
import { portableGuideSchema } from './schemas/learning-portable.schema.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR3sAAAAASUVORK5CYII=',
  'base64',
);
const key = '11111111-1111-4111-8111-111111111111';
const guide = (asset: ReturnType<typeof encodePortableImage>) => ({
  schemaVersion: 1, title: 'Image lesson', description: '',
  nodes: [{
    localKey: 'step', parentLocalKey: null, title: 'Step',
    required: true, completionMode: 'manual',
    blocks: [{ type: 'image', payload: { mediaKey: key, altText: 'A circuit' } }],
  }],
  assessments: [], mediaManifest: [asset],
});

describe('portable image asset validation', () => {
  it('round-trips binary data without trusting arbitrary source URLs', () => {
    const asset = encodePortableImage(key, png);
    expect(asset.mimeType).toBe('image/png');
    expect(asset.sha256).toBe(createHash('sha256').update(png).digest('hex'));
    expect(decodePortableImage(asset)).toEqual(png);
    expect(portableGuideSchema.safeParse(guide(asset)).success).toBe(true);
  });

  it('rejects checksum substitution and MIME spoofing', () => {
    const asset = encodePortableImage(key, png);
    expect(() => decodePortableImage({ ...asset, sha256: '0'.repeat(64) })).toThrow();
    expect(() => decodePortableImage({ ...asset, mimeType: 'image/webp' })).toThrow();
  });

  it('rejects a missing or duplicated media manifest key', () => {
    const asset = encodePortableImage(key, png);
    expect(portableGuideSchema.safeParse({
      ...guide(asset), mediaManifest: [],
    }).success).toBe(false);
    expect(portableGuideSchema.safeParse({
      ...guide(asset), mediaManifest: [asset, asset],
    }).success).toBe(false);
  });

  it('does not accept oversize images', () => {
    const oversized = Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]);
    expect(() => encodePortableImage(key, oversized)).toThrow();
  });
});
