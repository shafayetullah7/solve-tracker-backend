import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LearningImportRateLimiter } from '../../portability/learning-import-rate-limiter.js';

describe('LearningImportRateLimiter bounded windows', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('does not count a read-only query and limits repeated imports', () => {
    const limiter = new LearningImportRateLimiter();
    expect(limiter.check('user-1', false)).toBe(0);
    let retry = 0;
    for (let i = 0; i < 1000; i++) {
      retry = limiter.check('user-1');
      if (retry > 0) break;
    }
    expect(retry).toBeGreaterThan(0);
    expect(limiter.check('user-2')).toBe(0);
  });

  it('evicts expired inactive user windows at the next sweep', () => {
    const limiter = new LearningImportRateLimiter();
    expect(limiter.check('user-1')).toBe(0);
    vi.advanceTimersByTime(3_600_001);
    expect(limiter.check('user-1')).toBe(0);
  });
});
