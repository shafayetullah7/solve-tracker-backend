import { describe, expect, it } from 'vitest';
import { learningBlockType } from '../../database/schema/learning/learning-block-type.enum.js';
import { normalizeBlockPayload, sanitizeTextBody } from './learning-block-payload.js';

describe('sanitizeTextBody', () => {
  it('preserves literal angle-bracket expressions and whitespace in Markdown source', () => {
    const source = '  Rust Option<T> and <T>\n\n<example>safe literal</example>  ';
    expect(sanitizeTextBody(source)).toBe(source);
  });

  it('retains raw HTML-like source for rendering as inert text downstream', () => {
    const source = '<script>alert(1)</script><p>Literal example</p>';
    expect(sanitizeTextBody(source)).toBe(source);
  });
});

describe('normalizeBlockPayload', () => {
  it('preserves valid text payload exactly, including whitespace', () => {
    expect(normalizeBlockPayload('text', { body: '  hi  ' })).toEqual({ body: '  hi  ' });
    const example = '## Generics\nUse `Option<T>` and `Vec<&str>`';
    expect(normalizeBlockPayload('text', { body: example })).toEqual({ body: example });
  });

  it('normalizes problem payload from author URL', () => {
    const normalized = normalizeBlockPayload(learningBlockType.Problem, {
      url: 'https://leetcode.com/problems/two-sum/',
      label: ' Two Sum ',
    });
    expect(normalized).toMatchObject({
      url: 'https://leetcode.com/problems/two-sum/',
      normalizedUrl: 'https://leetcode.com/problems/two-sum/',
      label: 'Two Sum',
    });
  });

  it('passes through stored problem payload', () => {
    expect(
      normalizeBlockPayload(learningBlockType.Problem, {
        url: 'https://leetcode.com/problems/two-sum/',
        normalizedUrl: 'https://leetcode.com/problems/two-sum/',
      }),
    ).toEqual({
      url: 'https://leetcode.com/problems/two-sum/',
      normalizedUrl: 'https://leetcode.com/problems/two-sum/',
    });
  });
});