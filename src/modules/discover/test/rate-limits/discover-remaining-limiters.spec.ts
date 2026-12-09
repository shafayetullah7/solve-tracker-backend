import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { DiscoverCopyLimiter } from '../../rate-limits/discover-copy-limiter.js';
import { DiscoverPublicReadLimiter } from '../../rate-limits/discover-public-read-limiter.js';
import { LearningAttemptRateLimiter } from '../../../learning/progress/learning-attempt-rate-limiter.js';

describe('expensive endpoint limiter budgets', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('limits public discovery reads by client', () => {
    const limiter = new DiscoverPublicReadLimiter();
    let retry = 0;
    for (let i = 0; i < 1000; i++) {
      retry = limiter.check('client-1');
      if (retry > 0) break;
    }
    expect(retry).toBeGreaterThan(0);
    expect(limiter.check('client-2')).toBe(0);
    vi.advanceTimersByTime(60_001);
    expect(limiter.check('client-1')).toBe(0);
  });

  it('limits costly topic-copy mutations without changing the expiry window', () => {
    const limiter = new DiscoverCopyLimiter();
    let retry = 0;
    for (let i = 0; i < 1000; i++) {
      retry = limiter.check('user-1');
      if (retry > 0) break;
    }
    expect(retry).toBeGreaterThan(0);
    vi.advanceTimersByTime(60_001);
    expect(limiter.check('user-1')).toBe(0);
  });

  it('does not allocate read-only assessment attempt keys', () => {
    const limiter = new LearningAttemptRateLimiter();
    for (let i = 0; i < 10_001; i++) {
      expect(limiter.check('unknown-' + i, false)).toBe(0);
    }
    expect(limiter.check('learner-1')).toBe(0);
    vi.advanceTimersByTime(3_600_001);
    expect(limiter.check('learner-1')).toBe(0);
  });
});
