import { describe, expect, it } from 'vitest';
import { addQuestionRequestSchema } from '../../schemas/assessment-question.schema.js';

const one = '11111111-1111-4111-8111-111111111111';
const two = '22222222-2222-4222-8222-222222222222';
const operationId = '33333333-3333-4333-8333-333333333333';

describe('addQuestionRequestSchema', () => {
  const cases = [
    {
      kind: 'single_choice',
      prompt: { stem: 'Choose one', options: [{ id: one, label: 'A' }, { id: two, label: 'B' }] },
      gradingConfig: { correctOptionId: one },
      operationId,
    },
    {
      kind: 'true_false',
      prompt: { stem: 'Is this true?' },
      gradingConfig: { correctValue: true },
      operationId,
    },
    {
      kind: 'multiple_choice',
      prompt: { stem: 'Choose both', options: [{ id: one, label: 'A' }, { id: two, label: 'B' }] },
      gradingConfig: { correctOptionIds: [one, two] },
      operationId,
    },
    {
      kind: 'numerical',
      prompt: { stem: 'What is 2 + 2?', unit: 'items' },
      gradingConfig: { correctValueScaled: 4, toleranceScaled: 0 },
      operationId,
    },
  ] as const;

  for (const input of cases) {
    it('accepts a valid ' + input.kind + ' request with operationId', () => {
      const parsed = addQuestionRequestSchema.safeParse(input);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.operationId).toBe(operationId);
        expect(parsed.data.kind).toBe(input.kind);
        expect(parsed.data.points).toBe(1);
      }
    });
  }

  it('rejects a missing or malformed operation ID', () => {
    const request = cases[0];
    expect(addQuestionRequestSchema.safeParse({ ...request, operationId: undefined }).success).toBe(false);
    expect(addQuestionRequestSchema.safeParse({ ...request, operationId: 'bad-id' }).success).toBe(false);
  });

  it('rejects unknown top-level and nested fields', () => {
    const request = cases[0];
    expect(addQuestionRequestSchema.safeParse({ ...request, unexpected: true }).success).toBe(false);
    expect(addQuestionRequestSchema.safeParse({ ...request, prompt: { ...request.prompt, unsafe: true } }).success).toBe(false);
    expect(addQuestionRequestSchema.safeParse({ ...request, gradingConfig: { ...request.gradingConfig, extra: true } }).success).toBe(false);
  });

  it('rejects grading fields incompatible with question kind', () => {
    const request = cases[1];
    expect(addQuestionRequestSchema.safeParse({
      ...request,
      gradingConfig: { correctOptionId: one },
    }).success).toBe(false);
  });
});
