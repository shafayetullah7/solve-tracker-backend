import { describe, expect, it, vi } from 'vitest';
import { LearningGuidesService } from '../../guides/learning-guides.service.js';
import type { LearningGuidesRepository } from '../../guides/learning-guides.repository.js';
import type { LearningGuideMutationsRepository } from '../../guides/learning-guide-mutations.repository.js';
import type { LearningGatedCompletionService } from '../../progress/learning-gated-completion.service.js';
import type { ProblemsLearningReadService } from '../../../problems/services/problems-learning-read.service.js';

const ownerId = '11111111-1111-4111-8111-111111111111';
const a = '22222222-2222-4222-8222-222222222222';
const b = '33333333-3333-4333-8333-333333333333';
const manualId = '44444444-4444-4444-8444-444444444444';
const gatedId = '55555555-5555-4555-8555-555555555555';
const otherId = '66666666-6666-4666-8666-666666666666';

function guide(id: string) {
  return {
    id, ownerId, title: id === a ? 'Guide A' : 'Guide B', description: '',
    structureRevision: 1n, metadataRevision: 1n,
    archivedAt: null, deletedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
  };
}

function subject(data: unknown) {
  const repository = {
    listOwned: vi.fn().mockResolvedValue({ items: [guide(a), guide(b)], total: 2 }),
    listLibrarySummaryData: vi.fn().mockResolvedValue(data),
  };
  const gated = { resolveCompleteGatedNodeIds: vi.fn().mockResolvedValue(new Set<string>()) };
  const service = new LearningGuidesService(
    repository as unknown as LearningGuidesRepository,
    {} as LearningGuideMutationsRepository,
    gated as unknown as LearningGatedCompletionService,
    {} as ProblemsLearningReadService,
  );
  return { service, repository, gated };
}

describe('LearningGuidesService.list library summaries', () => {
  it('computes one paginated batch, respects structural order, and honors authorized resume IDs', async () => {
    const { service, repository, gated } = subject({
      nodes: [
        { guideId: a, id: otherId, parentId: null, position: 1, title: 'Second', required: true, completionMode: 'manual' },
        { guideId: a, id: manualId, parentId: null, position: 0, title: 'First', required: true, completionMode: 'manual' },
      ],
      enrollments: [
        { guideId: a, id: 'enroll-a', resumeNodeId: otherId, lastActivityAt: new Date('2026-02-01T00:00:00Z') },
      ],
      completed: [{ guideId: a, nodeId: manualId }],
    });
    const result = await service.list(ownerId, { page: 1, pageSize: 25, status: 'active' });
    expect(repository.listOwned).toHaveBeenCalledOnce();
    expect(repository.listLibrarySummaryData).toHaveBeenCalledWith(ownerId, [a, b]);
    expect(gated.resolveCompleteGatedNodeIds).not.toHaveBeenCalled();
    expect(result.items[0].summary).toEqual({
      progress: { completedRequired: 1, totalRequired: 2, percent: 50 },
      resumeNodeId: otherId, nextTitle: 'Second',
      lastActivityAt: '2026-02-01T00:00:00.000Z',
    });
    expect(result.items[1].summary).toEqual({
      progress: { completedRequired: 0, totalRequired: 0, percent: null },
      resumeNodeId: null, nextTitle: null, lastActivityAt: null,
    });
  });

  it('uses authoritative gated completion rather than trusting manual rows for gated nodes', async () => {
    const { service, gated } = subject({
      nodes: [
        { guideId: a, id: manualId, parentId: null, position: 0, title: 'Manual', required: true, completionMode: 'manual' },
        { guideId: a, id: gatedId, parentId: null, position: 1, title: 'Gate', required: true, completionMode: 'gated' },
      ],
      enrollments: [{ guideId: a, id: 'enroll-a', resumeNodeId: null, lastActivityAt: null }],
      completed: [{ guideId: a, nodeId: manualId }, { guideId: a, nodeId: gatedId }],
    });
    const result = await service.list(ownerId, { page: 1, pageSize: 25, status: 'active' });
    expect(gated.resolveCompleteGatedNodeIds).toHaveBeenCalledExactlyOnceWith('enroll-a', a, ownerId);
    expect(result.items[0].summary.progress).toEqual({
      completedRequired: 1, totalRequired: 2, percent: 50,
    });
    expect(result.items[0].summary.nextTitle).toBe('Gate');
    gated.resolveCompleteGatedNodeIds.mockResolvedValueOnce(new Set([gatedId]));
    const completed = await service.list(ownerId, { page: 1, pageSize: 25, status: 'active' });
    expect(completed.items[0].summary.progress).toEqual({
      completedRequired: 2, totalRequired: 2, percent: 100,
    });
  });
});
