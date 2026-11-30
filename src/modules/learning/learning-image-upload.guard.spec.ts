import { describe, expect, it } from 'vitest';
import { LearningImageUploadGuard } from './learning-image-upload.guard.js';
import type { ExecutionContext } from '@nestjs/common';

const context = {} as ExecutionContext;

describe('learning image upload guard', () => {
  it('fails closed when old feature flags are absent', () => {
    const guard = new LearningImageUploadGuard();
    expect(() => guard.canActivate(context)).toThrow();
  });

  it('does not reactivate legacy local uploads even with old flags enabled', () => {
    const previousUpload = process.env.LEARNING_IMAGE_UPLOAD_ENABLED;
    const previousDecoder = process.env.LEARNING_IMAGE_DECODER;
    try {
      process.env.LEARNING_IMAGE_UPLOAD_ENABLED = 'true';
      process.env.LEARNING_IMAGE_DECODER = 'sharp';
      const guard = new LearningImageUploadGuard();
      expect(() => guard.canActivate(context)).toThrow();
    } finally {
      if (previousUpload === undefined) delete process.env.LEARNING_IMAGE_UPLOAD_ENABLED;
      else process.env.LEARNING_IMAGE_UPLOAD_ENABLED = previousUpload;
      if (previousDecoder === undefined) delete process.env.LEARNING_IMAGE_DECODER;
      else process.env.LEARNING_IMAGE_DECODER = previousDecoder;
    }
  });
});
