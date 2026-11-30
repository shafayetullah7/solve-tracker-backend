import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { LearningImageIngestionService } from './learning-image-ingestion.service.js';
import { DisabledLearningImageDecoder, type LearningImageDecoder } from './learning-image-decoder.js';
import type { UserLockRepository } from '../../database/user-lock.repository.js';
import type { LearningPrivateImageStore } from './learning-private-image-store.js';

const guideId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ownerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const webpOutput = Uint8Array.from([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);
const fakeDecoder: LearningImageDecoder = {
  decodeAndReencode: vi.fn(async () => ({
    bytes: webpOutput, mimeType: 'image/webp' as const, width: 1, height: 1,
  })),
};

function fixture(owned = true, assetCount = 0, commitFails = false, replay?: {
  uploadRequestHash: string; deletingAt?: Date | null;
}) {
  let selects = 0;
  const tx = {
    select: vi.fn(() => ({
      from: () => ({
        where: () => {
          const index = selects++;
          const value = index === 0 ? (owned ? [{ id: guideId }] : []) : index === 1 ? (replay ? [{ id: requestId, uploadRequestHash: replay.uploadRequestHash,
            deletingAt: replay.deletingAt ?? null, mimeType: 'image/webp', byteSize: 12,
            width: 1, height: 1, altText: 'Board' }] : []) : [{ total: assetCount }];
          return { limit: async () => value, then: (resolve: (value: unknown) => void) => resolve(value) };
        },
      }),
    })),
    insert: vi.fn(() => ({
      values: () => ({
        returning: async () => [{ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }],
      }),
    })),
  };
  const accounts = { withLockedUser: vi.fn(async (_id: string, work: (tx: unknown) => Promise<unknown>) => {
    const result = await work(tx);
    if (commitFails) throw new Error('database commit failed');
    return result;
  }) };
  const storage = {
    putVerified: vi.fn(async () => ({
      storageKey: 'a'.repeat(32), byteSize: webpOutput.length, sha256: 'a'.repeat(64),
    })),
    delete: vi.fn(async () => {}),
  };
  const service = new LearningImageIngestionService(
    accounts as unknown as UserLockRepository,
    storage as unknown as LearningPrivateImageStore,
    fakeDecoder,
  );
  return { tx, accounts, storage, service };
}

describe('internal image ingestion boundary', () => {
  it('fails closed without a configured decoder', async () => {
    const { service, storage } = fixture();
    const disabled = new LearningImageIngestionService(
      { withLockedUser: vi.fn() } as unknown as UserLockRepository,
      storage as unknown as LearningPrivateImageStore,
      new DisabledLearningImageDecoder(),
    );
    await expect(disabled.ingestOwned(ownerId, guideId, png, 'image/png', 'Board', requestId))
      .rejects.toThrow();
    expect(storage.putVerified).not.toHaveBeenCalled();
    expect(service).toBeDefined();
  });

  it('rejects malformed requests before storage or ownership transactions', async () => {
    const { service, storage, accounts } = fixture();
    await expect(service.ingestOwned(ownerId, guideId, png, 'image/jpeg', 'Board', requestId)).rejects.toThrow();
    await expect(service.ingestOwned(ownerId, guideId, png, 'image/png', '  ', requestId)).rejects.toThrow();
    expect(storage.putVerified).not.toHaveBeenCalled();
    expect(accounts.withLockedUser).not.toHaveBeenCalled();
  });

  it('keeps non-owned or over-limit guides from writing any files', async () => {
    for (const state of [[false, 0], [true, 100]] as const) {
      const { service, storage } = fixture(...state);
      await expect(service.ingestOwned(ownerId, guideId, png, 'image/png', 'Board', requestId)).rejects.toThrow();
      expect(storage.putVerified).not.toHaveBeenCalled();
    }
  });

  it('stores verified server-derived metadata and never returns storage keys', async () => {
    const { service, storage, tx } = fixture();
    const receipt = await service.ingestOwned(ownerId, guideId, png, 'image/png', ' Board ', requestId);
    expect(receipt).toMatchObject({ guideId, mimeType: 'image/webp', altText: 'Board' });
    expect(receipt).not.toHaveProperty('storageKey');
    expect(tx.insert).toHaveBeenCalled();
    expect(storage.putVerified).toHaveBeenCalled();
  });

  it('accepts a trusted decoder normalizing PNG input into private WebP output', async () => {
    const { accounts, storage } = fixture();
    const webp = Uint8Array.from([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);
    const decoder: LearningImageDecoder = {
      decodeAndReencode: async () => ({
        bytes: webp, mimeType: 'image/webp', width: 1, height: 1,
      }),
    };
    const service = new LearningImageIngestionService(
      accounts as unknown as UserLockRepository,
      storage as unknown as LearningPrivateImageStore,
      decoder,
    );
    const result = await service.ingestOwned(ownerId, guideId, png, 'image/png', 'Board', requestId);
    expect(result?.mimeType).toBe('image/webp');
    expect(storage.putVerified).toHaveBeenCalledWith(webp, 'image/webp');
  });

  it('refuses an unnormalized decoder result before ownership or storage work', async () => {
    const { accounts, storage } = fixture();
    const unnormalized: LearningImageDecoder = {
      decodeAndReencode: async () => ({
        bytes: png, mimeType: 'image/png', width: 1, height: 1,
      }),
    };
    const service = new LearningImageIngestionService(
      accounts as unknown as UserLockRepository,
      storage as unknown as LearningPrivateImageStore, unnormalized,
    );
    await expect(service.ingestOwned(ownerId, guideId, png, 'image/png', 'Board', requestId))
      .rejects.toThrow();
    expect(accounts.withLockedUser).not.toHaveBeenCalled();
    expect(storage.putVerified).not.toHaveBeenCalled();
  });

  it('replays the same request without consuming quota or creating another object', async () => {
    const requestHash = createHash('sha256')
      .update(String(png.byteLength)).update(':').update(png).update(':')
      .update('image/png').update(':').update('Board').digest('hex');
    const { service, storage, tx } = fixture(true, 100, false, { uploadRequestHash: requestHash });
    const result = await service.ingestOwned(ownerId, guideId, png, 'image/png', 'Board', requestId);
    expect(result).toMatchObject({ assetId: requestId, guideId, mimeType: 'image/webp' });
    expect(storage.putVerified).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('rejects a request ID reused for other image data or an asset being deleted', async () => {
    const { service, storage } = fixture(true, 0, false, { uploadRequestHash: 'b'.repeat(64) });
    await expect(service.ingestOwned(ownerId, guideId, png, 'image/png', 'Board', requestId))
      .rejects.toThrow();
    expect(storage.putVerified).not.toHaveBeenCalled();

    const requestHash = createHash('sha256')
      .update(String(png.byteLength)).update(':').update(png).update(':')
      .update('image/png').update(':').update('Board').digest('hex');
    const pending = fixture(true, 0, false, {
      uploadRequestHash: requestHash, deletingAt: new Date(),
    });
    await expect(pending.service.ingestOwned(ownerId, guideId, png, 'image/png', 'Board', requestId))
      .rejects.toThrow();
    expect(pending.storage.putVerified).not.toHaveBeenCalled();
  });

  it('attempts file cleanup when the database commit fails', async () => {
    const { service, storage } = fixture(true, 0, true);
    await expect(service.ingestOwned(ownerId, guideId, png, 'image/png', 'Board', requestId))
      .rejects.toThrow('database commit failed');
    expect(storage.delete).toHaveBeenCalledWith('a'.repeat(32));
  });
});
