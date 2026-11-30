import { describe, expect, it, vi } from 'vitest';
import { SharpLearningImageDecoder } from './learning-sharp-image-decoder.js';
import { LEARNING_IMAGE_MAX_BYTES } from './learning-image-policy.js';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0xff, 0xd9]);
const webp = Buffer.from([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);

function setup(
  metadata: { format?: string; width?: number; height?: number; pages?: number } =
    { format: 'png', width: 300, height: 200, pages: 1 },
  output: { data: Buffer; info: { width: number; height: number; format: string } } =
    { data: webp, info: { width: 300, height: 200, format: 'webp' } },
) {
  const calls: unknown[] = [];
  const pipeline = {
    metadata: vi.fn(async () => metadata),
    rotate: vi.fn().mockReturnThis(),
    webp: vi.fn().mockReturnThis(),
    toBuffer: vi.fn(async () => output),
  };
  const factory = vi.fn((input: Buffer, options: unknown) => {
    calls.push({ input, options });
    return pipeline;
  });
  const decoder = new SharpLearningImageDecoder(factory);
  return { decoder, factory, pipeline, calls };
}

describe('Sharp image decoder adapter (mock processing contract)', () => {
  it('fully re-encodes PNG to WebP with bounded decoding, rotation and no metadata copying', async () => {
    const { decoder, factory, pipeline } = setup();
    const image = await decoder.decodeAndReencode(png, 'image/png');
    expect(image).toEqual({ bytes: webp, mimeType: 'image/webp', width: 300, height: 200 });
    expect(factory).toHaveBeenCalledTimes(2);
    expect(factory.mock.calls[0]?.[1]).toMatchObject({
      animated: false, pages: 1, failOn: 'warning',
      limitInputPixels: 16_777_216, limitInputChannels: 4,
    });
    expect(pipeline.rotate).toHaveBeenCalledOnce();
    expect(pipeline.webp).toHaveBeenCalledWith({ quality: 85, effort: 4 });
    expect(pipeline.toBuffer).toHaveBeenCalledWith({ resolveWithObject: true });
    expect(pipeline).not.toHaveProperty('withMetadata');
  });

  it('accepts a valid JPEG input while normalizing its stored output to WebP', async () => {
    const { decoder } = setup({ format: 'jpeg', width: 2, height: 3 });
    const image = await decoder.decodeAndReencode(jpeg, 'image/jpeg');
    expect(image.mimeType).toBe('image/webp');
  });

  it('rejects unsupported formats, truncated and mismatched declarations', async () => {
    const { decoder } = setup();
    await expect(decoder.decodeAndReencode(Buffer.from('<svg/>'), 'image/svg+xml')).rejects.toThrow();
    await expect(decoder.decodeAndReencode(png, 'image/jpeg')).rejects.toThrow();
    await expect(decoder.decodeAndReencode(new Uint8Array(), 'image/png')).rejects.toThrow();
    await expect(setup({ format: 'jpeg', width: 300, height: 200 }).decoder
      .decodeAndReencode(png, 'image/png')).rejects.toThrow('Invalid or unsupported raster');
  });

  it('rejects multi-frame inputs and pixel decompression bombs before encoding', async () => {
    for (const metadata of [
      { format: 'png', width: 300, height: 200, pages: 2 },
      { format: 'png', width: 8193, height: 200 },
      { format: 'png', width: 5000, height: 5000 },
      { format: 'png', width: 0, height: 200 },
      { format: 'png', height: 200 },
    ]) {
      const { decoder, pipeline } = setup(metadata);
      await expect(decoder.decodeAndReencode(png, 'image/png')).rejects.toThrow();
      expect(pipeline.toBuffer).not.toHaveBeenCalled();
    }
  });

  it('rejects unsafe encoded output sizes, dimensions and format', async () => {
    for (const output of [
      { data: Buffer.alloc(LEARNING_IMAGE_MAX_BYTES + 1), info: { width: 3, height: 3, format: 'webp' } },
      { data: webp, info: { width: 0, height: 3, format: 'webp' } },
      { data: webp, info: { width: 3, height: 9000, format: 'webp' } },
      { data: webp, info: { width: 3, height: 3, format: 'jpeg' } },
      { data: png, info: { width: 3, height: 3, format: 'webp' } },
    ]) {
      await expect(setup(undefined, output).decoder.decodeAndReencode(png, 'image/png'))
        .rejects.toThrow();
    }
  });
});
