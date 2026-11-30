import { describe, expect, it, vi } from 'vitest';
import { LearningImageReconciliationService } from './learning-image-reconciliation.service.js';
import type { DatabaseService } from '../../database/database.service.js';
import type { LearningPrivateImageStore } from './learning-private-image-store.js';
import type { LearningImageDeletionService } from './learning-image-deletion.service.js';

const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const guideId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const assetId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const knownKey = 'a'.repeat(32);
const orphanKey = 'b'.repeat(32);
const missingKey = 'c'.repeat(32);

function fixture() {
  const assets = [
    { storageKey: knownKey, deletingAt: null },
    { storageKey: missingKey, deletingAt: new Date('2025-01-01') },
  ];
  const pending = [{ ownerId, guideId, assetId }];
  const database = {
    db: {
      select: () => ({
        from: () => {
          const query = {
            innerJoin: () => query,
            where: () => query,
            limit: async () => pending,
            then: (resolve: (value: unknown) => void) => resolve(assets),
          };
          return query;
        },
      }),
    },
  };
  const storage = {
    inventory: vi.fn(async () => [
      { storageKey: knownKey, modifiedAt: new Date('2025-01-01') },
      { storageKey: orphanKey, modifiedAt: new Date('2025-01-01') },
    ]),
    delete: vi.fn(),
  };
  const deletion = { deleteOwned: vi.fn(async () => ({ deleted: true })) };
  const service = new LearningImageReconciliationService(
    database as unknown as DatabaseService,
    storage as unknown as LearningPrivateImageStore,
    deletion as unknown as LearningImageDeletionService,
  );
  return { service, storage, deletion };
}

describe('conservative private image reconciliation', () => {
  it('reports missing and untracked files but never removes them', async () => {
    const { service, storage, deletion } = fixture();
    const result = await service.audit(new Date('2026-11-30'));
    expect(result).toMatchObject({
      registered: 2,
      storageFiles: 2,
      untrackedKeys: [orphanKey],
      staleUntrackedKeys: [orphanKey],
      missingKeys: [missingKey],
      pendingDeletions: 1,
    });
    expect(storage.delete).not.toHaveBeenCalled();
    expect(deletion.deleteOwned).not.toHaveBeenCalled();
  });

  it('retries aged pending rows via the existing owner-checked deletion service', async () => {
    const { service, deletion, storage } = fixture();
    expect(await service.retryPending(new Date('2026-11-30')))
      .toEqual({ examined: 1, removed: 1, failed: 0 });
    expect(deletion.deleteOwned).toHaveBeenCalledWith(ownerId, guideId, assetId);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('counts cleanup failures without aborting the reconciliation batch', async () => {
    const { service, deletion } = fixture();
    deletion.deleteOwned.mockRejectedValueOnce(new Error('storage offline'));
    expect(await service.retryPending(new Date('2026-11-30')))
      .toEqual({ examined: 1, removed: 0, failed: 1 });
  });
});
