import { describe, expect, it, vi } from 'vitest';
import { LearningImagesController } from '../../blocks/learning-images.controller.js';
import type { LearningImagesService } from '../../blocks/learning-images.service.js';
import type { AuthenticatedRequest } from '../../../auth/http/access.guard.js';
import type { Response } from 'express';

const guideId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const mediaId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const userId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('learning Cloudinary delivery', () => {
  it('requires an owned guide reference and redirects without caching', async () => {
    const url = 'https://res.cloudinary.com/demo/image/upload/example.webp';
    const deliveryUrlOwned = vi.fn().mockResolvedValue(url);
    const headers = new Map<string, string>();
    const redirect = vi.fn();
    const response = {
      setHeader: (key: string, value: string) => { headers.set(key, value); },
      redirect,
    } as unknown as Response;
    const controller = new LearningImagesController(
      { deliveryUrlOwned } as unknown as LearningImagesService,
    );
    const req = { auth: { user: { id: userId } } } as AuthenticatedRequest;
    await controller.get(req, guideId, mediaId, response);
    expect(deliveryUrlOwned).toHaveBeenCalledWith(userId, guideId, mediaId);
    expect(headers.get('Cache-Control')).toBe('private, no-store');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(redirect).toHaveBeenCalledWith(302, url);
  });

  it('returns the delivery URL as JSON when the browser asks for it', async () => {
    const url = 'https://res.cloudinary.com/demo/image/upload/example.webp';
    const json = vi.fn();
    const headers = new Map<string, string>();
    const response = {
      setHeader: (key: string, value: string) => { headers.set(key, value); },
      status: vi.fn().mockReturnValue({ json }),
      redirect: vi.fn(),
    } as unknown as Response;
    const controller = new LearningImagesController(
      { deliveryUrlOwned: vi.fn().mockResolvedValue(url) } as unknown as LearningImagesService,
    );
    const req = {
      auth: { user: { id: userId } },
      get: (name: string) => (name === 'accept' ? 'application/json' : undefined),
      headers: { accept: 'application/json' },
    } as unknown as AuthenticatedRequest;
    await controller.get(req, guideId, mediaId, response);
    expect(response.status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith({ url });
    expect(headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('rejects malformed IDs before accessing shared media', async () => {
    const deliveryUrlOwned = vi.fn();
    const controller = new LearningImagesController(
      { deliveryUrlOwned } as unknown as LearningImagesService,
    );
    const req = { auth: { user: { id: userId } } } as AuthenticatedRequest;
    await expect(controller.get(req, '../bad', mediaId, {} as Response)).rejects.toThrow();
    await expect(controller.get(req, guideId, '../bad', {} as Response)).rejects.toThrow();
    expect(deliveryUrlOwned).not.toHaveBeenCalled();
  });
});
