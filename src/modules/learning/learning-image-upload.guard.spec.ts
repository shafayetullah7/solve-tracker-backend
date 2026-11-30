import { afterEach, describe, expect, it, vi } from 'vitest';
import { LearningImageUploadGuard } from './learning-image-upload.guard.js';
import type { ExecutionContext } from '@nestjs/common';

const originalUpload = process.env.LEARNING_IMAGE_UPLOAD_ENABLED;
const originalDecoder = process.env.LEARNING_IMAGE_DECODER;
afterEach(() => {
  if (originalUpload === undefined) delete process.env.LEARNING_IMAGE_UPLOAD_ENABLED;
  else process.env.LEARNING_IMAGE_UPLOAD_ENABLED = originalUpload;
  if (originalDecoder === undefined) delete process.env.LEARNING_IMAGE_DECODER;
  else process.env.LEARNING_IMAGE_DECODER = originalDecoder;
});

function context(id: string, setHeader = vi.fn()): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ auth: { user: { id } } }),
      getResponse: () => ({ setHeader }),
    }),
  } as unknown as ExecutionContext;
}

describe('learning image upload guard', () => {
  it('is unavailable unless explicitly enabled with Sharp selected', () => {
    delete process.env.LEARNING_IMAGE_UPLOAD_ENABLED;
    process.env.LEARNING_IMAGE_DECODER = 'sharp';
    const guard = new LearningImageUploadGuard();
    expect(() => guard.canActivate(context('user1'))).toThrow();
    process.env.LEARNING_IMAGE_UPLOAD_ENABLED = 'true';
    delete process.env.LEARNING_IMAGE_DECODER;
    expect(() => guard.canActivate(context('user1'))).toThrow();
  });

  it('allows 20 requests per user each hour, then returns Retry-After', () => {
    process.env.LEARNING_IMAGE_UPLOAD_ENABLED = 'true';
    process.env.LEARNING_IMAGE_DECODER = 'sharp';
    const guard = new LearningImageUploadGuard();
    const setHeader = vi.fn();
    for (let n = 0; n < 20; n++) expect(guard.canActivate(context('user2', setHeader))).toBe(true);
    expect(() => guard.canActivate(context('user2', setHeader))).toThrow();
    expect(setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
    expect(guard.canActivate(context('other-user'))).toBe(true);
  });
});
