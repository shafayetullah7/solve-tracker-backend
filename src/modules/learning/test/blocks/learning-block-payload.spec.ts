import { describe, expect, it } from 'vitest';
import { learningBlockType } from '../../../../database/schema/learning/learning-block-type.enum.js';
import { normalizeBlockPayload, sanitizeTextBody } from '../../blocks/learning-block-payload.js';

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

  it('preserves callout Markdown and validates the supported tones and shape', () => {
    const body = 'Remember **Option<T>** and the lifetime of `&str`.';
    expect(normalizeBlockPayload(learningBlockType.Callout, {
      tone: 'warning', title: 'Important', body,
    })).toEqual({ tone: 'warning', title: 'Important', body });
    expect(() => normalizeBlockPayload(learningBlockType.Callout, {
      tone: 'danger', title: 'Invalid', body,
    })).toThrow();
    expect(() => normalizeBlockPayload(learningBlockType.Callout, {
      tone: 'note', title: 'Original', body, unexpected: true,
    })).toThrow();
  });

  it('stores math source exactly and rejects unknown authored fields', () => {
    const math = { mode: 'display', source: String.raw`\\frac{a}{b} = c`, caption: 'Ratio' };
    expect(normalizeBlockPayload(learningBlockType.Math, math)).toEqual(math);
    expect(() => normalizeBlockPayload(learningBlockType.Math, {
      ...math, html: '<script>bad</script>',
    })).toThrow();
    expect(() => normalizeBlockPayload(learningBlockType.Math, {
      mode: 'display', source: '  ',
    })).toThrow();
  });

  it('preserves validated diagram nodes, IDs and edges without executable markup', () => {
    const graph = {
      title: 'Request flow',
      nodes: [
        { id: 'start', label: 'Begin', shape: 'terminal', x: 250, y: 100 },
        { id: 'check', label: 'Authorized?', shape: 'decision', x: 500, y: 450 },
      ],
      edges: [{ from: 'start', to: 'check', label: 'Next' }],
    };
    expect(normalizeBlockPayload(learningBlockType.Diagram, graph)).toEqual(graph);
    expect(() => normalizeBlockPayload(learningBlockType.Diagram, {
      ...graph, html: '<script>bad</script>',
    })).toThrow();
    expect(() => normalizeBlockPayload(learningBlockType.Diagram, {
      ...graph, edges: [{ from: 'start', to: 'missing' }],
    })).toThrow();
  });

  it('rejects unsafe author-controlled external links', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://',
      'https://user:secret@example.com/path',
      'https://example.com\\\\@attacker.test/path',
      'https://example.com\\n/path',
      ' https://example.com/',
      'https://example.com/ ',
    ]) {
      expect(() => normalizeBlockPayload(learningBlockType.Link, { url, label: 'Reference' }))
        .toThrow();
    }
    expect(normalizeBlockPayload(learningBlockType.Link, {
      url: 'https://docs.rust-lang.org/book/#chapter-1',
      label: 'Rust docs',
    })).toEqual({ url: 'https://docs.rust-lang.org/book/#chapter-1', label: 'Rust docs' });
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