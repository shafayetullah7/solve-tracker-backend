/**
 * Reject unexpectedly complex parsed JSON before passing it to recursive Zod schemas.
 * Curriculum parent depth is unrelated to JSON object nesting.
 */
export function assertPortableJsonBudget(value: unknown): void {
  const MAX_NESTING = 64;
  const MAX_CONTAINERS = 50_000;
  const MAX_ENTRIES = 250_000;
  const MAX_BLOCKS = 10_000;
  const MAX_QUESTIONS = 10_000;

  const invalid = () => { throw new Error('Portable JSON exceeds import complexity limits.'); };
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let containers = 0;
  let entries = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    const item = current.value;
    if (item === null || typeof item !== 'object') continue;

    if (++containers > MAX_CONTAINERS || current.depth > MAX_NESTING) invalid();
    const values = Array.isArray(item) ? item : Object.values(item);
    entries += values.length;
    if (entries > MAX_ENTRIES) invalid();

    for (const child of values) {
      if (child !== null && typeof child === 'object') {
        stack.push({ value: child, depth: current.depth + 1 });
      }
    }
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
  const guide = value as Record<string, unknown>;
  if (Array.isArray(guide.nodes)) {
    let blocks = 0;
    for (const node of guide.nodes) {
      if (node && typeof node === 'object' && !Array.isArray(node)) {
        const row = node as Record<string, unknown>;
        if (Array.isArray(row.blocks)) {
          blocks += row.blocks.length;
          if (blocks > MAX_BLOCKS) invalid();
        }
      }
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
        const rows = (revision as Record<string, unknown>).questions;
        if (Array.isArray(rows)) {
          questions += rows.length;
          if (questions > MAX_QUESTIONS) invalid();
        }
      }
    }
  }
}
