import { describe, expect, it } from 'vitest';
import { portableGuideSchema, portableStepSchema } from '../../schemas/learning-portable.schema.js';

const node = {
  localKey: 'a', parentLocalKey: null, title: 'Intro', required: true, completionMode: 'structural',
  blocks: [{ type: 'text', payload: { body: 'Hello' } }],
};

describe('portable step and draft contracts', () => {
  it('reads guide exports made before steps had a draft flag', () => {
    const parsed = portableGuideSchema.parse({ schemaVersion: 1, title: 'Guide', nodes: [node] });
    expect(parsed.nodes[0]?.draft).toBe(false);
  });

  it('keeps an exported draft flag', () => {
    const parsed = portableGuideSchema.parse({ schemaVersion: 1, title: 'Guide', nodes: [{ ...node, draft: true }] });
    expect(parsed.nodes[0]?.draft).toBe(true);
  });

  it('describes one step with the same block format as a guide node', () => {
    expect(portableStepSchema.safeParse({ schemaVersion: 1, title: 'Intro', blocks: node.blocks }).success).toBe(true);
    expect(portableStepSchema.safeParse({ schemaVersion: 2, title: 'Intro', blocks: node.blocks }).success).toBe(false);
    expect(portableStepSchema.safeParse({
      schemaVersion: 1, title: 'Intro',
      blocks: [{ type: 'checklist', payload: { items: [{ id: 'x', label: 'A' }, { id: 'x', label: 'B' }] } }],
    }).success).toBe(false);
  });
});
