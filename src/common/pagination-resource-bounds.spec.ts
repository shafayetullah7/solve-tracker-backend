import { describe, expect, it } from 'vitest';
import { listProblemsQuerySchema } from '../modules/problems/schemas/problems.schema.js';
import { listTopicsQuerySchema } from '../modules/topics/schemas/topics.schema.js';
import { listGuidesQuerySchema } from '../modules/learning/schemas/learning-guides.schema.js';

describe('bounded list request offsets', () => {
  it('allows normal pages and their documented page sizes', () => {
    for (const schema of [listProblemsQuerySchema, listTopicsQuerySchema, listGuidesQuerySchema]) {
      expect(schema.safeParse({ page: '1' }).success).toBe(true);
      expect(schema.safeParse({ page: '1000', pageSize: '100' }).success).toBe(true);
    }
  });

  it('rejects unbounded page offsets and oversized page sizes', () => {
    for (const schema of [listProblemsQuerySchema, listTopicsQuerySchema, listGuidesQuerySchema]) {
      expect(schema.safeParse({ page: '1001' }).success).toBe(false);
      expect(schema.safeParse({ page: '999999999' }).success).toBe(false);
      expect(schema.safeParse({ page: '1', pageSize: '101' }).success).toBe(false);
    }
  });
});
