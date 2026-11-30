import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LearningPrivateImageStore } from './learning-private-image-store.js';

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
let folder: string | undefined;
const original = process.env.LEARNING_IMAGE_STORAGE_DIR;

afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true });
  folder = undefined;
  if (original === undefined) delete process.env.LEARNING_IMAGE_STORAGE_DIR;
  else process.env.LEARNING_IMAGE_STORAGE_DIR = original;
});

describe('private learning image store', () => {
  it('is disabled without an explicitly configured absolute storage directory', async () => {
    delete process.env.LEARNING_IMAGE_STORAGE_DIR;
    const store = new LearningPrivateImageStore();
    await expect(store.putVerified(png, 'image/png')).rejects.toThrow('not configured');
    process.env.LEARNING_IMAGE_STORAGE_DIR = 'relative/images';
    await expect(store.putVerified(png, 'image/png')).rejects.toThrow('not configured');
  });

  it('round-trips bytes with generated private keys and SHA-256 verification', async () => {
    folder = await mkdtemp(join(tmpdir(), 'practice-private-img-'));
    process.env.LEARNING_IMAGE_STORAGE_DIR = folder;
    const store = new LearningPrivateImageStore();
    const meta = await store.putVerified(png, 'image/png');
    expect(meta.storageKey).toMatch(/^[a-f0-9]{32}$/);
    expect(meta.byteSize).toBe(png.byteLength);
    expect(meta.sha256).toMatch(/^[a-f0-9]{64}$/);
    const bytes = await store.getVerified(meta.storageKey, {
      byteSize: meta.byteSize, sha256: meta.sha256, mimeType: 'image/png',
    });
    expect(bytes).toEqual(Buffer.from(png));
    await expect(store.getVerified(meta.storageKey, {
      byteSize: meta.byteSize, sha256: '0'.repeat(64), mimeType: 'image/png',
    })).rejects.toThrow('integrity');
    await store.delete(meta.storageKey);
    await expect(store.getVerified(meta.storageKey, {
      byteSize: meta.byteSize, sha256: meta.sha256, mimeType: 'image/png',
    })).rejects.toThrow();
  });

  it('inventories only regular, path-safe stored files without deleting unknown entries', async () => {
    folder = await mkdtemp(join(tmpdir(), 'practice-private-img-'));
    process.env.LEARNING_IMAGE_STORAGE_DIR = folder;
    const store = new LearningPrivateImageStore();
    const saved = await store.putVerified(png, 'image/png');
    const inventory = await store.inventory();
    expect(inventory).toHaveLength(1);
    expect(inventory[0]?.storageKey).toBe(saved.storageKey);
    expect(inventory[0]?.modifiedAt).toBeInstanceOf(Date);
    await store.getVerified(saved.storageKey, {
      byteSize: saved.byteSize, sha256: saved.sha256, mimeType: 'image/png',
    });
  });

  it('rejects path traversal and invalid types at the storage boundary', async () => {
    folder = await mkdtemp(join(tmpdir(), 'practice-private-img-'));
    process.env.LEARNING_IMAGE_STORAGE_DIR = folder;
    const store = new LearningPrivateImageStore();
    await expect(store.getVerified('../secrets', {
      byteSize: 1, sha256: 'a'.repeat(64), mimeType: 'image/png',
    })).rejects.toThrow('Invalid private image key');
    await expect(store.putVerified(png, 'image/jpeg')).rejects.toThrow('matching file signature');
  });
});
