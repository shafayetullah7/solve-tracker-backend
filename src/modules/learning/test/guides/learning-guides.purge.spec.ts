import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { LearningGuidesService } from '../../guides/learning-guides.service.js';
import type { LearningGuidesRepository } from '../../guides/learning-guides.repository.js';
import type { LearningGuideMutationsRepository } from '../../guides/learning-guide-mutations.repository.js';
import type { LearningGatedCompletionService } from '../../progress/learning-gated-completion.service.js';
import type { ProblemsLearningReadService } from '../../../problems/services/problems-learning-read.service.js';

const ownerId = '11111111-1111-4111-8111-111111111111';
const guideId = '22222222-2222-4222-8222-222222222222';
const operationId = '33333333-3333-4333-8333-333333333333';

function subject() {
  const mutations = { purge: vi.fn().mockResolvedValue({ resourceId: guideId, replayed: false }) };
  const service = new LearningGuidesService(
    {} as LearningGuidesRepository,
    mutations as unknown as LearningGuideMutationsRepository,
    {} as LearningGatedCompletionService,
    {} as ProblemsLearningReadService,
  );
  return { service, mutations };
}

async function status(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
    return 0;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    return (error as HttpException).getStatus();
  }
}

describe('LearningGuidesService.purge', () => {
  it('delegates to the mutation repository with parsed headers', async () => {
    const { service, mutations } = subject();
    await service.purge(ownerId, guideId, '4', operationId);
    expect(mutations.purge).toHaveBeenCalledWith(ownerId, guideId, '4', operationId);
  });

  it.each([
    ['missing revision', undefined, operationId],
    ['non-numeric revision', 'abc', operationId],
    ['missing operation id', '4', undefined],
    ['invalid operation id', '4', 'not-a-uuid'],
  ])('rejects %s with 400', async (_label, revision, operation) => {
    const { service, mutations } = subject();
    expect(await status(service.purge(ownerId, guideId, revision, operation))).toBe(400);
    expect(mutations.purge).not.toHaveBeenCalled();
  });

  it('rejects an invalid guide id', async () => {
    const { service, mutations } = subject();
    expect(await status(service.purge(ownerId, 'nope', '4', operationId))).toBeGreaterThanOrEqual(400);
    expect(mutations.purge).not.toHaveBeenCalled();
  });
});
