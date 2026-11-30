import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService } from '../../database/database.service.js';
import type { LearningImageDeletionService } from './learning-image-deletion.service.js';
import { LearningAbandonedImageService, ABANDONED_IMAGE_RETENTION_DAYS } from './learning-abandoned-image.service.js';

const ownerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const guideId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const firstAsset = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const secondAsset = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function fixture(candidates: { assetId: string; guideId: string; ownerId: string }[]) {
  const clauses: unknown[] = [];
  const queries = {
    select: vi.fn(() => {
      const query = {
        from: vi.fn(() => query),
        where: vi.fn((clause: unknown) => {
          clauses.push(clause);
          return query;
        }),
        innerJoin: vi.fn(() => query),
        orderBy: vi.fn(() => query),
        limit: vi.fn(async (limit: number) => candidates.slice(0, limit)),
      };
      return query;
    }),
  };
  const deletion = { deleteOwned: vi.fn(async () => ({ deleted: true as const })) };
  const service = new LearningAbandonedImageService(
    { db: queries } as unknown as DatabaseService,
    deletion as unknown as LearningImageDeletionService,
  );
  return { service, queries, clauses, deletion };
}

describe('thirty-day abandoned image retention', () => {
  it('reports bounded eligible candidates without invoking deletion', async () => {
    const { service, deletion, queries } = fixture([
      { assetId: firstAsset, guideId, ownerId },
    ]);
    expect(await service.preview(new Date('2026-11-30')))
      .toEqual({ eligibleInBatch: 1, retentionDays: ABANDONED_IMAGE_RETENTION_DAYS });
    expect(queries.select).toHaveBeenCalledTimes(2); // candidate query plus correlated reference lookup
    expect(deletion.deleteOwned).not.toHaveBeenCalled();
  });

  it('calls the ownership-locked deletion service rather than unlinking files directly', async () => {
    const { service, deletion } = fixture([
      { assetId: firstAsset, guideId, ownerId },
      { assetId: secondAsset, guideId, ownerId },
    ]);
    expect(await service.collect(new Date('2026-11-30')))
      .toEqual({ examined: 2, removed: 2, skipped: 0, failed: 0 });
    expect(deletion.deleteOwned).toHaveBeenNthCalledWith(1, ownerId, guideId, firstAsset);
    expect(deletion.deleteOwned).toHaveBeenNthCalledWith(2, ownerId, guideId, secondAsset);
  });

  it('skips a newly referenced or concurrently deleted candidate', async () => {
    const { service, deletion } = fixture([
      { assetId: firstAsset, guideId, ownerId },
      { assetId: secondAsset, guideId, ownerId },
    ]);
    deletion.deleteOwned.mockRejectedValueOnce({
      getStatus: () => 409, message: 'In use',
    });
    expect(await service.collect(new Date('2026-11-30')))
      .toEqual({ examined: 2, removed: 1, skipped: 1, failed: 0 });
  });

  it('does not let one storage failure terminate the whole bounded batch', async () => {
    const { service, deletion } = fixture([
      { assetId: firstAsset, guideId, ownerId },
      { assetId: secondAsset, guideId, ownerId },
    ]);
    deletion.deleteOwned.mockRejectedValueOnce(new Error('Storage unavailable'));
    expect(await service.collect(new Date('2026-11-30')))
      .toEqual({ examined: 2, removed: 1, skipped: 0, failed: 1 });
  });

  it('limits each collection pass to fifty candidates', async () => {
    const rows = Array.from({ length: 80 }, (_, index) => ({
      ownerId, guideId, assetId: `asset-${index}`,
    }));
    const { service, deletion } = fixture(rows);
    const result = await service.collect(new Date('2026-11-30'));
    expect(result.examined).toBe(50);
    expect(deletion.deleteOwned).toHaveBeenCalledTimes(50);
  });
});
