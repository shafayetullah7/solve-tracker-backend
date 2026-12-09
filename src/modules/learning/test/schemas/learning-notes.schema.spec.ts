import { describe, expect, it } from 'vitest';
import { saveLearningNoteSchema, deleteLearningNoteSchema, learningNoteSchema } from '../../schemas/learning-notes.schema.js';

const nodeId = '11111111-1111-4111-8111-111111111111';

describe('private learning notes contracts', () => {
  it('accepts a first save, subsequent revision and an empty note', () => {
    expect(saveLearningNoteSchema.safeParse({ expectedRevision: '0', body: 'Private observations' }).success).toBe(true);
    expect(saveLearningNoteSchema.safeParse({ expectedRevision: '2', body: '' }).success).toBe(true);
    expect(learningNoteSchema.safeParse({ nodeId, body: '', revision: '0', updatedAt: null }).success).toBe(true);
  });

  it('rejects oversized content, malformed revisions and arbitrary fields', () => {
    expect(saveLearningNoteSchema.safeParse({ expectedRevision: '0', body: 'a'.repeat(16_001) }).success).toBe(false);
    expect(saveLearningNoteSchema.safeParse({ expectedRevision: '-1', body: 'a' }).success).toBe(false);
    expect(saveLearningNoteSchema.safeParse({ expectedRevision: '01', body: 'a' }).success).toBe(false);
    expect(saveLearningNoteSchema.safeParse({ expectedRevision: '0', body: 'a', ownerId: nodeId }).success).toBe(false);
    expect(deleteLearningNoteSchema.safeParse({ expectedRevision: '0' }).success).toBe(false);
  });

  it('never includes ownership identifiers or private note history in its response', () => {
    const row = { nodeId, body: 'Private', revision: '1', updatedAt: '2026-11-30T00:00:00.000Z' };
    expect(learningNoteSchema.safeParse(row).success).toBe(true);
    expect(learningNoteSchema.safeParse({ ...row, enrollmentId: nodeId }).success).toBe(false);
  });
});
