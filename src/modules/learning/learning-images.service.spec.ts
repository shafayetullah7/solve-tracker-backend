import { describe, expect, it, vi } from 'vitest';
import { LearningImagesService } from './learning-images.service.js';
import type { DatabaseService } from '../../database/database.service.js';
import type { MediaService } from '../media/media.service.js';

const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const guideId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const mediaId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

type ImageRow = { publicId: string; extension: string; deliveryType: string };

function fixture(rows: ImageRow[]) {
  const limit = vi.fn(async () => rows);
  const query = {
    innerJoin: vi.fn(),
    where: vi.fn(),
    limit,
  };
  query.innerJoin.mockReturnValue(query);
  query.where.mockReturnValue(query);
  const from = vi.fn(() => query);
  const select = vi.fn(() => ({ from }));
  const database = { db: { select } } as unknown as DatabaseService;
  const authenticatedDownloadUrl = vi.fn(
    () => 'https://api.cloudinary.com/v1_1/demo/image/download?signed=short-lived',
  );
  const deliveryUrl = vi.fn();
  const sharedMedia = { authenticatedDownloadUrl, deliveryUrl } as unknown as MediaService;
  const service = new LearningImagesService(database, sharedMedia);
  return { service, authenticatedDownloadUrl, deliveryUrl, limit };
}

describe('shared-media learning image lookup', () => {
  it('resolves owner-scoped authenticated media via a short-lived download link', async () => {
    const { service, authenticatedDownloadUrl, deliveryUrl, limit } = fixture([
      { publicId: 'users/owner/image', extension: 'webp', deliveryType: 'authenticated' },
    ]);
    await expect(service.deliveryUrlOwned(ownerId, guideId, mediaId))
      .resolves.toContain('api.cloudinary.com');
    expect(authenticatedDownloadUrl).toHaveBeenCalledWith('users/owner/image', 'webp');
    expect(deliveryUrl).not.toHaveBeenCalled();
    expect(limit).toHaveBeenCalledWith(1);
  });

  it('rejects public avatar/gallery assets even when the owner is authorized', async () => {
    const { service, authenticatedDownloadUrl, deliveryUrl } = fixture([
      { publicId: 'users/owner/avatar', extension: 'png', deliveryType: 'upload' },
    ]);
    await expect(service.deliveryUrlOwned(ownerId, guideId, mediaId)).rejects.toThrow();
    expect(authenticatedDownloadUrl).not.toHaveBeenCalled();
    expect(deliveryUrl).not.toHaveBeenCalled();
  });

  it('does not expose a URL when no owned reference exists', async () => {
    const { service, authenticatedDownloadUrl } = fixture([]);
    await expect(service.deliveryUrlOwned(ownerId, guideId, mediaId)).rejects.toThrow();
    expect(authenticatedDownloadUrl).not.toHaveBeenCalled();
  });
});
