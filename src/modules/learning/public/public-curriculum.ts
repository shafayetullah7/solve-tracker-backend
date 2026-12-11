import { buildHierarchy } from '../guides/learning-hierarchy.js';
import type { PublicCurriculumNode } from '../schemas/public-learning.schema.js';

export type CurriculumSourceNode = {
  id: string;
  parentId: string | null;
  position: number;
  title: string;
  draft: boolean;
  blockCount: number;
};

/**
 * The curriculum a public reader sees, in reading order. Drafts hide their
 * whole subtree. A step is listed when it has content or a listed child, so
 * readers never reach an empty page.
 */
export function buildPublicCurriculum(nodes: readonly CurriculumSourceNode[]): PublicCurriculumNode[] {
  const { preorder } = buildHierarchy(nodes);
  const hidden = new Set<string>();
  for (const node of preorder) {
    if (node.draft || (node.parentId !== null && hidden.has(node.parentId))) hidden.add(node.id);
  }
  const listed = new Set<string>();
  for (const node of [...preorder].reverse()) {
    if (hidden.has(node.id)) continue;
    if (node.blockCount > 0) listed.add(node.id);
    if (listed.has(node.id) && node.parentId !== null) listed.add(node.parentId);
  }
  return preorder.filter((node) => listed.has(node.id)).map((node) => ({
    id: node.id,
    parentId: node.parentId,
    title: node.title,
    hasContent: node.blockCount > 0,
  }));
}

export function isReadableLesson(curriculum: readonly PublicCurriculumNode[], nodeId: string): boolean {
  return curriculum.some((node) => node.id === nodeId && node.hasContent);
}
