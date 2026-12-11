import { z } from 'zod';
import { learningBlockType, type LearningBlockType } from '../../../database/schema/learning/learning-block-type.enum.js';
import type { LearningQuestion } from '../../../database/schema/learning/learning-questions.table.js';
import { normalizeBlockPayload } from '../blocks/learning-block-payload.js';
import { learningExternalLinkUrlSchema } from '../blocks/learning-external-url.js';
import type { PublicLessonBlock } from '../schemas/public-learning.schema.js';

type VisibleQuestion = Pick<LearningQuestion, 'kind' | 'prompt' | 'points'>;

const stem = z.object({ stem: z.string() });
const options = stem.extend({ options: z.array(z.object({ label: z.string() })) });
const numerical = stem.extend({ unit: z.string().optional() });

/** Question prompt only: grading config, correct options and explanations stay private. */
export function projectQuestion({ kind, prompt, points }: VisibleQuestion) {
  const schema = kind === 'single_choice' || kind === 'multiple_choice'
    ? options : kind === 'numerical' ? numerical : stem;
  return { kind, prompt: schema.parse(prompt), points };
}

export type VisibleAssessment = {
  title: string;
  questions: ReturnType<typeof projectQuestion>[];
};

export type PublicBlockContext = {
  /** Published, unarchived assessments of the guide, by ID. */
  assessments: ReadonlyMap<string, VisibleAssessment>;
  /** Image block ID → media ID, for media still owned by the guide author. */
  images: ReadonlyMap<string, string>;
};

/**
 * Converts an authored block to what a signed-out reader may see. Never
 * throws for missing references: an unavailable image or unpublished
 * assessment only marks its own block unavailable. Returns null for a block
 * that cannot be shown safely, which the reader then omits.
 */
export function projectPublicBlock(
  row: { id: string; type: LearningBlockType; payload: unknown },
  context: PublicBlockContext,
): PublicLessonBlock | null {
  const { id, type } = row;
  let normalized: Record<string, unknown>;
  try {
    normalized = normalizeBlockPayload(type, row.payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (type) {
    case learningBlockType.Assessment: {
      const assessment = context.assessments.get(String(normalized.assessmentId));
      const label = typeof normalized.label === 'string' && normalized.label ? normalized.label : undefined;
      return assessment
        ? { id, type, payload: { available: true, title: label ?? assessment.title, questions: assessment.questions } }
        : { id, type, payload: { available: false, title: label ?? 'Practice questions', questions: [] } };
    }
    case learningBlockType.Image: {
      const available = context.images.get(id) === normalized.mediaId;
      return { id, type, payload: { available, altText: normalized.altText, caption: normalized.caption } };
    }
    case learningBlockType.Problem: {
      // The owner's solve status and normalized key stay private.
      const url = learningExternalLinkUrlSchema.safeParse(normalized.url);
      return url.success ? { id, type, payload: { url: url.data, label: normalized.label } } : null;
    }
    case learningBlockType.Activity: {
      const payload = { ...normalized };
      delete payload.activityId;
      return { id, type, payload };
    }
    default:
      return { id, type, payload: normalized };
  }
}
