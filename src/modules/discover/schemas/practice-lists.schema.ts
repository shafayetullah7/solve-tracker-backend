import { z } from 'zod';
import { publicProblemRowSchema } from './people.schema.js';

export const practiceListIdSchema = z.uuid();
export const practiceListQuerySchema = z.strictObject({
  topic: z.string().trim().min(1).max(100).optional(),
  author: z.string().trim().min(1).max(64).optional(),
  after: z
    .string()
    .max(80)
    .refine((value) => {
      const [date, id, extra] = value.split('~');
      return (
        extra === undefined &&
        z.iso.datetime().safeParse(date).success &&
        z.uuid().safeParse(id).success
      );
    })
    .optional(),
});
export type PracticeListQuery = z.infer<typeof practiceListQuerySchema>;

const description = z.string().trim().max(280);
const topic = z.string().trim().min(1).max(100);
export const publishPracticeListSchema = z.strictObject({
  description,
  topic,
  revision: z.string().regex(/^[a-f0-9]{64}$/),
});
export const copyPracticeListSchema = publishPracticeListSchema.pick({
  revision: true,
});
export type PublishPracticeList = z.infer<typeof publishPracticeListSchema>;

const author = z.strictObject({ name: z.string(), handle: z.string() });
const problem = publicProblemRowSchema.pick({
  title: true,
  url: true,
  platformSlug: true,
  difficulty: true,
});
const card = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  topicKey: z.string(),
  description: z.string(),
  author,
  problemCount: z.number().int().nonnegative(),
  platforms: z.array(z.string()),
  publishedAt: z.iso.datetime(),
});
export const practiceListCatalogSchema = z.strictObject({
  items: z.array(card),
  next: z.string().nullable(),
  topics: z.array(z.string()),
});
export const practiceListDetailSchema = card.extend({
  problems: z.array(problem),
  revision: z.string(),
});
export const practiceListPreviewSchema = z.strictObject({
  title: z.string(),
  description,
  topic,
  author,
  problems: z.array(problem),
  revision: z.string(),
  publishedId: z.uuid().nullable(),
  tooManyProblems: z.boolean(),
  hasInvalidLinks: z.boolean(),
});
