import { describe, expect, it } from 'vitest';
import { learningBlockType } from '../../../../database/schema/learning/learning-block-type.enum.js';
import { projectPublicBlock, projectQuestion, type PublicBlockContext } from '../../public/public-block-projection.js';

const blockId = '00000000-0000-4000-8000-000000000001';
const assessmentId = '00000000-0000-4000-8000-000000000002';
const mediaId = '00000000-0000-4000-8000-000000000003';
const empty: PublicBlockContext = { assessments: new Map(), images: new Map() };

describe('projectPublicBlock', () => {
  it('marks an unpublished assessment unavailable instead of failing the lesson', () => {
    const block = projectPublicBlock(
      { id: blockId, type: learningBlockType.Assessment, payload: { assessmentId, label: 'Check yourself' } }, empty);
    expect(block?.payload).toEqual({ available: false, title: 'Check yourself', questions: [] });
  });

  it('shows the questions of a published assessment', () => {
    const question = projectQuestion({
      kind: 'single_choice', points: 1,
      prompt: { stem: 'Pick one', options: [{ id: 'a', label: 'A', correct: true }] },
    });
    const block = projectPublicBlock(
      { id: blockId, type: learningBlockType.Assessment, payload: { assessmentId } },
      { ...empty, assessments: new Map([[assessmentId, { title: 'Quiz', questions: [question] }]]) },
    );
    expect(block?.payload).toEqual({
      available: true, title: 'Quiz',
      questions: [{ kind: 'single_choice', points: 1, prompt: { stem: 'Pick one', options: [{ label: 'A' }] } }],
    });
  });

  it('exposes image text but never the media reference', () => {
    const payload = { mediaId, altText: 'Graph', caption: 'Figure 1' };
    const linked = projectPublicBlock({ id: blockId, type: learningBlockType.Image, payload },
      { ...empty, images: new Map([[blockId, mediaId]]) });
    const missing = projectPublicBlock({ id: blockId, type: learningBlockType.Image, payload }, empty);
    expect(linked?.payload).toEqual({ available: true, altText: 'Graph', caption: 'Figure 1' });
    expect(missing?.payload).toEqual({ available: false, altText: 'Graph', caption: 'Figure 1' });
  });

  it('keeps only the link of a problem block', () => {
    const block = projectPublicBlock({
      id: blockId, type: learningBlockType.Problem,
      payload: { normalizedUrl: 'codeforces.com/problemset/problem/1/a', url: 'https://codeforces.com/problemset/problem/1/A', label: 'Theatre' },
    }, empty);
    expect(block?.payload).toEqual({ url: 'https://codeforces.com/problemset/problem/1/A', label: 'Theatre' });
  });

  it('removes the activity identity used for private responses', () => {
    const block = projectPublicBlock({
      id: blockId, type: learningBlockType.Activity,
      payload: { activityId: assessmentId, title: 'Try it', instructions: 'Solve it.' },
    }, empty);
    expect(block?.payload).toEqual({ title: 'Try it', instructions: 'Solve it.' });
  });

  it('omits a block whose stored payload is unreadable', () => {
    expect(projectPublicBlock({ id: blockId, type: learningBlockType.Text, payload: { nope: 1 } }, empty)).toBeNull();
  });

  it('never leaks private identifiers or grading data', () => {
    const question = projectQuestion({
      kind: 'multiple_choice', points: 2,
      prompt: { stem: 'Pick', options: [{ id: 'x', label: 'X', correct: true, explanation: 'secret' }] },
    });
    const context = {
      assessments: new Map([[assessmentId, { title: 'Quiz', questions: [question] }]]),
      images: new Map([[blockId, mediaId]]),
    };
    const rows = [
      { type: learningBlockType.Assessment, payload: { assessmentId } },
      { type: learningBlockType.Image, payload: { mediaId, altText: 'Alt' } },
      { type: learningBlockType.Activity, payload: { activityId: assessmentId, title: 'T', instructions: 'I' } },
      { type: learningBlockType.Problem, payload: { normalizedUrl: 'secret.example/p', url: 'https://example.com/p' } },
    ];
    const serialized = JSON.stringify(rows.map((row) => projectPublicBlock({ id: blockId, ...row }, context)));
    for (const secret of [assessmentId, mediaId, 'secret', 'correct', 'gradingConfig', 'normalizedUrl']) {
      expect(serialized).not.toContain(secret);
    }
  });
});
