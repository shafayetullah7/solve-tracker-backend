import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { LEARNING_IMAGE_MAX_BYTES, validateLearningImageHeader, type LearningImageMimeType } from './learning-image-policy.js';

/** No writes or reads are available unless an administrator configures a
 * private persistent directory. This local adapter is for single-host setups.
 * Do not place the directory under a web server's public/static document root.
 */
@Injectable()
export class LearningPrivateImageStore {
  private root(): string {
    const configured = process.env.LEARNING_IMAGE_STORAGE_DIR;
    if (!configured || !configured.startsWith('/')) {
      throw new Error('Private learning image storage is not configured.');
    }
    return resolve(configured);
  }

  private pathFor(key: string): string {
    if (!/^[a-f0-9]{32}$/.test(key)) throw new Error('Invalid private image key.');
    return join(this.root(), key);
  }

  /** Internal only: caller must provide fully decoded/re-encoded safe bytes.
   * This method is NOT an upload validation or public API.
   */
  async putVerified(bytes: Uint8Array, mimeType: LearningImageMimeType): Promise<{
    storageKey: string; byteSize: number; sha256: string;
  }> {
    validateLearningImageHeader(bytes, mimeType);
    const storageKey = randomUUID().replaceAll('-', '');
    const directory = this.root();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const handle = await open(this.pathFor(storageKey),
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await handle.writeFile(bytes);
    } catch (error) {
      await handle.close();
      await unlink(this.pathFor(storageKey)).catch(() => undefined);
      throw error;
    }
    await handle.close();
    return {
      storageKey,
      byteSize: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }

  async getVerified(key: string, expected: { byteSize: number; sha256: string; mimeType: LearningImageMimeType }): Promise<Buffer> {
    const handle = await open(this.pathFor(key), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== expected.byteSize ||
        stat.size > LEARNING_IMAGE_MAX_BYTES) throw new Error('Image storage metadata mismatch.');
      const bytes = await handle.readFile();
      validateLearningImageHeader(bytes, expected.mimeType);
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (digest !== expected.sha256) throw new Error('Image storage integrity check failed.');
      return bytes;
    } finally {
      await handle.close();
    }
  }

  /** Read-only inventory for reconciliation. Never follow links or recurse.
   * Unknown files are reported, not automatically deleted.
   */
  async inventory(): Promise<{ storageKey: string; modifiedAt: Date }[]> {
    const entries = await readdir(this.root(), { withFileTypes: true });
    const files: { storageKey: string; modifiedAt: Date }[] = [];
    for (const entry of entries) {
      if (!/^[a-f0-9]{32}$/.test(entry.name) || !entry.isFile()) continue;
      const path = this.pathFor(entry.name);
      const stat = await lstat(path);
      if (stat.isFile()) files.push({
        storageKey: entry.name,
        modifiedAt: stat.mtime,
      });
    }
    return files;
  }

  async delete(key: string): Promise<void> {
    await unlink(this.pathFor(key));
  }
}
