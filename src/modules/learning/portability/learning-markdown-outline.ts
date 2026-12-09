import { learningBlockType } from '../../../database/schema/learning/learning-block-type.enum.js';
import { learningNodeCompletionMode } from '../../../database/schema/learning/learning-node-completion-mode.enum.js';
import { MAX_DEPTH } from '../guides/learning-hierarchy.js';

export type MarkdownContentBlock =
  | { type: typeof learningBlockType.Text; payload: { body: string } }
  | { type: typeof learningBlockType.Code; payload: { body: string; language?: string } };

export type OutlineNode = {
  localKey: string;
  parentLocalKey: string | null;
  title: string;
  depth: number;
  blocks: MarkdownContentBlock[];
};

export type MarkdownParseResult = {
  nodes: OutlineNode[];
  warnings: string[];
};

const heading = /^(#{1,32})\s+(.+?)\s*$/;
const openingFence = /^ {0,3}((?:\x60{3,}|~{3,}))(.*)$/;
const closingFence = /^ {0,3}((?:\x60+|~+))[ \t]*$/;

function appendText(lines: string[], blocks: MarkdownContentBlock[]): void {
  // Remove boundary-only blank lines without damaging indentation inside content.
  while (lines.length && !lines[0]?.trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1]?.trim()) lines.pop();
  if (lines.length) {
    blocks.push({ type: learningBlockType.Text, payload: { body: lines.join('\n') } });
  }
  lines.length = 0;
}

/**
 * Treat headings as structural only when outside fenced code. Preserve the
 * supported Markdown body as text/code blocks instead of silently dropping it.
 * The portable schema validates block count and payload sizes before import.
 */
export function parseMarkdownOutline(source: string): MarkdownParseResult {
  const warnings: string[] = [];
  const nodes: OutlineNode[] = [];
  const stack: { depth: number; localKey: string }[] = [];
  const preamble: string[] = [];
  const textLines: string[] = [];
  let current: OutlineNode | undefined;
  let fence: { delimiter: string; language?: string; lines: string[] } | undefined;
  let index = 0;

  for (const line of source.split(/\r?\n/)) {
    if (fence) {
      const closingDelimiter = closingFence.exec(line)?.[1];
      if (closingDelimiter && closingDelimiter[0] === fence.delimiter[0] && closingDelimiter.length >= fence.delimiter.length) {
        if (current) {
          current.blocks.push({
            type: learningBlockType.Code,
            payload: {
              body: fence.lines.join('\n'),
              ...(fence.language ? { language: fence.language } : {}),
            },
          });
        } else {
          preamble.push(line);
        }
        fence = undefined;
      } else {
        fence.lines.push(line);
        if (!current) preamble.push(line);
      }
      continue;
    }

    const opening = openingFence.exec(line);
    if (opening) {
      if (current) appendText(textLines, current.blocks);
      else preamble.push(line);
      fence = {
        delimiter: opening[1]!,
        language: opening[2]?.trim().split(/\s+/)[0] || undefined,
        lines: [],
      };
      continue;
    }

    const match = heading.exec(line.trimEnd());
    if (!match) {
      if (current) textLines.push(line);
      else preamble.push(line);
      continue;
    }

    const depth = match[1]?.length ?? 0;
    const title = (match[2] ?? '').trim();
    if (!title || depth > MAX_DEPTH) {
      warnings.push(!title ? 'Skipped empty heading.' : 'Heading exceeds max depth; preserved as body text.');
      if (current) textLines.push(line);
      else preamble.push(line);
      continue;
    }

    if (current) appendText(textLines, current.blocks);
    while (stack.length && stack[stack.length - 1]!.depth >= depth) stack.pop();
    const parentLocalKey = stack.length ? stack[stack.length - 1]!.localKey : null;
    const localKey = 'n' + (index += 1);
    const node: OutlineNode = { localKey, parentLocalKey, title, depth, blocks: [] };
    nodes.push(node);
    stack.push({ depth, localKey });
    current = node;

    if (nodes.length === 1 && preamble.some((text) => text.trim())) {
      warnings.push('Content before the first heading was preserved in the first step.');
      appendText(preamble, current.blocks);
    }
  }

  if (fence && current) {
    warnings.push('Unclosed code fence; preserved code content.');
    current.blocks.push({
      type: learningBlockType.Code,
      payload: {
        body: fence.lines.join('\n'),
        ...(fence.language ? { language: fence.language } : {}),
      },
    });
  }
  if (current) appendText(textLines, current.blocks);
  if (!nodes.length) warnings.push('No headings found; import needs at least one line like "# Title".');
  return { nodes, warnings };
}

export function outlineToPortable(title: string, nodes: OutlineNode[]) {
  return {
    schemaVersion: 1 as const,
    title,
    description: '',
    nodes: nodes.map((node) => ({
      localKey: node.localKey,
      parentLocalKey: node.parentLocalKey,
      title: node.title,
      required: true,
      completionMode: learningNodeCompletionMode.Structural,
      blocks: node.blocks,
    })),
    mediaManifest: [],
  };
}

// Diagram labels may contain literal escaped newlines as well as actual line breaks.
// Flatten both so embedded heading syntax stays within its Markdown list item.
function flattenDiagramLabel(value: string): string {
  return value.replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
}

export function portableToMarkdown(guide: {
  title: string;
  nodes: readonly {
    localKey: string;
    parentLocalKey: string | null;
    title: string;
    blocks: readonly { type: string; payload: Record<string, unknown> }[];
  }[];
}): string {
  const byKey = new Map(guide.nodes.map((n) => [n.localKey, n]));
  const depthOf = (key: string): number => {
    let depth = 1;
    let current = byKey.get(key);
    while (current?.parentLocalKey) {
      depth += 1;
      current = byKey.get(current.parentLocalKey);
    }
    return depth;
  };
  // A separate guide-title heading would be parsed as an extra curriculum
  // step on reimport. Markdown remains lossy for guide metadata, but the
  // exported hierarchy must not silently gain a root node.
  const lines: string[] = guide.nodes.length ? [] : [`# ${guide.title}`, ''];
  for (const node of guide.nodes) {
    lines.push(`${'#'.repeat(Math.min(32, depthOf(node.localKey)))} ${node.title}`);
    for (const block of node.blocks) {
      if (block.type === 'text' && typeof block.payload.body === 'string') lines.push(block.payload.body, '');
      if (block.type === learningBlockType.Callout &&
          typeof block.payload.body === 'string' &&
          typeof block.payload.title === 'string' &&
          typeof block.payload.tone === 'string') {
        // Markdown is lossy for typed callouts. Export a readable
        // GitHub-style admonition; portable JSON retains the actual block type.
        const label = block.payload.tone.toUpperCase();
        lines.push(`> [!${label}] ${block.payload.title}`);
        for (const line of block.payload.body.split('\n')) lines.push(`> ${line}`);
        lines.push('');
      }
      if (block.type === learningBlockType.Diagram &&
          typeof block.payload.title === 'string' &&
          Array.isArray(block.payload.nodes) && Array.isArray(block.payload.edges)) {
        // Markdown is intentionally lossy for diagrams. Preserve a readable
        // description of the graph without constructing executable Mermaid/SVG.
        lines.push('Diagram: ' + flattenDiagramLabel(block.payload.title), '');
        for (const node of block.payload.nodes) {
          if (node && typeof node === 'object' && 'id' in node && 'label' in node &&
              typeof node.id === 'string' && typeof node.label === 'string') {
            lines.push('- Node ' + node.id + ': ' + flattenDiagramLabel(node.label));
          }
        }
        for (const edge of block.payload.edges) {
          if (edge && typeof edge === 'object' && 'from' in edge && 'to' in edge &&
              typeof edge.from === 'string' && typeof edge.to === 'string') {
            const label = 'label' in edge && typeof edge.label === 'string' ? ' (' + flattenDiagramLabel(edge.label) + ')' : '';
            lines.push('- Connection: ' + edge.from + ' -> ' + edge.to + label);
          }
        }
        lines.push('');
      }
      if (block.type === learningBlockType.Activity &&
          typeof block.payload.title === 'string' &&
          typeof block.payload.instructions === 'string') {
        // Portable JSON retains the typed activity; Markdown is a readable,
        // intentionally lossy representation, not an executable assignment.
        const flatTitle = block.payload.title.replace(/\s+/g, ' ').trim();
        lines.push('Activity: ' + flatTitle, '');
        for (const line of block.payload.instructions.split('\n')) {
          // Prefix every line, including user-authored heading syntax, so
          // Markdown reimport cannot manufacture extra curriculum nodes.
          lines.push('> ' + line);
        }
        if (typeof block.payload.expectedOutcome === 'string' && block.payload.expectedOutcome) {
          lines.push('', 'Expected outcome:');
          for (const line of block.payload.expectedOutcome.split('\n')) lines.push('> ' + line);
        }
        if (typeof block.payload.estimatedMinutes === 'number')
          lines.push('', 'Estimated time: ' + block.payload.estimatedMinutes + ' minutes');
        lines.push('');
      }
      if (block.type === learningBlockType.Math && typeof block.payload.source === 'string') {
        // Markdown import is currently lossy for typed math. Preserve the
        // TeX source in a readable fenced block rather than silently omitting it.
        const caption = typeof block.payload.caption === 'string' ? block.payload.caption : '';
        if (caption) lines.push('Equation: ' + caption, '');
        const runs = block.payload.source.match(/`+/g) ?? [];
        const fence = '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
        lines.push(fence + 'tex', block.payload.source, fence, '');
      }
      if (block.type === 'code' && typeof block.payload.body === 'string') {
        const lang = typeof block.payload.language === 'string' ? block.payload.language : '';
        // A code body may itself contain triple-backtick fences (e.g. a
        // Markdown lesson). Use a longer delimiter to avoid closing early.
        const runs = block.payload.body.match(/`+/g) ?? [];
        const fence = '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
        const safeLang = /^[a-zA-Z0-9_+.-]{1,64}$/.test(lang) ? lang : '';
        lines.push(fence + safeLang, block.payload.body, fence, '');
      }
    }
  }
  return lines.join('\n');
}