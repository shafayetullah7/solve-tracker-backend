import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthLimiter } from '../../http/auth-security.guard.js';

describe('AuthLimiter bounded fixed windows', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('rejects after the allowed number of requests and returns retry seconds', () => {
    const limiter = new AuthLimiter();
    expect(limiter.check('client', 2, 60_000)).toBe(0);
    expect(limiter.check('client', 2, 60_000)).toBe(0);
    expect(limiter.check('client', 2, 60_000)).toBe(60);
    vi.advanceTimersByTime(30_000);
    expect(limiter.check('client', 2, 60_000)).toBe(30);
  });

  it('expires an accessed key even between cleanup sweeps', () => {
    const limiter = new AuthLimiter();
    expect(limiter.check('short', 1, 1_000)).toBe(0);
    vi.advanceTimersByTime(1_001);
    expect(limiter.check('short', 1, 1_000)).toBe(0);
    expect(limiter.check('short', 1, 1_000)).toBe(1);
  });

  it('does not increment read-only login-email checks', () => {
    const limiter = new AuthLimiter();
    expect(limiter.check('email', 1, 60_000, false)).toBe(0);
    expect(limiter.check('email', 1, 60_000, false)).toBe(0);
    expect(limiter.check('email', 1, 60_000)).toBe(0);
    expect(limiter.check('email', 1, 60_000, false)).toBe(60);
  });

  it('does not exhaust key capacity for read-only email lookups', () => {
    const limiter = new AuthLimiter();
    for (let i = 0; i < 10_001; i++) {
      expect(limiter.check(`unknown-email-${i}`, 10, 60_000, false)).toBe(0);
    }
    expect(limiter.check('real-login', 1, 60_000)).toBe(0);
  });

  it('reclaims expired keys before applying the maximum storage limit', () => {
    const limiter = new AuthLimiter();
    for (let i = 0; i < 10_000; i++) expect(limiter.check(`key-${i}`, 1, 1_000)).toBe(0);
    expect(limiter.check('overflow', 1, 1_000)).toBe(60);
    vi.advanceTimersByTime(1_001);
    expect(limiter.check('overflow', 1, 1_000)).toBe(0);
  });
});
