import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscoverBucketLimiter } from '../../rate-limits/discover-bucket-limiter.js';
import { DiscoverProfileReadLimiter } from '../../rate-limits/discover-profile-read-limiter.js';

describe('discovery limiter fixed-window cleanup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('keeps discovery read and search budgets separate', () => {
    const limiter = new DiscoverBucketLimiter();
    expect(limiter.check('alice', 'search')).toBe(0);
    expect(limiter.check('alice', 'discover')).toBe(0);
    expect(limiter.check('bob', 'search')).toBe(0);
  });

  it('does not allocate storage for read-only checks', () => {
    const limiter = new DiscoverBucketLimiter();
    const profiles = new DiscoverProfileReadLimiter();
    for (let i = 0; i < 10_001; i++) {
      expect(limiter.check('user-' + i, 'search', false)).toBe(0);
      expect(profiles.check('user-' + i, false)).toBe(0);
    }
    expect(limiter.check('real', 'search')).toBe(0);
    expect(profiles.check('real')).toBe(0);
  });

  it('expires an accessed bucket without requiring a full sweep', () => {
    const limiter = new DiscoverBucketLimiter();
    const profiles = new DiscoverProfileReadLimiter();
    expect(limiter.check('alice', 'search')).toBe(0);
    expect(profiles.check('alice')).toBe(0);
    vi.advanceTimersByTime(60_001);
    expect(limiter.check('alice', 'search')).toBe(0);
    expect(profiles.check('alice')).toBe(0);
  });

  it('reclaims expired buckets when at storage capacity', () => {
    const limiter = new DiscoverBucketLimiter();
    for (let i = 0; i < 10_000; i++) {
      expect(limiter.check('user-' + i, 'search')).toBe(0);
    }
    expect(limiter.check('extra', 'search')).toBe(60);
    vi.advanceTimersByTime(60_001);
    expect(limiter.check('extra', 'search')).toBe(0);
  });
});
