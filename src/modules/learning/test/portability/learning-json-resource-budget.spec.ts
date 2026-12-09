import { describe, expect, it } from 'vitest';
import { assertPortableJsonBudget } from '../../portability/learning-json-resource-budget.js';

const step = (key: string, parent: string | null = null) => ({
  localKey: key, parentLocalKey: parent, title: key, required: true,
  completionMode: 'manual', blocks: [],
});

describe('portable JSON resource budget', () => {
  it('accepts small portable guides', () => {
    expect(() => assertPortableJsonBudget({ schemaVersion: 1, nodes: [step('root')] })).not.toThrow();
  });

  it('permits deep curriculum ancestry because the document itself is shallow', () => {
    const nodes = Array.from({ length: 1200 }, (_, i) =>
      step('node-' + i, i ? 'node-' + (i - 1) : null));
    expect(() => assertPortableJsonBudget({ nodes })).not.toThrow();
  });

  it('rejects excessive object nesting without recursive traversal', () => {
    let value: unknown = null;
    for (let depth = 0; depth < 1000; depth++) value = { next: value };
    expect(() => assertPortableJsonBudget(value)).toThrow(/complexity limits/);
  });

  it('rejects excessive aggregate blocks across otherwise small steps', () => {
    const nodes = Array.from({ length: 101 }, (_, i) => ({
      ...step('node-' + i), blocks: Array.from({ length: 100 }, () => null),
    }));
    expect(() => assertPortableJsonBudget({ nodes })).toThrow(/complexity limits/);
  });

  it('rejects excessive assessment questions across revisions', () => {
    const assessments = Array.from({ length: 101 }, () => ({
      revisions: [{ questions: Array.from({ length: 100 }, () => null) }],
    }));
    expect(() => assertPortableJsonBudget({ assessments })).toThrow(/complexity limits/);
  });

  it('rejects an excessive total number of JSON entries', () => {
    expect(() => assertPortableJsonBudget({
      properties: Array.from({ length: 250_001 }, () => 0),
    })).toThrow(/complexity limits/);
  });
});
