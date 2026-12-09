import { Injectable } from '@nestjs/common';
import { RATE_LIMIT_COPY_PER_MIN } from '../discover.config.js';

const WINDOW_MS = 60_000;

@Injectable()
export class DiscoverCopyLimiter {
  private readonly entries = new Map<string, { count: number; end: number }>();
  private nextSweepAt = 0;
  private nextCapacitySweepAt = 0;

  check(userId: string): number {
    const key = `copy:${userId}`;
    const now = Date.now();
    const fullNewKey = this.entries.size >= 10_000 && !this.entries.has(key);
    if (now >= this.nextSweepAt ||
        (fullNewKey && now >= this.nextCapacitySweepAt)) {
      for (const [k, v] of this.entries) if (v.end <= now) this.entries.delete(k);
      this.nextSweepAt = now + 30_000;
      this.nextCapacitySweepAt = now + 1_000;
    }
    let entry = this.entries.get(key);
    if (entry && entry.end <= now) {
      this.entries.delete(key);
      entry = undefined;
    }
    if (!entry) {
      if (this.entries.size >= 10_000) return 60;
      entry = { count: 0, end: now + WINDOW_MS };
      this.entries.set(key, entry);
    }
    entry.count++;
    if (entry.count >= RATE_LIMIT_COPY_PER_MIN + 1) {
      return Math.max(1, Math.ceil((entry.end - now) / 1000));
    }
    return 0;
  }
}