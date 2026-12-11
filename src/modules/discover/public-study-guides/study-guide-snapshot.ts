import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { learningBlockType } from '../../../database/schema/learning/learning-block-type.enum.js';
import type { LearningBlock } from '../../../database/schema/learning/learning-blocks.table.js';
import type { PublicLessonBlock } from '../../../database/schema/learning/study-guide-publications.table.js';
import type { LearningQuestion } from '../../../database/schema/learning/learning-questions.table.js';
import { normalizeBlockPayload } from '../../learning/blocks/learning-block-payload.js';
import { learningExternalLinkUrlSchema } from '../../learning/blocks/learning-external-url.js';

type VisibleQuestion = Pick<LearningQuestion, 'kind' | 'prompt' | 'points'>;

const stem = z.object({ stem: z.string() });
const options = stem.extend({ options: z.array(z.object({ label: z.string() })) });
const numerical = stem.extend({ unit: z.string().optional() });

export function projectQuestion({ kind, prompt, points }: VisibleQuestion) {
  const schema = kind === 'single_choice' || kind === 'multiple_choice'
    ? options : kind === 'numerical' ? numerical : stem;
  return { kind, prompt: schema.parse(prompt), points };
}

export type VisibleAssessment = {
  title: string;
  questions: ReturnType<typeof projectQuestion>[];
};

export function projectBlock(
  row: Pick<LearningBlock, 'id' | 'type' | 'payload'>,
  title: string,
  assessments: ReadonlyMap<string, VisibleAssessment>,
  imageIds: ReadonlyMap<string, string>,
): PublicLessonBlock {
  const { id, type } = row;
  const normalized = normalizeBlockPayload(type, row.payload) as Record<string, unknown>;
  let payload = normalized;
  switch (type) {
    case learningBlockType.Assessment: {
      const assessment = assessments.get(String(normalized.assessmentId));
      if (!assessment) {
        throw new ConflictException(`Publish the assessment in “${title}” before publishing this guide.`);
      }
      payload = { title: normalized.label || assessment.title, questions: assessment.questions };
      break;
    }
    case learningBlockType.Image: {
      if (imageIds.get(id) !== normalized.mediaId) {
        throw new ConflictException(`Replace the unavailable image in “${title}” before publishing.`);
      }
      payload = { altText: normalized.altText, caption: normalized.caption };
      break;
    }
    case learningBlockType.Problem:
      payload = { url: learningExternalLinkUrlSchema.parse(normalized.url), label: normalized.label };
      break;
    case learningBlockType.Activity:
      payload = { ...normalized };
      delete payload.activityId;
      break;
    default:
      break;
  }
  return { id, type, payload };
}
