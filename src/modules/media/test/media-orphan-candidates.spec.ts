import { describe, expect, it, vi } from 'vitest';
import { MediaRepository } from '../media.repository.js';
import type { DatabaseService } from '../../../database/database.service.js';

function setup() {
  const limit = vi.fn(async () => []);
  const query = {
    where: vi.fn(),
    orderBy: vi.fn(),
    limit,
  };
  query.where.mockReturnValue(query);
  query.orderBy.mockReturnValue(query);
  const from = vi.fn(() => query);
  const select = vi.fn(() => ({ from }));
  const db = { db: { select } } as unknown as DatabaseService;
  return { repository: new MediaRepository(db), select, query, limit };
}

describe('learning-aware media orphan discovery', () => {
  it('limits candidate discovery to a bounded batch', async () => {
    const { repository, select, query, limit } = setup();
    await expect(repository.listUnreferencedCandidates(new Date('2026-11-01'), 25))
      .resolves.toEqual([]);
    expect(select).toHaveBeenCalledOnce();
    expect(query.where).toHaveBeenCalledOnce();
    expect(query.orderBy).toHaveBeenCalledOnce();
    expect(limit).toHaveBeenCalledWith(25);
  });

  it('rejects unbounded cleanup scans before accessing storage', async () => {
    const { repository, select } = setup();
    for (const count of [-1, 0, 101, 1.5, NaN]) {
      await expect(repository.listUnreferencedCandidates(new Date(), count))
        .rejects.toThrow(RangeError);
    }
    expect(select).not.toHaveBeenCalled();
  });
});
