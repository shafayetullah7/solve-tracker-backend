import { describe, expect, it } from 'vitest';
import { oauthReturnPath } from '../../google/oauth-return-path.js';

describe('OAuth return paths for public Discover', () => {
  it('allows the catalog and a curated list', () => {
    expect(oauthReturnPath('/discover')).toBe('/discover');
    expect(oauthReturnPath('/discover/lists/binary-search')).toBe(
      '/discover/lists/binary-search',
    );
  });

  it('rejects external or unsupported destinations', () => {
    expect(oauthReturnPath('//example.test/discover')).toBeUndefined();
    expect(oauthReturnPath('/discover/people')).toBeUndefined();
    expect(oauthReturnPath('/discover/lists/../../login')).toBeUndefined();
    expect(oauthReturnPath('/discover/lists/%2e%2e')).toBeUndefined();
  });
});
