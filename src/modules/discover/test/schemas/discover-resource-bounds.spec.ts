import { describe, expect, it } from 'vitest';
import {
  hubListsQuerySchema,
  peopleListQuerySchema,
  searchQuerySchema,
} from '../../schemas/discover.schema.js';
import { listPeopleProblemsQuerySchema } from '../../schemas/people.schema.js';

describe('discovery request complexity boundaries', () => {
  it('accepts normal pagination and search requests', () => {
    expect(hubListsQuerySchema.safeParse({ page: '1000' }).success).toBe(true);
    expect(peopleListQuerySchema.safeParse({ page: '1' }).success).toBe(true);
    expect(listPeopleProblemsQuerySchema.safeParse({ page: '1000', pageSize: '100' }).success).toBe(true);
    expect(searchQuerySchema.safeParse({ q: 'rust', limit: '10' }).success).toBe(true);
  });
  it('rejects excessive page offsets and page sizes', () => {
    for (const schema of [hubListsQuerySchema, peopleListQuerySchema, listPeopleProblemsQuerySchema]) {
      expect(schema.safeParse({ page: '1001' }).success).toBe(false);
      expect(schema.safeParse({ page: '999999999' }).success).toBe(false);
    }
    expect(listPeopleProblemsQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
  });
  it('rejects oversized search and topic filter values', () => {
    expect(searchQuerySchema.safeParse({ q: 'a'.repeat(201) }).success).toBe(false);
    expect(peopleListQuerySchema.safeParse({ topic: 'x'.repeat(101) }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'short' }).success).toBe(true);
  });
});
