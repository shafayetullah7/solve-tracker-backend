import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service.js';
import { LearningPrivateImageStore } from './learning-private-image-store.js';

const MAX_BATCH = 100;
const RETRY_DELAY_MS = 24 * 60 * 60 * 1000;

/**
 * Explicit maintenance worker, not a scheduler or HTTP route. Each candidate
 * is transaction-locked with SKIP LOCKED to prevent duplicate work on multiple
 * maintenance processes sharing the same PostgreSQL database.
 *
 * Never deletes unknown storage inventory entries: only keys written by the
 * database trigger are eligible.
 */
@Injectable()
export class LearningImageCleanupOutboxService {
  constructor(
    private readonly database: DatabaseService,
    private readonly storage: LearningPrivateImageStore,
  ) {}

  async count(): Promise<number> {
    const { rows } = await this.database.connection.query<{ total: string }>(
      'SELECT count(*)::text AS total FROM learning_image_cleanup_outbox',
    );
    return Number(rows[0]?.total ?? 0);
  }

  async drain(now = new Date()): Promise<{
    examined: number; removed: number; failed: number;
  }> {
    let examined = 0;
    let removed = 0;
    let failed = 0;

    // Do not process newly inserted rows from an in-flight deletion until
    // their transaction commits. Retry failures only after a cool-down.
    for (let i = 0; i < MAX_BATCH; i++) {
      const client = await this.database.connection.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query<{
          id: string; storage_key: string;
        }>(
          `SELECT id, storage_key FROM learning_image_cleanup_outbox
           WHERE last_error_at IS NULL OR last_error_at <= $1
           ORDER BY queued_at, id
           FOR UPDATE SKIP LOCKED LIMIT 1`,
          [new Date(now.getTime() - RETRY_DELAY_MS)],
        );
        const row = rows[0];
        if (!row) {
          await client.query('COMMIT');
          break;
        }
        examined++;

        try {
          await this.storage.delete(row.storage_key);
        } catch (error) {
          if (!(error && typeof error === 'object' && 'code' in error &&
            error.code === 'ENOENT')) {
            await client.query(
              `UPDATE learning_image_cleanup_outbox
               SET attempts = attempts + 1, last_error_at = $2 WHERE id = $1`,
              [row.id, now],
            );
            failed++;
            await client.query('COMMIT');
            continue;
          }
        }

        // If commit fails after successful unlink the queued record survives
        // and the next attempt safely treats ENOENT as completion.
        await client.query(
          'DELETE FROM learning_image_cleanup_outbox WHERE id = $1',
          [row.id],
        );
        await client.query('COMMIT');
        removed++;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    }
    return { examined, removed, failed };
  }
}
