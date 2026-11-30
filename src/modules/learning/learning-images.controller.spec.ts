import { describe, expect, it, vi } from 'vitest';
import { LearningImagesController } from './learning-images.controller.js';
import type { LearningImagesService } from './learning-images.service.js';
import type { LearningImageDeletionService } from './learning-image-deletion.service.js';
import type { AuthenticatedRequest } from '../auth/access.guard.js';
import type { Response } from 'express';

const guideId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const assetId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const userId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('private image retrieval response', () => {
  it('requests an owner-scoped image and sets private non-cacheable headers', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const readOwned = vi.fn().mockResolvedValue({ bytes, mimeType: 'image/png' });
    const headers = new Map<string, string>();
    const send = vi.fn();
    const response = { setHeader: (key: string, value: string) => {
      headers.set(key, value);
    }, send } as unknown as Response;
    const controller = new LearningImagesController({ readOwned } as unknown as LearningImagesService,
      { deleteOwned: vi.fn() } as unknown as LearningImageDeletionService);
    const req = { auth: { user: { id: userId } } } as AuthenticatedRequest;
    await controller.get(req, guideId, assetId, response);
    expect(readOwned).toHaveBeenCalledWith(userId, guideId, assetId);
    expect(headers.get('Cache-Control')).toBe('private, no-store');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(headers.get('Content-Type')).toBe('image/png');
    expect(send).toHaveBeenCalledWith(bytes);
  });

  it('delegates deletion with authenticated identity and validated IDs', async () => {
    const deleteOwned = vi.fn().mockResolvedValue({ deleted: true });
    const controller = new LearningImagesController(
      { readOwned: vi.fn() } as unknown as LearningImagesService,
      { deleteOwned } as unknown as LearningImageDeletionService,
    );
    const req = { auth: { user: { id: userId } } } as AuthenticatedRequest;
    await expect(controller.delete(req, guideId, assetId)).resolves.toEqual({ deleted: true });
    expect(deleteOwned).toHaveBeenCalledWith(userId, guideId, assetId);
    await expect(controller.delete(req, guideId, '../bad')).rejects.toThrow();
    expect(deleteOwned).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed guide and asset IDs without accessing private storage', async () => {
    const readOwned = vi.fn();
    const controller = new LearningImagesController({ readOwned } as unknown as LearningImagesService,
      { deleteOwned: vi.fn() } as unknown as LearningImageDeletionService);
    const req = { auth: { user: { id: userId } } } as AuthenticatedRequest;
    const response = {} as Response;
    await expect(controller.get(req, '../bad', assetId, response)).rejects.toThrow();
    await expect(controller.get(req, guideId, '../bad', response)).rejects.toThrow();
    expect(readOwned).not.toHaveBeenCalled();
  });
});
