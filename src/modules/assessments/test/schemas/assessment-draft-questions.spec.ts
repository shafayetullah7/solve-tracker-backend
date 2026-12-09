import { describe, expect, test } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { replaceDraftQuestionsSchema } from '../../schemas/assessment-question.schema.js';

const operationId = randomUUID();
const choices = [
  { id: randomUUID(), label: 'Yes' },
  { id: randomUUID(), label: 'No' },
];
const choice = {
  kind: 'single_choice' as const,
  prompt: { stem: 'Which answer is correct?', options: choices },
  gradingConfig: { correctOptionId: choices[0].id },
  points: 2,
};
const fingerprint = createHash('sha256').update('[]').digest('hex');

describe('assessment draft replacement contract', () => {
  test('supports all R1 objective kinds and explicit empty drafts', () => {
    const questions = [
      choice,
      { kind: 'multiple_choice', prompt: { stem: 'Select answers', options: choices },
        gradingConfig: { correctOptionIds: [choices[0].id] }, points: 2 },
      { kind: 'true_false', prompt: { stem: 'True?' },
        gradingConfig: { correctValue: true }, points: 1 },
      { kind: 'numerical', prompt: { stem: 'How many?', unit: 'Hz' },
        gradingConfig: { correctValueScaled: 120, toleranceScaled: 1 }, points: 2 },
    ];
    expect(replaceDraftQuestionsSchema.safeParse({ operationId, expectedFingerprint: fingerprint, questions }).success).toBe(true);
    expect(replaceDraftQuestionsSchema.safeParse({ operationId, expectedFingerprint: fingerprint, questions: [] }).success).toBe(true);
  });

  test('rejects mismatched answer keys, duplicate option identities, and oversize replacements', () => {
    const request = { operationId, expectedFingerprint: fingerprint, questions: [choice] };
    expect(replaceDraftQuestionsSchema.safeParse({
      ...request, questions: [{ ...choice, gradingConfig: { correctOptionId: randomUUID() } }],
    }).success).toBe(false);
    expect(replaceDraftQuestionsSchema.safeParse({
      ...request, questions: [{ ...choice, prompt: { ...choice.prompt,
        options: [choices[0], choices[0]] } }],
    }).success).toBe(false);
    expect(replaceDraftQuestionsSchema.safeParse({
      ...request, questions: Array.from({ length: 101 }, () => choice),
    }).success).toBe(false);
    expect(replaceDraftQuestionsSchema.safeParse({
      ...request, expectedFingerprint: 'not-a-hash',
    }).success).toBe(false);
  });
});
