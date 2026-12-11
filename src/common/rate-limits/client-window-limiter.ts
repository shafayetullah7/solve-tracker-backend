const WINDOW_MS = 60_000;
const MAX_TRACKED_CLIENTS = 10_000;

/**
 * Fixed one-minute window per client key (usually the request IP), held in
 * process memory. Returns the seconds to wait, or 0 when the call is allowed.
 */
export class ClientWindowLimiter {
  private readonly entries = new Map<string, { count: number; end: number }>();
  private nextSweepAt = 0;
  private nextCapacitySweepAt = 0;

  constructor(private readonly prefix: string, private readonly limit: number) {}

  check(clientKey: string, increment = true): number {
    const key = `${this.prefix}:${clientKey}`;
    const now = Date.now();
    const fullNewKey = this.entries.size >= MAX_TRACKED_CLIENTS && !this.entries.has(key);
    if (now >= this.nextSweepAt || (fullNewKey && now >= this.nextCapacitySweepAt)) {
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
      if (this.entries.size >= MAX_TRACKED_CLIENTS) return 60;
      entry = { count: 0, end: now + WINDOW_MS };
      this.entries.set(key, entry);
    }
    if (increment) entry.count++;
    if (entry.count >= (increment ? this.limit + 1 : this.limit)) {
      return Math.max(1, Math.ceil((entry.end - now) / 1000));
    }
    return 0;
  }
}
