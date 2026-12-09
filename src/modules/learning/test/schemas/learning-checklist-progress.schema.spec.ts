import { describe, expect, it } from 'vitest';
import { checklistProgressSchema, setChecklistItemSchema } from '../../schemas/learning-checklist-progress.schema.js';
import { replaceNodeContentSchema } from '../../schemas/learning-blocks.schema.js';
import { portableGuideSchema } from '../../schemas/learning-portable.schema.js';

const id = '11111111-1111-4111-8111-111111111111';

describe('learner checklist progress contracts', () => {
  it('accepts owner-visible item progress and explicit changes', () => {
    expect(checklistProgressSchema.safeParse({ nodeId: id, completedItemIds: ['item-a'] }).success).toBe(true);
    expect(setChecklistItemSchema.safeParse({
      itemId: 'item-a', complete: true, expectedContentRevision: '3',
    }).success).toBe(true);
    expect(setChecklistItemSchema.safeParse({
      itemId: 'item-a', complete: false, expectedContentRevision: '3',
    }).success).toBe(true);
  });

  it('rejects invalid and stale revision syntax', () => {
    expect(setChecklistItemSchema.safeParse({
      itemId: '', complete: true, expectedContentRevision: '1',
    }).success).toBe(false);
    expect(setChecklistItemSchema.safeParse({
      itemId: 'item-a', complete: true, expectedContentRevision: '0',
    }).success).toBe(false);
    expect(setChecklistItemSchema.safeParse({
      itemId: 'item-a', complete: 'yes', expectedContentRevision: '1',
    }).success).toBe(false);
  });

  it('rejects duplicate checklist IDs when importing a portable guide', () => {
    const guide = {
      schemaVersion: 1, title: 'Study guide', description: '',
      nodes: [{
        localKey: 'step-a', parentLocalKey: null, title: 'Study step',
        required: true, completionMode: 'manual',
        blocks: [
          { type: 'checklist', payload: { items: [{ id: 'same', label: 'First' }] } },
          { type: 'checklist', payload: { items: [{ id: 'same', label: 'Second' }] } },
        ],
      }],
    };
    expect(portableGuideSchema.safeParse(guide).success).toBe(false);
  });

  it('prevents two checklist items in a node from sharing progress identity', () => {
    const content = {
      expectedContentRevision: '1',
      operationId: id,
      blocks: [
        { type: 'checklist', payload: { items: [{ id: 'a', label: 'First' }] } },
        { type: 'checklist', payload: { items: [{ id: 'a', label: 'Second' }] } },
      ],
    };
    expect(replaceNodeContentSchema.safeParse(content).success).toBe(false);
    expect(replaceNodeContentSchema.safeParse({
      ...content,
      blocks: [
        content.blocks[0],
        { type: 'checklist', payload: { items: [{ id: 'b', label: 'Second' }] } },
      ],
    }).success).toBe(true);
  });
});
