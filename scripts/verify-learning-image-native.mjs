import 'dotenv/config';
import assert from 'node:assert/strict';

/**
 * Native image decoder smoke test. Runs only when explicitly invoked after
 * an exact Sharp dependency and its native binaries are installed.
 * Does not start Nest, connect to a database, or alter upload feature flags.
 */
const { default: sharp } = await import('sharp').catch(() => {
  throw new Error('Sharp is not installed; pin it and regenerate pnpm-lock.yaml first.');
});
const { SharpLearningImageDecoder } = await import(
  '../dist/modules/learning/learning-sharp-image-decoder.js'
);
const decoder = new SharpLearningImageDecoder();

const source = Buffer.from([17, 83, 193, 255]);
const raws = {
  png: await sharp(source, { raw: { width: 1, height: 1, channels: 4 } }).png().toBuffer(),
  jpeg: await sharp(source, { raw: { width: 1, height: 1, channels: 4 } }).jpeg().toBuffer(),
  webp: await sharp(source, { raw: { width: 1, height: 1, channels: 4 } }).webp().toBuffer(),
};
const mimeByType = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
for (const [type, input] of Object.entries(raws)) {
  const normalized = await decoder.decodeAndReencode(input, mimeByType[type]);
  assert.equal(normalized.mimeType, 'image/webp');
  assert.equal(normalized.width, 1);
  assert.equal(normalized.height, 1);
  const result = await sharp(normalized.bytes).metadata();
  assert.equal(result.format, 'webp');
  assert.equal(result.width, 1);
  assert.equal(result.height, 1);
  assert.equal(result.exif, undefined);
  assert.equal(result.xmp, undefined);
  assert.equal(result.icc, undefined);
}
await assert.rejects(decoder.decodeAndReencode(raws.png, 'image/jpeg'));
await assert.rejects(decoder.decodeAndReencode(Buffer.from('<svg/>'), 'image/svg+xml'));
console.log('Image native smoke passed for PNG, JPEG, WebP normalization and metadata omission.');
