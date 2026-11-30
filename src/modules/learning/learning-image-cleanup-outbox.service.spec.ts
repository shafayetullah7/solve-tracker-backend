import { describe, expect, it, vi } from 'vitest';
import { LearningImageCleanupOutboxService } from './learning-image-cleanup-outbox.service.js';
import type { DatabaseService } from '../../database/database.service.js';
import type { LearningPrivateImageStore } from './learning-private-image-store.js';

const key = 'a'.repeat(32);
function fixture(error?: Error & { code?: string }) {
  let claimed = false;
  const queries: string[] = [];
  const query = vi.fn(async (sql: string) => {
    queries.push(sql);
    if (sql.startsWith('SELECT count(')) return { rows: [{ total: '3' }] };
    if (sql.includes('FOR UPDATE SKIP LOCKED')) {
      if (claimed) return { rows: [] };
      claimed = true;
      return { rows: [{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', storage_key: key }] };
    }
    return { rows: [] };
  });
  const client = { query, release: vi.fn() };
  const connection = { query, connect: vi.fn(async () => client) };
  const storage = { delete: vi.fn(async () => { if (error) throw error; }) };
  const service = new LearningImageCleanupOutboxService(
    { connection } as unknown as DatabaseService,
    storage as unknown as LearningPrivateImageStore,
  );
  return { service, queries, client, storage };
}

describe('durable private image cleanup outbox', () => {
  it('reads queue depth without exposing storage keys', async () => {
    const { service, storage } = fixture();
    expect(await service.count()).toBe(3);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('locks, unlinks and removes committed queue entries', async () => {
    const { service, queries, storage, client } = fixture();
    expect(await service.drain()).toEqual({ examined: 1, removed: 1, failed: 0 });
    expect(queries.some(q => q.includes('FOR UPDATE SKIP LOCKED'))).toBe(true);
    expect(storage.delete).toHaveBeenCalledWith(key);
    expect(queries.some(q => q.startsWith('DELETE FROM learning_image_cleanup_outbox'))).toBe(true);
    expect(client.release).toHaveBeenCalled();
  });

  it('treats an already-missing filesystem object as completed cleanup', async () => {
    const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
    const { service, queries } = fixture(missing);
    expect(await service.drain()).toEqual({ examined: 1, removed: 1, failed: 0 });
    expect(queries.some(q => q.startsWith('DELETE FROM learning_image_cleanup_outbox'))).toBe(true);
  });

  it('retains the queued key and records retry metadata on storage failures', async () => {
    const { service, queries } = fixture(new Error('volume unavailable'));
    expect(await service.drain()).toEqual({ examined: 1, removed: 0, failed: 1 });
    expect(queries.some(q => q.includes('SET attempts = attempts + 1'))).toBe(true);
    expect(queries.some(q => q.startsWith('DELETE FROM learning_image_cleanup_outbox'))).toBe(false);
  });
});
