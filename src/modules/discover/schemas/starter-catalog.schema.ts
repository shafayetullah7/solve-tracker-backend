import { z } from 'zod';
import { publicProblemRowSchema } from './people.schema.js';

export const starterListSlugSchema = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const starterListSummarySchema = z.strictObject({
  slug: starterListSlugSchema,
  name: z.string(),
  description: z.string(),
  total: z.number().int().nonnegative(),
});

export const starterCatalogSchema = z.strictObject({
  items: z.array(starterListSummarySchema),
});

const starterProblemSchema = publicProblemRowSchema.pick({
  title: true,
  url: true,
  platformSlug: true,
  difficulty: true,
});

export const starterListDetailSchema = starterListSummarySchema.extend({
  problems: z.array(starterProblemSchema),
});

export const starterListLibrarySchema = z.strictObject({
  urls: z.array(z.string()),
});
