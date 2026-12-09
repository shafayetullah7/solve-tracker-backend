import { describe, expect, it, vi } from 'vitest';
import { LearningImagesService } from '../../blocks/learning-images.service.js';
import type { DatabaseService } from '../../../../database/database.service.js';
import type { MediaService } from '../../../media/services/media.service.js';

const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const guideId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const mediaId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function fixture(rows: { publicId: string; extension: string }[]) {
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
  const deliveryUrl = vi.fn(() => 'https://res.cloudinary.com/demo/image/upload/image.webp');
  const sharedMedia = { deliveryUrl } as unknown as MediaService;
  const service = new LearningImagesService(database, sharedMedia);
  return { service, deliveryUrl, limit };
}

describe('shared-media learning image lookup', () => {
  it('uses the existing Cloudinary URL for an owner-scoped media reference', async () => {
    const { service, deliveryUrl, limit } = fixture([
      { publicId: 'users/owner/image', extension: 'webp' },
    ]);
    await expect(service.deliveryUrlOwned(ownerId, guideId, mediaId))
      .resolves.toBe('https://res.cloudinary.com/demo/image/upload/image.webp');
    expect(deliveryUrl).toHaveBeenCalledWith('users/owner/image', 'webp');
    expect(limit).toHaveBeenCalledWith(1);
  });

  it('does not expose an image when no owner-scoped link exists', async () => {
    const { service, deliveryUrl } = fixture([]);
    await expect(service.deliveryUrlOwned(ownerId, guideId, mediaId)).rejects.toThrow();
    expect(deliveryUrl).not.toHaveBeenCalled();
  });
});
