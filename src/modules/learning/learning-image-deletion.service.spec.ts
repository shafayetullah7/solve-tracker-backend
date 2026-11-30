import { describe, expect, it, vi } from 'vitest';
import { LearningImageDeletionService } from './learning-image-deletion.service.js';
import type { UserLockRepository } from '../../database/user-lock.repository.js';
import type { LearningPrivateImageStore } from './learning-private-image-store.js';

const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const guideId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const assetId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const storageKey = 'd'.repeat(32);

function fixture(options: {
  owned?: boolean;
  found?: boolean;
  references?: number;
  alreadyPending?: boolean;
  storageError?: Error & { code?: string };
} = {}) {
  let reads = 0;
  const queryValues = [
    options.owned === false ? [] : [{ id: guideId }],
    options.found === false ? [] : [{
      id: assetId, storageKey, deletingAt: options.alreadyPending ? new Date() : null,
    }],
    [{ total: options.references ?? 0 }],
  ];
  const tx = {
    select: vi.fn(() => ({
      from: () => ({
        where: () => {
          const value = queryValues[reads++] ?? [];
          return {
            limit: async () => value,
            then: (resolve: (data: unknown) => void) => resolve(value),
          };
        },
      }),
    })),
    update: vi.fn(() => ({
      set: () => ({ where: async () => [] }),
    })),
    delete: vi.fn(() => ({
      where: async () => [],
    })),
  };
  const owners = {
    withLockedUser: vi.fn(async (_id: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(tx)),
  };
  const storage = {
    delete: vi.fn(async () => {
      if (options.storageError) throw options.storageError;
    }),
  };
  const service = new LearningImageDeletionService(
    owners as unknown as UserLockRepository,
    storage as unknown as LearningPrivateImageStore,
  );
  return { service, tx, owners, storage };
}

describe('reference-aware private image deletion', () => {
  it('does not touch storage if the guide or asset is not owned', async () => {
    for (const options of [{ owned: false }, { found: false }]) {
      const { service, storage } = fixture(options);
      await expect(service.deleteOwned(ownerId, guideId, assetId)).rejects.toThrow();
      expect(storage.delete).not.toHaveBeenCalled();
    }
  });

  it('refuses deletion when any authored or recoverable step still references the image', async () => {
    const { service, tx, storage } = fixture({ references: 2 });
    await expect(service.deleteOwned(ownerId, guideId, assetId)).rejects.toThrow();
    expect(tx.update).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('marks the record before unlinking and finalizes only after cleanup', async () => {
    const { service, tx, owners, storage } = fixture();
    await expect(service.deleteOwned(ownerId, guideId, assetId))
      .resolves.toEqual({ deleted: true });
    expect(tx.update).toHaveBeenCalledOnce();
    expect(storage.delete).toHaveBeenCalledWith(storageKey);
    expect(tx.delete).toHaveBeenCalledOnce();
    expect(owners.withLockedUser).toHaveBeenCalledTimes(2);
  });

  it('retains the pending row when object deletion fails', async () => {
    const { service, tx } = fixture({ storageError: new Error('disk temporarily unavailable') });
    await expect(service.deleteOwned(ownerId, guideId, assetId)).rejects.toThrow();
    expect(tx.update).toHaveBeenCalledOnce();
    expect(tx.delete).not.toHaveBeenCalled();
  });

  it('allows idempotent retry after the object was already removed', async () => {
    const gone = Object.assign(new Error('no such file'), { code: 'ENOENT' });
    const { service, tx } = fixture({ alreadyPending: true, storageError: gone });
    await expect(service.deleteOwned(ownerId, guideId, assetId))
      .resolves.toEqual({ deleted: true });
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.delete).toHaveBeenCalledOnce();
  });
});
