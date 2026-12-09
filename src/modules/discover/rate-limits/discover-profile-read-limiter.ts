import { Injectable } from '@nestjs/common';
import { RATE_LIMIT_PROFILE_READ_PER_MIN } from '../discover.config.js';

const WINDOW_MS = 60_000;

@Injectable()
export class DiscoverProfileReadLimiter {
  private readonly entries = new Map<string, { count: number; end: number }>();
  private nextSweepAt = 0;
  private nextCapacitySweepAt = 0;

  check(userId: string, increment = true): number {
    const key = `profile_read:${userId}`;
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
      if (!increment) return 0;
      if (this.entries.size >= 10_000) return 60;
      entry = { count: 0, end: now + WINDOW_MS };
      this.entries.set(key, entry);
    }
    if (increment) entry.count++;
    const limit = RATE_LIMIT_PROFILE_READ_PER_MIN;
    if (entry.count >= (increment ? limit + 1 : limit)) {
      return Math.max(1, Math.ceil((entry.end - now) / 1000));
    }
    return 0;
  }
}