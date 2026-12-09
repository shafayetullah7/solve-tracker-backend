import { z } from 'zod';
import {
  learningBlockType,
  type LearningBlockType,
} from '../../../database/schema/learning/learning-block-type.enum.js';
import { activityPayloadSchema } from './learning-activity-payload.js';
import { diagramPayloadSchema } from './learning-diagram-payload.js';
import { mathPayloadSchema } from './learning-math-payload.js';
import { learningImageBlockPayloadSchema } from './learning-image-block-payload.js';
import { prepareLinkableProblemUrl } from './learning-problem-link.validation.js';
import { learningExternalLinkUrlSchema } from './learning-external-url.js';

const bodyLimit = 64_000;

export const textPayloadSchema = z.strictObject({
  body: z.string().max(bodyLimit),
});

export const calloutPayloadSchema = z.strictObject({
  tone: z.enum(['note', 'tip', 'warning']),
  title: z.string().max(160),
  body: z.string().max(bodyLimit),
});

export const codePayloadSchema = z.strictObject({
  language: z.string().max(64).optional(),
  body: z.string().max(bodyLimit),
});

export const checklistItemSchema = z.strictObject({
  id: z.string().min(1).max(64).refine(id => id.trim().length > 0),
  label: z.string().min(1).max(500),
});

export const checklistPayloadSchema = z.strictObject({
  items: z.array(checklistItemSchema).min(1).max(100),
});

export const linkPayloadSchema = z.strictObject({
  url: learningExternalLinkUrlSchema,
  label: z.string().max(500),
});

export const assessmentPayloadSchema = z.strictObject({
  assessmentId: z.uuid(),
  label: z.string().max(200).optional(),
});

export const problemPayloadSchema = z.strictObject({
  url: z.string().max(2048),
  label: z.string().max(200).optional(),
});

const storedProblemPayloadSchema = z.strictObject({
  normalizedUrl: z.string().max(2048),
  url: z.string().max(2048),
  label: z.string().max(200).optional(),
});

export function stripMarkup(value: string): string {
  return value.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '').replace(/<[^>]+>/g, '');
}

/**
 * Lesson text is source Markdown, not rendered HTML. Preserve it byte-for-byte
 * (within the input schema's 64k limit); the client renders a safe typed AST.
 * Stripping angle-bracket text here corrupts Rust generics and example markup,
 * and trimming makes save/readback verification disagree with authored content.
 */
export function sanitizeTextBody(body: string): string {
  return body;
}

export function normalizeBlockPayload(type: LearningBlockType, payload: unknown) {
  if (type === learningBlockType.Text) {
    const parsed = textPayloadSchema.parse(payload);
    return { body: sanitizeTextBody(parsed.body) };
  }
  if (type === learningBlockType.Callout) {
    return calloutPayloadSchema.parse(payload);
  }
  if (type === learningBlockType.Activity) {
    return activityPayloadSchema.parse(payload);
  }
  if (type === learningBlockType.Diagram) {
    return diagramPayloadSchema.parse(payload);
  }
  if (type === learningBlockType.Image) {
    return learningImageBlockPayloadSchema.parse(payload);
  }
  if (type === learningBlockType.Math) {
    return mathPayloadSchema.parse(payload);
  }
  if (type === learningBlockType.Code) {
    const parsed = codePayloadSchema.parse(payload);
    return { language: parsed.language?.trim() || undefined, body: parsed.body };
  }
  if (type === learningBlockType.Link) {
    const parsed = linkPayloadSchema.parse(payload);
    return { url: parsed.url.trim(), label: stripMarkup(parsed.label).trim() };
  }
  if (type === learningBlockType.Assessment) {
    const parsed = assessmentPayloadSchema.parse(payload);
    return { assessmentId: parsed.assessmentId, label: parsed.label?.trim() };
  }
  if (type === learningBlockType.Problem) {
    const stored = storedProblemPayloadSchema.safeParse(payload);
    if (stored.success) {
      return {
        normalizedUrl: stored.data.normalizedUrl,
        url: stored.data.url,
        ...(stored.data.label?.trim() ? { label: stored.data.label.trim() } : {}),
      };
    }
    const parsed = problemPayloadSchema.parse(payload);
    const prepared = prepareLinkableProblemUrl(parsed.url);
    return {
      normalizedUrl: prepared.normalizedUrl,
      url: prepared.url,
      ...(parsed.label?.trim() ? { label: parsed.label.trim() } : {}),
    };
  }
  const parsed = checklistPayloadSchema.parse(payload);
  return {
    items: parsed.items.map((item) => ({
      id: item.id.trim(),
      label: stripMarkup(item.label).trim(),
    })),
  };
}