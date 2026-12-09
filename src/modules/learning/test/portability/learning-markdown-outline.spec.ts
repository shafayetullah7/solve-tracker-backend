import { describe, expect, it } from 'vitest';
import { outlineToPortable, parseMarkdownOutline, portableToMarkdown } from '../../portability/learning-markdown-outline.js';
import { portableGuideSchema } from '../../schemas/learning-portable.schema.js';

describe('parseMarkdownOutline', () => {
  it('parses nested headings and produces a valid portable guide', () => {
    const result = parseMarkdownOutline('# Guide\n## Section\n### Step');
    expect(result.nodes).toHaveLength(3);
    expect(result.nodes[1]?.parentLocalKey).toBe(result.nodes[0]?.localKey);
    const portable = portableGuideSchema.parse(outlineToPortable('Guide', result.nodes));
    expect(portable.nodes).toHaveLength(3);
  });

  it('retains lesson text and code in their original order', () => {
    const source = [
      '# Rust foundations',
      'Learn ownership before borrowing.',
      '',
      '~~~rust',
      'fn main() {',
      '    println!("hello");',
      '}',
      '~~~',
      '',
      'After running the example, explain each line.',
      '## Practice',
      'Solve a short exercise.',
    ].join('\n');

    const parsed = parseMarkdownOutline(source);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.nodes).toHaveLength(2);
    const portable = portableGuideSchema.parse(outlineToPortable('Rust foundations', parsed.nodes));
    expect(portable.nodes[0]?.blocks).toEqual([
      { type: 'text', payload: { body: 'Learn ownership before borrowing.' } },
      { type: 'code', payload: { body: 'fn main() {\n    println!("hello");\n}', language: 'rust' } },
      { type: 'text', payload: { body: 'After running the example, explain each line.' } },
    ]);
    expect(portable.nodes[1]?.blocks).toEqual([
      { type: 'text', payload: { body: 'Solve a short exercise.' } },
    ]);
  });

  it('exports only curriculum headings, without inventing a metadata root step', () => {
    const markdown = portableToMarkdown({
      title: 'Different guide title',
      nodes: [
        {
          localKey: 'a', parentLocalKey: null, title: 'First root',
          blocks: [{ type: 'text', payload: { body: 'Read this lesson.' } }],
        },
        {
          localKey: 'b', parentLocalKey: 'a', title: 'A nested step',
          blocks: [{ type: 'code', payload: { body: 'fn main() {}', language: 'rust' } }],
        },
      ],
    });
    const parsed = parseMarkdownOutline(markdown);
    expect(parsed.nodes.map((node) => node.title)).toEqual(['First root', 'A nested step']);
    expect(parsed.nodes[1]?.parentLocalKey).toBe(parsed.nodes[0]?.localKey);
    expect(parsed.nodes[0]?.blocks[0]?.payload.body).toBe('Read this lesson.');
    expect(parsed.nodes[1]?.blocks[0]?.payload.body).toBe('fn main() {}');
    expect(parsed.nodes[1]?.blocks[0]?.type).toBe('code');
  });

  it('keeps nested Markdown fences and headings within a code block on export/reimport', () => {
    const triple = String.fromCharCode(96).repeat(3);
    const code = [triple + 'rust', '## Inside code', triple].join('\n');
    const markdown = portableToMarkdown({
      title: 'Guide',
      nodes: [{
        localKey: 'a', parentLocalKey: null, title: 'Real step',
        blocks: [{ type: 'code', payload: { body: code, language: 'markdown' } }],
      }],
    });
    expect(markdown).toContain(String.fromCharCode(96).repeat(4) + 'markdown');
    const parsed = parseMarkdownOutline(markdown);
    expect(parsed.nodes).toHaveLength(1);
    expect(parsed.nodes[0]?.blocks).toEqual([{ type: 'code', payload: { language: 'markdown', body: code } }]);
  });
  it('exports mathematical TeX without losing its source or changing the curriculum tree', () => {
    const tex = String.raw`\\frac{a}{b} = x^2`;
    const markdown = portableToMarkdown({
      title: 'Math lessons',
      nodes: [{
        localKey: 'math-step', parentLocalKey: null, title: 'Equations',
        blocks: [{ type: 'math', payload: { mode: 'display', source: tex, caption: 'Ratio' } }],
      }],
    });
    expect(markdown).toContain('Equation: Ratio');
    expect(markdown).toContain('tex');
    const parsed = parseMarkdownOutline(markdown);
    expect(parsed.nodes).toHaveLength(1);
    expect(parsed.nodes[0]?.blocks.some((block) => block.type === 'code' && block.payload.body === tex)).toBe(true);
  });

  it('preserves diagram relationships as readable Markdown without inventing headings', () => {
    const markdown = portableToMarkdown({
      title: 'Architecture',
      nodes: [{
        localKey: 'graph', parentLocalKey: null, title: 'Request pipeline',
        blocks: [{ type: 'diagram', payload: {
          title: 'HTTP request flow',
          nodes: [
            { id: 'begin', label: 'Start', shape: 'terminal', x: 200, y: 100 },
            { id: 'auth', label: 'Authenticated?', shape: 'decision', x: 500, y: 300 },
          ],
          edges: [{ from: 'begin', to: 'auth', label: 'Next' }],
        } }],
      }],
    });
    expect(markdown).toContain('Diagram: HTTP request flow');
    expect(markdown).toContain('- Node begin: Start');
    expect(markdown).toContain('- Connection: begin -> auth (Next)');
    const parsed = parseMarkdownOutline(markdown);
    expect(parsed.nodes).toHaveLength(1);
    expect(parsed.nodes[0]?.title).toBe('Request pipeline');
  });

  it('prevents embedded diagram newlines from becoming curriculum headings', () => {
    const markdown = portableToMarkdown({
      title: 'Architecture',
      nodes: [{
        localKey: 'graph', parentLocalKey: null, title: 'Existing step',
        blocks: [{ type: 'diagram', payload: {
          title: 'Pipeline\n# Forged title heading',
          nodes: [
            { id: 'a', label: 'Input\\n# Forged heading', shape: 'box', x: 200, y: 120 },
            { id: 'b', label: 'Output', shape: 'terminal', x: 700, y: 400 },
          ],
          edges: [{ from: 'a', to: 'b', label: 'Then\\n## Forged substep' }],
        } }],
      }],
    });
    expect(markdown).toContain('Diagram: Pipeline # Forged title heading');
    expect(markdown).toContain('- Node a: Input # Forged heading');
    expect(markdown).toContain('- Connection: a -> b (Then ## Forged substep)');
    const parsed = parseMarkdownOutline(markdown);
    expect(parsed.nodes.map((node) => node.title)).toEqual(['Existing step']);
  });

  it('exports activities as readable Markdown without creating extra steps', () => {
    const markdown = portableToMarkdown({
      title: 'Embedded basics',
      nodes: [{
        localKey: 'step', parentLocalKey: null, title: 'Practice',
        blocks: [{ type: 'activity', payload: {
          title: 'Read an interrupt register',
          instructions: 'Follow these steps:\n# This is an instruction, not a step',
          expectedOutcome: 'A valid value.\n## Still an outcome',
          estimatedMinutes: 20,
        } }],
      }],
    });
    expect(markdown).toContain('Activity: Read an interrupt register');
    expect(markdown).toContain('> # This is an instruction, not a step');
    expect(markdown).toContain('> ## Still an outcome');
    expect(markdown).toContain('Estimated time: 20 minutes');
    expect(parseMarkdownOutline(markdown).nodes.map((n) => n.title)).toEqual(['Practice']);
  });

  it('does not turn code-fence headings into curriculum steps', () => {
    const source = [
      '# Study',
      '~~~md',
      '# Not a heading',
      '## Still code',
      '~~~',
      '## Actual step',
      'Its content remains intact.',
    ].join('\n');
    const parsed = parseMarkdownOutline(source);
    expect(parsed.nodes.map((node) => node.title)).toEqual(['Study', 'Actual step']);
    expect(parsed.nodes[0]?.blocks).toEqual([
      { type: 'code', payload: { body: '# Not a heading\n## Still code', language: 'md' } },
    ]);
    expect(parsed.nodes[1]?.blocks[0]).toEqual({
      type: 'text', payload: { body: 'Its content remains intact.' },
    });
  });

  it('handles standard backtick fences without treating code as headings', () => {
    const ticks = String.fromCharCode(96).repeat(3);
    const parsed = parseMarkdownOutline(['# Overview', ticks + 'typescript', '## Code only', 'const a = 1;', ticks, '## Real section'].join('\n'));
    expect(parsed.nodes.map((node) => node.title)).toEqual(['Overview', 'Real section']);
    expect(parsed.nodes[0]?.blocks).toEqual([{
      type: 'code',
      payload: { language: 'typescript', body: '## Code only\nconst a = 1;' },
    }]);
  });
  it('requires the matching closing marker with sufficient fence length', () => {
    const parsed = parseMarkdownOutline([
      '# Example',
      '~~~~rust',
      '### Inside code',
      '~~~',
      '## Also inside code',
      '~~~~',
      '## Outside code',
    ].join('\n'));
    expect(parsed.nodes.map((node) => node.title)).toEqual(['Example', 'Outside code']);
    expect(parsed.nodes[0]?.blocks).toEqual([{
      type: 'code',
      payload: { body: '### Inside code\n~~~\n## Also inside code', language: 'rust' },
    }]);
  });

  it('preserves a pre-heading introduction and warns about its placement', () => {
    const parsed = parseMarkdownOutline('A short introduction.\n\n# First step\nMain lesson.');
    expect(parsed.nodes).toHaveLength(1);
    expect(parsed.warnings).toContain('Content before the first heading was preserved in the first step.');
    expect(parsed.nodes[0]?.blocks).toEqual([
      { type: 'text', payload: { body: 'A short introduction.' } },
      { type: 'text', payload: { body: 'Main lesson.' } },
    ]);
  });

  it('preserves unterminated code fences and reports the condition', () => {
    const parsed = parseMarkdownOutline('# Example\n~~~rust\n# Not a heading\nfn main() {}');
    expect(parsed.nodes).toHaveLength(1);
    expect(parsed.nodes[0]?.blocks).toEqual([{
      type: 'code', payload: { body: '# Not a heading\nfn main() {}', language: 'rust' },
    }]);
    expect(parsed.warnings).toContain('Unclosed code fence; preserved code content.');
  });

  it('rejects content beyond the portable block size instead of silently truncating it', () => {
    const parsed = parseMarkdownOutline('# Large section\n' + 'x'.repeat(64_001));
    expect(parsed.nodes[0]?.blocks[0]?.payload.body).toHaveLength(64_001);
    expect(portableGuideSchema.safeParse(outlineToPortable('Large section', parsed.nodes)).success).toBe(false);
  });

  it('does not create headings from code fences before the first real heading', () => {
    const parsed = parseMarkdownOutline('~~~markdown\n# Not a step\n~~~\n# Actual step');
    expect(parsed.nodes.map((node) => node.title)).toEqual(['Actual step']);
    expect(parsed.nodes[0]?.blocks[0]?.type).toBe('text');
  });
});
