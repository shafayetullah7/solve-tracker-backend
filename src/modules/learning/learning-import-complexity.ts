/**
 * Preflight resource budget for untrusted portable JSON.
 * Runs iteratively before Zod validation so nested objects cannot exhaust the
 * call stack and large-but-individually-valid collections cannot monopolize CPU.
 */
export class LearningImportComplexityError extends Error {
  constructor() {
    super('Portable JSON exceeds the import complexity limit.');
    this.name = 'LearningImportComplexityError';
  }
}

const MAX_NESTING = 64;
const MAX_CONTAINER_VALUES = 100_000;
const MAX_CONTAINERS = 30_000;
const MAX_TOTAL_BLOCKS = 10_000;
const MAX_TOTAL_QUESTIONS = 5_000;

export function assertLearningImportComplexity(value: unknown): void {
  const stack: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  let containers = 0;
  let values = 0;
  while (stack.length > 0) {
    const entry = stack.pop()!;
    const node = entry.value;
    if (node === null || typeof node !== 'object') continue;
    if (++containers > MAX_CONTAINERS || entry.depth >= MAX_NESTING) {
      throw new LearningImportComplexityError();
    }
    const children: unknown[] = Array.isArray(node) ? node : Object.values(node);
    values += children.length;
    if (values > MAX_CONTAINER_VALUES) throw new LearningImportComplexityError();
    for (const child of children) {
      if (child !== null && typeof child === 'object') {
        stack.push({ value: child, depth: entry.depth + 1 });
      }
    }
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
  const guide = value as Record<string, unknown>;
  if (Array.isArray(guide.nodes)) {
    let blocks = 0;
    for (const node of guide.nodes) {
      if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
      const list = (node as Record<string, unknown>).blocks;
      if (Array.isArray(list)) blocks += list.length;
      if (blocks > MAX_TOTAL_BLOCKS) throw new LearningImportComplexityError();
    }
  }
  if (Array.isArray(guide.assessments)) {
    let questions = 0;
    for (const assessment of guide.assessments) {
      if (!assessment || typeof assessment !== 'object' || Array.isArray(assessment)) continue;
      const revisions = (assessment as Record<string, unknown>).revisions;
      if (!Array.isArray(revisions)) continue;
      for (const revision of revisions) {
        if (!revision || typeof revision !== 'object' || Array.isArray(revision)) continue;
        const list = (revision as Record<string, unknown>).questions;
        if (Array.isArray(list)) questions += list.length;
        if (questions > MAX_TOTAL_QUESTIONS) throw new LearningImportComplexityError();
      }
    }
  }
}
