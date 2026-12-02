import { z } from 'zod';

export const checklistProgressSchema = z.strictObject({
  nodeId: z.uuid(),
  completedItemIds: z.array(z.string().min(1).max(64)).max(20000),
});

export const setChecklistItemSchema = z.strictObject({
  itemId: z.string().min(1).max(64),
  complete: z.boolean(),
  expectedContentRevision: z.string().regex(/^[1-9][0-9]*$/),
});

export const checklistItemUpdateReceiptSchema = z.strictObject({
  itemId: z.string().min(1).max(64),
  complete: z.boolean(),
});

export type SetChecklistItemInput = z.infer<typeof setChecklistItemSchema>;
