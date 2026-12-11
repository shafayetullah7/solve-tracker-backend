import { createHash } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { and, asc, eq, gt } from 'drizzle-orm';
import { DatabaseService } from '../../../database/database.service.js';
import {
  learningGuides, learningImportPreviews, learningAssessments,
  learningAssessmentRevisions, learningQuestions,
} from '../../../database/schema/index.js';
import {
  learningBlockType,
  type LearningBlockType,
} from '../../../database/schema/learning/learning-block-type.enum.js';
import { WRITABLE_LEARNING_NODE_COMPLETION_MODES } from '../../../database/schema/learning/learning-node-completion-mode.enum.js';
import { EXPORT_LEARNING_SOURCE_KINDS } from '../../../database/schema/learning/learning-import-source-kind.enum.js';
import { LearningGuideMutationsRepository } from '../guides/learning-guide-mutations.repository.js';
import { LearningGuidesRepository } from '../guides/learning-guides.repository.js';
import { learningError } from '../learning.errors.js';
import { buildHierarchy } from '../guides/learning-hierarchy.js';
import { portableToMarkdown } from './learning-markdown-outline.js';
import { assertPortableJsonBudget } from './learning-json-resource-budget.js';
import {
  importCommitSchema,
  importPreviewSchema,
  portableBlocksSchema,
  portableGuideSchema,
  portableStepSchema,
  type PortableBlock,
  type PortableStep,
  type StepContentImportInput,
  type PortableGuide,
  PORTABLE_SCHEMA_VERSION,
} from '../schemas/learning-portable.schema.js';
import { replaceNodeContentSchema, toBlockResponse } from '../schemas/learning-blocks.schema.js';

const PREVIEW_TTL_MS = 60 * 60 * 1000;
const MAX_ACTIVE_PREVIEWS = 2;

type StoredBlockRow = {
  id: string;
  position: number;
  type: string;
  payload: unknown;
  schemaVersion: number;
};

/**
 * A stored block in the portable interchange format. Image blocks are
 * returned with their stored payload so callers decide how to handle them.
 */
function toPortableBlock(row: StoredBlockRow): PortableBlock | { type: typeof learningBlockType.Image } {
  const response = toBlockResponse({
    id: row.id,
    position: row.position,
    type: row.type as LearningBlockType,
    payload: row.payload,
    schemaVersion: row.schemaVersion,
  });
  if (response.type === learningBlockType.Image) return { type: learningBlockType.Image };
  if (response.type === learningBlockType.Assessment) {
    const payload = response.payload as { assessmentId: string; label?: string };
    return {
      type: learningBlockType.Assessment,
      payload: { assessmentKey: payload.assessmentId, ...(payload.label ? { label: payload.label } : {}) },
    };
  }
  if (response.type === learningBlockType.Problem) {
    const payload = response.payload as { url?: string; label?: string };
    return {
      type: learningBlockType.Problem,
      payload: {
        url: typeof payload.url === 'string' ? payload.url : '',
        ...(typeof payload.label === 'string' && payload.label.trim().length > 0 ? { label: payload.label.trim() } : {}),
      },
    };
  }
  return { type: response.type, payload: response.payload } as PortableBlock;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stepImportError(message: string, details?: { path: string[]; message: string }[]) {
  return new BadRequestException({
    statusCode: 400, code: 'VALIDATION_ERROR', message, ...(details ? { details } : {}),
  });
}

/**
 * Finds the block list in a step export, a node copied from a guide export,
 * or a bare array of blocks. `path` locates the list for error details.
 */
function stepDocumentBlocks(document: unknown): { blocks: unknown[]; path: string[] } {
  if (Array.isArray(document)) return { blocks: document, path: [] };
  if (isRecord(document) && Array.isArray(document.blocks)) {
    if ('schemaVersion' in document && document.schemaVersion !== PORTABLE_SCHEMA_VERSION)
      throw stepImportError(`Unsupported schemaVersion. This version reads schemaVersion ${PORTABLE_SCHEMA_VERSION}.`);
    return { blocks: document.blocks, path: ['blocks'] };
  }
  if (isRecord(document) && Array.isArray(document.nodes))
    throw stepImportError('This is a whole-guide export. Import it from the guide library, or copy one step from its "nodes" list.');
  throw stepImportError('Expected step JSON: an object with a "blocks" list.');
}

@Injectable()
export class LearningPortabilityService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repository: LearningGuidesRepository,
    private readonly mutations: LearningGuideMutationsRepository,
  ) {}

  async exportGuide(
    ownerId: string,
    guideId: string,
    format: (typeof EXPORT_LEARNING_SOURCE_KINDS)[number],
  ) {
    const guide = await this.repository.findOwned(ownerId, guideId);
    if (!guide) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
    const tree = await this.repository.findOwnedTree(ownerId, guideId);
    const nodes = tree
      .map((row) => row.node)
      .filter((node): node is NonNullable<typeof node> => node !== null && node.id !== null);
    const hierarchy = buildHierarchy(nodes);
    const assessmentRows = await this.database.db.select()
      .from(learningAssessments)
      .where(eq(learningAssessments.guideId, guideId));
    const assessments: PortableGuide['assessments'] = [];
    for (const assessment of assessmentRows) {
      const revisions = await this.database.db.select()
        .from(learningAssessmentRevisions)
        .where(eq(learningAssessmentRevisions.assessmentId, assessment.id))
        .orderBy(asc(learningAssessmentRevisions.revisionNumber));
      const portableRevisions: PortableGuide['assessments'][number]['revisions'] = [];
      for (const revision of revisions) {
        const questions = await this.database.db.select()
          .from(learningQuestions)
          .where(eq(learningQuestions.revisionId, revision.id))
          .orderBy(asc(learningQuestions.position));
        portableRevisions.push({
          revisionNumber: revision.revisionNumber,
          passingBasisPoints: revision.passingBasisPoints,
          gradingPolicyVersion: revision.gradingPolicyVersion,
          feedbackPolicy: revision.feedbackPolicy,
          questions: questions.map(question => ({
            kind: question.kind, prompt: question.prompt, gradingConfig: question.gradingConfig,
            points: question.points,
          })) as PortableGuide['assessments'][number]['revisions'][number]['questions'],
        });
      }
      assessments.push({
        localKey: assessment.id,
        title: assessment.title,
        activeRevisionNumber: assessment.activeRevisionId
          ? revisions.find(revision => revision.id === assessment.activeRevisionId)?.revisionNumber ?? null
          : null,
        revisions: portableRevisions,
      });
    }
    const portableNodes: PortableGuide['nodes'] = [];
    for (const node of hierarchy.preorder) {
      const content = await this.repository.findNodeBlocks(ownerId, guideId, node.id);
      const blocks = (content?.blocks ?? []).map((row) => {
        const block = toPortableBlock(row);
        if (block.type === learningBlockType.Image) throw learningError(409, 'LEARNING_PORTABILITY_UNSUPPORTED',
          'Guides containing image assets cannot be exported as portable JSON or Markdown.');
        if (block.type === learningBlockType.Assessment && format === 'markdown')
          throw learningError(409, 'LEARNING_PORTABILITY_UNSUPPORTED',
            'Markdown cannot preserve assessment questions and answer keys; use JSON export.');
        return block;
      });
      portableNodes.push({
        localKey: node.id,
        parentLocalKey: node.parentId,
        title: node.title,
        required: node.required,
        completionMode:
          node.completionMode as (typeof WRITABLE_LEARNING_NODE_COMPLETION_MODES)[number],
        draft: node.draft,
        blocks,
      });
    }
    const portable = portableGuideSchema.parse({
      schemaVersion: PORTABLE_SCHEMA_VERSION,
      title: guide.title,
      description: guide.description,
      nodes: portableNodes,
      assessments,
      mediaManifest: [],
    });
    if (format === 'json') return { format, body: portable };
    if (portable.assessments.length) throw learningError(409, 'LEARNING_PORTABILITY_UNSUPPORTED',
      'Markdown cannot preserve authored assessment definitions; use JSON export.');
    return { format, body: portableToMarkdown(portable) };
  }

  async previewImport(ownerId: string, raw: unknown) {
    const input = importPreviewSchema.parse(raw);
    const hash = createHash('sha256').update(input.content).digest('hex');
    let normalized: PortableGuide;
    try {
      const document: unknown = JSON.parse(input.content);
      assertPortableJsonBudget(document);
      normalized = portableGuideSchema.parse(document);
    } catch {
      throw learningError(400, 'VALIDATION_ERROR', 'Invalid portable JSON.');
    }
    const warnings: string[] = [];
    const active = await this.database.db.select({ id: learningImportPreviews.id })
      .from(learningImportPreviews)
      .where(and(eq(learningImportPreviews.ownerId, ownerId), gt(learningImportPreviews.expiresAt, new Date())));
    if (active.length >= MAX_ACTIVE_PREVIEWS) {
      throw learningError(409, 'LEARNING_IMPORT_LIMIT', 'Too many active import previews.');
    }
    const expiresAt = new Date(Date.now() + PREVIEW_TTL_MS);
    const [row] = await this.database.db.insert(learningImportPreviews).values({
      ownerId,
      sourceKind: input.format,
      sourceSha256: hash,
      normalizedPayload: normalized,
      warnings,
      expiresAt,
    }).returning({ id: learningImportPreviews.id });
    if (!row) throw new Error('Import preview insert failed.');
    return {
      importId: row.id,
      guidePreview: {
        title: normalized.title,
        nodeCount: normalized.nodes.length,
        nodes: normalized.nodes.map((n) => ({
          localKey: n.localKey,
          parentLocalKey: n.parentLocalKey,
          title: n.title,
        })),
      },
      warnings,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async commitImport(ownerId: string, importId: string, raw: unknown) {
    const input = importCommitSchema.parse(raw);
    return this.database.db.transaction(async (tx) => {
      // Serialize claims on the SAME preview, even with different operation IDs.
      // Do not consume the preview until the guide mutation succeeds.
      const [preview] = await tx.select().from(learningImportPreviews)
        .where(and(
          eq(learningImportPreviews.id, importId),
          eq(learningImportPreviews.ownerId, ownerId),
          gt(learningImportPreviews.expiresAt, new Date()),
        )).for('update');
      if (!preview) throw learningError(404, 'NOT_FOUND', 'Import preview was not found or expired.');
      const guide = portableGuideSchema.parse(preview.normalizedPayload);
      const receipt = await this.mutations.importPortableGuide(ownerId, input.operationId, guide);
      // Remove only the claimed owner's preview. A failed mutation rolls back this transaction.
      await tx.delete(learningImportPreviews).where(and(
        eq(learningImportPreviews.id, importId),
        eq(learningImportPreviews.ownerId, ownerId),
      ));
      return receipt;
    });
  }

  /** One step's content as a portable document, without quizzes or images. */
  async exportStep(ownerId: string, guideId: string, nodeId: string): Promise<PortableStep> {
    const content = await this.repository.findNodeBlocks(ownerId, guideId, nodeId);
    if (!content) throw learningError(404, 'NOT_FOUND', 'Step was not found.');
    const blocks = content.blocks
      .map(toPortableBlock)
      .filter((block): block is PortableBlock =>
        block.type !== learningBlockType.Image && block.type !== learningBlockType.Assessment);
    return portableStepSchema.parse({ schemaVersion: PORTABLE_SCHEMA_VERSION, title: content.title, blocks });
  }

  /**
   * Replaces a step's content with the blocks of a portable step document.
   * Quiz and image blocks in the document are skipped, not rejected.
   */
  async importStepContent(ownerId: string, guideId: string, nodeId: string, input: StepContentImportInput) {
    const { blocks: entries, path: blocksPath } = stepDocumentBlocks(input.document);
    try {
      assertPortableJsonBudget(entries);
    } catch {
      throw stepImportError('This JSON is too large or too deeply nested to import.');
    }
    const skipped = { assessment: 0, image: 0 };
    const kept: unknown[] = [];
    const sourceIndex: number[] = [];
    entries.forEach((entry, index) => {
      const type = isRecord(entry) ? entry.type : undefined;
      if (type === learningBlockType.Assessment || type === learningBlockType.Image) {
        skipped[type]++;
        return;
      }
      kept.push(entry);
      sourceIndex.push(index);
    });
    const parsed = portableBlocksSchema.safeParse(kept);
    if (!parsed.success) throw stepImportError('This JSON is not valid step content.', parsed.error.issues.map((issue) => {
      const [index, ...rest] = issue.path;
      const original = typeof index === 'number' ? sourceIndex[index] ?? index : index;
      return {
        path: [...blocksPath, ...(original === undefined ? [] : [original]), ...rest].map(String),
        message: issue.message,
      };
    }));
    const replacement = replaceNodeContentSchema.safeParse({
      expectedContentRevision: input.expectedContentRevision,
      operationId: input.operationId,
      blocks: parsed.data,
    });
    if (!replacement.success) throw stepImportError('This JSON is not valid step content.');
    const receipt = await this.mutations.replaceNodeContent(ownerId, guideId, nodeId, replacement.data);
    return { ...receipt, importedBlocks: parsed.data.length, skippedBlocks: skipped };
  }

  async copyGuide(ownerId: string, guideId: string, operationId: string) {
    // Same-owner copies can share Cloudinary media records safely. Portable
    // JSON still cannot carry external image assets across accounts.
    return this.mutations.copyOwnedGuide(ownerId, guideId, operationId);
  }
}