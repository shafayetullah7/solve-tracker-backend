import { describe, expect, it, vi } from 'vitest';
import { MediaService } from '../services/media.service.js';
import { MediaController } from '../media.controller.js';
import type { MediaRepository } from '../media.repository.js';
import type { CloudinaryService } from '../services/cloudinary.service.js';
import type { ConfigService } from '@nestjs/config';
import type { Environment } from '../../../config/environment.js';
import type { AuthenticatedRequest } from '../../auth/http/access.guard.js';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const otherUserId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const mediaId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const url = 'https://res.cloudinary.com/demo/image/upload/users/example.webp';

function fixture(record?: {
  id: string;
  provider: string;
  resourceType: string;
  publicId: string;
  extension: string;
}) {
  const findOwned = vi.fn(async (owner: string) => owner === userId ? record : undefined);
  const repo = { findOwned } as unknown as MediaRepository;
  const config = {
    getOrThrow: vi.fn(() => 'demo'),
  } as unknown as ConfigService<Environment, true>;
  const service = new MediaService(repo, {} as CloudinaryService, config);
  return { service, findOwned };
}

describe('owner-scoped uploaded image lookup', () => {
  const ownedImage = {
    id: mediaId,
    provider: 'cloudinary',
    resourceType: 'image',
    publicId: 'users/example',
    extension: 'webp',
  };

  it('allows owners to resolve unlinked media for authoring previews', async () => {
    const { service, findOwned } = fixture(ownedImage);
    await expect(service.resolveOwnedImage(userId, mediaId))
      .resolves.toEqual({ id: mediaId, url });
    expect(findOwned).toHaveBeenCalledWith(userId, mediaId);
  });

  it('does not return another owner’s media', async () => {
    const { service } = fixture(ownedImage);
    await expect(service.resolveOwnedImage(otherUserId, mediaId)).rejects.toThrow();
  });

  it('rejects invalid, unsupported and missing media before producing a URL', async () => {
    const { service, findOwned } = fixture(ownedImage);
    await expect(service.resolveOwnedImage(userId, '../other')).rejects.toThrow();
    expect(findOwned).not.toHaveBeenCalled();
    const { service: absent } = fixture();
    await expect(absent.resolveOwnedImage(userId, mediaId)).rejects.toThrow();
    const { service: unsupported } = fixture({ ...ownedImage, resourceType: 'video' });
    await expect(unsupported.resolveOwnedImage(userId, mediaId)).rejects.toThrow();
  });

  it('exposes the lookup through the authenticated media controller', async () => {
    const { service } = fixture(ownedImage);
    const controller = new MediaController(service);
    const req = { auth: { user: { id: userId } } } as AuthenticatedRequest;
    await expect(controller.resolveOwned(req, mediaId))
      .resolves.toEqual({ id: mediaId, url });
  });
});
