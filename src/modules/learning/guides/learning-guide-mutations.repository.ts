import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { and, count, eq, lte, isNull, inArray, sql } from 'drizzle-orm';
import { UserLockRepository, type DbTx } from '../../../database/user-lock.repository.js';
import {
  learningGuides,
  learningEnrollments,
  learningOperations,
  learningNodes,
  learningBlocks,
  learningAssessmentLinks,
  learningAssessments,
  learningAssessmentRevisions,
  learningQuestions,
  learningProblemLinks,
  learningNodeProgress,
  learningActivityResponses,
  learningChecklistProgress,
  learningMediaLinks,
  media,
  type LearningGuide,
} from '../../../database/schema/index.js';
import { learningError } from '../learning.errors.js';
import type { CreateGuideInput, PatchGuideInput } from '../schemas/learning-guides.schema.js';

import { buildHierarchy, planPlacement, HierarchyError, MAX_NODES } from './learning-hierarchy.js';
import { buildPublicCurriculum } from '../public/public-curriculum.js';
import type { CreateNodeInput, MoveNodeInput, PatchNodeInput, ResumeInput } from '../schemas/learning-nodes.schema.js';
import type { NodeCompletionInput, ReplaceNodeContentInput } from '../schemas/learning-blocks.schema.js';
import { normalizeBlockPayload } from '../blocks/learning-block-payload.js';
import { assertLinkableGateAssessment } from '../blocks/learning-gate-assessment.validation.js';
import { learningBlockType } from '../../../database/schema/learning/learning-block-type.enum.js';
import { learningNodeCompletionMode } from '../../../database/schema/learning/learning-node-completion-mode.enum.js';
import type { PortableGuide } from '../schemas/learning-portable.schema.js';

async function insertBlockLinkRows(
  tx: DbTx,
  guideId: string,
  rows: { id: string; type: string; payload: unknown }[],
): Promise<void> {
  for (const row of rows) {
    if (row.type === learningBlockType.Assessment) {
      const payload = row.payload as { assessmentId?: string };
      if (!payload.assessmentId) {
        throw learningError(400, 'VALIDATION_ERROR', 'Assessment block requires assessmentId.');
      }
      await assertLinkableGateAssessment(tx, guideId, payload.assessmentId);
      await tx.insert(learningAssessmentLinks).values({
        blockId: row.id,
        guideId,
        assessmentId: payload.assessmentId,
      });
    }
    if (row.type === learningBlockType.Image) {
      const payload = row.payload as { mediaId?: string };
      if (!payload.mediaId) {
        throw learningError(400, 'VALIDATION_ERROR', 'Image block requires mediaId.');
      }
      // Ownership is checked while the guide owner is locked by the mutation.
      // Media cannot be removed between this check and FK link insertion.
      const [owned] = await tx.select({ id: media.id })
        .from(media)
        .innerJoin(learningGuides, eq(learningGuides.ownerId, media.userId))
        .where(and(
          eq(learningGuides.id, guideId),
          eq(media.id, payload.mediaId),
          eq(media.provider, 'cloudinary'),
          eq(media.resourceType, 'image'),
        )).limit(1);
      if (!owned) throw learningError(404, 'LEARNING_IMAGE_NOT_FOUND',
        'Image media was not found for this guide owner.');
      await tx.insert(learningMediaLinks).values({
        blockId: row.id,
        guideId,
        mediaId: payload.mediaId,
      });
    }
    if (row.type === learningBlockType.Problem) {
      const payload = row.payload as { normalizedUrl?: string; url?: string };
      if (!payload.normalizedUrl || !payload.url) {
        throw learningError(400, 'VALIDATION_ERROR', 'Problem block requires a valid URL.');
      }
      await tx.insert(learningProblemLinks).values({
        blockId: row.id,
        guideId,
        normalizedUrl: payload.normalizedUrl,
        displayUrl: payload.url,
      });
    }
  }
}

const DAY = 86400000;
const MAX_GUIDES = 100;
const MAX_RETAINED_NODES = 4000;
const MAX_RECEIPTS = 10000;
const MAX_BLOCKS_PER_NODE = 200;

type Lifecycle = 'archive' | 'unarchive' | 'delete' | 'restore';
type Receipt = { resourceId: string; replayed: boolean };

@Injectable()
export class LearningGuideMutationsRepository {
  private readonly logger = new Logger(LearningGuideMutationsRepository.name);

  constructor(private readonly accounts: UserLockRepository) {}

  private async execute(
    actorId: string,
    operationId: string,
    payload: readonly unknown[],
    work: (tx: DbTx, now: Date) => Promise<string>,
    replayGuideId?: string | null,
  ): Promise<Receipt> {
    const hash = createHash('sha256').update(JSON.stringify(['v1', ...payload])).digest('hex');
    const result = await this.accounts.withLockedUser(actorId, async (tx) => {
      const now = new Date();
      const [receipt] = await tx.select().from(learningOperations).where(and(
        eq(learningOperations.actorId, actorId),
        eq(learningOperations.operationId, operationId),
      ));
      if (receipt) {
        if (receipt.requestHash !== hash || receipt.expiresAt <= now)
          throw learningError(409, 'LEARNING_OPERATION_CONFLICT', 'Operation cannot be replayed.');
        // null: the guide no longer exists (purge), so there is nothing to lock.
        if (replayGuideId !== null) await this.lockGuide(tx, actorId, replayGuideId ?? receipt.resourceId);
        return { resourceId: receipt.resourceId, replayed: true };
      }
      await tx.delete(learningOperations).where(and(
        eq(learningOperations.actorId, actorId), lte(learningOperations.expiresAt, now),
      ));
      const [usage] = await tx.select({ total: count() }).from(learningOperations)
        .where(eq(learningOperations.actorId, actorId));
      if ((usage?.total ?? 0) >= MAX_RECEIPTS)
        throw learningError(429, 'LEARNING_OPERATION_LIMIT', 'Operation limit reached.');
      const resourceId = await work(tx, now);
      await tx.insert(learningOperations).values({
        actorId, operationId, requestHash: hash, resourceId,
        expiresAt: new Date(now.getTime() + 7 * DAY),
      });
      return { resourceId, replayed: false };
    });
    if (!result) throw learningError(404, 'NOT_FOUND', 'Account was not found.');
    return result;
  }

  private async lockGuide(tx: DbTx, ownerId: string, id: string): Promise<LearningGuide> {
    const [row] = await tx.select().from(learningGuides).where(and(
      eq(learningGuides.ownerId, ownerId), eq(learningGuides.id, id),
    )).for('update');
    if (!row) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
    return row;
  }

  private checkRevision(row: LearningGuide, expected: string): void {
    if (row.metadataRevision.toString() !== expected)
      throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Guide metadata changed.');
  }

  async create(ownerId: string, input: CreateGuideInput): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, ['create', input.title, input.description], async (tx) => {
      const [usage] = await tx.select({ total: count() }).from(learningGuides)
        .where(eq(learningGuides.ownerId, ownerId));
      if ((usage?.total ?? 0) >= MAX_GUIDES)
        throw learningError(409, 'LEARNING_GUIDE_LIMIT', 'Retained guide limit reached.');
      const [guide] = await tx.insert(learningGuides).values({
        ownerId, title: input.title, description: input.description,
      }).returning({ id: learningGuides.id });
      if (!guide) throw new Error('Guide insert returned no row.');
      await tx.insert(learningEnrollments).values({ guideId: guide.id, learnerId: ownerId });
      return guide.id;
    });
  }

  private async checkRetainedCapacity(tx: DbTx, guideId: string, additional: number): Promise<void> {
    const [usage] = await tx.select({ total: count() }).from(learningNodes)
      .where(eq(learningNodes.guideId, guideId));
    if ((usage?.total ?? 0) + additional > MAX_RETAINED_NODES)
      throw learningError(409, 'LEARNING_NODE_LIMIT', 'Retained node limit reached.');
  }

  async createNode(ownerId: string, guideId: string, input: CreateNodeInput): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, [
      'node.create', guideId, input.expectedStructureRevision, input.parentId,
      input.beforeNodeId, input.title, input.required, input.completionMode,
    ], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (guide.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is archived.');
      if (guide.structureRevision.toString() !== input.expectedStructureRevision)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Guide structure changed.');
      const nodes = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt),
      )).limit(MAX_NODES + 1);
      // Detect corrupt persisted state separately from invalid user placement.
      buildHierarchy(nodes);
      const plan = (() => {
        try {
          return planPlacement(nodes, null, input.parentId, input.beforeNodeId);
        } catch (error) {
          if (error instanceof HierarchyError)
            throw learningError(409, 'LEARNING_INVALID_PLACEMENT', error.message);
          throw error;
        }
      })();
      await this.checkRetainedCapacity(tx, guideId, 1);
      const shifted = plan.destination.slice(plan.index).map(node => node.id);
      if (shifted.length) {
        const scope = and(eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt), inArray(learningNodes.id, shifted));
        // Temporary positions are disjoint from all existing and final positions.
        await tx.update(learningNodes).set({ position: sql`${learningNodes.position} + 1000` }).where(scope);
        await tx.update(learningNodes).set({ position: sql`${learningNodes.position} - 999`, updatedAt: now }).where(scope);
      }
      const [node] = await tx.insert(learningNodes).values({
        guideId, parentId: input.parentId, position: plan.index, title: input.title,
        required: input.required, completionMode: input.completionMode,
      }).returning({ id: learningNodes.id });
      if (!node) throw new Error('Node insert returned no row.');
      await tx.update(learningGuides).set({ structureRevision: guide.structureRevision + 1n, updatedAt: now })
        .where(and(eq(learningGuides.id, guideId), eq(learningGuides.ownerId, ownerId)));
      return node.id;
    }, guideId);
  }

  async resume(ownerId: string, guideId: string, input: ResumeInput): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, [
      'enrollment.resume', guideId, input.nodeId, input.expectedStructureRevision,
    ], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (guide.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is archived.');
      if (guide.structureRevision.toString() !== input.expectedStructureRevision)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Guide structure changed.');
      if (input.nodeId !== null) {
        const [node] = await tx.select({ id: learningNodes.id }).from(learningNodes).where(and(
          eq(learningNodes.guideId, guideId), eq(learningNodes.id, input.nodeId), isNull(learningNodes.deletedAt),
        ));
        if (!node) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
      }
      const [enrollment] = await tx.update(learningEnrollments).set({
        resumeNodeId: input.nodeId, lastActivityAt: now, updatedAt: now,
      }).where(and(eq(learningEnrollments.guideId, guideId), eq(learningEnrollments.learnerId, ownerId)))
        .returning({ id: learningEnrollments.id });
      if (!enrollment) throw learningError(404, 'NOT_FOUND', 'Enrollment was not found.');
      return enrollment.id;
    }, guideId);
  }

  async copyNode(ownerId: string, guideId: string, nodeId: string, input: MoveNodeInput): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, [
      'node.copy', guideId, nodeId, input.expectedStructureRevision, input.parentId, input.beforeNodeId,
    ], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (guide.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is archived.');
      if (guide.structureRevision.toString() !== input.expectedStructureRevision)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Guide structure changed.');
      const nodes = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt),
      )).limit(MAX_NODES + 1);
      const tree = buildHierarchy(nodes);
      const root = tree.byId.get(nodeId);
      if (!root) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
      const source = tree.preorder.filter(node => {
        let current: string | null = node.id;
        while (current !== null) {
          if (current === nodeId) return true;
          current = tree.byId.get(current)?.parentId ?? null;
        }
        return false;
      });
      await this.checkRetainedCapacity(tx, guideId, source.length);
      const ids = new Map(source.map(node => [node.id, randomUUID()]));
      const copiedId = ids.get(nodeId);
      if (!copiedId) throw new Error('Missing copied root identity.');
      const { plan, copies } = (() => {
        try {
          const plan = planPlacement(nodes, null, input.parentId, input.beforeNodeId);
          const copies = source.map(node => {
            const id = ids.get(node.id);
            const parentId = node.id === nodeId ? input.parentId : ids.get(node.parentId ?? '');
            if (!id || parentId === undefined) throw new Error('Missing copied node identity.');
            return { id, guideId, parentId, position: node.id === nodeId ? plan.index : node.position,
              title: node.title, required: node.required, completionMode: node.completionMode, draft: node.draft };
          });
          const shifted = new Set(plan.destination.slice(plan.index).map(node => node.id));
          buildHierarchy([
            ...nodes.map(node => shifted.has(node.id) ? { ...node, position: node.position + 1 } : node),
            ...copies,
          ].map(({ id, parentId, position }) => ({ id, parentId, position })));
          return { plan, copies };
        } catch (error) {
          if (error instanceof HierarchyError)
            throw learningError(409, 'LEARNING_INVALID_PLACEMENT', error.message);
          throw error;
        }
      })();
      const shifted = plan.destination.slice(plan.index).map(node => node.id);
      if (shifted.length) {
        const scope = and(eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt), inArray(learningNodes.id, shifted));
        await tx.update(learningNodes).set({ position: sql`${learningNodes.position} + 1000` }).where(scope);
        await tx.update(learningNodes).set({ position: sql`${learningNodes.position} - 999`, updatedAt: now }).where(scope);
      }
      await tx.insert(learningNodes).values(copies);

      // Duplicate authored block content as new block rows, preserving order.
      // Copying curriculum must never duplicate learner progress, responses,
      // activity response history or assessment attempts.
      const sourceIds = source.map(node => node.id);
      const sourceBlocks = sourceIds.length
        ? await tx.select().from(learningBlocks).where(and(
          eq(learningBlocks.guideId, guideId),
          inArray(learningBlocks.nodeId, sourceIds),
        )).orderBy(learningBlocks.nodeId, learningBlocks.position)
        : [];
      const copiedBlocks = sourceBlocks.map((block) => {
        const targetNodeId = ids.get(block.nodeId);
        if (!targetNodeId) throw new Error('Missing copied block destination.');
        const payload = normalizeBlockPayload(block.type, block.payload);
        // Activity IDs are authored identity keys within a node. New copied
        // activities receive new IDs, even though their instructions match.
        const copiedPayload = block.type === learningBlockType.Activity &&
          payload && typeof payload === 'object' && 'activityId' in payload &&
          typeof payload.activityId === 'string'
          ? { ...payload, activityId: randomUUID() }
          : payload;
        return {
          guideId,
          nodeId: targetNodeId,
          position: block.position,
          type: block.type,
          payload: copiedPayload,
          schemaVersion: block.schemaVersion,
        };
      });
      // Shared-media ownership and FK links are validated for copied blocks
      // in insertBlockLinkRows, within the same owner-locked transaction.
      if (copiedBlocks.length) {
        const insertedBlocks = await tx.insert(learningBlocks).values(copiedBlocks)
          .returning({ id: learningBlocks.id, type: learningBlocks.type, payload: learningBlocks.payload });
        await insertBlockLinkRows(tx, guideId, insertedBlocks);
      }
      await tx.update(learningGuides).set({ structureRevision: guide.structureRevision + 1n, updatedAt: now })
        .where(and(eq(learningGuides.id, guideId), eq(learningGuides.ownerId, ownerId)));
      return copiedId;
    }, guideId);
  }

  async restoreNode(ownerId: string, guideId: string, nodeId: string, input: MoveNodeInput): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, [
      'node.restore', guideId, nodeId, input.expectedStructureRevision, input.parentId, input.beforeNodeId,
    ], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (guide.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is archived.');
      if (guide.structureRevision.toString() !== input.expectedStructureRevision)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Guide structure changed.');
      const [root] = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId), eq(learningNodes.id, nodeId),
      ));
      if (!root) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
      if (!root.deletedAt || !root.deletionBatchId || now.getTime() - root.deletedAt.getTime() >= 30 * DAY)
        throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Subtree is not recoverable.');
      const batch = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId), eq(learningNodes.deletionBatchId, root.deletionBatchId),
      )).limit(MAX_NODES + 1);
      const batchIds = new Set(batch.map(node => node.id));
      const roots = batch.filter(node => node.parentId === null || !batchIds.has(node.parentId));
      if (roots.length !== 1 || roots[0]?.id !== nodeId)
        throw learningError(409, 'LEARNING_INVALID_PLACEMENT', 'Restore the entire deletion batch from its root.');
      const active = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt),
      )).limit(MAX_NODES + 1);
      buildHierarchy(active);
      buildHierarchy(batch.map(node => node.id === nodeId ? { ...node, parentId: null, position: 0 } : node));
      const plan = (() => {
        try {
          const placement = planPlacement(active, null, input.parentId, input.beforeNodeId);
          const shifted = new Set(placement.destination.slice(placement.index).map(node => node.id));
          buildHierarchy([
            ...active.map(node => shifted.has(node.id) ? { ...node, position: node.position + 1 } : node),
            ...batch.map(node => node.id === nodeId ? { ...node, parentId: input.parentId, position: placement.index } : node),
          ]);
          return placement;
        } catch (error) {
          if (error instanceof HierarchyError)
            throw learningError(409, 'LEARNING_INVALID_PLACEMENT', error.message);
          throw error;
        }
      })();
      const shifted = plan.destination.slice(plan.index).map(node => node.id);
      if (shifted.length) {
        const scope = and(eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt), inArray(learningNodes.id, shifted));
        await tx.update(learningNodes).set({ position: sql`${learningNodes.position} + 1000` }).where(scope);
        await tx.update(learningNodes).set({ position: sql`${learningNodes.position} - 999`, updatedAt: now }).where(scope);
      }
      await tx.update(learningNodes).set({ parentId: input.parentId, position: plan.index })
        .where(and(eq(learningNodes.guideId, guideId), eq(learningNodes.id, nodeId)));
      await tx.update(learningNodes).set({ deletedAt: null, deletionBatchId: null, updatedAt: now })
        .where(and(eq(learningNodes.guideId, guideId), eq(learningNodes.deletionBatchId, root.deletionBatchId)));
      await tx.update(learningGuides).set({ structureRevision: guide.structureRevision + 1n, updatedAt: now })
        .where(and(eq(learningGuides.id, guideId), eq(learningGuides.ownerId, ownerId)));
      return nodeId;
    }, guideId);
  }

  async deleteNode(ownerId: string, guideId: string, nodeId: string, expected: string, operationId: string): Promise<Receipt> {
    return this.execute(ownerId, operationId, ['node.delete', guideId, nodeId, expected], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (guide.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is archived.');
      if (guide.structureRevision.toString() !== expected)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Guide structure changed.');
      const nodes = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt),
      )).limit(MAX_NODES + 1);
      const tree = buildHierarchy(nodes);
      const root = tree.byId.get(nodeId);
      if (!root) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
      const start = tree.preorder.findIndex(node => node.id === nodeId);
      const depth = tree.depths.get(nodeId);
      if (depth === undefined) throw new Error('Missing subtree depth.');
      let end = start + 1;
      while (end < tree.preorder.length) {
        const next = tree.preorder[end];
        if (!next || (tree.depths.get(next.id) ?? 0) <= depth) break;
        end++;
      }
      const ids = tree.preorder.slice(start, end).map(node => node.id);
      const fallback = tree.preorder[end]?.id ?? tree.preorder[start - 1]?.id ?? null;
      await tx.update(learningNodes).set({ deletedAt: now, deletionBatchId: randomUUID(), updatedAt: now })
        .where(and(eq(learningNodes.guideId, guideId), inArray(learningNodes.id, ids), isNull(learningNodes.deletedAt)));
      const shifted = (tree.children.get(root.parentId) ?? []).filter(node => node.position > root.position).map(node => node.id);
      if (shifted.length) {
        const scope = and(eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt), inArray(learningNodes.id, shifted));
        await tx.update(learningNodes).set({ position: sql`${learningNodes.position} + 1000` }).where(scope);
        await tx.update(learningNodes).set({ position: sql`${learningNodes.position} - 1001`, updatedAt: now }).where(scope);
      }
      await tx.update(learningEnrollments).set({ resumeNodeId: fallback, updatedAt: now }).where(and(
        eq(learningEnrollments.guideId, guideId), inArray(learningEnrollments.resumeNodeId, ids),
      ));
      await tx.update(learningGuides).set({ structureRevision: guide.structureRevision + 1n, updatedAt: now })
        .where(and(eq(learningGuides.id, guideId), eq(learningGuides.ownerId, ownerId)));
      return nodeId;
    }, guideId);
  }

  async patchNode(ownerId: string, guideId: string, nodeId: string, input: PatchNodeInput): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, [
      'node.patch', guideId, nodeId, input.expectedStructureRevision,
      input.title ?? null, input.required ?? null, input.completionMode ?? null, input.draft ?? null,
    ], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (guide.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is archived.');
      if (guide.structureRevision.toString() !== input.expectedStructureRevision)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Guide structure changed.');
      const scope = and(eq(learningNodes.guideId, guideId), eq(learningNodes.id, nodeId), isNull(learningNodes.deletedAt));
      const [node] = await tx.select().from(learningNodes).where(scope);
      if (!node) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
      const title = input.title ?? node.title;
      const required = input.required ?? node.required;
      const completionMode = input.completionMode ?? node.completionMode;
      const draft = input.draft ?? node.draft;
      const requirementChanged = required !== node.required || completionMode !== node.completionMode;
      if (title === node.title && draft === node.draft && !requirementChanged) return nodeId;
      await tx.update(learningNodes).set({
        title, required, completionMode, draft,
        requirementRevision: node.requirementRevision + (requirementChanged ? 1n : 0n),
        updatedAt: now,
      }).where(scope);
      await tx.update(learningGuides).set({ structureRevision: guide.structureRevision + 1n, updatedAt: now })
        .where(and(eq(learningGuides.id, guideId), eq(learningGuides.ownerId, ownerId)));
      return nodeId;
    }, guideId);
  }

  async moveNode(ownerId: string, guideId: string, nodeId: string, input: MoveNodeInput): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, [
      'node.move', guideId, nodeId, input.expectedStructureRevision, input.parentId, input.beforeNodeId,
    ], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (guide.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is archived.');
      if (guide.structureRevision.toString() !== input.expectedStructureRevision)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Guide structure changed.');
      const nodes = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt),
      )).limit(MAX_NODES + 1);
      const tree = buildHierarchy(nodes);
      const moving = tree.byId.get(nodeId);
      if (!moving) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
      const plan = (() => {
        try {
          return planPlacement(nodes, nodeId, input.parentId, input.beforeNodeId);
        } catch (error) {
          if (error instanceof HierarchyError)
            throw learningError(409, 'LEARNING_INVALID_PLACEMENT', error.message);
          throw error;
        }
      })();
      if (plan.unchanged) return nodeId;
      const destination = [...plan.destination];
      destination.splice(plan.index, 0, moving);
      const placements = destination.map((node, position) => ({ id: node.id, parentId: input.parentId, position }));
      if (moving.parentId !== input.parentId)
        placements.push(...plan.source.map((node, position) => ({ id: node.id, parentId: moving.parentId, position })));
      const changed = placements.filter(placement => {
        const previous = tree.byId.get(placement.id);
        return previous?.parentId !== placement.parentId || previous.position !== placement.position;
      });
      const scope = and(eq(learningNodes.guideId, guideId), isNull(learningNodes.deletedAt),
        inArray(learningNodes.id, changed.map(node => node.id)));
      // Stage all changed positions before assigning any final position.
      await tx.update(learningNodes).set({ position: sql`${learningNodes.position} + 1000` }).where(scope);
      // Parameterized CASE expressions keep the number of statements bounded.
      await tx.update(learningNodes).set({
        parentId: sql`case ${learningNodes.id} ${sql.join(changed.map(node => sql`when ${node.id}::uuid then ${node.parentId}::uuid`), sql` `)} else ${learningNodes.parentId} end`,
        position: sql`case ${learningNodes.id} ${sql.join(changed.map(node => sql`when ${node.id}::uuid then ${node.position}::integer`), sql` `)} else ${learningNodes.position} end`,
        updatedAt: now,
      }).where(scope);
      await tx.update(learningGuides).set({ structureRevision: guide.structureRevision + 1n, updatedAt: now })
        .where(and(eq(learningGuides.id, guideId), eq(learningGuides.ownerId, ownerId)));
      return nodeId;
    }, guideId);
  }

  async patch(ownerId: string, id: string, input: PatchGuideInput): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, ['patch', id, input.expectedMetadataRevision, input.title ?? null, input.description ?? null], async (tx, now) => {
      const row = await this.lockGuide(tx, ownerId, id);
      if (row.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (row.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Restore the archived guide before editing.');
      this.checkRevision(row, input.expectedMetadataRevision);
      const title = input.title ?? row.title;
      const description = input.description ?? row.description;
      if (title !== row.title || description !== row.description)
        await tx.update(learningGuides).set({ title, description, metadataRevision: row.metadataRevision + 1n, updatedAt: now })
          .where(and(eq(learningGuides.ownerId, ownerId), eq(learningGuides.id, id)));
      return id;
    });
  }

  async lifecycle(ownerId: string, id: string, action: Lifecycle, expected: string, operationId: string): Promise<Receipt> {
    return this.execute(ownerId, operationId, [action, id, expected], async (tx, now) => {
      const row = await this.lockGuide(tx, ownerId, id);
      if (row.deletedAt && action !== 'restore')
        throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      this.checkRevision(row, expected);
      let archivedAt = row.archivedAt;
      let deletedAt = row.deletedAt;
      if (action === 'archive') archivedAt ??= now;
      if (action === 'unarchive') archivedAt = null;
      if (action === 'delete') deletedAt = now;
      if (action === 'restore') {
        if (!deletedAt || now.getTime() - deletedAt.getTime() >= 30 * DAY)
          throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is not recoverable.');
        deletedAt = null;
      }
      // Archiving or deleting withdraws public access. Restoring never
      // republishes: the author must publish again explicitly.
      const publishedAt = archivedAt || deletedAt ? null : row.publishedAt;
      if (archivedAt !== row.archivedAt || deletedAt !== row.deletedAt)
        await tx.update(learningGuides).set({
          archivedAt, deletedAt, publishedAt, metadataRevision: row.metadataRevision + 1n, updatedAt: now,
        }).where(and(eq(learningGuides.ownerId, ownerId), eq(learningGuides.id, id)));
      return id;
    });
  }

  /**
   * Permanently deletes a guide that is already in Trash (soft-deleted),
   * including guides past the 30-day restore window.
   *
   * One DELETE on learning_guides cascades through every learning table.
   * Media rows are intentionally kept: learning_media_links -> media is
   * RESTRICT, so only the links go and the images become orphans
   * (usage_count = 0, no links) for media garbage collection.
   *
   * Safe because enrollments belong to the owner only
   * (learning_enrollments_owner_fk). If other learners can ever enroll,
   * this would erase their progress and must be revisited.
   */
  async purge(ownerId: string, id: string, expected: string, operationId: string): Promise<Receipt> {
    return this.execute(ownerId, operationId, ['purge', id, expected], async (tx) => {
      const row = await this.lockGuide(tx, ownerId, id);
      if (!row.deletedAt)
        throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Move the guide to Trash before deleting it permanently.');
      if (row.publishedAt)
        throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Unpublish the guide before deleting it permanently.');
      this.checkRevision(row, expected);
      const [nodes] = await tx.select({ total: count() }).from(learningNodes).where(eq(learningNodes.guideId, id));
      const [blocks] = await tx.select({ total: count() }).from(learningBlocks).where(eq(learningBlocks.guideId, id));
      const [images] = await tx.select({ total: sql<number>`count(distinct ${learningMediaLinks.mediaId})::int` })
        .from(learningMediaLinks).where(eq(learningMediaLinks.guideId, id));
      await tx.delete(learningGuides).where(and(eq(learningGuides.ownerId, ownerId), eq(learningGuides.id, id)));
      this.logger.log(`guide.purged ${JSON.stringify({
        guideId: id, ownerId, nodes: nodes?.total ?? 0, blocks: blocks?.total ?? 0, unlinkedMedia: images?.total ?? 0,
      })}`);
      return id;
    }, null);
  }

  /** Publishing is a visibility flag on the live guide; it is idempotent. */
  async setPublished(ownerId: string, id: string, published: boolean, operationId: string): Promise<Receipt> {
    return this.execute(ownerId, operationId, ['publication', id, published], async (tx, now) => {
      const row = await this.lockGuide(tx, ownerId, id);
      if (row.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (published && row.archivedAt)
        throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Restore the archived guide before publishing.');
      if (published === (row.publishedAt !== null)) return id;
      if (published) {
        const nodes = await tx.select({
          id: learningNodes.id, parentId: learningNodes.parentId, position: learningNodes.position,
          title: learningNodes.title, draft: learningNodes.draft, blockCount: count(learningBlocks.id),
        }).from(learningNodes)
          .leftJoin(learningBlocks, and(eq(learningBlocks.guideId, learningNodes.guideId), eq(learningBlocks.nodeId, learningNodes.id)))
          .where(and(eq(learningNodes.guideId, id), isNull(learningNodes.deletedAt)))
          .groupBy(learningNodes.id);
        if (!buildPublicCurriculum(nodes).some((node) => node.hasContent))
          throw learningError(409, 'LEARNING_NOTHING_TO_PUBLISH',
            'Add content to at least one step that is not a draft before publishing.');
      }
      await tx.update(learningGuides).set({ publishedAt: published ? now : null })
        .where(and(eq(learningGuides.ownerId, ownerId), eq(learningGuides.id, id)));
      return id;
    });
  }

  async replaceNodeContent(
    ownerId: string,
    guideId: string,
    nodeId: string,
    input: ReplaceNodeContentInput,
  ): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, [
      'node.content', guideId, nodeId, input.expectedContentRevision, input.blocks,
    ], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      if (guide.archivedAt) throw learningError(409, 'LEARNING_LIFECYCLE_CONFLICT', 'Guide is archived.');
      const [node] = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId),
        eq(learningNodes.id, nodeId),
        isNull(learningNodes.deletedAt),
      ));
      if (!node) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
      if (node.contentRevision.toString() !== input.expectedContentRevision)
        throw learningError(409, 'LEARNING_REVISION_CONFLICT', 'Node content changed.');
      if (input.blocks.length > MAX_BLOCKS_PER_NODE)
        throw learningError(409, 'LEARNING_BLOCK_LIMIT', 'Block limit reached.');
      // Do not detach a learner's private drafts by removing or reidentifying
      // an activity during an author content replacement. The learner must
      // explicitly delete the response (including history) first.
      const existingActivityBlocks = await tx.select({ payload: learningBlocks.payload })
        .from(learningBlocks).where(and(
          eq(learningBlocks.guideId, guideId),
          eq(learningBlocks.nodeId, nodeId),
          eq(learningBlocks.type, learningBlockType.Activity),
        ));
      const retainedIds = new Set(input.blocks.flatMap((block) =>
        block.type === learningBlockType.Activity && block.payload.activityId
          ? [block.payload.activityId] : [],
      ));
      const removedIds = existingActivityBlocks.flatMap(({ payload }) => {
        const id = (payload as { activityId?: unknown }).activityId;
        return typeof id === 'string' && !retainedIds.has(id) ? [id] : [];
      });
      if (removedIds.length) {
        const [response] = await tx.select({ id: learningActivityResponses.id })
          .from(learningActivityResponses)
          .where(and(
            eq(learningActivityResponses.guideId, guideId),
            eq(learningActivityResponses.nodeId, nodeId),
            inArray(learningActivityResponses.activityId, removedIds),
          )).limit(1);
        if (response) throw learningError(409, 'LEARNING_ACTIVITY_RESPONSE_EXISTS',
          'This activity has saved learner work. Delete the private response before removing or replacing the activity.');
      }
      // Preserve checkmarks only for item identities still authored in this step.
      // Removing an item must not leave completion that can reappear if its ID
      // is later reused. This runs in the same owner-locked content transaction.
      const retainedChecklistIds = new Set(input.blocks.flatMap((block) =>
        block.type === learningBlockType.Checklist
          ? block.payload.items.map(item => item.id.trim()) : [],
      ));
      if (retainedChecklistIds.size === 0) {
        await tx.delete(learningChecklistProgress).where(and(
          eq(learningChecklistProgress.guideId, guideId),
          eq(learningChecklistProgress.nodeId, nodeId),
        ));
      } else {
        const savedChecks = await tx.select({
          id: learningChecklistProgress.id, itemId: learningChecklistProgress.itemId,
        }).from(learningChecklistProgress).where(and(
          eq(learningChecklistProgress.guideId, guideId),
          eq(learningChecklistProgress.nodeId, nodeId),
        ));
        const staleIds = savedChecks.filter(row => !retainedChecklistIds.has(row.itemId)).map(row => row.id);
        if (staleIds.length) await tx.delete(learningChecklistProgress)
          .where(inArray(learningChecklistProgress.id, staleIds));
      }
      // Authored media IDs are ownership-checked and FK-linked after insertion
      // by insertBlockLinkRows, in this same owner-locked transaction.
      await tx.delete(learningBlocks).where(and(
        eq(learningBlocks.guideId, guideId),
        eq(learningBlocks.nodeId, nodeId),
      ));
      if (input.blocks.length) {
        const inserted = await tx
          .insert(learningBlocks)
          .values(
            input.blocks.map((block, position) => ({
              guideId,
              nodeId,
              position,
              type: block.type,
              payload: normalizeBlockPayload(block.type, block.payload),
              schemaVersion: 1,
            })),
          )
          .returning({ id: learningBlocks.id, type: learningBlocks.type, payload: learningBlocks.payload });
        await insertBlockLinkRows(tx, guideId, inserted);
      }
      await tx.update(learningNodes).set({
        contentRevision: node.contentRevision + 1n,
        updatedAt: now,
      }).where(and(eq(learningNodes.guideId, guideId), eq(learningNodes.id, nodeId)));
      return nodeId;
    }, guideId);
  }

  async setNodeCompletion(
    ownerId: string,
    guideId: string,
    nodeId: string,
    input: NodeCompletionInput,
  ): Promise<Receipt> {
    return this.execute(ownerId, input.operationId, [
      'node.completion', guideId, nodeId, input.complete,
    ], async (tx, now) => {
      const guide = await this.lockGuide(tx, ownerId, guideId);
      if (guide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      const [node] = await tx.select().from(learningNodes).where(and(
        eq(learningNodes.guideId, guideId),
        eq(learningNodes.id, nodeId),
        isNull(learningNodes.deletedAt),
      ));
      if (!node) throw learningError(404, 'NOT_FOUND', 'Node was not found.');
      if (node.completionMode === learningNodeCompletionMode.Gated) {
        throw learningError(
          409,
          'GATED_COMPLETION',
          'This step completes when required assessments pass and linked problems are solved.',
        );
      }
      const [enrollment] = await tx.select().from(learningEnrollments).where(and(
        eq(learningEnrollments.guideId, guideId),
        eq(learningEnrollments.learnerId, ownerId),
      ));
      if (!enrollment) throw learningError(404, 'NOT_FOUND', 'Enrollment was not found.');
      if (input.complete) {
        await tx.insert(learningNodeProgress).values({
          enrollmentId: enrollment.id,
          guideId,
          nodeId,
          completedAt: now,
        }).onConflictDoNothing();
      } else {
        await tx.delete(learningNodeProgress).where(and(
          eq(learningNodeProgress.enrollmentId, enrollment.id),
          eq(learningNodeProgress.nodeId, nodeId),
        ));
      }
      await tx.update(learningEnrollments).set({ lastActivityAt: now, updatedAt: now })
        .where(eq(learningEnrollments.id, enrollment.id));
      return nodeId;
    }, guideId);
  }

  /**
   * Copy a complete guide within the same account without attempting to
   * serialize Cloudinary media into the portable interchange format.
   * Referenced image media stay user-owned and are safely FK-linked from new
   * blocks. Learner progress, private notes and activity responses never copy.
   */
  async copyOwnedGuide(ownerId: string, sourceGuideId: string, operationId: string): Promise<Receipt> {
    return this.execute(ownerId, operationId, ['guide.copy', sourceGuideId], async (tx, now) => {
      const sourceGuide = await this.lockGuide(tx, ownerId, sourceGuideId);
      if (sourceGuide.deletedAt) throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
      const [usage] = await tx.select({ total: count() }).from(learningGuides)
        .where(eq(learningGuides.ownerId, ownerId));
      if ((usage?.total ?? 0) >= MAX_GUIDES)
        throw learningError(409, 'LEARNING_GUIDE_LIMIT', 'Retained guide limit reached.');

      const sourceNodes = await tx.select().from(learningNodes)
        .where(and(eq(learningNodes.guideId, sourceGuideId), isNull(learningNodes.deletedAt)))
        .limit(MAX_NODES + 1);
      if (sourceNodes.length > MAX_NODES)
        throw learningError(409, 'LEARNING_NODE_LIMIT', 'Node limit exceeded.');
      const hierarchy = buildHierarchy(sourceNodes);
      const activeNodes = hierarchy.preorder;
      const nodeIds = activeNodes.map(node => node.id);
      const sourceBlocks = nodeIds.length
        ? await tx.select().from(learningBlocks)
          .where(and(eq(learningBlocks.guideId, sourceGuideId),
            inArray(learningBlocks.nodeId, nodeIds)))
          .orderBy(learningBlocks.nodeId, learningBlocks.position)
        : [];

      const titleSuffix = ' (copy)';
      const [newGuide] = await tx.insert(learningGuides).values({
        ownerId,
        title: sourceGuide.title.slice(0, 200 - titleSuffix.length) + titleSuffix,
        description: sourceGuide.description,
      }).returning({ id: learningGuides.id });
      if (!newGuide) throw new Error('Guide copy insert failed.');
      const copiedGuideId = newGuide.id;
      await tx.insert(learningEnrollments).values({
        guideId: copiedGuideId, learnerId: ownerId,
      });

      // Clone authored assessment definitions and immutable question revisions.
      // Never copy attempts, submitted answers, enrollment progress or notes.
      // Every copied assessment and revision has a fresh database identity so
      // new blocks cannot accidentally reference the original guide's quiz.
      const sourceAssessments = await tx.select().from(learningAssessments)
        .where(eq(learningAssessments.guideId, sourceGuideId));
      const assessmentIds = new Map<string, string>();
      for (const assessment of sourceAssessments) {
        const [copy] = await tx.insert(learningAssessments).values({
          guideId: copiedGuideId,
          title: assessment.title,
          archivedAt: assessment.archivedAt,
        }).returning({ id: learningAssessments.id });
        if (!copy) throw new Error('Assessment copy insert failed.');
        assessmentIds.set(assessment.id, copy.id);

        const oldRevisions = await tx.select().from(learningAssessmentRevisions)
          .where(eq(learningAssessmentRevisions.assessmentId, assessment.id))
          .orderBy(learningAssessmentRevisions.revisionNumber);
        const revisionIds = new Map<string, string>();
        for (const revision of oldRevisions) {
          const [newRevision] = await tx.insert(learningAssessmentRevisions).values({
            guideId: copiedGuideId,
            assessmentId: copy.id,
            revisionNumber: revision.revisionNumber,
            passingBasisPoints: revision.passingBasisPoints,
            gradingPolicyVersion: revision.gradingPolicyVersion,
            feedbackPolicy: revision.feedbackPolicy,
          }).returning({ id: learningAssessmentRevisions.id });
          if (!newRevision) throw new Error('Assessment revision copy insert failed.');
          revisionIds.set(revision.id, newRevision.id);
          const questions = await tx.select().from(learningQuestions)
            .where(eq(learningQuestions.revisionId, revision.id))
            .orderBy(learningQuestions.position);
          if (questions.length) {
            await tx.insert(learningQuestions).values(questions.map(question => ({
              guideId: copiedGuideId,
              assessmentId: copy.id,
              revisionId: newRevision.id,
              position: question.position,
              kind: question.kind,
              prompt: question.prompt,
              gradingConfig: question.gradingConfig,
              points: question.points,
            })));
          }
        }
        if (assessment.activeRevisionId) {
          const activeRevisionId = revisionIds.get(assessment.activeRevisionId);
          if (!activeRevisionId) throw new Error('Published assessment revision was not copied.');
          await tx.update(learningAssessments)
            .set({ activeRevisionId })
            .where(eq(learningAssessments.id, copy.id));
        }
      }

      const idMap = new Map(activeNodes.map(node => [node.id, randomUUID()]));
      const nextPositionByParent = new Map<string | null, number>();
      for (const node of activeNodes) {
        const id = idMap.get(node.id);
        const parentId = node.parentId === null ? null : idMap.get(node.parentId);
        if (!id || parentId === undefined) throw new Error('Invalid copied curriculum ancestry.');
        // Reindex retained siblings without gaps from archived/deleted nodes,
        // matching the existing portable-import copy semantics.
        const position = nextPositionByParent.get(parentId) ?? 0;
        nextPositionByParent.set(parentId, position + 1);
        await tx.insert(learningNodes).values({
          id, guideId: copiedGuideId, parentId,
          position, title: node.title,
          required: node.required, completionMode: node.completionMode, draft: node.draft,
        });
      }
      if (sourceBlocks.length) {
        const copies = sourceBlocks.map(block => {
          const nodeId = idMap.get(block.nodeId);
          if (!nodeId) throw new Error('Missing copied block destination.');
          const payload = normalizeBlockPayload(block.type, block.payload);
          let copiedPayload: unknown = payload;
          if (block.type === learningBlockType.Activity &&
            payload && typeof payload === 'object' && 'activityId' in payload &&
            typeof payload.activityId === 'string') {
            copiedPayload = { ...payload, activityId: randomUUID() };
          }
          if (block.type === learningBlockType.Assessment) {
            const oldAssessmentId = (payload as { assessmentId?: string }).assessmentId;
            const copiedAssessmentId = oldAssessmentId ? assessmentIds.get(oldAssessmentId) : undefined;
            if (!copiedAssessmentId) throw new Error('Missing assessment referenced by guide block.');
            copiedPayload = { ...payload, assessmentId: copiedAssessmentId };
          }
          return {
            guideId: copiedGuideId,
            nodeId,
            position: block.position,
            type: block.type,
            payload: copiedPayload,
            schemaVersion: block.schemaVersion,
          };
        });
        const inserted = await tx.insert(learningBlocks).values(copies)
          .returning({ id: learningBlocks.id, type: learningBlocks.type, payload: learningBlocks.payload });
        // Image links are validated against the same locked account. Reused
        // media references keep the original CDN asset and add an independent
        // FK to prevent deletion while either guide still needs the image.
        await insertBlockLinkRows(tx, copiedGuideId, inserted);
      }
      if (activeNodes.length) {
        await tx.update(learningGuides)
          .set({ structureRevision: sql`${learningGuides.structureRevision} + 1`, updatedAt: now })
          .where(eq(learningGuides.id, copiedGuideId));
      }
      return copiedGuideId;
    });
  }

  async importPortableGuide(ownerId: string, operationId: string, guide: PortableGuide): Promise<Receipt> {
    return this.execute(ownerId, operationId, ['import', guide], async (tx, now) => {
      const [usage] = await tx.select({ total: count() }).from(learningGuides)
        .where(eq(learningGuides.ownerId, ownerId));
      if ((usage?.total ?? 0) >= MAX_GUIDES)
        throw learningError(409, 'LEARNING_GUIDE_LIMIT', 'Retained guide limit reached.');
      if (guide.nodes.length > MAX_NODES) throw learningError(409, 'LEARNING_NODE_LIMIT', 'Node limit exceeded.');
      const idByKey = new Map<string, string>();
      const pending = [...guide.nodes];
      const staged: { node: PortableGuide['nodes'][number]; parentId: string | null; position: number }[] = [];
      const positionCount = new Map<string | null, number>();
      while (pending.length) {
        const ready = pending.filter((node) => !node.parentLocalKey || idByKey.has(node.parentLocalKey));
        if (!ready.length) throw learningError(400, 'VALIDATION_ERROR', 'Invalid node parent references.');
        for (const node of ready) {
          const parentKey = node.parentLocalKey;
          const position = positionCount.get(parentKey) ?? 0;
          positionCount.set(parentKey, position + 1);
          const parentId = parentKey ? idByKey.get(parentKey) ?? null : null;
          const id = randomUUID();
          idByKey.set(node.localKey, id);
          staged.push({ node, parentId, position });
          pending.splice(pending.indexOf(node), 1);
        }
      }
      buildHierarchy(staged.map((row) => ({
        id: idByKey.get(row.node.localKey)!,
        parentId: row.parentId,
        position: row.position,
      })));
      const [inserted] = await tx.insert(learningGuides).values({
        ownerId,
        title: guide.title,
        description: guide.description,
      }).returning({ id: learningGuides.id });
      if (!inserted) throw new Error('Guide insert failed.');
      const guideId = inserted.id;
      await tx.insert(learningEnrollments).values({ guideId, learnerId: ownerId });
      // Restore authored assessments before inserting curriculum blocks so
      // their guide-scoped foreign keys are remapped in this transaction.
      const importedAssessmentIds = new Map<string, string>();
      for (const assessment of guide.assessments) {
        const [created] = await tx.insert(learningAssessments).values({
          guideId,
          title: assessment.title,
        }).returning({ id: learningAssessments.id });
        if (!created) throw new Error('Portable assessment insert failed.');
        importedAssessmentIds.set(assessment.localKey, created.id);
        let activeRevisionId: string | undefined;
        for (const revision of assessment.revisions) {
          const [newRevision] = await tx.insert(learningAssessmentRevisions).values({
            guideId, assessmentId: created.id,
            revisionNumber: revision.revisionNumber,
            passingBasisPoints: revision.passingBasisPoints,
            gradingPolicyVersion: revision.gradingPolicyVersion,
            feedbackPolicy: revision.feedbackPolicy,
          }).returning({ id: learningAssessmentRevisions.id });
          if (!newRevision) throw new Error('Portable assessment revision insert failed.');
          if (revision.revisionNumber === assessment.activeRevisionNumber)
            activeRevisionId = newRevision.id;
          if (revision.questions.length) {
            await tx.insert(learningQuestions).values(revision.questions.map((question, position) => ({
              guideId, assessmentId: created.id, revisionId: newRevision.id, position,
              kind: question.kind, prompt: question.prompt, gradingConfig: question.gradingConfig,
              points: question.points,
            })));
          }
        }
        if (activeRevisionId) {
          await tx.update(learningAssessments).set({ activeRevisionId })
            .where(eq(learningAssessments.id, created.id));
        }
      }
      for (const row of staged) {
        const id = idByKey.get(row.node.localKey)!;
        await tx.insert(learningNodes).values({
          id,
          guideId,
          parentId: row.parentId,
          title: row.node.title,
          position: row.position,
          required: row.node.required,
          completionMode: row.node.completionMode,
          draft: row.node.draft,
        });
        if (row.node.blocks.length) {
          const inserted = await tx
            .insert(learningBlocks)
            .values(
              row.node.blocks.map((block, position) => {
                const payload = block.type === learningBlockType.Assessment
                  ? {
                    assessmentId: importedAssessmentIds.get(block.payload.assessmentKey),
                    ...(block.payload.label ? { label: block.payload.label } : {}),
                  }
                  : block.payload;
                return {
                  guideId,
                  nodeId: id,
                  position,
                  type: block.type,
                  payload: normalizeBlockPayload(block.type, payload),
                  schemaVersion: 1,
                };
              }),
            )
            .returning({ id: learningBlocks.id, type: learningBlocks.type, payload: learningBlocks.payload });
          await insertBlockLinkRows(tx, guideId, inserted);
        }
      }
      await tx.update(learningGuides).set({
        structureRevision: sql`${learningGuides.structureRevision} + 1`,
        updatedAt: now,
      }).where(eq(learningGuides.id, guideId));
      return guideId;
    });
  }
}
