import { describe, expect, it } from 'vitest';
import { portableGuideSchema, importPreviewSchema } from '../../schemas/learning-portable.schema.js';

const step = (localKey: string, parentLocalKey: string | null = null) => ({
  localKey, parentLocalKey, title: localKey, required: true,
  completionMode: 'manual' as const, blocks: [],
});
const guide = (nodes: ReturnType<typeof step>[]) => ({
  schemaVersion: 1 as const, title: 'Imported curriculum',
  description: '', nodes, mediaManifest: [],
});

describe('JSON-only import boundary', () => {
  it('accepts JSON and rejects Markdown and other import formats', () => {
    expect(importPreviewSchema.safeParse({ format: 'json', content: '{}' }).success).toBe(true);
    expect(importPreviewSchema.safeParse({ format: 'markdown', content: '# Title' }).success).toBe(false);
    expect(importPreviewSchema.safeParse({ format: 'bundle', content: '{}' }).success).toBe(false);
  });
});

describe('portable curriculum structure validation', () => {
  it('accepts parents that appear after children and multiple independent roots', () => {
    const input = guide([step('child', 'parent'), step('root'), step('parent', 'root')]);
    expect(portableGuideSchema.safeParse(input).success).toBe(true);
  });
  it('rejects duplicate local step identities before mapping database IDs', () => {
    const result = portableGuideSchema.safeParse(guide([step('a'), step('a')]));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.some((issue) =>
      issue.path.join('.') === 'nodes.1.localKey')).toBe(true);
  });
  it('rejects missing ancestors and self-parent references', () => {
    expect(portableGuideSchema.safeParse(guide([step('orphan', 'missing')])).success).toBe(false);
    expect(portableGuideSchema.safeParse(guide([step('self', 'self')])).success).toBe(false);
  });
  it('rejects cycles longer than one node even with a separate valid root', () => {
    expect(portableGuideSchema.safeParse(guide([
      step('root'), step('a', 'b'), step('b', 'c'), step('c', 'a'),
    ])).success).toBe(false);
  });
  it('defaults omitted media manifests to empty and permits empty arrays', () => {
    const input = guide([step('root')]);
    const { mediaManifest: _removed, ...withoutManifest } = input;
    expect(portableGuideSchema.parse(withoutManifest).mediaManifest).toEqual([]);
    expect(portableGuideSchema.parse(input).mediaManifest).toEqual([]);
  });

  it('rejects media manifest entries instead of silently dropping unsupported assets', () => {
    const original = guide([step('root')]);
    for (const manifest of [
      [{ localKey: 'image-1', missing: true }],
      [{ localKey: 'asset-1', missing: false }],
      [{ localKey: 'image-1' }],
    ]) {
      const parsed = portableGuideSchema.safeParse({ ...original, mediaManifest: manifest });
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(parsed.error.issues.some((issue) =>
        issue.path[0] === 'mediaManifest')).toBe(true);
    }
  });

  it('rejects executable or malformed links from portable JSON imports', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD4=',
      'file:///etc/passwd',
      'https://user:pass@example.com/path',
      'https://example.com\\n/next',
      'https://',
    ]) {
      const node = { ...step('root'), blocks: [
        { type: 'link', payload: { url, label: 'External link' } },
      ] };
      expect(portableGuideSchema.safeParse({ ...guide([step('root')]), nodes: [node] }).success).toBe(false);
    }
    const node = { ...step('root'), blocks: [
      { type: 'link', payload: { url: 'https://example.com/reference', label: 'External link' } },
    ] };
    expect(portableGuideSchema.safeParse({ ...guide([step('root')]), nodes: [node] }).success).toBe(true);
  });

  it('validates a deeply nested acyclic guide without recursion', () => {
    const nodes = Array.from({ length: 1200 }, (_, i) =>
      step('node-' + i, i ? 'node-' + (i - 1) : null));
    expect(portableGuideSchema.safeParse(guide(nodes)).success).toBe(true);
  });
});
