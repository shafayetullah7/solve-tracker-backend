import { z } from 'zod';
import { practiceListQuerySchema } from './practice-lists.schema.js';

export const savedStudyGuideQuerySchema = practiceListQuerySchema.pick({ after: true });
export const studyGuideProgressInputSchema = z.strictObject({
  lessonId: z.uuid(),
  complete: z.boolean().optional(),
});
export type StudyGuideProgressInput = z.infer<typeof studyGuideProgressInputSchema>;

export const studyGuideSaveSchema = z.strictObject({
  saved: z.boolean(),
  completedLessonIds: z.array(z.uuid()),
  resumeLessonId: z.uuid().nullable(),
});
export const savedStudyGuidesSchema = z.strictObject({
  items: z.array(z.strictObject({
    id: z.uuid(),
    title: z.string().nullable(),
    author: z.string().nullable(),
    resumeLessonId: z.uuid().nullable(),
    completed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  })),
  next: z.string().nullable(),
});
