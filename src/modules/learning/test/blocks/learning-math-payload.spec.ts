import { describe, expect, it } from 'vitest';
import { mathPayloadSchema } from '../../blocks/learning-math-payload.js';

describe('mathPayloadSchema (2C2 contract)', () => {
  it('accepts inline and display TeX source without transforming it', () => {
    const inline = { mode: 'inline', source: String.raw`\\alpha + \\beta` };
    const display = {
      mode: 'display',
      source: String.raw`\\frac{a}{b} = \\sum_{i=1}^{n} x_i`,
      caption: 'A worked example',
    };
    expect(mathPayloadSchema.parse(inline)).toEqual(inline);
    expect(mathPayloadSchema.parse(display)).toEqual(display);
  });

  it('rejects missing, blank, oversized, or control-character source', () => {
    expect(mathPayloadSchema.safeParse({ mode: 'display' }).success).toBe(false);
    expect(mathPayloadSchema.safeParse({ mode: 'display', source: '   ' }).success).toBe(false);
    expect(mathPayloadSchema.safeParse({ mode: 'inline', source: 'x'.repeat(8_001) }).success).toBe(false);
    expect(mathPayloadSchema.safeParse({ mode: 'inline', source: 'x' + String.fromCharCode(0) }).success).toBe(false);
  });

  it('rejects unknown modes, HTML fields, and overlong captions', () => {
    expect(mathPayloadSchema.safeParse({ mode: 'block', source: 'x' }).success).toBe(false);
    expect(mathPayloadSchema.safeParse({ mode: 'display', source: 'x', html: '<svg />' }).success).toBe(false);
    expect(mathPayloadSchema.safeParse({ mode: 'inline', source: 'x', caption: 'a'.repeat(241) }).success).toBe(false);
  });

  it('does not attempt to execute or render input during validation', () => {
    const source = String.raw`\\href{javascript:alert(1)}{unsafe}`;
    // The rendering layer must explicitly disable trust/HTML and validate
    // supported TeX commands. This source-only parser preserves exact input.
    expect(mathPayloadSchema.parse({ mode: 'inline', source }).source).toBe(source);
  });
});
