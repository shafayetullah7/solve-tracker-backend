import { describe, expect, it } from 'vitest';
import {
  bumpDiscoverVersion,
  discoverCacheGet,
  discoverCacheSet,
  getDiscoverVersion,
  resetDiscoverVersionForTests,
} from '../discover-cache.js';

describe('discover-cache', () => {
  it('expires an accessed entry even between periodic prune passes', () => {
    resetDiscoverVersionForTests();
    discoverCacheSet('short', { data: 1 }, 1);
    // Entry TTL is observed independently of the periodic global sweep.
    const originalNow = Date.now;
    try {
      const start = originalNow();
      Date.now = () => start + 2;
      expect(discoverCacheGet('short')).toBeUndefined();
    } finally {
      Date.now = originalNow;
      resetDiscoverVersionForTests();
    }
  });

  it('invalidates entries when version bumps', () => {
    resetDiscoverVersionForTests();
    discoverCacheSet('k', { x: 1 });
    expect(discoverCacheGet('k')).toEqual({ x: 1 });
    bumpDiscoverVersion();
    expect(discoverCacheGet('k')).toBeUndefined();
    expect(getDiscoverVersion()).toBe(1);
  });
});