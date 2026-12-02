import { z } from 'zod';
import { R1_OBJECTIVE_QUESTION_KINDS } from '../../../database/schema/learning/learning-question-kind.enum.js';

const optionSchema = z.strictObject({
  id: z.uuid(),
  label: z.string().min(1).max(500),
});

export const singleChoiceGradingSchema = z.strictObject({
  correctOptionId: z.uuid(),
});

export const trueFalseGradingSchema = z.strictObject({
  correctValue: z.boolean(),
});

export const multipleChoiceGradingSchema = z.strictObject({
  correctOptionIds: z.array(z.uuid()).min(1).max(20),
});

export const numericalGradingSchema = z.strictObject({
  correctValueScaled: z.number().int(),
  toleranceScaled: z.number().int().nonnegative().default(0),
});

export const addQuestionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('single_choice'),
    prompt: z.strictObject({
      stem: z.string().min(1).max(4000),
      options: z.array(optionSchema).min(2).max(20),
    }),
    gradingConfig: singleChoiceGradingSchema,
    points: z.number().int().min(1).max(100).default(1),
  }),
  z.strictObject({
    kind: z.literal('true_false'),
    prompt: z.strictObject({
      stem: z.string().min(1).max(4000),
    }),
    gradingConfig: trueFalseGradingSchema,
    points: z.number().int().min(1).max(100).default(1),
  }),
  z.strictObject({
    kind: z.literal('multiple_choice'),
    prompt: z.strictObject({
      stem: z.string().min(1).max(4000),
      options: z.array(optionSchema).min(2).max(20),
    }),
    gradingConfig: multipleChoiceGradingSchema,
    points: z.number().int().min(1).max(100).default(1),
  }),
  z.strictObject({
    kind: z.literal('numerical'),
    prompt: z.strictObject({
      stem: z.string().min(1).max(4000),
      unit: z.string().max(64).optional(),
    }),
    gradingConfig: numericalGradingSchema,
    points: z.number().int().min(1).max(100).default(1),
  }),
]);

export type AddQuestionInput = z.infer<typeof addQuestionSchema>;

// Two strict-object schemas cannot be intersected: each rejects the other's
// fields. Keep operationId first to preserve the existing OpenAPI property
// order while validating the request as one strict discriminated union.
export const addQuestionRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ operationId: z.uuid(), ...addQuestionSchema.options[0].shape }),
  z.strictObject({ operationId: z.uuid(), ...addQuestionSchema.options[1].shape }),
  z.strictObject({ operationId: z.uuid(), ...addQuestionSchema.options[2].shape }),
  z.strictObject({ operationId: z.uuid(), ...addQuestionSchema.options[3].shape }),
]);

export type AddQuestionRequest = z.infer<typeof addQuestionRequestSchema>;

export const ownerQuestionSchema = z.strictObject({
  id: z.uuid(),
  position: z.number().int().nonnegative(),
  kind: z.enum(R1_OBJECTIVE_QUESTION_KINDS),
  prompt: z.record(z.string(), z.unknown()),
  gradingConfig: z.record(z.string(), z.unknown()),
  points: z.number().int().positive(),
});

export const replaceDraftQuestionsSchema = z.strictObject({
  operationId: z.uuid(),
  expectedFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  questions: z.array(addQuestionSchema).max(100).superRefine((questions, ctx) => {
    for (const [index, question] of questions.entries()) {
      if (question.kind !== 'single_choice' && question.kind !== 'multiple_choice') continue;
      const optionIds = question.prompt.options.map(option => option.id);
      if (new Set(optionIds).size !== optionIds.length) ctx.addIssue({
        code: 'custom', path: [index, 'prompt', 'options'],
        message: 'Option IDs must be unique.',
      });
      const valid = new Set(optionIds);
      const answers = question.kind === 'single_choice'
        ? [question.gradingConfig.correctOptionId] : question.gradingConfig.correctOptionIds;
      if (answers.some(id => !valid.has(id)) || new Set(answers).size !== answers.length)
        ctx.addIssue({
          code: 'custom', path: [index, 'gradingConfig'],
          message: 'Correct answers must refer to distinct prompt options.',
        });
    }
  }),
});
export type ReplaceDraftQuestionsInput = z.infer<typeof replaceDraftQuestionsSchema>;
