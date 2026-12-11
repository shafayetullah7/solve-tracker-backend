import { describe, expect, it } from 'vitest';
import { buildPublicCurriculum, isReadableLesson, type CurriculumSourceNode } from '../../public/public-curriculum.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const node = (n: number, parent: number | null, position: number, extra: Partial<CurriculumSourceNode> = {}) => ({
  id: id(n), parentId: parent === null ? null : id(parent), position, title: `Step ${n}`, draft: false, blockCount: 1, ...extra,
});

describe('buildPublicCurriculum', () => {
  it('returns steps in reading order', () => {
    const result = buildPublicCurriculum([node(2, null, 1), node(1, null, 0), node(3, 1, 0)]);
    expect(result.map((entry) => entry.id)).toEqual([id(1), id(3), id(2)]);
  });

  it('hides a draft step together with its descendants', () => {
    const result = buildPublicCurriculum([
      node(1, null, 0, { draft: true }), node(2, 1, 0), node(3, 2, 0), node(4, null, 1),
    ]);
    expect(result.map((entry) => entry.id)).toEqual([id(4)]);
  });

  it('hides empty steps but keeps a section heading with readable children', () => {
    const result = buildPublicCurriculum([
      node(1, null, 0, { blockCount: 0 }), node(2, 1, 0),
      node(3, null, 1, { blockCount: 0 }),
      node(4, null, 2, { blockCount: 0 }), node(5, 4, 0, { blockCount: 0 }),
    ]);
    expect(result).toEqual([
      { id: id(1), parentId: null, title: 'Step 1', hasContent: false },
      { id: id(2), parentId: id(1), title: 'Step 2', hasContent: true },
    ]);
  });

  it('drops a heading whose only content is in draft children', () => {
    const result = buildPublicCurriculum([node(1, null, 0, { blockCount: 0 }), node(2, 1, 0, { draft: true })]);
    expect(result).toEqual([]);
  });

  it('treats only listed steps with content as readable lessons', () => {
    const curriculum = buildPublicCurriculum([
      node(1, null, 0, { blockCount: 0 }), node(2, 1, 0), node(3, null, 1, { draft: true }),
    ]);
    expect(isReadableLesson(curriculum, id(2))).toBe(true);
    expect(isReadableLesson(curriculum, id(1))).toBe(false);
    expect(isReadableLesson(curriculum, id(3))).toBe(false);
    expect(isReadableLesson(curriculum, id(9))).toBe(false);
  });
});
