import { Injectable } from '@nestjs/common';
import type { LearningGuide } from '../../../database/schema/index.js';
import type { LearningBlockType } from '../../../database/schema/learning/learning-block-type.enum.js';
import { LearningGuideMutationsRepository } from './learning-guide-mutations.repository.js';
import { LearningGuidesRepository } from './learning-guides.repository.js';
import { learningError } from '../learning.errors.js';
import { guideIdSchema, type GuideResponse, type ListGuidesQuery, type CreateGuideInput, type PatchGuideInput, type GuideLifecycleInput, type GuidePublicationInput, revisionSchema } from '../schemas/learning-guides.schema.js';

export function toGuideResponse(row: LearningGuide): GuideResponse {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    structureRevision: row.structureRevision.toString(),
    metadataRevision: row.metadataRevision.toString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

import { buildHierarchy } from './learning-hierarchy.js';
import type { CreateNodeInput, MoveNodeInput, PatchNodeInput, TreeResponse, RecoveryQuery, RecoveryResponse, EnrollmentResponse, ResumeInput } from '../schemas/learning-nodes.schema.js';
import type { NodeCompletionInput, NodeContentResponse, ReplaceNodeContentInput } from '../schemas/learning-blocks.schema.js';
import { toBlockResponse } from '../schemas/learning-blocks.schema.js';
import { summarizeProgress } from '../progress/learning-progress.js';
import { ProblemsLearningReadService } from '../../problems/services/problems-learning-read.service.js';
import { LearningGatedCompletionService } from '../progress/learning-gated-completion.service.js';
import {
  enrichBlocksWithProblemResolution,
  groupProblemSummariesByNodeId,
} from '../blocks/learning-problem-resolution.js';

@Injectable()
export class LearningGuidesService {
  constructor(
    private readonly repository: LearningGuidesRepository,
    private readonly mutations: LearningGuideMutationsRepository,
    private readonly gatedCompletion: LearningGatedCompletionService,
    private readonly problemsLearningRead: ProblemsLearningReadService,
  ) {}

  async get(ownerId: string, rawGuideId: string): Promise<GuideResponse> {
    const id = guideIdSchema.safeParse(rawGuideId);
    if (!id.success) throw learningError(400, 'VALIDATION_ERROR', 'Invalid guide id.');
    const row = await this.repository.findOwned(ownerId, id.data);
    if (!row) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
    return toGuideResponse(row);
  }

  async enrollment(ownerId: string, id: string): Promise<EnrollmentResponse> {
    const row = await this.repository.findEnrollment(ownerId, this.parseId(id));
    if (!row) throw learningError(404, 'NOT_FOUND', 'Enrollment was not found.');
    return { ...row, lastActivityAt: row.lastActivityAt?.toISOString() ?? null };
  }

  resume(ownerId: string, id: string, input: ResumeInput) {
    return this.mutations.resume(ownerId, this.parseId(id), input);
  }

  async recoverable(ownerId: string, rawId: string, query: RecoveryQuery): Promise<RecoveryResponse> {
    const id = this.parseId(rawId);
    if (!await this.repository.findOwned(ownerId, id))
      throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
    const rows = await this.repository.listRecoverable(ownerId, id, query);
    return {
      items: rows.slice(0, query.pageSize).map(row => {
        if (!row.deletedAt) throw new Error('Missing deletion timestamp.');
        return { id: row.id, title: row.title, parentId: row.parentId,
          deletedAt: row.deletedAt.toISOString(),
          expiresAt: new Date(row.deletedAt.getTime() + 30 * 86400000).toISOString() };
      }),
      page: query.page, pageSize: query.pageSize, hasMore: rows.length > query.pageSize,
    };
  }

  async tree(ownerId: string, id: string): Promise<TreeResponse> {
    const rows = await this.repository.findOwnedTree(ownerId, this.parseId(id));
    const first = rows[0];
    if (!first) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
    const nodes = rows.flatMap(row => row.node === null ? [] : [row.node]);
    const manualCompleted = await this.repository.findCompletedNodeIds(ownerId, this.parseId(id));
    const gatedNodeIds = new Set(
      nodes.filter((node) => node.completionMode === 'gated').map((node) => node.id),
    );
    const enrollment = await this.repository.findEnrollment(ownerId, this.parseId(id));
    const gatedCompleted =
      enrollment
        ? await this.gatedCompletion.resolveCompleteGatedNodeIds(
            enrollment.id,
            this.parseId(id),
            ownerId,
          )
        : new Set<string>();
    const completedIds = new Set<string>();
    for (const nodeId of manualCompleted) {
      if (!gatedNodeIds.has(nodeId)) completedIds.add(nodeId);
    }
    for (const nodeId of gatedCompleted) completedIds.add(nodeId);
    const guideId = this.parseId(id);
    const problemLinks = await this.repository.findProblemLinksForGuide(ownerId, guideId);
    const problemUrls = [...new Set(problemLinks.map((link) => link.normalizedUrl))];
    const problemStatusMap = await this.problemsLearningRead.findStatusesByNormalizedUrls(
      ownerId,
      problemUrls,
    );
    const summariesByNode = groupProblemSummariesByNodeId(problemLinks, problemStatusMap);
    const preorder = buildHierarchy(nodes).preorder.map((node) => {
      const summaries = summariesByNode.get(node.id);
      return {
        ...node,
        contentRevision: node.contentRevision.toString(),
        requirementRevision: node.requirementRevision.toString(),
        completed: completedIds.has(node.id),
        ...(summaries?.length ? { problemBlocks: summaries } : {}),
      };
    });
  return {
      structureRevision: first.structureRevision.toString(),
      nodes: preorder,
      progress: summarizeProgress(preorder, completedIds),
    };
  }

  async nodeContent(ownerId: string, guideId: string, nodeId: string): Promise<NodeContentResponse> {
    const parsedGuideId = this.parseId(guideId);
    const parsedNodeId = this.parseId(nodeId);
    const row = await this.repository.findNodeBlocks(ownerId, parsedGuideId, parsedNodeId);
    if (!row) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
    const problemLinks = (await this.repository.findProblemLinksForGuide(ownerId, parsedGuideId))
      .filter((link) => link.nodeId === parsedNodeId);
    const problemUrls = [...new Set(problemLinks.map((link) => link.normalizedUrl))];
    const problemStatusMap = await this.problemsLearningRead.findStatusesByNormalizedUrls(
      ownerId,
      problemUrls,
    );
    const linkByBlockId = new Map(problemLinks.map((link) => [link.blockId, link.normalizedUrl]));
    const blocks = row.blocks.map((block) => toBlockResponse({
      ...block,
      type: block.type as LearningBlockType,
    }));
    return {
      contentRevision: row.contentRevision.toString(),
      blocks: enrichBlocksWithProblemResolution(blocks, linkByBlockId, problemStatusMap),
    };
  }

  replaceNodeContent(ownerId: string, guideId: string, nodeId: string, input: ReplaceNodeContentInput) {
    return this.mutations.replaceNodeContent(
      ownerId,
      this.parseId(guideId),
      this.parseId(nodeId),
      input,
    );
  }

  setNodeCompletion(ownerId: string, guideId: string, nodeId: string, input: NodeCompletionInput) {
    return this.mutations.setNodeCompletion(
      ownerId,
      this.parseId(guideId),
      this.parseId(nodeId),
      input,
    );
  }

  createNode(ownerId: string, id: string, input: CreateNodeInput) {
    return this.mutations.createNode(ownerId, this.parseId(id), input);
  }

  async deleteNode(ownerId: string, guideId: string, nodeId: string, rawRevision: unknown, rawOperation: unknown): Promise<void> {
    const revision = revisionSchema.safeParse(rawRevision);
    const operation = guideIdSchema.safeParse(rawOperation);
    if (!revision.success || !operation.success)
      throw learningError(400, 'VALIDATION_ERROR', 'Valid revision and operation headers are required.');
    await this.mutations.deleteNode(ownerId, this.parseId(guideId), this.parseId(nodeId), revision.data, operation.data);
  }

  patchNode(ownerId: string, guideId: string, nodeId: string, input: PatchNodeInput) {
    return this.mutations.patchNode(ownerId, this.parseId(guideId), this.parseId(nodeId), input);
  }

  copyNode(ownerId: string, guideId: string, nodeId: string, input: MoveNodeInput) {
    return this.mutations.copyNode(ownerId, this.parseId(guideId), this.parseId(nodeId), input);
  }

  restoreNode(ownerId: string, guideId: string, nodeId: string, input: MoveNodeInput) {
    return this.mutations.restoreNode(ownerId, this.parseId(guideId), this.parseId(nodeId), input);
  }

  moveNode(ownerId: string, guideId: string, nodeId: string, input: MoveNodeInput) {
    return this.mutations.moveNode(ownerId, this.parseId(guideId), this.parseId(nodeId), input);
  }

  async list(ownerId: string, query: ListGuidesQuery) {
    const { items, total } = await this.repository.listOwned(ownerId, query);
    const data = await this.repository.listLibrarySummaryData(ownerId, items.map((guide) => guide.id));
    const nodesByGuide = new Map<string, typeof data.nodes>();
    for (const node of data.nodes) {
      const group = nodesByGuide.get(node.guideId) ?? [];
      group.push(node);
      nodesByGuide.set(node.guideId, group);
    }
    const enrollmentByGuide = new Map(data.enrollments.map((row) => [row.guideId, row]));
    const completedByGuide = new Map<string, Set<string>>();
    for (const row of data.completed) {
      const group = completedByGuide.get(row.guideId) ?? new Set<string>();
      group.add(row.nodeId);
      completedByGuide.set(row.guideId, group);
    }

    // Gated steps depend on assessments and linked problem outcomes. Reuse
    // the authoritative evaluator for those guides rather than counting
    // manual completions as gated passes. Ordinary guides use only batch SQL.
    const gatedCompletedByGuide = new Map<string, Set<string>>();
    const gatedGuides = items.filter((guide) =>
      (nodesByGuide.get(guide.id) ?? []).some((node) => node.completionMode === 'gated'));
    for (let offset = 0; offset < gatedGuides.length; offset += 4) {
      await Promise.all(gatedGuides.slice(offset, offset + 4).map(async (guide) => {
        const enrollment = enrollmentByGuide.get(guide.id);
        if (!enrollment) return;
        gatedCompletedByGuide.set(guide.id,
          await this.gatedCompletion.resolveCompleteGatedNodeIds(enrollment.id, guide.id, ownerId));
      }));
    }

    return {
      items: items.map((guide) => {
        const nodes = buildHierarchy(nodesByGuide.get(guide.id) ?? []).preorder;
        const manuallyCompleted = completedByGuide.get(guide.id) ?? new Set<string>();
        const gatedCompleted = gatedCompletedByGuide.get(guide.id) ?? new Set<string>();
        const completed = new Set<string>();
        for (const node of nodes) {
          if (node.completionMode === 'gated'
            ? gatedCompleted.has(node.id)
            : manuallyCompleted.has(node.id)) completed.add(node.id);
        }
        const enrollment = enrollmentByGuide.get(guide.id);
        const saved = nodes.find((node) => node.id === enrollment?.resumeNodeId);
        const next = saved ?? nodes.find((node) => node.required && !completed.has(node.id)) ?? nodes[0];
        return {
          ...toGuideResponse(guide),
          summary: {
            progress: summarizeProgress(nodes, completed),
            resumeNodeId: next?.id ?? null,
            nextTitle: next?.title ?? null,
            lastActivityAt: enrollment?.lastActivityAt?.toISOString() ?? null,
          },
        };
      }),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  private parseId(raw: string): string {
    const id = guideIdSchema.safeParse(raw);
    if (!id.success) throw learningError(400, 'VALIDATION_ERROR', 'Invalid guide id.');
    return id.data;
  }

  create(ownerId: string, input: CreateGuideInput) {
    return this.mutations.create(ownerId, input);
  }

  patch(ownerId: string, id: string, input: PatchGuideInput) {
    return this.mutations.patch(ownerId, this.parseId(id), input);
  }

  lifecycle(ownerId: string, id: string, input: GuideLifecycleInput) {
    return this.mutations.lifecycle(ownerId, this.parseId(id), input.action, input.expectedMetadataRevision, input.operationId);
  }

  setPublication(ownerId: string, id: string, input: GuidePublicationInput) {
    return this.mutations.setPublished(ownerId, this.parseId(id), input.published, input.operationId);
  }

  async remove(ownerId: string, id: string, rawRevision: unknown, rawOperation: unknown): Promise<void> {
    const revision = revisionSchema.safeParse(rawRevision);
    const operation = guideIdSchema.safeParse(rawOperation);
    if (!revision.success || !operation.success)
      throw learningError(400, 'VALIDATION_ERROR', 'Valid revision and operation headers are required.');
    await this.mutations.lifecycle(ownerId, this.parseId(id), 'delete', revision.data, operation.data);
  }

  /** Hard delete of a guide already in Trash. Media is orphaned, never deleted. */
  async purge(ownerId: string, id: string, rawRevision: unknown, rawOperation: unknown): Promise<void> {
    const revision = revisionSchema.safeParse(rawRevision);
    const operation = guideIdSchema.safeParse(rawOperation);
    if (!revision.success || !operation.success)
      throw learningError(400, 'VALIDATION_ERROR', 'Valid revision and operation headers are required.');
    await this.mutations.purge(ownerId, this.parseId(id), revision.data, operation.data);
  }
}
