import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import {
  learningGuides, learningImportPreviews, learningAssessments,
  learningAssessmentRevisions, learningQuestions,
} from '../../database/schema/index.js';
import {
  learningBlockType,
  type LearningBlockType,
} from '../../database/schema/learning/learning-block-type.enum.js';
import { WRITABLE_LEARNING_NODE_COMPLETION_MODES } from '../../database/schema/learning/learning-node-completion-mode.enum.js';
import { WRITABLE_LEARNING_IMPORT_SOURCE_KINDS } from '../../database/schema/learning/learning-import-source-kind.enum.js';
import { LearningGuideMutationsRepository } from './learning-guide-mutations.repository.js';
import { LearningGuidesRepository } from './learning-guides.repository.js';
import { learningError } from './learning.errors.js';
import { buildHierarchy } from './learning-hierarchy.js';
import { outlineToPortable, parseMarkdownOutline, portableToMarkdown } from './learning-markdown-outline.js';
import {
  importCommitSchema,
  importPreviewSchema,
  portableGuideSchema,
  type PortableGuide,
  PORTABLE_SCHEMA_VERSION,
} from './schemas/learning-portable.schema.js';
import { toBlockResponse } from './schemas/learning-blocks.schema.js';

const PREVIEW_TTL_MS = 60 * 60 * 1000;
const MAX_ACTIVE_PREVIEWS = 2;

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
    format: (typeof WRITABLE_LEARNING_IMPORT_SOURCE_KINDS)[number],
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
        const response = toBlockResponse({
          id: row.id,
          position: row.position,
          type: row.type as LearningBlockType,
          payload: row.payload,
          schemaVersion: row.schemaVersion,
        });
        if (response.type === learningBlockType.Image) {
          throw learningError(409, 'LEARNING_PORTABILITY_UNSUPPORTED',
            'Guides containing image assets cannot be exported as portable JSON or Markdown.');
        }
        if (response.type === learningBlockType.Assessment) {
          if (format === 'markdown') throw learningError(409, 'LEARNING_PORTABILITY_UNSUPPORTED',
            'Markdown cannot preserve assessment questions and answer keys; use JSON export.');
          const payload = response.payload as { assessmentId: string; label?: string };
          return {
            type: learningBlockType.Assessment,
            payload: {
              assessmentKey: payload.assessmentId,
              ...(payload.label ? { label: payload.label } : {}),
            },
          };
        }
        if (response.type === learningBlockType.Problem) {
          const payload = response.payload as { url?: string; label?: string };
          return {
            type: learningBlockType.Problem,
            payload: {
              url: typeof payload.url === 'string' ? payload.url : '',
              ...(typeof payload.label === 'string' && payload.label.trim().length > 0
                ? { label: payload.label.trim() }
                : {}),
            },
          };
        }
        return { type: response.type, payload: response.payload } as PortableGuide['nodes'][number]['blocks'][number];
      });
      portableNodes.push({
        localKey: node.id,
        parentLocalKey: node.parentId,
        title: node.title,
        required: node.required,
        completionMode:
          node.completionMode as (typeof WRITABLE_LEARNING_NODE_COMPLETION_MODES)[number],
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
    const warnings: string[] = [];
    if (input.format === 'json') {
      try {
        normalized = portableGuideSchema.parse(JSON.parse(input.content));
      } catch {
        throw learningError(400, 'VALIDATION_ERROR', 'Invalid portable JSON.');
      }
    } else {
      const parsed = parseMarkdownOutline(input.content);
      warnings.push(...parsed.warnings);
      const title = parsed.nodes[0]?.title ?? 'Imported guide';
      normalized = portableGuideSchema.parse(outlineToPortable(title, parsed.nodes));
    }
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

  async copyGuide(ownerId: string, guideId: string, operationId: string) {
    // Same-owner copies can share Cloudinary media records safely. Portable
    // JSON still cannot carry external image assets across accounts.
    return this.mutations.copyOwnedGuide(ownerId, guideId, operationId);
  }
}