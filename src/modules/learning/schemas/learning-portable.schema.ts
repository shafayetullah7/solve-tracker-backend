import { z } from 'zod';
import {
  WRITABLE_LEARNING_IMPORT_SOURCE_KINDS,
  learningImportSourceKind,
} from '../../../database/schema/learning/learning-import-source-kind.enum.js';
import { activityPayloadSchema } from '../learning-activity-payload.js';
import { diagramPayloadSchema } from '../learning-diagram-payload.js';
import { mathPayloadSchema } from '../learning-math-payload.js';
import { learningBlockType } from '../../../database/schema/learning/learning-block-type.enum.js';
import { addQuestionSchema } from '../../assessments/schemas/assessment-question.schema.js';
import { LEARNING_ASSESSMENT_FEEDBACK_POLICIES } from '../../../database/schema/learning/learning-assessment-feedback-policy.enum.js';
import { WRITABLE_LEARNING_NODE_COMPLETION_MODES } from '../../../database/schema/learning/learning-node-completion-mode.enum.js';

export const PORTABLE_SCHEMA_VERSION = 1;

const portableBlockSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal(learningBlockType.Text),
    payload: z.strictObject({ body: z.string().max(64_000) }),
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Code),
    payload: z.strictObject({ language: z.string().max(64).optional(), body: z.string().max(64_000) }),
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Callout),
    payload: z.strictObject({
      tone: z.enum(['note', 'tip', 'warning']),
      title: z.string().max(160),
      body: z.string().max(64_000),
    }),
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Math),
    payload: mathPayloadSchema,
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Diagram),
    payload: diagramPayloadSchema,
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Activity),
    payload: activityPayloadSchema,
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Checklist),
    payload: z.strictObject({
      items: z.array(z.strictObject({ id: z.string().min(1).max(64).refine(id => id.trim().length > 0), label: z.string().max(500) })).max(100),
    }),
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Link),
    payload: z.strictObject({ url: z.string().max(2048), label: z.string().max(500) }),
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Problem),
    payload: z.strictObject({
      url: z.string().max(2048),
      label: z.string().max(200).optional(),
    }),
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Assessment),
    payload: z.strictObject({
      assessmentKey: z.uuid(),
      label: z.string().max(200).optional(),
    }),
  }),
  z.strictObject({
    type: z.literal(learningBlockType.Image),
    payload: z.strictObject({
      mediaKey: z.uuid(),
      altText: z.string().trim().min(1).max(500),
      caption: z.string().trim().max(500).optional(),
    }),
  }),
]);

// Portable keys are source-local identities, never new guide database IDs.
// Only authored revisions/questions are carried: attempts, grades, private
// answers and learner progress are intentionally excluded.
const portableAssessmentRevisionSchema = z.strictObject({
  revisionNumber: z.number().int().min(0),
  passingBasisPoints: z.number().int().min(0).max(10000),
  gradingPolicyVersion: z.number().int().positive(),
  feedbackPolicy: z.enum(LEARNING_ASSESSMENT_FEEDBACK_POLICIES),
  questions: z.array(addQuestionSchema).max(100).superRefine((questions, ctx) => {
    for (const [index, question] of questions.entries()) {
      if (question.kind !== 'single_choice' && question.kind !== 'multiple_choice') continue;
      const ids = question.prompt.options.map(option => option.id);
      const valid = new Set(ids);
      const correct = question.kind === 'single_choice'
        ? [question.gradingConfig.correctOptionId]
        : question.gradingConfig.correctOptionIds;
      if (ids.length !== valid.size ||
          correct.some(id => !valid.has(id)) || new Set(correct).size !== correct.length)
        ctx.addIssue({
          code: 'custom', path: [index, 'gradingConfig'],
          message: 'Answer keys must refer to distinct options in the same question.',
        });
    }
  }),
});
const portableAssessmentSchema = z.strictObject({
  localKey: z.uuid(),
  title: z.string().trim().min(1).max(200),
  activeRevisionNumber: z.number().int().positive().nullable(),
  revisions: z.array(portableAssessmentRevisionSchema).min(1).max(100).superRefine((revisions, ctx) => {
    const numbers = new Set<number>();
    for (const [index, revision] of revisions.entries()) {
      if (numbers.has(revision.revisionNumber)) ctx.addIssue({
        code: 'custom', path: [index, 'revisionNumber'], message: 'Duplicate revision number.',
      });
      numbers.add(revision.revisionNumber);
    }
    if (!numbers.has(0)) ctx.addIssue({
      code: 'custom', message: 'An assessment requires its editable draft revision.',
    });
  }),
}).superRefine((assessment, ctx) => {
  if (assessment.activeRevisionNumber !== null &&
    !assessment.revisions.some(revision => revision.revisionNumber === assessment.activeRevisionNumber))
    ctx.addIssue({ code: 'custom', path: ['activeRevisionNumber'],
      message: 'Published revision must exist in this assessment.' });
});

const portableNodeSchema = z.strictObject({
  localKey: z.string().min(1).max(64),
  parentLocalKey: z.string().max(64).nullable(),
  title: z.string().min(1).max(200),
  required: z.boolean(),
  completionMode: z.enum(WRITABLE_LEARNING_NODE_COMPLETION_MODES),
  blocks: z.array(portableBlockSchema).max(200).superRefine((blocks, ctx) => {
    const seen = new Set<string>();
    const checklistIds = new Set<string>();
    for (const [index, block] of blocks.entries()) {
      if (block.type === learningBlockType.Checklist) {
        for (const [itemIndex, item] of block.payload.items.entries()) {
          const id = item.id.trim();
          if (checklistIds.has(id)) ctx.addIssue({
            code: 'custom', path: [index, 'payload', 'items', itemIndex, 'id'],
            message: 'Checklist item IDs must be unique within a step.',
          });
          checklistIds.add(id);
        }
      }
      if (block.type !== learningBlockType.Activity || !block.payload.activityId) continue;
      if (seen.has(block.payload.activityId)) ctx.addIssue({
        code: 'custom', path: [index, 'payload', 'activityId'],
        message: 'Activity IDs must be unique within a step.',
      });
      seen.add(block.payload.activityId);
    }
  }),
});

export const MAX_PORTABLE_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_PORTABLE_IMAGE_TOTAL_BYTES = 5 * 1024 * 1024;
const portableImageSchema = z.strictObject({
  localKey: z.uuid(),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  // The importer validates the decoded signature and digest, not just syntax.
  dataBase64: z.string().min(4).max(Math.ceil(MAX_PORTABLE_IMAGE_BYTES / 3) * 4 + 4)
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
});

export const portableGuideSchema = z.strictObject({
  schemaVersion: z.literal(PORTABLE_SCHEMA_VERSION),
  title: z.string().min(1).max(200),
  description: z.string().max(4000).default(''),
  nodes: z.array(portableNodeSchema).max(2000),
  assessments: z.array(portableAssessmentSchema).max(200).default([]),
  mediaManifest: z.array(portableImageSchema).max(12).default([]),
}).superRefine((guide, ctx) => {
  const mediaKeys = new Set<string>();
  let imageByteEstimate = 0;
  for (const [index, item] of guide.mediaManifest.entries()) {
    if (mediaKeys.has(item.localKey)) ctx.addIssue({
      code: 'custom', path: ['mediaManifest', index, 'localKey'], message: 'Media keys must be unique.',
    });
    mediaKeys.add(item.localKey);
    imageByteEstimate += Math.floor(item.dataBase64.length * 3 / 4);
  }
  if (imageByteEstimate > MAX_PORTABLE_IMAGE_TOTAL_BYTES) ctx.addIssue({
    code: 'custom', path: ['mediaManifest'], message: 'Portable images exceed the total size limit.',
  });
  const assessmentKeys = new Set<string>();
  for (const [index, assessment] of guide.assessments.entries()) {
    if (assessmentKeys.has(assessment.localKey)) ctx.addIssue({
      code: 'custom', path: ['assessments', index, 'localKey'], message: 'Assessment keys must be unique.',
    });
    assessmentKeys.add(assessment.localKey);
  }
  for (const [nodeIndex, node] of guide.nodes.entries()) {
    for (const [blockIndex, block] of node.blocks.entries()) {
      if (block.type === learningBlockType.Image) {
        if (!mediaKeys.has(block.payload.mediaKey)) ctx.addIssue({
          code: 'custom', path: ['nodes', nodeIndex, 'blocks', blockIndex, 'payload', 'mediaKey'],
          message: 'Image block references a missing portable media asset.',
        });
      }
      if (block.type !== learningBlockType.Assessment) continue;
      if (!assessmentKeys.has(block.payload.assessmentKey)) ctx.addIssue({
        code: 'custom', path: ['nodes', nodeIndex, 'blocks', blockIndex, 'payload', 'assessmentKey'],
        message: 'Assessment block references a missing definition.',
      });
      else if (guide.assessments.find(a => a.localKey === block.payload.assessmentKey)?.activeRevisionNumber === null)
        ctx.addIssue({
          code: 'custom', path: ['nodes', nodeIndex, 'blocks', blockIndex, 'payload'],
          message: 'Assessment blocks require a published assessment.',
        });
    }
  }
  // localKey is the identity used by the importer's parent-reference map.
  // Duplicate keys or orphaned/cyclic ancestors must never reach persistence.
  const byKey = new Map<string, number>();
  for (const [index, node] of guide.nodes.entries()) {
    if (byKey.has(node.localKey)) ctx.addIssue({
      code: 'custom', path: ['nodes', index, 'localKey'],
      message: 'Curriculum step keys must be unique.',
    });
    else byKey.set(node.localKey, index);
  }
  // A duplicate-key error makes ancestry ambiguous; avoid noisy follow-ups.
  if (byKey.size !== guide.nodes.length) return;
  const state = new Uint8Array(guide.nodes.length);
  for (const [index, node] of guide.nodes.entries()) {
    if (node.parentLocalKey !== null && !byKey.has(node.parentLocalKey)) ctx.addIssue({
      code: 'custom', path: ['nodes', index, 'parentLocalKey'],
      message: 'Parent step does not exist.',
    });
  }
  // Iterative traversal avoids recursive stack growth for deep curricula.
  for (let i = 0; i < guide.nodes.length; i++) {
    if (state[i]) continue;
    const chain: number[] = [];
    let current: number | undefined = i;
    while (current !== undefined && state[current] === 0) {
      state[current] = 1;
      chain.push(current);
      const parent: string | null | undefined = guide.nodes[current]?.parentLocalKey;
      current = parent === null || parent === undefined ? undefined : byKey.get(parent);
    }
    if (current !== undefined && state[current] === 1) ctx.addIssue({
      code: 'custom', path: ['nodes', current, 'parentLocalKey'],
      message: 'Curriculum parent references contain a cycle.',
    });
    for (const index of chain) state[index] = 2;
  }
});

export type PortableGuide = z.infer<typeof portableGuideSchema>;

export const importPreviewSchema = z.strictObject({
  format: z.enum(WRITABLE_LEARNING_IMPORT_SOURCE_KINDS),
  content: z.string().max(8_388_608),
});

export const importCommitSchema = z.strictObject({
  operationId: z.uuid(),
});

export const guideExportQuerySchema = z.strictObject({
  format: z
    .enum(WRITABLE_LEARNING_IMPORT_SOURCE_KINDS)
    .default(learningImportSourceKind.Json),
});